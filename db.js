'use strict';
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');

const db = new DatabaseSync(process.env.DENTAL_DB_PATH || path.join(__dirname, 'data.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  username     TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  role         TEXT NOT NULL CHECK (role IN ('owner','director','manager','staff')),
  position     TEXT NOT NULL DEFAULT '',
  hire_date    TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','leave','resigned')),
  work_start   TEXT NOT NULL DEFAULT '09:00',
  work_end     TEXT NOT NULL DEFAULT '18:00',
  work_days    TEXT NOT NULL DEFAULT '1,2,3,4,5',
  annual_total REAL NOT NULL DEFAULT 15,
  pw_salt      TEXT NOT NULL,
  pw_hash      TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 직접 가입은 관리자 승인 전까지 로그인 가능한 직원 계정을 만들지 않는다.
CREATE TABLE IF NOT EXISTS signup_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  pw_salt    TEXT NOT NULL,
  pw_hash    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- 연차: type annual(종일) / half_am / half_pm / hourly(시간차)
CREATE TABLE IF NOT EXISTS leave_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('annual','half_am','half_pm','hourly')),
  start_date TEXT NOT NULL,
  end_date   TEXT NOT NULL,
  hours      REAL NOT NULL DEFAULT 0,
  days       REAL NOT NULL DEFAULT 0,
  reason     TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','canceled')),
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  decide_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS overtime_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date  TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time   TEXT NOT NULL,
  minutes    INTEGER NOT NULL DEFAULT 0,
  reason     TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','canceled')),
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  decide_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS attendance (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date    TEXT NOT NULL,
  scheduled_in TEXT NOT NULL,
  actual_in    TEXT,
  actual_out   TEXT,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  late_reason  TEXT NOT NULL DEFAULT '',
  excused      INTEGER NOT NULL DEFAULT 0,
  note         TEXT NOT NULL DEFAULT '',
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TEXT,
  UNIQUE (user_id, work_date)
);

-- 직원 배지는 출퇴근 확인에만 사용한다. 로그인 권한은 담지 않는다.
CREATE TABLE IF NOT EXISTS attendance_badges (
  user_id   INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token     TEXT NOT NULL UNIQUE,
  issued_at TEXT NOT NULL
);

-- 스캐너 토큰은 일반 로그인 세션과 분리하고 해시만 저장한다.
CREATE TABLE IF NOT EXISTS scanner_sessions (
  token_hash TEXT PRIMARY KEY,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS attendance_scans (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action     TEXT NOT NULL CHECK (action IN ('check-in','check-out')),
  scanned_at TEXT NOT NULL
);

-- 접수 환자 수 = 방문 건수 기준 (한 사람이 3번 방문 = 3건)
CREATE TABLE IF NOT EXISTS patient_stats (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  stat_date    TEXT NOT NULL UNIQUE,
  new_patients INTEGER NOT NULL DEFAULT 0,
  registered   INTEGER NOT NULL DEFAULT 0,
  visited      INTEGER NOT NULL DEFAULT 0,
  canceled     INTEGER NOT NULL DEFAULT 0,
  noshow       INTEGER NOT NULL DEFAULT 0,
  revisit      INTEGER NOT NULL DEFAULT 0,
  ch_naver     INTEGER NOT NULL DEFAULT 0,
  ch_referral  INTEGER NOT NULL DEFAULT 0,
  ch_sign      INTEGER NOT NULL DEFAULT 0,
  ch_ad        INTEGER NOT NULL DEFAULT 0,
  ch_etc       INTEGER NOT NULL DEFAULT 0,
  memo         TEXT NOT NULL DEFAULT '',
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER REFERENCES users(id),
  actor_name  TEXT NOT NULL DEFAULT '',
  action      TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id   TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_att_date   ON attendance(work_date);
CREATE INDEX IF NOT EXISTS idx_att_scan_user ON attendance_scans(user_id, scanned_at);
CREATE INDEX IF NOT EXISTS idx_leave_user ON leave_requests(user_id, status);
CREATE INDEX IF NOT EXISTS idx_ot_user    ON overtime_requests(user_id, status);
CREATE INDEX IF NOT EXISTS idx_stats_date ON patient_stats(stat_date);
`);

// 기존 설치본의 users CHECK 제약을 확장한다. 외래 키가 붙은 다른 테이블은 보존한다.
const usersSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get().sql;
if (!usersSchema.includes("'director'")) {
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`CREATE TABLE users_role_migration (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      username     TEXT NOT NULL UNIQUE,
      name         TEXT NOT NULL,
      role         TEXT NOT NULL CHECK (role IN ('owner','director','manager','staff')),
      position     TEXT NOT NULL DEFAULT '',
      hire_date    TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','leave','resigned')),
      work_start   TEXT NOT NULL DEFAULT '09:00',
      work_end     TEXT NOT NULL DEFAULT '18:00',
      work_days    TEXT NOT NULL DEFAULT '1,2,3,4,5',
      annual_total REAL NOT NULL DEFAULT 15,
      pw_salt      TEXT NOT NULL,
      pw_hash      TEXT NOT NULL,
      created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    INSERT INTO users_role_migration
      (id,username,name,role,position,hire_date,status,work_start,work_end,work_days,
       annual_total,pw_salt,pw_hash,created_at)
    SELECT id,username,name,role,position,hire_date,status,work_start,work_end,work_days,
           annual_total,pw_salt,pw_hash,created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_role_migration RENAME TO users;`);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
  const violations = db.prepare('PRAGMA foreign_key_check').all();
  if (violations.length) throw new Error('사용자 권한 마이그레이션 후 외래 키 검사에 실패했습니다.');
}

function hashPassword(pw, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pw, s, 64).toString('hex');
  return { salt: s, hash: h };
}
function verifyPassword(pw, salt, hash) {
  const h = crypto.scryptSync(pw, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(hash, 'hex'));
}

const DEFAULT_SETTINGS = {
  clinic_name: '닥터배치과',
  work_start: '09:00',
  work_end: '18:00',
  work_days: '1,2,3,4,5',
  late_grace_minutes: '5',
  annual_default: '15',
  annual_hours_per_day: '8',
  approver_role: 'owner', // 승인 권한: owner | owner_manager
};

function seed() {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(k, v);
  }
  const n = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (n > 0) return;

  // 첫 실행 관리자 비밀번호는 배포 환경에서 주입한다. 기본 공개 비밀번호를 만들지 않는다.
  const bootstrapPassword = process.env.DENTAL_OWNER_PASSWORD;
  if (!bootstrapPassword || bootstrapPassword.length < 12)
    throw new Error('첫 실행 전에 DENTAL_OWNER_PASSWORD에 12자 이상 비밀번호를 설정하세요.');
  const { salt, hash } = hashPassword(bootstrapPassword);
  const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  const today = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
  db.prepare(`INSERT INTO users (username,name,role,position,hire_date,annual_total,pw_salt,pw_hash)
              VALUES ('wonjang','대표원장','owner','',?,?,?,?)`)
    .run(today, Number(DEFAULT_SETTINGS.annual_default), salt, hash);
  db.prepare(`INSERT INTO audit_log (actor_name, action, detail) VALUES ('system','seed','대표원장 계정 생성')`).run();
}

module.exports = { db, hashPassword, verifyPassword, seed, DEFAULT_SETTINGS };
