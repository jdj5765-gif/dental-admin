'use strict';
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');

const db = new DatabaseSync(process.env.DENTAL_DB_PATH || path.join(__dirname, 'data.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
const hadLeaveEntitlements = Boolean(db.prepare(
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name='leave_entitlements'"
).get());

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
  must_change_password INTEGER NOT NULL DEFAULT 0,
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
  approval_path TEXT NOT NULL DEFAULT 'two_stage',
  manager_confirmed_by INTEGER REFERENCES users(id),
  manager_confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS leave_entitlements (
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year         TEXT NOT NULL CHECK (length(year)=4),
  days         REAL NOT NULL CHECK (days>=0 AND days<=365),
  confirmed_by INTEGER REFERENCES users(id),
  confirmed_at TEXT,
  PRIMARY KEY (user_id, year)
);

CREATE TABLE IF NOT EXISTS overtime_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date  TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time   TEXT NOT NULL,
  minutes    INTEGER NOT NULL DEFAULT 0,
  reason     TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','canceled','recorded')),
  source     TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','qr')),
  approval_path TEXT NOT NULL DEFAULT 'two_stage' CHECK (approval_path IN ('two_stage','owner_only','none')),
  manager_confirmed_by INTEGER REFERENCES users(id),
  manager_confirmed_at TEXT,
  final_confirmed_by INTEGER REFERENCES users(id),
  final_confirmed_at TEXT,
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
  actual_in_at TEXT,
  actual_out_at TEXT,
  lunch_start TEXT,
  lunch_end TEXT,
  lunch_start_at TEXT,
  lunch_end_at TEXT,
  night_duty INTEGER NOT NULL DEFAULT 0 CHECK (night_duty IN (0,1)),
  late_minutes INTEGER NOT NULL DEFAULT 0,
  late_reason  TEXT NOT NULL DEFAULT '',
  excused      INTEGER NOT NULL DEFAULT 0,
  note         TEXT NOT NULL DEFAULT '',
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TEXT,
  UNIQUE (user_id, work_date)
);

CREATE TABLE IF NOT EXISTS attendance_correction_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  requested_in TEXT NOT NULL,
  requested_out TEXT,
  requested_lunch_start TEXT,
  requested_lunch_end TEXT,
  base_attendance_id INTEGER REFERENCES attendance(id) ON DELETE SET NULL,
  base_in TEXT,
  base_out TEXT,
  base_lunch_start TEXT,
  base_lunch_end TEXT,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  approval_path TEXT NOT NULL CHECK (approval_path IN ('two_stage','owner_only')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','canceled')),
  manager_confirmed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  manager_confirmed_at TEXT,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_correction_one_pending_day
  ON attendance_correction_requests(user_id,work_date) WHERE status='pending';

CREATE TABLE IF NOT EXISTS late_reviews (
  attendance_id INTEGER PRIMARY KEY REFERENCES attendance(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','recorded')),
  approval_path TEXT NOT NULL DEFAULT 'two_stage' CHECK (approval_path IN ('two_stage','owner_only','none')),
  manager_confirmed_by INTEGER REFERENCES users(id),
  manager_confirmed_at TEXT,
  final_confirmed_by INTEGER REFERENCES users(id),
  final_confirmed_at TEXT,
  note          TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS clinic_holidays (
  work_date  TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  closed     INTEGER NOT NULL DEFAULT 1 CHECK (closed IN (0,1)),
  note       TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS holiday_years (
  year TEXT PRIMARY KEY CHECK (length(year)=4),
  source_url TEXT,
  fetched_at TEXT,
  import_count INTEGER NOT NULL DEFAULT 0,
  provisional INTEGER NOT NULL DEFAULT 0,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS work_overrides (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date  TEXT NOT NULL,
  is_workday INTEGER NOT NULL CHECK (is_workday IN (0,1)),
  work_start TEXT,
  work_end   TEXT,
  note       TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (user_id,work_date)
);

CREATE TABLE IF NOT EXISTS staff_weekly_schedules (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  is_workday INTEGER NOT NULL CHECK (is_workday IN (0,1)),
  work_start TEXT,
  work_end TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (user_id,weekday)
);

CREATE TABLE IF NOT EXISTS clinic_weekly_hours (
  weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 1 AND 7),
  is_open INTEGER NOT NULL CHECK (is_open IN (0,1)),
  open_time TEXT,
  close_time TEXT,
  lunch_start TEXT,
  lunch_end TEXT
);

-- 직원 배지는 출퇴근 확인에만 사용한다. 로그인 권한은 담지 않는다.
CREATE TABLE IF NOT EXISTS attendance_badges (
  user_id   INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token     TEXT NOT NULL UNIQUE,
  qr_secret TEXT NOT NULL UNIQUE,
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
  action     TEXT NOT NULL CHECK (action IN ('check-in','lunch-start','lunch-end','check-out')),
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
CREATE INDEX IF NOT EXISTS idx_schedule_date ON work_overrides(work_date);
CREATE INDEX IF NOT EXISTS idx_att_scan_user ON attendance_scans(user_id, scanned_at);
CREATE INDEX IF NOT EXISTS idx_leave_user ON leave_requests(user_id, status);
CREATE INDEX IF NOT EXISTS idx_ot_user    ON overtime_requests(user_id, status);
CREATE INDEX IF NOT EXISTS idx_late_review_status ON late_reviews(status);
CREATE INDEX IF NOT EXISTS idx_stats_date ON patient_stats(stat_date);
`);

// 기존 근태 기록은 시간 문자열을 보존하고, 새 QR 기록부터 절대 시각도 남긴다.
const attendanceColumns = new Set(db.prepare('PRAGMA table_info(attendance)').all().map((c) => c.name));
const leaveColumns = new Set(db.prepare('PRAGMA table_info(leave_requests)').all().map((c) => c.name));
const correctionColumns = new Set(db.prepare('PRAGMA table_info(attendance_correction_requests)').all().map((c) => c.name));
for (const column of ['requested_lunch_start','requested_lunch_end','base_lunch_start','base_lunch_end']) {
  if (!correctionColumns.has(column))
    db.exec(`ALTER TABLE attendance_correction_requests ADD COLUMN ${column} TEXT;`);
}
if (!leaveColumns.has('approval_path')) {
  db.exec("ALTER TABLE leave_requests ADD COLUMN approval_path TEXT NOT NULL DEFAULT 'two_stage';");
  db.exec(`UPDATE leave_requests SET approval_path='owner_only'
    WHERE user_id IN (SELECT id FROM users WHERE role='manager') AND status='pending';`);
}
if (!leaveColumns.has('manager_confirmed_by'))
  db.exec('ALTER TABLE leave_requests ADD COLUMN manager_confirmed_by INTEGER REFERENCES users(id);');
if (!leaveColumns.has('manager_confirmed_at'))
  db.exec('ALTER TABLE leave_requests ADD COLUMN manager_confirmed_at TEXT;');
if (!attendanceColumns.has('actual_in_at')) db.exec('ALTER TABLE attendance ADD COLUMN actual_in_at TEXT;');
if (!attendanceColumns.has('actual_out_at')) db.exec('ALTER TABLE attendance ADD COLUMN actual_out_at TEXT;');
for (const column of ['lunch_start','lunch_end','lunch_start_at','lunch_end_at']) {
  if (!attendanceColumns.has(column)) db.exec(`ALTER TABLE attendance ADD COLUMN ${column} TEXT;`);
}
if (!attendanceColumns.has('night_duty'))
  db.exec('ALTER TABLE attendance ADD COLUMN night_duty INTEGER NOT NULL DEFAULT 0 CHECK (night_duty IN (0,1));');
const scanSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='attendance_scans'").get().sql;
if (!scanSchema.includes("'lunch-start'")) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`CREATE TABLE attendance_scans_migration (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL CHECK (action IN ('check-in','lunch-start','lunch-end','check-out')),
      scanned_at TEXT NOT NULL
    );
    INSERT INTO attendance_scans_migration (id,user_id,action,scanned_at)
      SELECT id,user_id,action,scanned_at FROM attendance_scans;
    DROP TABLE attendance_scans;
    ALTER TABLE attendance_scans_migration RENAME TO attendance_scans;
    CREATE INDEX idx_att_scan_user ON attendance_scans(user_id,scanned_at);`);
    db.exec('COMMIT;');
  } catch (error) { db.exec('ROLLBACK;'); throw error; }
}
const badgeColumns = new Set(db.prepare('PRAGMA table_info(attendance_badges)').all().map((c) => c.name));
if (!badgeColumns.has('qr_secret')) db.exec('ALTER TABLE attendance_badges ADD COLUMN qr_secret TEXT;');
const missingBadgeSecrets = db.prepare('SELECT user_id FROM attendance_badges WHERE qr_secret IS NULL').all();
const backfillBadgeSecret = db.prepare('UPDATE attendance_badges SET qr_secret=? WHERE user_id=?');
for (const badge of missingBadgeSecrets)
  backfillBadgeSecret.run(crypto.randomBytes(32).toString('base64url'), badge.user_id);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_badge_qr_secret ON attendance_badges(qr_secret);');
const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
if (!userColumns.has('must_change_password'))
  db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;');
const holidayColumns = new Set(db.prepare('PRAGMA table_info(clinic_holidays)').all().map((c) => c.name));
if (!holidayColumns.has('source')) db.exec("ALTER TABLE clinic_holidays ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';");
if (!holidayColumns.has('source_url')) db.exec('ALTER TABLE clinic_holidays ADD COLUMN source_url TEXT;');
if (!holidayColumns.has('fetched_at')) db.exec('ALTER TABLE clinic_holidays ADD COLUMN fetched_at TEXT;');
const overtimeColumns = new Set(db.prepare('PRAGMA table_info(overtime_requests)').all().map((c) => c.name));
for (const column of ['manager_confirmed_by', 'manager_confirmed_at', 'final_confirmed_by', 'final_confirmed_at']) {
  if (!overtimeColumns.has(column))
    db.exec(`ALTER TABLE overtime_requests ADD COLUMN ${column} ${column.endsWith('_by') ? 'INTEGER REFERENCES users(id)' : 'TEXT'};`);
}
if (!overtimeColumns.has('source'))
  db.exec("ALTER TABLE overtime_requests ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';");
if (!overtimeColumns.has('approval_path'))
  db.exec("ALTER TABLE overtime_requests ADD COLUMN approval_path TEXT NOT NULL DEFAULT 'two_stage';");
const overtimeSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='overtime_requests'").get().sql;
if (!overtimeSchema.includes("'recorded'")) {
  db.exec('PRAGMA foreign_keys=OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`CREATE TABLE overtime_requests_migration (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      work_date TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,
      minutes INTEGER NOT NULL DEFAULT 0,reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','canceled','recorded')),
      source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','qr')),
      approval_path TEXT NOT NULL DEFAULT 'two_stage' CHECK (approval_path IN ('two_stage','owner_only','none')),
      manager_confirmed_by INTEGER REFERENCES users(id),manager_confirmed_at TEXT,
      final_confirmed_by INTEGER REFERENCES users(id),final_confirmed_at TEXT,
      decided_by INTEGER REFERENCES users(id),decided_at TEXT,
      decide_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    INSERT INTO overtime_requests_migration
      (id,user_id,work_date,start_time,end_time,minutes,reason,status,source,approval_path,
       manager_confirmed_by,manager_confirmed_at,final_confirmed_by,final_confirmed_at,
       decided_by,decided_at,decide_note,created_at)
    SELECT id,user_id,work_date,start_time,end_time,minutes,reason,status,source,approval_path,
           manager_confirmed_by,manager_confirmed_at,final_confirmed_by,final_confirmed_at,
           decided_by,decided_at,decide_note,created_at FROM overtime_requests;
    DROP TABLE overtime_requests;
    ALTER TABLE overtime_requests_migration RENAME TO overtime_requests;`);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys=ON;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_ot_user ON overtime_requests(user_id,status);');
  if (db.prepare('PRAGMA foreign_key_check').all().length)
    throw new Error('초과근무 상태 마이그레이션 후 외래 키 검사에 실패했습니다.');
}
const overtimeBreakdownColumns = new Set(db.prepare('PRAGMA table_info(overtime_requests)').all().map((c) => c.name));
for (const column of ['lunch_minutes','after_hours_minutes']) {
  if (!overtimeBreakdownColumns.has(column))
    db.exec(`ALTER TABLE overtime_requests ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0 CHECK (${column} >= 0);`);
}
db.exec(`INSERT OR IGNORE INTO late_reviews (attendance_id,status,approval_path)
  SELECT a.id,CASE WHEN u.role='owner' THEN 'recorded' ELSE 'pending' END,
    CASE WHEN u.role='owner' THEN 'none' WHEN u.role='manager' THEN 'owner_only' ELSE 'two_stage' END
  FROM attendance a JOIN users u ON u.id=a.user_id WHERE a.late_minutes>0;`);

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
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    INSERT INTO users_role_migration
      (id,username,name,role,position,hire_date,status,work_start,work_end,work_days,
       annual_total,pw_salt,pw_hash,must_change_password,created_at)
    SELECT id,username,name,role,position,hire_date,status,work_start,work_end,work_days,
           annual_total,pw_salt,pw_hash,must_change_password,created_at FROM users;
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

// 기존 원장 기록은 보존하면서 새 원장 계정과 권한 변경만 막는다.
db.exec(`CREATE TRIGGER IF NOT EXISTS users_reject_new_director_insert
  BEFORE INSERT ON users WHEN NEW.role='director'
  BEGIN SELECT RAISE(ABORT, '원장 권한은 더 이상 사용할 수 없습니다.'); END;
  CREATE TRIGGER IF NOT EXISTS users_reject_new_director_update
  BEFORE UPDATE OF role ON users WHEN NEW.role='director' AND OLD.role<>'director'
  BEGIN SELECT RAISE(ABORT, '원장 권한은 더 이상 사용할 수 없습니다.'); END;`);

// 기존 설치본의 과거 연차 지급일수를 연도별로 보존하되, 관리자가 확인하기 전에는 사용하지 않는다.
if (!hadLeaveEntitlements) {
  const year = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric' })
    .format(new Date());
  db.prepare(`INSERT INTO leave_entitlements (user_id,year,days)
    SELECT u.id, y.year, u.annual_total FROM users u
    CROSS JOIN (
      SELECT DISTINCT substr(start_date,1,4) AS year FROM leave_requests
      UNION SELECT ?
    ) y WHERE y.year GLOB '[0-9][0-9][0-9][0-9]'`).run(year);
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

const CLINIC_HOURS = [
  [1,1,'10:00','21:00','13:00','14:30'],
  [2,1,'10:00','19:00','13:00','14:30'],
  [3,1,'10:00','19:00','13:00','14:30'],
  [4,1,'10:00','21:00','13:00','14:30'],
  [5,1,'10:00','18:30','13:00','14:30'],
  [6,1,'09:30','14:00',null,null],
  [7,0,null,null,null,null],
];
for (const row of CLINIC_HOURS)
  db.prepare(`INSERT OR IGNORE INTO clinic_weekly_hours
    (weekday,is_open,open_time,close_time,lunch_start,lunch_end) VALUES (?,?,?,?,?,?)`).run(...row);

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
