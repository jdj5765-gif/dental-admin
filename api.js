'use strict';
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { db, hashPassword, verifyPassword } = require('./db.js');
const L = require('./lib.js');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => { throw new HttpError(400, m); };
const denied = () => { throw new HttpError(403, '권한이 없습니다.'); };

const isManagerUp = (u) => u.role === 'owner' || u.role === 'manager';
const isOwner = (u) => u.role === 'owner';
const canViewAll = (u) => isManagerUp(u);
const requireManagedRole = (role) => {
  if (role === 'owner' || role === 'director') bad('근태 관리 대상이 아닙니다.');
};
const canApprove = (u) =>
  L.get('approver_role') === 'owner_manager' ? isManagerUp(u) : isOwner(u);

const USER_COLS = `id, username, name, role, position, hire_date, status,
                   work_start, work_end, work_days, annual_total, created_at`;

/* ---------------------------------- 인증 ---------------------------------- */

function login(body) {
  const username = String(body.username || '').trim();
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if (!u) {
    const pending = db.prepare('SELECT pw_salt,pw_hash FROM signup_requests WHERE username=?').get(username);
    if (pending && verifyPassword(String(body.password || ''), pending.pw_salt, pending.pw_hash))
      throw new HttpError(403, '가입 승인 대기 중입니다. 대표원장 또는 실장 승인 후 로그인해 주세요.');
    throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
  }
  if (!verifyPassword(String(body.password || ''), u.pw_salt, u.pw_hash))
    throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
  if (u.status === 'resigned') throw new HttpError(403, '퇴사 처리된 계정입니다.');

  const token = crypto.randomBytes(24).toString('hex');
  const sessionHours = body.remember === true ? 7 * 24 : 12;
  const exp = new Date(Date.now() + sessionHours * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(token, u.id, exp);
  L.audit(u, 'login', 'user', u.id, '');
  return { token, user: publicUser(u) };
}

function logout(token, user) {
  if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  if (user) L.audit(user, 'logout', 'user', user.id, '');
  return { ok: true };
}

function publicUser(u) {
  return {
    id: u.id, username: u.username, name: u.name, role: u.role, position: u.position,
    hire_date: u.hire_date, status: u.status, work_start: u.work_start, work_end: u.work_end,
    work_days: u.work_days, annual_total: u.annual_total,
    must_change_password: Boolean(u.must_change_password),
  };
}

function userFromToken(token) {
  if (!token) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token=?').get(token);
  if (!s || new Date(s.expires_at) < new Date()) return null;
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id);
  return user && user.status !== 'resigned' ? user : null;
}

/* --------------------------------- 대시보드 -------------------------------- */

function monthSum(month) {
  return db.prepare(`SELECT
      COALESCE(SUM(new_patients),0) AS new_patients,
      COALESCE(SUM(registered),0)   AS registered,
      COALESCE(SUM(visited),0)      AS visited,
      COALESCE(SUM(canceled),0)     AS canceled,
      COALESCE(SUM(noshow),0)       AS noshow,
      COALESCE(SUM(revisit),0)      AS revisit,
      COALESCE(SUM(ch_naver),0)     AS ch_naver,
      COALESCE(SUM(ch_referral),0)  AS ch_referral,
      COALESCE(SUM(ch_sign),0)      AS ch_sign,
      COALESCE(SUM(ch_ad),0)        AS ch_ad,
      COALESCE(SUM(ch_etc),0)       AS ch_etc
    FROM patient_stats WHERE substr(stat_date,1,7)=?`).get(month);
}

function dashboard(user, q) {
  const month = q.month || L.thisMonth();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) bad('조회 월이 올바르지 않습니다.');
  const staffOnly = !canViewAll(user);

  const staff = db.prepare(`SELECT ${USER_COLS} FROM users WHERE status!='resigned' ORDER BY role, name`).all();
  const leaves = (staffOnly ? staff.filter((s) => s.id === user.id) : staff.filter((s) => ['manager','staff'].includes(s.role)))
    .map((s) => ({ id: s.id, name: s.name, position: s.position, ...L.leaveSummary(s.id, month.slice(0, 4)) }));

  const mine = staffOnly ? ` AND user_id=${user.id}` : ` AND user_id IN (SELECT id FROM users WHERE role IN ('manager','staff'))`;
  const overtime = db.prepare(`SELECT COALESCE(SUM(minutes),0) AS m, COUNT(*) AS c
    FROM overtime_requests WHERE status IN ('approved','recorded') AND substr(work_date,1,7)=?${mine}`).get(month);
  const otByUser = db.prepare(`SELECT u.id, u.name, COALESCE(SUM(o.minutes),0) AS minutes
    FROM users u LEFT JOIN overtime_requests o
      ON o.user_id=u.id AND o.status IN ('approved','recorded') AND substr(o.work_date,1,7)=?
    WHERE u.status!='resigned'${staffOnly ? ` AND u.id=${user.id}` : " AND u.role IN ('manager','staff')"}
    GROUP BY u.id ORDER BY minutes DESC`).all(month);

  const mineA = staffOnly ? ` AND a.user_id=${user.id}` : ` AND a.user_id IN (SELECT id FROM users WHERE role IN ('manager','staff'))`;
  const late = db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(a.late_minutes),0) AS m
    FROM attendance a JOIN late_reviews r ON r.attendance_id=a.id
    WHERE a.late_minutes>0 AND a.excused=0 AND r.status IN ('approved','recorded')
      AND substr(a.work_date,1,7)=?${mineA}`).get(month);
  const lateList = db.prepare(`SELECT a.*, u.name FROM attendance a JOIN users u ON u.id=a.user_id
    JOIN late_reviews r ON r.attendance_id=a.id
    WHERE a.late_minutes>0 AND a.excused=0 AND r.status IN ('approved','recorded')
      AND substr(a.work_date,1,7)=?${mineA}
    ORDER BY a.work_date DESC LIMIT 20`).all(month);
  const pendingLate = db.prepare(`SELECT r.*,a.work_date,a.late_minutes,u.name
    FROM late_reviews r JOIN attendance a ON a.id=r.attendance_id
    JOIN users u ON u.id=a.user_id WHERE r.status='pending'${mineA}
    ORDER BY a.work_date DESC LIMIT 50`).all();

  const mineR = staffOnly ? ` AND r.user_id=${user.id}` : ` AND u.role IN ('manager','staff')`;
  const pendingLeave = db.prepare(`SELECT r.*, u.name FROM leave_requests r JOIN users u ON u.id=r.user_id
    WHERE r.status='pending'${mineR} ORDER BY r.created_at`).all();
  const pendingOt = db.prepare(`SELECT r.*, u.name FROM overtime_requests r JOIN users u ON u.id=r.user_id
    WHERE r.status='pending'${mineR} ORDER BY r.created_at`).all();

  const myToday = ['manager','staff'].includes(user.role)
    ? db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(user.id, L.today()) || null
    : null;
  const todayAttendance = staffOnly ? null : db.prepare(`SELECT a.*,u.name,u.position
    FROM attendance a JOIN users u ON u.id=a.user_id
    WHERE a.work_date=? AND a.actual_in IS NOT NULL AND u.role IN ('manager','staff')
    ORDER BY u.name`).all(L.today()).map((row) => ({
      ...row, status:row.late_minutes>0?'late':row.actual_out?'out':'in',
    }));

  return {
    month,
    leaves, overtime: { minutes: overtime.m, count: overtime.c, byUser: otByUser },
    late: { count: late.c, minutes: late.m, list: lateList },
    pending: { leave: pendingLeave, overtime: pendingOt, late: pendingLate },
    myToday, todayAttendance, canApprove: canApprove(user), today: L.today(),
  };
}

/* --------------------------------- 직원 관리 -------------------------------- */

function listStaff(user, q) {
  const year = q.year ? validLeaveYear(q.year) : L.today().slice(0, 4);
  const rows = canViewAll(user)
    ? db.prepare(`SELECT ${USER_COLS} FROM users ${q.all === '1' ? '' : "WHERE status!='resigned'"} ORDER BY role, name`).all()
    : db.prepare(`SELECT ${USER_COLS} FROM users WHERE id=?`).all(user.id);
  return rows.map((r) => ({ ...r, leave: L.leaveSummary(r.id, year),
    schedule_configured: L.weeklyScheduleConfigured(r.id) }));
}

function createStaff(user, b) {
  if (!isManagerUp(user)) denied();
  const role = String(b.role || 'staff');
  if (!['owner', 'manager', 'staff'].includes(role)) bad('올바른 권한을 선택하세요.');
  if (role !== 'staff' && !isOwner(user)) denied();
  if (!b.username || !b.name || !b.hire_date) bad('아이디, 이름, 입사일은 필수입니다.');
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(b.username)) bad('아이디는 영문·숫자·밑줄 3~20자로 입력하세요.');
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(b.username) ||
      db.prepare('SELECT 1 FROM signup_requests WHERE username=?').get(b.username))
    bad('이미 사용 중인 아이디입니다.');
  if (!b.password || String(b.password).length < 8) bad('초기 비밀번호는 8자 이상 입력하세요.');
  const name = validStaffName(b.name);
  const hireDate = validHireDate(b.hire_date);
  const position = validPosition(b.position);
  const status = String(b.status || 'active');
  if (!['active', 'leave', 'resigned'].includes(status)) bad('올바른 근무 상태를 선택하세요.');
  const workStart = validTime(b.work_start || L.get('work_start'), '출근시간');
  const workEnd = validTime(b.work_end || L.get('work_end'), '퇴근시간');
  const workDays = validWorkDays(b.work_days || L.get('work_days'));
  const entitlementDays = validEntitlementDays(b.annual_total);
  const { salt, hash } = hashPassword(String(b.password));
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = db.prepare(`INSERT INTO users
      (username,name,role,position,hire_date,status,work_start,work_end,work_days,annual_total,pw_salt,pw_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      b.username, name, role, position, hireDate, status,
      workStart, workEnd, workDays, entitlementDays, salt, hash);
    const id = Number(r.lastInsertRowid);
    if (role !== 'owner') {
      issueBadge(id);
      saveLeaveEntitlement(user, id, L.today().slice(0, 4), entitlementDays);
    }
    L.audit(user, 'staff.create', 'user', id, `${name} (${role})`);
    db.exec('COMMIT');
    return { id };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function validDate(value, label = '날짜') {
  const date = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) bad(`${label}를 YYYY-MM-DD 형식으로 입력하세요.`);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
    bad(`올바른 ${label}를 입력하세요.`);
  return date;
}
const validHireDate = (value) => validDate(value, '입사일');

function validTime(value, label = '시간') {
  const time = String(value || '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) bad(`${label}을 HH:MM 형식으로 입력하세요.`);
  return time;
}

function validWorkDays(value) {
  const days = String(value || '').split(',').map((s) => s.trim());
  if (!days.length || days.some((s) => !/^[1-7]$/.test(s)) || new Set(days).size !== days.length)
    bad('근무요일은 1~7의 숫자를 쉼표로 구분해 입력하세요.');
  return days.map(Number).sort((a, b) => a - b).join(',');
}

function validStaffName(value) {
  const name = String(value || '').trim();
  if (name.length < 2 || name.length > 50 || /[\x00-\x1f\x7f]/.test(name))
    bad('이름은 2~50자로 입력하세요.');
  return name;
}

function validPosition(value) {
  const position = String(value || '').trim();
  if (position.length > 80 || /[\x00-\x1f\x7f]/.test(position))
    bad('직책은 80자 이내로 입력하세요.');
  return position;
}

function validLeaveYear(value) {
  const year = String(value || '');
  if (!/^\d{4}$/.test(year)) bad('연도를 4자리로 입력하세요.');
  return year;
}

function validEntitlementDays(value) {
  if (value === '' || value === null || value === undefined) bad('지급 연차 일수를 입력하세요.');
  const days = Number(value);
  if (!Number.isFinite(days) || days < 0 || days > 365 ||
      Math.abs(days * 100 - Math.round(days * 100)) > 1e-8)
    bad('지급 연차는 0~365일 사이, 소수 둘째 자리까지 입력하세요.');
  return days;
}

function saveLeaveEntitlement(actor, userId, year, days) {
  db.prepare(`INSERT INTO leave_entitlements (user_id,year,days,confirmed_by,confirmed_at)
    VALUES (?,?,?,?,datetime('now','localtime'))
    ON CONFLICT(user_id,year) DO UPDATE SET days=excluded.days,
      confirmed_by=excluded.confirmed_by, confirmed_at=excluded.confirmed_at`)
    .run(userId, year, days, actor.id);
  L.audit(actor, 'leave.entitlement', 'user', userId, `${year}년 지급 연차 ${days}일 확인`);
}

function getLeaveEntitlement(user, id, yearInput) {
  const year = validLeaveYear(yearInput);
  if (!canViewAll(user) && user.id !== id) denied();
  if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(id))
    throw new HttpError(404, '직원을 찾을 수 없습니다.');
  return { year, ...L.leaveSummary(id, year) };
}

function setLeaveEntitlement(user, id, yearInput, input) {
  if (!isManagerUp(user)) denied();
  const target = db.prepare('SELECT role,name FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  requireManagedRole(target.role);
  if (!isOwner(user) && target.role !== 'staff') denied();
  const year = validLeaveYear(yearInput);
  const days = validEntitlementDays(input && input.days);
  db.exec('BEGIN IMMEDIATE');
  try {
    const summary = L.leaveSummary(id, year);
    if (days < summary.used) bad(`이미 승인된 연차 ${summary.used}일보다 적게 설정할 수 없습니다.`);
    saveLeaveEntitlement(user, id, year, days);
    db.exec('COMMIT');
    return getLeaveEntitlement(user, id, year);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function registerSignup(input) {
  const b = input && typeof input === 'object' ? input : {};
  const username = String(b.username || '').trim();
  const name = String(b.name || '').trim();
  const password = String(b.password || '');
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) bad('아이디는 영문·숫자·밑줄 3~20자로 입력하세요.');
  if (name.length < 2 || name.length > 50 || /[\x00-\x1f\x7f]/.test(name))
    bad('이름은 2~50자로 입력하세요.');
  if (password.length < 8 || password.length > 128) bad('비밀번호는 8~128자로 입력하세요.');
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username) ||
      db.prepare('SELECT 1 FROM signup_requests WHERE username=?').get(username))
    bad('이미 사용 중이거나 승인 대기 중인 아이디입니다.');
  if (db.prepare('SELECT COUNT(*) AS count FROM signup_requests').get().count >= 100)
    throw new HttpError(429, '가입 신청이 많습니다. 대표원장 또는 실장에게 문의해 주세요.');
  const { salt, hash } = hashPassword(password);
  db.prepare('INSERT INTO signup_requests (username,name,pw_salt,pw_hash) VALUES (?,?,?,?)')
    .run(username, name, salt, hash);
  L.audit(null, 'staff.signup', 'signup_request', username, `${name} 가입 신청`);
  return { ok: true };
}

function listSignupRequests(user) {
  if (!isManagerUp(user)) denied();
  return db.prepare('SELECT id,username,name,created_at FROM signup_requests ORDER BY created_at,id').all();
}

function approveSignup(user, id, input) {
  if (!isManagerUp(user)) denied();
  const b = input && typeof input === 'object' ? input : {};
  const hireDate = validHireDate(b.hire_date);
  const position = validPosition(b.position);
  const entitlementDays = validEntitlementDays(b.annual_total);
  const role = String(b.role ?? 'staff');
  if (!['staff', 'manager'].includes(role)) bad('승인 권한은 직원 또는 실장만 선택하세요.');
  if (role === 'manager' && !isOwner(user)) denied();
  db.exec('BEGIN IMMEDIATE');
  try {
    const request = db.prepare('SELECT * FROM signup_requests WHERE id=?').get(id);
    if (!request) throw new HttpError(404, '가입 신청을 찾을 수 없습니다.');
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(request.username))
      bad('이미 사용 중인 아이디입니다.');
    const result = db.prepare(`INSERT INTO users
      (username,name,role,position,hire_date,status,work_start,work_end,work_days,annual_total,pw_salt,pw_hash)
      VALUES (?,?,?,? ,?,'active',?,?,?,?,?,?)`).run(
      request.username, request.name, role, position, hireDate,
      L.get('work_start'), L.get('work_end'), L.get('work_days'), entitlementDays,
      request.pw_salt, request.pw_hash);
    const userId = Number(result.lastInsertRowid);
    issueBadge(userId);
    saveLeaveEntitlement(user, userId, L.today().slice(0, 4), entitlementDays);
    db.prepare('DELETE FROM signup_requests WHERE id=?').run(id);
    L.audit(user, 'staff.signup-approve', 'user', userId, `${request.name} ${role} 가입 승인`);
    db.exec('COMMIT');
    return { id: userId };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function rejectSignup(user, id) {
  if (!isManagerUp(user)) denied();
  db.exec('BEGIN IMMEDIATE');
  try {
    const request = db.prepare('SELECT username,name FROM signup_requests WHERE id=?').get(id);
    if (!request) throw new HttpError(404, '가입 신청을 찾을 수 없습니다.');
    db.prepare('DELETE FROM signup_requests WHERE id=?').run(id);
    L.audit(user, 'staff.signup-reject', 'signup_request', id, `${request.name} 가입 거절`);
    db.exec('COMMIT');
    return { ok: true };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/* ---------------------------- QR 배지 · 스캐너 ---------------------------- */

function issueBadge(userId) {
  // 인쇄된 이전 QR 값과 동적 QR 서명 키는 독립적으로 생성한다.
  const token = `DBA1.${crypto.randomBytes(32).toString('base64url')}`;
  const qrSecret = crypto.randomBytes(32).toString('base64url');
  const issuedAt = new Date().toISOString();
  db.prepare(`INSERT INTO attendance_badges (user_id,token,qr_secret,issued_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET token=excluded.token,
      qr_secret=excluded.qr_secret, issued_at=excluded.issued_at`)
    .run(userId, token, qrSecret, issuedAt);
  return { qr_secret: qrSecret, issued_at: issuedAt };
}

function badgeTarget(user, id) {
  const target = db.prepare('SELECT id,name,role,status FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  if (!isManagerUp(user) && user.id !== id) denied();
  requireManagedRole(target.role);
  return target;
}

async function getBadge(user, id) {
  const target = badgeTarget(user, id);
  if (user.id !== id || target.status !== 'active') denied();
  let badge = db.prepare('SELECT qr_secret,issued_at FROM attendance_badges WHERE user_id=?').get(id);
  if (!badge) {
    badge = issueBadge(id);
    L.audit(user, 'badge.issue', 'user', id, `${target.name} 출퇴근 QR 발급`);
  }
  const expires = Math.ceil((Date.now() + 30_000) / 1000);
  const message = `${id}.${expires}`;
  const signature = crypto.createHmac('sha256', badge.qr_secret).update(message).digest('base64url');
  return {
    svg: await QRCode.toString(`DBA2.${message}.${signature}`, { type: 'svg', width: 256, margin: 2 }),
    expires_at: new Date(expires * 1000).toISOString(),
  };
}

async function rotateBadge(user, id) {
  const target = badgeTarget(user, id);
  issueBadge(id);
  L.audit(user, 'badge.rotate', 'user', id, `${target.name} 출퇴근 QR 재발급`);
  return { ok: true };
}

const scannerHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const localStamp = L.koreanStamp;

function attendanceContext(user, now = new Date()) {
  const stamp = localStamp(now);
  const previousDate = L.shiftDate(stamp.date, -1);
  const previousSchedule = L.effectiveSchedule(user, previousDate);
  if (previousSchedule.workday && previousSchedule.overnight) {
    const previous = db.prepare('SELECT actual_in,actual_out FROM attendance WHERE user_id=? AND work_date=?')
      .get(user.id, previousDate);
    const minute = L.toMinutes(stamp.time);
    const endMinute = L.toMinutes(previousSchedule.end);
    const openShift = previous && previous.actual_in && !previous.actual_out;
    const cutoff = openShift ? Math.min(endMinute + 240, 12 * 60) : endMinute;
    if (minute <= cutoff && (!previous || openShift))
      return { date: previousDate, time: stamp.time, schedule: previousSchedule, afterMidnight: true };
  }
  return { date: stamp.date, time: stamp.time,
    schedule: L.effectiveSchedule(user, stamp.date), afterMidnight: false };
}

function createScannerSession(user) {
  if (!isManagerUp(user)) denied();
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();
  db.prepare(`INSERT INTO scanner_sessions (token_hash,created_by,created_at,expires_at)
              VALUES (?,?,?,?)`).run(scannerHash(token), user.id, now.toISOString(), expiresAt);
  L.audit(user, 'scanner.connect', 'scanner', '', '출퇴근 스캐너 연결');
  return { token, expires_at: expiresAt };
}

function requireScanner(token) {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new HttpError(401, '스캐너 인증이 필요합니다.');
  const session = db.prepare(`SELECT s.* FROM scanner_sessions s
    JOIN users u ON u.id=s.created_by
    WHERE s.token_hash=? AND u.status='active' AND u.role IN ('owner','manager')`)
    .get(scannerHash(token));
  if (!session || session.revoked_at || Date.parse(session.expires_at) <= Date.now())
    throw new HttpError(401, '스캐너 연결이 만료되었습니다.');
  return session;
}

function logoutScanner(token) {
  requireScanner(token);
  db.prepare('UPDATE scanner_sessions SET revoked_at=? WHERE token_hash=?')
    .run(new Date().toISOString(), scannerHash(token));
  L.audit(null, 'scanner.disconnect', 'scanner', '', '출퇴근 스캐너 연결 해제');
  return { ok: true };
}

function revokeAllScannerSessions(user) {
  if (!isManagerUp(user)) denied();
  const now = new Date().toISOString();
  const result = db.prepare(`UPDATE scanner_sessions SET revoked_at=?
    WHERE revoked_at IS NULL AND expires_at>?`).run(now, now);
  L.audit(user, 'scanner.revoke-all', 'scanner', '', `${result.changes}개 스캐너 연결 해제`);
  return { ok: true, revoked: Number(result.changes) };
}

function scanAttendance(token, body, now = new Date()) {
  requireScanner(token);
  const code = String(body.code || '').trim();
  const match = /^DBA2\.([1-9]\d{0,14})\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(code);
  if (!match) bad('로그인 화면에서 새 출퇴근 QR을 열어 주세요.');
  const targetId = Number(match[1]);
  if (!Number.isSafeInteger(targetId)) bad('올바르지 않은 출퇴근 QR입니다.');
  const target = db.prepare(`SELECT u.*,b.qr_secret AS badge_secret FROM attendance_badges b
    JOIN users u ON u.id=b.user_id WHERE b.user_id=?`).get(targetId);
  if (!target || target.status !== 'active' || !['manager','staff'].includes(target.role))
    bad('사용할 수 없는 직원 QR입니다.');

  const expires = Number(match[2]) * 1000;
  const supplied = Buffer.from(match[3], 'base64url');
  const expected = crypto.createHmac('sha256', target.badge_secret)
    .update(`${targetId}.${match[2]}`).digest();
  if (!Number.isSafeInteger(expires) || expires <= now.getTime() ||
      expires > now.getTime() + 31_000 || supplied.length !== expected.length ||
      !crypto.timingSafeEqual(supplied, expected))
    bad('출퇴근 QR이 만료되었거나 올바르지 않습니다. 새 QR을 열어 주세요.');
  const { date, time, schedule, afterMidnight } = attendanceContext(target, now);
  const scannedAt = now.toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const last = db.prepare(`SELECT scanned_at FROM attendance_scans
      WHERE user_id=? ORDER BY id DESC LIMIT 1`).get(target.id);
    if (last && now.getTime() - Date.parse(last.scanned_at) < 2 * 60 * 1000)
      bad('방금 스캔했습니다. 2분 뒤 다시 시도하세요.');
    const exist = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(target.id, date);
    let action;
    if (!exist || !exist.actual_in) {
      if (exist && exist.actual_out) bad('출퇴근 기록을 확인해 주세요.');
      action = 'check-in';
      const late = schedule.workday ? L.calcLate(schedule.start, time, afterMidnight) : 0;
      let attendanceId;
      if (exist) {
        db.prepare('UPDATE attendance SET actual_in=?,actual_in_at=?,late_minutes=? WHERE id=?')
          .run(time, scannedAt, late, exist.id);
        attendanceId = exist.id;
      } else {
        attendanceId = Number(db.prepare(`INSERT INTO attendance
          (user_id,work_date,scheduled_in,actual_in,actual_in_at,late_minutes,note)
          VALUES (?,?,?,?,?,?,?)`).run(target.id, date, schedule.workday ? schedule.start : '',
          time, scannedAt, late, schedule.workday ? '' : '휴진일 출근 — 관리자 확인 필요').lastInsertRowid);
      }
      syncLateReview(attendanceId, late);
    } else if (!exist.actual_out) {
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
      const minute = L.toMinutes(time);
      const halfPm = db.prepare(`SELECT 1 FROM leave_requests WHERE user_id=?
        AND status='approved' AND type='half_pm' AND start_date<=? AND end_date>=? LIMIT 1`)
        .get(target.id,date,date);
      const lunchDay = weekday <= 5 && schedule.workday;
      const startLunch = lunchDay && !exist.lunch_start && !halfPm &&
        minute >= 13 * 60 && minute <= 15 * 60 &&
        L.toMinutes(exist.actual_in) < 13 * 60;
      const endLunch = lunchDay && exist.lunch_start && !exist.lunch_end &&
        minute >= L.toMinutes(exist.lunch_start) && minute <= 15 * 60 + 30;
      if (startLunch) {
        action = 'lunch-start';
        db.prepare('UPDATE attendance SET lunch_start=?,lunch_start_at=? WHERE id=?')
          .run(time,scannedAt,exist.id);
      } else if (endLunch) {
        action = 'lunch-end';
        db.prepare('UPDATE attendance SET lunch_end=?,lunch_end_at=? WHERE id=?')
          .run(time,scannedAt,exist.id);
      } else {
        action = 'check-out';
        db.prepare('UPDATE attendance SET actual_out=?,actual_out_at=? WHERE id=?')
          .run(time,scannedAt,exist.id);
        syncQrOvertime(target,date,schedule,scannedAt);
      }
    } else bad('오늘 출퇴근 기록이 이미 완료되었습니다.');
    db.prepare('INSERT INTO attendance_scans (user_id,action,scanned_at) VALUES (?,?,?)')
      .run(target.id, action, scannedAt);
    L.audit(null, `attendance.qr.${action}`, 'attendance', `${target.id}/${date}`,
      `${target.name} ${time} QR 스캔`);
    db.exec('COMMIT');
    return { action, name: target.name, date, time };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function updateStaff(user, id, b) {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  if (!isManagerUp(user)) denied();
  if (!isOwner(user)) {
    if (target.role !== 'staff') denied();
    if (b.role !== undefined && b.role !== 'staff') denied();
  }
  if (b.role !== undefined && !['owner', 'manager', 'staff'].includes(String(b.role)) &&
      !(target.role === 'director' && b.role === 'director'))
    bad('올바른 권한을 선택하세요.');

  if (['owner','director'].includes(target.role) &&
      ['work_start','work_end','work_days'].some((field) =>
        b[field] !== undefined && String(b[field]) !== String(target[field])))
    bad('근태 관리 대상이 아닌 계정의 근무시간은 수정할 수 없습니다.');
  if (target.role === 'director' && (b.role === undefined || b.role === 'director') &&
      ['name','position','hire_date'].some((field) =>
        b[field] !== undefined && String(b[field]) !== String(target[field])))
    bad('기존 원장 계정은 권한 변경 또는 퇴사 처리만 할 수 있습니다.');

  const fields = ['name', 'role', 'position', 'hire_date', 'status', 'work_start', 'work_end', 'work_days'];
  const updates = [];
  for (const f of fields) {
    if (b[f] === undefined) continue;
    let nv = String(b[f]);
    if (f === 'name') nv = validStaffName(nv);
    if (f === 'position') nv = validPosition(nv);
    if (f === 'hire_date') nv = validHireDate(nv);
    if (f === 'status' && !['active', 'leave', 'resigned'].includes(nv)) bad('올바른 근무 상태를 선택하세요.');
    if (f === 'work_start' || f === 'work_end') nv = validTime(nv, f === 'work_start' ? '출근시간' : '퇴근시간');
    if (f === 'work_days') nv = validWorkDays(nv);
    if (String(target[f]) !== nv) updates.push({ field: f, value: nv, before: target[f] });
  }
  if (!updates.length) return { ok: true, changes: [] };
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { field, value } of updates)
      db.prepare(`UPDATE users SET ${field}=? WHERE id=?`).run(value, id);
    const changes = updates.map(({ field, value, before }) => `${field}: ${before} → ${value}`);
    L.audit(user, 'staff.update', 'user', id, `${target.name} / ` + changes.join(', '));
    db.exec('COMMIT');
    return { ok: true, changes };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function changePassword(user, id, b) {
  const target = db.prepare('SELECT role FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  const self = user.id === Number(id);
  const managerResettingStaff = user.role === 'manager' && target.role === 'staff';
  if (!isOwner(user) && !self && !managerResettingStaff) denied();
  if (!b.password || String(b.password).length < 8) bad('비밀번호는 8자 이상이어야 합니다.');
  const { salt, hash } = hashPassword(String(b.password));
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE users SET pw_salt=?, pw_hash=?,must_change_password=? WHERE id=?')
      .run(salt, hash, self ? 0 : 1, id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
    db.prepare('UPDATE scanner_sessions SET revoked_at=? WHERE created_by=? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id);
    L.audit(user, 'staff.password', 'user', id, '비밀번호 변경 및 기존 로그인·스캔 기기 연결 해제');
    db.exec('COMMIT');
    return { ok: true };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/* ----------------------------------- 연차 ---------------------------------- */

function listLeave(user, q) {
  const w = ['1=1'], p = [];
  if (!canViewAll(user)) { w.push('r.user_id=?'); p.push(user.id); }
  else if (q.user_id) { w.push('r.user_id=?'); p.push(Number(q.user_id)); }
  if (q.status) { w.push('r.status=?'); p.push(q.status); }
  if (q.month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month)) bad('조회 월이 올바르지 않습니다.');
    w.push('r.start_date < ? AND r.end_date >= ?');
    p.push(`${L.shiftMonth(q.month, 1)}-01`, `${q.month}-01`);
  }
  return db.prepare(`SELECT r.*, u.name, u.position, u.role, d.name AS decider
    FROM leave_requests r JOIN users u ON u.id=r.user_id
    LEFT JOIN users d ON d.id=r.decided_by
    WHERE ${w.join(' AND ')} ORDER BY r.start_date DESC, r.id DESC`).all(...p);
}

function createLeave(user, b) {
  const uid = b.user_id && isManagerUp(user) ? Number(b.user_id) : user.id;
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) bad('직원 정보가 없습니다.');
  requireManagedRole(target.role);
  const type = b.type || 'annual';
  if (!['annual', 'half_am', 'half_pm', 'hourly'].includes(type)) bad('올바른 연차 구분을 선택하세요.');
  const start = validDate(b.start_date);
  const end = validDate(type === 'annual' ? (b.end_date || b.start_date) : b.start_date);
  if (end < start) bad('종료일이 시작일보다 빠릅니다.');
  if (String(start).slice(0, 4) !== String(end).slice(0, 4))
    bad('연도를 넘는 연차는 연도별로 나누어 신청하세요.');
  requireHolidayReview(start);
  const hours = type === 'hourly' ? Number(b.hours || 0) : 0;
  if (type === 'hourly' && (!Number.isFinite(hours) || hours <= 0 || hours > 24))
    bad('시간차 사용 시간은 0~24시간 사이로 입력하세요.');

  const days = L.calcLeaveDays({ type, start_date: start, end_date: end, hours }, target);
  if (days <= 0) bad('근무요일이 아닙니다. 기간을 확인하세요.');
  const sum = L.leaveSummary(uid, String(start).slice(0, 4));
  if (!sum.confirmed) bad(`${String(start).slice(0, 4)}년 지급 연차를 관리자가 먼저 확인해야 합니다.`);
  if (days > sum.remain) bad(`잔여 연차(${sum.remain}일)를 초과합니다. 신청 ${days}일`);

  const r = db.prepare(`INSERT INTO leave_requests
    (user_id,type,start_date,end_date,hours,days,reason,approval_path) VALUES (?,?,?,?,?,?,?,?)`)
    .run(uid, type, start, end, hours, days, b.reason || '', target.role === 'manager' ? 'owner_only' : 'two_stage');
  L.audit(user, 'leave.create', 'leave', r.lastInsertRowid, `${target.name} ${start}~${end} ${days}일`);
  return { id: Number(r.lastInsertRowid), days };
}

function decide(kind, user, id, b) {
  if (kind === 'overtime') return decideOvertime(user, id, b);
  if (!isManagerUp(user)) denied();
  const table = 'leave_requests';
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
    if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
    requireManagedRole(db.prepare('SELECT role FROM users WHERE id=?').get(row.user_id).role);
    if (row.status !== 'pending') bad('이미 처리된 신청입니다.');
    if (!['approved','rejected'].includes(b.status)) bad('승인 또는 반려를 선택하세요.');
    const status = b.status;
    if (user.id === row.user_id) denied();
    if (user.role === 'manager') {
      if (row.approval_path !== 'two_stage' || row.manager_confirmed_by) denied();
      if (status === 'approved') {
        db.prepare(`UPDATE leave_requests SET manager_confirmed_by=?,
          manager_confirmed_at=datetime('now','localtime') WHERE id=?`).run(user.id,id);
        L.audit(user,'leave.manager-confirm','leave',id,'');
        db.exec('COMMIT');
        return {ok:true,status:'pending',stage:'pending_owner'};
      }
    } else if (row.approval_path === 'two_stage' && !row.manager_confirmed_by && status === 'approved')
      bad('실장 확인 후 대표원장이 최종 승인할 수 있습니다.');
    if (kind === 'leave' && status === 'approved') {
      requireHolidayReview(row.start_date);
      const target = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
      const currentDays = L.calcLeaveDays(row, target);
      if (currentDays !== row.days)
        bad('신청 후 근무일정이 변경되었습니다. 신청을 취소하고 다시 등록해 주세요.');
      const summary = L.leaveSummary(row.user_id, row.start_date.slice(0, 4));
      if (!summary.confirmed) bad('해당 연도 지급 연차를 관리자가 먼저 확인해야 합니다.');
      if (row.days > summary.remain)
        bad(`잔여 연차(${summary.remain}일)를 초과합니다. 신청 ${row.days}일`);
    }
    db.prepare(`UPDATE ${table} SET status=?, decided_by=?, decided_at=datetime('now','localtime'), decide_note=?
                WHERE id=?`).run(status, user.id, b.note || '', id);
    const who = db.prepare('SELECT name FROM users WHERE id=?').get(row.user_id).name;
    L.audit(user, `${kind}.${status}`, kind, id, `${who} / ${b.note || ''}`);
    db.exec('COMMIT');
    return { ok: true, status };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function decideOvertime(user, id, body) {
  if (!['manager', 'owner'].includes(user.role)) denied();
  if (!['approved', 'rejected'].includes(body.status)) bad('승인 또는 반려를 선택하세요.');
  const note = String(body.note || '').trim();
  if (note.length > 200 || /[\x00-\x1f\x7f]/.test(note)) bad('처리 메모는 200자 이내로 입력하세요.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM overtime_requests WHERE id=?').get(id);
    if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
    requireManagedRole(db.prepare('SELECT role FROM users WHERE id=?').get(row.user_id).role);
    if (row.status !== 'pending') bad('이미 처리된 신청입니다.');
    if (row.approval_path === 'none') bad('이 기록은 확인이 필요하지 않습니다.');
    if (user.role === 'manager') {
      if (row.approval_path !== 'two_stage') denied();
      if (row.manager_confirmed_by) bad('실장 확인이 끝난 신청입니다.');
      if (body.status === 'approved')
        db.prepare(`UPDATE overtime_requests SET manager_confirmed_by=?,
          manager_confirmed_at=datetime('now','localtime'),decide_note=? WHERE id=?`)
          .run(user.id, note, id);
      else db.prepare(`UPDATE overtime_requests SET status='rejected',decided_by=?,
        decided_at=datetime('now','localtime'),decide_note=? WHERE id=?`).run(user.id, note, id);
      L.audit(user, body.status === 'approved' ? 'overtime.manager-confirm' : 'overtime.manager-reject',
        'overtime', id, note);
    } else {
      if (row.approval_path === 'two_stage' && !row.manager_confirmed_by)
        bad('실장 확인 후 대표원장이 최종 처리할 수 있습니다.');
      db.prepare(`UPDATE overtime_requests SET status=?,final_confirmed_by=?,
        final_confirmed_at=datetime('now','localtime'),decided_by=?,
        decided_at=datetime('now','localtime'),decide_note=? WHERE id=?`)
        .run(body.status, user.id, user.id, note, id);
      L.audit(user, `overtime.final-${body.status}`, 'overtime', id, note);
    }
    db.exec('COMMIT');
    return { ok: true, status: body.status === 'approved' && user.role === 'manager' ? 'manager_confirmed' : body.status };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function cancelRequest(kind, user, id) {
  const table = kind === 'leave' ? 'leave_requests' : 'overtime_requests';
  const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
  if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
  requireManagedRole(db.prepare('SELECT role FROM users WHERE id=?').get(row.user_id).role);
  if (row.user_id !== user.id && !isOwner(user)) denied();
  if (row.status !== 'pending' && !isOwner(user)) bad('승인된 신청은 대표원장만 취소할 수 있습니다.');
  db.prepare(`UPDATE ${table} SET status='canceled' WHERE id=?`).run(id);
  L.audit(user, `${kind}.cancel`, kind, id, '');
  return { ok: true };
}

/* --------------------------------- 초과근무 -------------------------------- */

function listOvertime(user, q) {
  const w = ['1=1'], p = [];
  if (!canViewAll(user)) { w.push('r.user_id=?'); p.push(user.id); }
  else if (q.user_id) { w.push('r.user_id=?'); p.push(Number(q.user_id)); }
  if (q.status) { w.push('r.status=?'); p.push(q.status); }
  if (q.month) { w.push('substr(r.work_date,1,7)=?'); p.push(q.month); }
  return db.prepare(`SELECT r.*, u.name, u.position, u.role, d.name AS decider
    FROM overtime_requests r JOIN users u ON u.id=r.user_id
    LEFT JOIN users d ON d.id=r.decided_by
    WHERE ${w.join(' AND ')} ORDER BY r.work_date DESC, r.id DESC`).all(...p);
}

function overtimeSummary(user) {
  const row = db.prepare(`SELECT COALESCE(SUM(minutes),0) AS approved_minutes
    FROM overtime_requests WHERE user_id=? AND status IN ('approved','recorded')`).get(user.id);
  return { approved_minutes: Number(row.approved_minutes) };
}

function createOvertime(user, b) {
  const uid = b.user_id && isManagerUp(user) ? Number(b.user_id) : user.id;
  const target = db.prepare('SELECT name,role FROM users WHERE id=?').get(uid);
  if (!target) bad('직원 정보가 없습니다.');
  requireManagedRole(target.role);
  const date = validDate(b.work_date);
  const startTime = validTime(b.start_time, '시작시간');
  const endTime = validTime(b.end_time, '종료시간');
  const minutes = L.diffMinutes(startTime, endTime);
  if (minutes <= 0) bad('종료 시간이 시작 시간보다 빠릅니다.');
  const reason = String(b.reason || '').trim();
  if (reason.length > 300 || /[\x00-\x1f\x7f]/.test(reason)) bad('사유는 300자 이내로 입력하세요.');
  const approvalPath = approvalPathForRole(target.role);
  const status = approvalPath === 'none' ? 'recorded' : 'pending';
  const existing = db.prepare(`SELECT id,status FROM overtime_requests
    WHERE user_id=? AND work_date=? ORDER BY id DESC LIMIT 1`).get(uid, date);
  if (existing && existing.status !== 'pending' &&
      !(isManagerUp(user) && b.confirm_correction === true))
    bad('확정된 초과근무 기록입니다. 승인 초기화에 동의한 관리자만 수정할 수 있습니다.');
  let id;
  if (existing) {
    db.prepare(`UPDATE overtime_requests SET start_time=?,end_time=?,minutes=?,reason=?,
      status=?,source='manual',approval_path=?,manager_confirmed_by=NULL,
      manager_confirmed_at=NULL,final_confirmed_by=NULL,final_confirmed_at=NULL,
      decided_by=NULL,decided_at=NULL,decide_note='' WHERE id=?`)
      .run(startTime, endTime, minutes, reason, status, approvalPath, existing.id);
    id = existing.id;
  } else {
    id = Number(db.prepare(`INSERT INTO overtime_requests
      (user_id,work_date,start_time,end_time,minutes,reason,status,source,approval_path)
      VALUES (?,?,?,?,?,?,?,'manual',?)`)
      .run(uid, date, startTime, endTime, minutes, reason, status, approvalPath).lastInsertRowid);
  }
  L.audit(user, existing ? 'overtime.correct' : 'overtime.create', 'overtime', id,
    `${target.name} ${date} ${minutes}분`);
  return { id, minutes, status };
}

/* ------------------------------ 지각 · 출퇴근 ------------------------------ */

function listSchedule(user, q) {
  const month = String(q.month || L.thisMonth());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) bad('조회 월이 올바르지 않습니다.');
  const holidays = db.prepare(`SELECT h.work_date,h.name,h.closed,h.note,h.source,h.source_url,h.fetched_at,
    u.name AS editor,h.updated_at
    FROM clinic_holidays h LEFT JOIN users u ON u.id=h.updated_by
    WHERE substr(h.work_date,1,7)=? ORDER BY h.work_date`).all(month);
  const overrides = canViewAll(user)
    ? db.prepare(`SELECT o.*,u.name,e.name AS editor FROM work_overrides o
      JOIN users u ON u.id=o.user_id LEFT JOIN users e ON e.id=o.updated_by
      WHERE substr(o.work_date,1,7)=? ORDER BY o.work_date,u.name`).all(month)
    : db.prepare(`SELECT o.*,u.name,e.name AS editor FROM work_overrides o
      JOIN users u ON u.id=o.user_id LEFT JOIN users e ON e.id=o.updated_by
      WHERE substr(o.work_date,1,7)=? AND o.user_id=? ORDER BY o.work_date`).all(month, user.id);
  return { month, holidays, overrides, holiday_year: getHolidayYear(user, month.slice(0, 4)) };
}

function getHolidayYear(_user, yearInput) {
  const year = validLeaveYear(yearInput);
  return db.prepare(`SELECT year,source_url,fetched_at,import_count,provisional,reviewed_by,reviewed_at
    FROM holiday_years WHERE year=?`).get(year) ||
    { year, source_url: null, fetched_at: null, import_count: 0,
      provisional: false, reviewed_by: null, reviewed_at: null };
}

function requireHolidayReview(date) {
  const year = date.slice(0, 4);
  if (!getHolidayYear(null, year).reviewed_at)
    bad(`${year}년 공휴일을 대표원장 또는 실장이 먼저 확인해야 합니다.`);
}

function parseKasiHolidays(html, year) {
  if (!html.includes(`${year}년 달력자료`)) bad('공휴일 자료 연도가 일치하지 않습니다.');
  const head = /<h2[^>]*>\s*국경일과 공휴일\s*<\/h2>/i.exec(html);
  if (!head) bad('공휴일 표를 찾을 수 없습니다.');
  const table = /<table\b[^>]*>[\s\S]*?<\/table>/i.exec(html.slice(head.index + head[0].length))?.[0];
  if (!table) bad('공휴일 표 형식이 바뀌었습니다.');
  const items = new Map();
  for (const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map((match) => match[1].replace(/<br\s*\/?\s*>/gi, ' ').replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim());
    if (cells.length !== 4) continue;
    for (let i = 0; i < 4; i += 2) {
      const name = cells[i].replace(/\*/g, '').trim();
      if (!name) continue;
      const matches = [...cells[i + 1].matchAll(/(\d{1,2})월\s*(\d{1,2})일/g)];
      if (matches.length < 1 || matches.length > 2) bad('공휴일 날짜 형식이 바뀌었습니다.');
      const toDate = (m) => validDate(`${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`);
      const dates = matches.length === 2 ? L.eachDate(toDate(matches[0]), toDate(matches[1]))
        : [toDate(matches[0])];
      if (dates.length > 7) bad('공휴일 기간이 예상 범위를 벗어났습니다.');
      for (const date of dates) items.set(date, items.has(date) ? `${items.get(date)}, ${name}` : name);
    }
  }
  if (items.size < 10 || items.size > 40) bad('공휴일 수가 예상 범위를 벗어났습니다.');
  return { items: [...items].map(([work_date, name]) => ({ work_date, name })),
    provisional: html.includes('공식 발표 자료가 아닙니다') };
}

async function importHolidayYear(user, yearInput) {
  if (!isManagerUp(user)) denied();
  const year = validLeaveYear(yearInput);
  const prior = getHolidayYear(user, year);
  if (prior.reviewed_by) bad('이미 확인한 연도입니다. 확인된 공휴일은 개별 수정해 주세요.');
  const sourceUrl = `https://astro.kasi.re.kr/kor/life/post/calendarData?search_year=${year}`;
  let response;
  try { response = await fetch(sourceUrl, { signal: AbortSignal.timeout(10000) }); }
  catch { throw new HttpError(502, '한국천문연구원 공휴일 자료를 가져오지 못했습니다.'); }
  if (!response.ok) throw new HttpError(502, '한국천문연구원 공휴일 자료를 가져오지 못했습니다.');
  const html = await response.text();
  if (html.length > 3_000_000) bad('공휴일 자료가 예상보다 큽니다.');
  const parsed = parseKasiHolidays(html, year);
  const fetchedAt = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("DELETE FROM clinic_holidays WHERE substr(work_date,1,4)=? AND source='kasi'").run(year);
    const insert = db.prepare(`INSERT OR IGNORE INTO clinic_holidays
      (work_date,name,closed,note,source,source_url,fetched_at,updated_by)
      VALUES (?,?,1,'','kasi',?,?,?)`);
    for (const row of parsed.items) insert.run(row.work_date, row.name, sourceUrl, fetchedAt, user.id);
    db.prepare(`INSERT INTO holiday_years
      (year,source_url,fetched_at,import_count,provisional,reviewed_by,reviewed_at)
      VALUES (?,?,?,?,?,NULL,NULL) ON CONFLICT(year) DO UPDATE SET
      source_url=excluded.source_url,fetched_at=excluded.fetched_at,
      import_count=excluded.import_count,provisional=excluded.provisional,
      reviewed_at=NULL`).run(year, sourceUrl, fetchedAt, parsed.items.length, parsed.provisional ? 1 : 0);
    L.audit(user, 'holiday.import', 'holiday_year', year, `${parsed.items.length}일 가져옴`);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { year, imported: parsed.items.length, provisional: parsed.provisional,
    reviewed: false, source_url: sourceUrl };
}

function confirmHolidayYear(user, yearInput) {
  if (!isManagerUp(user)) denied();
  const year = validLeaveYear(yearInput);
  const count = db.prepare('SELECT COUNT(*) AS n FROM clinic_holidays WHERE substr(work_date,1,4)=?').get(year).n;
  if (!count) bad('확인할 공휴일이 없습니다. 먼저 가져오거나 직접 등록하세요.');
  db.prepare(`INSERT INTO holiday_years (year,reviewed_by,reviewed_at)
    VALUES (?,?,?) ON CONFLICT(year) DO UPDATE SET
    reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at`)
    .run(year, user.id, new Date().toISOString());
  L.audit(user, 'holiday.confirm', 'holiday_year', year, `${count}일 확인`);
  return { year, reviewed: true, provisional: Boolean(getHolidayYear(user, year).provisional) };
}

function clinicHours() {
  return db.prepare(`SELECT weekday,is_open,open_time,close_time,lunch_start,lunch_end
    FROM clinic_weekly_hours ORDER BY weekday`).all();
}

function getWeeklySchedule(user, id) {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  if (!canViewAll(user) && user.id !== id) denied();
  const saved = db.prepare(`SELECT weekday,is_workday,work_start,work_end
    FROM staff_weekly_schedules WHERE user_id=? ORDER BY weekday`).all(id);
  return { configured: saved.length === 7,
    rows: Array.from({ length: 7 }, (_, index) => {
      const weekday = index + 1;
      const stored = saved.find((r) => r.weekday === weekday);
      if (stored) return stored;
      const standard = L.clinicSchedule(weekday);
      return { weekday, is_workday: standard.workday ? 1 : 0,
        work_start: standard.start, work_end: standard.end };
    }) };
}

function setWeeklySchedule(user, id, body) {
  if (!isManagerUp(user)) denied();
  const target = db.prepare('SELECT id,name,role FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  requireManagedRole(target.role);
  if (!isOwner(user) && target.role !== 'staff') denied();
  if (!Array.isArray(body.rows) || body.rows.length !== 7) bad('월요일부터 일요일까지 7일 근무표를 입력하세요.');
  const rows = body.rows.map((row) => {
    const weekday = Number(row.weekday);
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) bad('요일은 1~7로 입력하세요.');
    if (![true, false, 0, 1, '0', '1'].includes(row.is_workday)) bad('근무 여부를 선택하세요.');
    const workday = row.is_workday === true || row.is_workday === 1 || row.is_workday === '1';
    const start = workday ? validTime(row.work_start, '출근시간') : null;
    const end = workday ? validTime(row.work_end, '퇴근시간') : null;
    if (workday && start === end) bad('출근·퇴근 시간이 같을 수 없습니다.');
    return { weekday, workday, start, end };
  });
  if (new Set(rows.map((r) => r.weekday)).size !== 7) bad('요일을 중복 없이 입력하세요.');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM staff_weekly_schedules WHERE user_id=?').run(id);
    const insert = db.prepare(`INSERT INTO staff_weekly_schedules
      (user_id,weekday,is_workday,work_start,work_end,updated_by) VALUES (?,?,?,?,?,?)`);
    for (const row of rows) insert.run(id, row.weekday, row.workday ? 1 : 0, row.start, row.end, user.id);
    L.audit(user, 'schedule.weekly', 'user', id,
      `${target.name} ${rows.filter((r) => r.workday).map((r) => `${r.weekday}:${r.start}~${r.end}`).join(',') || '전체 휴무'}`);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return getWeeklySchedule(user, id);
}

function copyWeeklySchedule(user, body) {
  if (!isManagerUp(user)) denied();
  const sourceId = Number(body?.source_user_id);
  const rawTargets = body?.target_user_ids;
  if (!Number.isSafeInteger(sourceId) || sourceId < 1 ||
      !Array.isArray(rawTargets) || rawTargets.length < 1 || rawTargets.length > 50)
    bad('원본 직원과 대상 직원 1~50명을 선택하세요.');
  const targetIds = rawTargets.map(Number);
  if (targetIds.some((id) => !Number.isSafeInteger(id) || id < 1) ||
      new Set(targetIds).size !== targetIds.length || targetIds.includes(sourceId))
    bad('복사 대상 직원이 중복되었거나 원본 직원과 같습니다.');

  db.exec('BEGIN IMMEDIATE');
  try {
    const source = db.prepare('SELECT id,name,role,status FROM users WHERE id=?').get(sourceId);
    if (!source) throw new HttpError(404, '원본 직원을 찾을 수 없습니다.');
    requireManagedRole(source.role);
    if (source.status !== 'active') bad('재직 중인 직원의 근무표만 복사할 수 있습니다.');
    const rows = db.prepare(`SELECT weekday,is_workday,work_start,work_end
      FROM staff_weekly_schedules WHERE user_id=? ORDER BY weekday`).all(sourceId);
    if (rows.length !== 7 || rows.some((row, index) => row.weekday !== index + 1))
      bad('원본 직원의 요일 근무표를 먼저 설정하세요.');
    for (const row of rows) {
      if (![0, 1].includes(row.is_workday)) bad('원본 직원의 근무표를 확인하세요.');
      if (row.is_workday) {
        const start = validTime(row.work_start, '원본 출근시간');
        const end = validTime(row.work_end, '원본 퇴근시간');
        const minutes = (Number(end.slice(0, 2)) * 60 + Number(end.slice(3)) -
          Number(start.slice(0, 2)) * 60 - Number(start.slice(3)) + 1440) % 1440;
        if (!minutes || minutes > 16 * 60) bad('원본 직원의 근무시간을 확인하세요.');
      }
    }

    const changed = [];
    for (const id of targetIds) {
      const target = db.prepare('SELECT id,name,role,status FROM users WHERE id=?').get(id);
      if (!target) throw new HttpError(404, '대상 직원을 찾을 수 없습니다.');
      requireManagedRole(target.role);
      if (!isOwner(user) && target.role !== 'staff') denied();
      if (target.status !== 'active') bad(`${target.name}님은 재직 중이 아닙니다.`);
      const existing = db.prepare(`SELECT weekday,is_workday,work_start,work_end
        FROM staff_weekly_schedules WHERE user_id=? ORDER BY weekday`).all(id);
      const unchanged = existing.length === 7 && rows.every((row, index) => {
        const old = existing[index];
        return old.weekday === row.weekday && old.is_workday === row.is_workday &&
          (old.work_start || '') === (row.work_start || '') &&
          (old.work_end || '') === (row.work_end || '');
      });
      if (unchanged) continue;
      const leave = db.prepare(`SELECT id FROM leave_requests WHERE user_id=?
        AND (status='pending' OR (status='approved' AND end_date>=?)) LIMIT 1`)
        .get(id, L.today());
      if (leave) bad(`${target.name}님에게 신청 또는 승인된 연차가 있습니다. 먼저 확인해 주세요.`);
      changed.push(id);
    }
    const remove = db.prepare('DELETE FROM staff_weekly_schedules WHERE user_id=?');
    const insert = db.prepare(`INSERT INTO staff_weekly_schedules
      (user_id,weekday,is_workday,work_start,work_end,updated_by) VALUES (?,?,?,?,?,?)`);
    for (const id of changed) {
      remove.run(id);
      for (const row of rows)
        insert.run(id, row.weekday, row.is_workday, row.work_start, row.work_end, user.id);
      L.audit(user, 'schedule.weekly-copy', 'user', id, `${source.name} 직원의 요일 근무표 복사`);
    }
    db.exec('COMMIT');
    return { updated: changed.length, unchanged: targetIds.length - changed.length };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function saveHoliday(user, body) {
  if (!isManagerUp(user)) denied();
  const date = validDate(body.work_date);
  const name = String(body.name || '').trim();
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) bad('휴무일 이름은 1~80자로 입력하세요.');
  const note = String(body.note || '').trim();
  if (note.length > 200 || /[\x00-\x1f\x7f]/.test(note)) bad('메모는 200자 이내로 입력하세요.');
  db.prepare(`INSERT INTO clinic_holidays (work_date,name,closed,note,updated_by)
    VALUES (?,?,1,?,?) ON CONFLICT(work_date) DO UPDATE SET name=excluded.name,
    closed=1,note=excluded.note,source='manual',source_url=NULL,fetched_at=NULL,
    updated_by=excluded.updated_by,
    updated_at=datetime('now','localtime')`).run(date, name, note, user.id);
  db.prepare('UPDATE holiday_years SET reviewed_at=NULL WHERE year=?').run(date.slice(0, 4));
  L.audit(user, 'holiday.save', 'clinic_holiday', date, name);
  return { ok: true };
}

function deleteHoliday(user, dateInput) {
  if (!isManagerUp(user)) denied();
  const date = validDate(dateInput);
  const result = db.prepare('DELETE FROM clinic_holidays WHERE work_date=?').run(date);
  if (!result.changes) throw new HttpError(404, '휴무일을 찾을 수 없습니다.');
  db.prepare('UPDATE holiday_years SET reviewed_at=NULL WHERE year=?').run(date.slice(0, 4));
  L.audit(user, 'holiday.delete', 'clinic_holiday', date, '');
  return { ok: true };
}

function saveScheduleOverride(user, body) {
  if (!isManagerUp(user)) denied();
  const userId = Number(body.user_id);
  const target = db.prepare('SELECT id,name,role FROM users WHERE id=?').get(userId);
  if (!target) bad('직원을 선택하세요.');
  requireManagedRole(target.role);
  if (!isOwner(user) && target.role !== 'staff') denied();
  const date = validDate(body.work_date);
  const isWorkday = body.is_workday === true || body.is_workday === 1 || body.is_workday === '1';
  if (![true, false, 0, 1, '0', '1'].includes(body.is_workday)) bad('근무 여부를 선택하세요.');
  const start = isWorkday ? validTime(body.work_start, '출근시간') : null;
  const end = isWorkday ? validTime(body.work_end, '퇴근시간') : null;
  if (isWorkday && start === end) bad('출근·퇴근 시간이 같을 수 없습니다.');
  const note = String(body.note || '').trim();
  if (note.length > 200 || /[\x00-\x1f\x7f]/.test(note)) bad('메모는 200자 이내로 입력하세요.');
  db.prepare(`INSERT INTO work_overrides
    (user_id,work_date,is_workday,work_start,work_end,note,updated_by)
    VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id,work_date) DO UPDATE SET
      is_workday=excluded.is_workday,work_start=excluded.work_start,work_end=excluded.work_end,
      note=excluded.note,updated_by=excluded.updated_by,updated_at=datetime('now','localtime')`)
    .run(userId, date, isWorkday ? 1 : 0, start, end, note, user.id);
  L.audit(user, 'schedule.save', 'user', userId,
    `${target.name} ${date} ${isWorkday ? `${start}~${end}` : '휴무'} ${note}`);
  return { ok: true };
}

function deleteScheduleOverride(user, id) {
  if (!isManagerUp(user)) denied();
  const row = db.prepare(`SELECT o.*,u.role,u.name FROM work_overrides o
    JOIN users u ON u.id=o.user_id WHERE o.id=?`).get(id);
  if (!row) throw new HttpError(404, '근무 예외를 찾을 수 없습니다.');
  requireManagedRole(row.role);
  if (!isOwner(user) && row.role !== 'staff') denied();
  db.prepare('DELETE FROM work_overrides WHERE id=?').run(id);
  L.audit(user, 'schedule.delete', 'user', row.user_id, `${row.name} ${row.work_date}`);
  return { ok: true };
}

function syncLateReview(attendanceId, lateMinutes) {
  if (lateMinutes > 0) {
    const target = db.prepare(`SELECT u.role FROM attendance a JOIN users u ON u.id=a.user_id
      WHERE a.id=?`).get(attendanceId);
    const approvalPath = approvalPathForRole(target.role);
    const status = approvalPath === 'none' ? 'recorded' : 'pending';
    db.prepare(`INSERT INTO late_reviews (attendance_id,status,approval_path) VALUES (?,?,?)
      ON CONFLICT(attendance_id) DO UPDATE SET status=excluded.status,
      approval_path=excluded.approval_path,
      manager_confirmed_by=NULL,manager_confirmed_at=NULL,
      final_confirmed_by=NULL,final_confirmed_at=NULL,note=''`)
      .run(attendanceId, status, approvalPath);
  } else db.prepare('DELETE FROM late_reviews WHERE attendance_id=?').run(attendanceId);
}

function approvalPathForRole(role) {
  return role === 'owner' ? 'none' : role === 'manager' ? 'owner_only' : 'two_stage';
}

function syncQrOvertime(target, date, schedule, actualOutAt) {
  const attendance = db.prepare(`SELECT * FROM attendance WHERE user_id=? AND work_date=?`)
    .get(target.id,date);
  const plannedEnd = attendance?.night_duty && [1,4].includes(
    new Date(`${date}T00:00:00Z`).getUTCDay() || 7) ? '21:00' : schedule.end;
  const scheduledEndDate = schedule.overnight ? L.shiftDate(date, 1) : date;
  const scheduledEnd = schedule.workday && plannedEnd
    ? Date.parse(`${scheduledEndDate}T${plannedEnd}:00+09:00`) : null;
  const afterMinutes = scheduledEnd && actualOutAt
    ? Math.min(1440,Math.max(0,Math.floor((Date.parse(actualOutAt)-scheduledEnd)/60000))) : 0;
  let lunchMinutes = 0;
  if (schedule.workday && attendance?.lunch_start && attendance?.lunch_end) {
    const actualIn = Date.parse(attendance.actual_in_at ||
      `${date}T${attendance.actual_in}:00+09:00`);
    const lunchStart = Date.parse(attendance.lunch_start_at ||
      `${date}T${attendance.lunch_start}:00+09:00`);
    const lower = Math.max(actualIn,Date.parse(`${date}T13:10:00+09:00`));
    const upper = Math.min(lunchStart,Date.parse(`${date}T14:30:00+09:00`));
    lunchMinutes = Number.isFinite(lower) && Number.isFinite(upper)
      ? Math.max(0,Math.floor((upper-lower)/60000)) : 0;
  }
  const minutes = lunchMinutes + afterMinutes;
  const existing = db.prepare(`SELECT id,source,minutes,lunch_minutes,after_hours_minutes FROM overtime_requests
    WHERE user_id=? AND work_date=? ORDER BY id DESC LIMIT 1`).get(target.id, date);
  if (existing && existing.source === 'manual') return;
  if (minutes <= 0) {
    if (existing && existing.source === 'qr')
      db.prepare('DELETE FROM overtime_requests WHERE id=?').run(existing.id);
    return;
  }
  if (existing && existing.minutes === minutes && existing.lunch_minutes === lunchMinutes &&
      existing.after_hours_minutes === afterMinutes) return;
  const approvalPath = approvalPathForRole(target.role);
  const status = approvalPath === 'none' ? 'recorded' : 'pending';
  const startTime = lunchMinutes ? '13:10' : plannedEnd;
  const endTime = afterMinutes ? localStamp(new Date(actualOutAt)).time : attendance.lunch_start;
  const reason = `QR 점심 근무 ${lunchMinutes}분 · 퇴근 후 ${afterMinutes}분`;
  if (existing) {
    db.prepare(`UPDATE overtime_requests SET start_time=?,end_time=?,minutes=?,
      lunch_minutes=?,after_hours_minutes=?,reason=?,status=?,approval_path=?,
      manager_confirmed_by=NULL,manager_confirmed_at=NULL,
      final_confirmed_by=NULL,final_confirmed_at=NULL,
      decided_by=NULL,decided_at=NULL,decide_note='' WHERE id=?`)
      .run(startTime,endTime,minutes,lunchMinutes,afterMinutes,reason,status,approvalPath,existing.id);
  } else {
    db.prepare(`INSERT INTO overtime_requests
      (user_id,work_date,start_time,end_time,minutes,lunch_minutes,after_hours_minutes,
        reason,status,source,approval_path)
      VALUES (?,?,?,?,?,?,?,?,?,'qr',?)`)
      .run(target.id,date,startTime,endTime,minutes,lunchMinutes,afterMinutes,
        reason,status,approvalPath);
  }
  L.audit(null, 'overtime.qr', 'user', target.id, `${target.name} ${date} ${minutes}분`);
}

function listLateReviews(user, q) {
  const month = String(q.month || L.thisMonth());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) bad('조회 월이 올바르지 않습니다.');
  const own = canViewAll(user) ? '' : ' AND a.user_id=?';
  const params = canViewAll(user) ? [month] : [month, user.id];
  return db.prepare(`SELECT r.*,a.user_id,a.work_date,a.scheduled_in,a.actual_in,
    a.late_minutes,a.late_reason,a.excused,a.note AS attendance_note,
    u.name,u.role,m.name AS manager_name,f.name AS final_name
    FROM late_reviews r JOIN attendance a ON a.id=r.attendance_id
    JOIN users u ON u.id=a.user_id
    LEFT JOIN users m ON m.id=r.manager_confirmed_by
    LEFT JOIN users f ON f.id=r.final_confirmed_by
    WHERE substr(a.work_date,1,7)=?${own}
    ORDER BY a.work_date DESC,u.name`).all(...params);
}

function decideLateReview(user, attendanceId, body) {
  if (!['manager', 'owner'].includes(user.role)) denied();
  if (!['approved', 'rejected'].includes(body.status)) bad('확정 또는 반려를 선택하세요.');
  if (user.role === 'manager' && body.status !== 'approved')
    bad('실장은 지각 기록을 먼저 확인합니다. 예외 처리는 대표원장이 최종 결정합니다.');
  const note = String(body.note || '').trim();
  if (note.length > 200 || /[\x00-\x1f\x7f]/.test(note)) bad('처리 메모는 200자 이내로 입력하세요.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM late_reviews WHERE attendance_id=?').get(attendanceId);
    if (!row) throw new HttpError(404, '지각 기록을 찾을 수 없습니다.');
    requireManagedRole(db.prepare(`SELECT u.role FROM attendance a JOIN users u ON u.id=a.user_id
      WHERE a.id=?`).get(attendanceId).role);
    if (row.status !== 'pending') bad('이미 처리된 지각 기록입니다.');
    if (row.approval_path === 'none') bad('이 기록은 확인이 필요하지 않습니다.');
    if (user.role === 'manager') {
      if (row.approval_path !== 'two_stage') denied();
      if (row.manager_confirmed_by) bad('실장 확인이 끝난 기록입니다.');
      db.prepare(`UPDATE late_reviews SET manager_confirmed_by=?,
        manager_confirmed_at=datetime('now','localtime'),note=? WHERE attendance_id=?`)
        .run(user.id, note, attendanceId);
      L.audit(user, 'late.manager-confirm', 'attendance', attendanceId, note);
    } else {
      if (row.approval_path === 'two_stage' && !row.manager_confirmed_by)
        bad('실장 확인 후 대표원장이 최종 처리할 수 있습니다.');
      db.prepare(`UPDATE late_reviews SET status=?,final_confirmed_by=?,
        final_confirmed_at=datetime('now','localtime'),note=? WHERE attendance_id=?`)
        .run(body.status, user.id, note, attendanceId);
      db.prepare('UPDATE attendance SET excused=? WHERE id=?')
        .run(body.status === 'rejected' ? 1 : 0, attendanceId);
      L.audit(user, `late.final-${body.status}`, 'attendance', attendanceId, note);
    }
    db.exec('COMMIT');
    return { ok: true, status: body.status === 'approved' && user.role === 'manager' ? 'manager_confirmed' : body.status };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function listAttendance(user, q) {
  const month = q.month || L.thisMonth();
  const w = ['substr(a.work_date,1,7)=?'], p = [month];
  if (!canViewAll(user)) { w.push('a.user_id=?'); p.push(user.id); }
  else if (q.user_id) { w.push('a.user_id=?'); p.push(Number(q.user_id)); }
  return db.prepare(`SELECT a.*, u.name, u.position, e.name AS editor
    FROM attendance a JOIN users u ON u.id=a.user_id
    LEFT JOIN users e ON e.id=a.updated_by
    WHERE ${w.join(' AND ')} ORDER BY a.work_date DESC, u.name`).all(...p);
}

function setNightDuty(user, body) {
  if (!isManagerUp(user)) denied();
  const date = validDate(body.work_date);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  if (weekday !== 1 && weekday !== 4) bad('야간진료 담당은 월요일과 목요일만 지정할 수 있습니다.');
  const input = body.user_ids;
  if (!Array.isArray(input) || input.length > 50) bad('야간진료 담당 직원 목록을 확인하세요.');
  const ids = input.map(Number);
  if (ids.some((id) => !Number.isSafeInteger(id) || id < 1) ||
      new Set(ids).size !== ids.length) bad('야간진료 담당 직원이 중복되었거나 잘못되었습니다.');
  const selected = new Set(ids);
  db.exec('BEGIN IMMEDIATE');
  try {
    const rows = db.prepare(`SELECT a.*,u.role,u.status FROM attendance a
      JOIN users u ON u.id=a.user_id WHERE a.work_date=?`).all(date);
    for (const id of ids) {
      const row = rows.find((r) => r.user_id === id);
      if (!row?.actual_in || row.status !== 'active' || !['manager','staff'].includes(row.role))
        bad('야간진료 담당은 해당 날짜에 QR 출근한 재직 직원만 선택하세요.');
    }
    let updated = 0;
    for (const row of rows) {
      if (!['manager','staff'].includes(row.role)) continue;
      const duty = selected.has(row.user_id) ? 1 : 0;
      if (row.night_duty === duty) continue;
      db.prepare('UPDATE attendance SET night_duty=?,updated_by=?,updated_at=? WHERE id=?')
        .run(duty,user.id,new Date().toISOString(),row.id);
      if (row.actual_out) {
        const target = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
        const outAt = row.actual_out_at ||
          new Date(`${date}T${row.actual_out}:00+09:00`).toISOString();
        syncQrOvertime(target,date,L.effectiveSchedule(target,date),outAt);
      }
      updated++;
    }
    L.audit(user,'attendance.night-duty','attendance',date,
      `${ids.length}명 지정 · ${updated}명 변경`);
    db.exec('COMMIT');
    return {ok:true,updated,selected:ids};
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function checkIn(user) {
  if (!isManagerUp(user)) denied();
  requireManagedRole(user.role);
  const now = new Date();
  const { date, time, schedule, afterMidnight } = attendanceContext(user, now);
  const exist = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(user.id, date);
  if (exist && exist.actual_in) bad('이미 출근 기록이 있습니다.');
  const late = schedule.workday ? L.calcLate(schedule.start, time, afterMidnight) : 0;
  let attendanceId;
  if (exist) {
    db.prepare('UPDATE attendance SET actual_in=?,actual_in_at=?,late_minutes=? WHERE id=?')
      .run(time, now.toISOString(), late, exist.id);
    attendanceId = exist.id;
  } else {
    attendanceId = Number(db.prepare(`INSERT INTO attendance
      (user_id,work_date,scheduled_in,actual_in,actual_in_at,late_minutes,note)
      VALUES (?,?,?,?,?,?,?)`).run(user.id, date, schedule.workday ? schedule.start : '',
      time, now.toISOString(), late, schedule.workday ? '' : '예정 근무일 아님 — 관리자 확인 필요').lastInsertRowid);
  }
  syncLateReview(attendanceId, late);
  L.audit(user, 'attendance.checkin', 'attendance', date, `${time}${late > 0 ? ` (지각 ${late}분)` : ''}`);
  return { ok: true, time, late_minutes: late };
}

function checkOut(user) {
  if (!isManagerUp(user)) denied();
  requireManagedRole(user.role);
  const now = new Date();
  const { date, time } = attendanceContext(user, now);
  const exist = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(user.id, date);
  if (!exist || !exist.actual_in) bad('출근 기록이 먼저 필요합니다.');
  if (exist.actual_out) bad('이미 퇴근 기록이 있습니다.');
  db.prepare('UPDATE attendance SET actual_out=?,actual_out_at=? WHERE id=?')
    .run(time, now.toISOString(), exist.id);
  L.audit(user, 'attendance.checkout', 'attendance', date, time);
  return { ok: true, time };
}

function upsertAttendance(user, b) {
  if (!isManagerUp(user)) denied();
  const uid = Number(b.user_id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) bad('직원을 확인하세요.');
  requireManagedRole(target.role);
  const date = validDate(b.work_date);
  const schedule = L.effectiveSchedule(target, date);
  const scheduled = b.scheduled_in
    ? validTime(b.scheduled_in, '예정 출근시간') : schedule.workday ? schedule.start : '';
  const actualIn = b.actual_in ? validTime(b.actual_in, '실제 출근시간') : null;
  const actualOut = b.actual_out ? validTime(b.actual_out, '실제 퇴근시간') : null;
  if (actualOut && !actualIn) bad('퇴근 시간보다 출근 시간이 먼저 필요합니다.');
  const prev = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(uid, date);
  const lunchStart = b.lunch_start !== undefined
    ? b.lunch_start ? validTime(b.lunch_start,'점심 시작') : null : prev?.lunch_start || null;
  const lunchEnd = b.lunch_end !== undefined
    ? b.lunch_end ? validTime(b.lunch_end,'점심 끝') : null : prev?.lunch_end || null;
  if ((lunchStart || lunchEnd) && !actualIn) bad('점심 기록에는 출근 시간이 필요합니다.');
  if (lunchEnd && !lunchStart) bad('점심 끝보다 점심 시작 기록이 먼저 필요합니다.');
  if (lunchStart && lunchEnd && lunchEnd <= lunchStart)
    bad('점심 끝은 점심 시작보다 늦어야 합니다.');
  const lunchStartAt = lunchStart ? new Date(`${date}T${lunchStart}:00+09:00`).toISOString() : null;
  const lunchEndAt = lunchEnd ? new Date(`${date}T${lunchEnd}:00+09:00`).toISOString() : null;
  const late = schedule.workday && actualIn ? L.calcLate(scheduled, actualIn,
    schedule.overnight && L.toMinutes(actualIn) < L.toMinutes(scheduled)) : 0;
  const reviewChanged = !prev || prev.scheduled_in !== scheduled ||
    prev.actual_in !== actualIn || prev.late_minutes !== late;
  const excused = reviewChanged ? 0 : prev.excused;

  db.prepare(`INSERT INTO attendance
      (user_id,work_date,scheduled_in,actual_in,actual_out,actual_in_at,actual_out_at,
       lunch_start,lunch_end,lunch_start_at,lunch_end_at,
       late_minutes,late_reason,excused,note,updated_by,updated_at)
      VALUES (?,?,?,?,?,NULL,NULL,?,?,?,?,?,?,?,?,?,datetime('now','localtime'))
    ON CONFLICT(user_id,work_date) DO UPDATE SET
      scheduled_in=excluded.scheduled_in, actual_in=excluded.actual_in, actual_out=excluded.actual_out,
      actual_in_at=CASE WHEN attendance.actual_in=excluded.actual_in THEN attendance.actual_in_at ELSE NULL END,
      actual_out_at=CASE WHEN attendance.actual_out=excluded.actual_out THEN attendance.actual_out_at ELSE NULL END,
      lunch_start=excluded.lunch_start,lunch_end=excluded.lunch_end,
      lunch_start_at=CASE WHEN attendance.lunch_start=excluded.lunch_start
        THEN attendance.lunch_start_at ELSE excluded.lunch_start_at END,
      lunch_end_at=CASE WHEN attendance.lunch_end=excluded.lunch_end
        THEN attendance.lunch_end_at ELSE excluded.lunch_end_at END,
      late_minutes=excluded.late_minutes, late_reason=excluded.late_reason, excused=excluded.excused,
      note=excluded.note, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .run(uid,date,scheduled,actualIn,actualOut,lunchStart,lunchEnd,lunchStartAt,lunchEndAt,late,
      b.late_reason || '', excused, b.note || '', user.id);
  if (reviewChanged) {
    const attendanceId = db.prepare('SELECT id FROM attendance WHERE user_id=? AND work_date=?')
      .get(uid, date).id;
    syncLateReview(attendanceId, late);
  }
  const outAt = actualOut ? new Date(`${date}T${actualOut}:00+09:00`).toISOString() : null;
  syncQrOvertime(target,date,schedule,outAt);

  const before = prev ? `이전 ${prev.actual_in || '-'}~${prev.actual_out || '-'} 지각 ${prev.late_minutes}분` : '신규';
  L.audit(user, 'attendance.edit', 'attendance', `${target.name}/${date}`,
    `${before} → ${actualIn || '-'}~${actualOut || '-'} 지각 ${late}분${excused ? ' (예외처리 유지)' : ''} ${b.late_reason || ''}`);
  return { ok: true, late_minutes: late };
}

function listAttendanceCorrections(user, q) {
  const month = String(q.month || L.thisMonth());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) bad('조회 월이 올바르지 않습니다.');
  const own = canViewAll(user) ? '' : ' AND r.user_id=?';
  const params = canViewAll(user) ? [month] : [month, user.id];
  return db.prepare(`SELECT r.*,u.name,u.role,m.name AS manager_name,d.name AS decider_name
    FROM attendance_correction_requests r JOIN users u ON u.id=r.user_id
    LEFT JOIN users m ON m.id=r.manager_confirmed_by
    LEFT JOIN users d ON d.id=r.decided_by
    WHERE substr(r.work_date,1,7)=?${own}
    ORDER BY r.work_date DESC,r.id DESC`).all(...params);
}

function createAttendanceCorrection(user, body) {
  requireManagedRole(user.role);
  if (user.status !== 'active') denied();
  const date = validDate(body.work_date);
  if (date > L.today()) bad('미래 날짜의 출퇴근 수정은 신청할 수 없습니다.');
  const actualIn = validTime(body.actual_in, '출근시간');
  const actualOut = body.actual_out ? validTime(body.actual_out, '퇴근시간') : null;
  let lunchStart = body.lunch_start ? validTime(body.lunch_start,'점심 시작') : null;
  let lunchEnd = body.lunch_end ? validTime(body.lunch_end,'점심 종료') : null;
  if (Boolean(lunchStart) !== Boolean(lunchEnd)) bad('점심 시작과 종료를 함께 입력하세요.');
  const reason = String(body.reason || '').trim();
  if (!reason || reason.length > 500 || /[\x00-\x1f\x7f]/.test(reason))
    bad('신청 사유는 1~500자로 입력하세요.');
  const schedule = L.effectiveSchedule(user, date);
  if (actualOut === actualIn) bad('출퇴근 시각을 확인하세요.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const base = db.prepare(`SELECT id,actual_in,actual_out,lunch_start,lunch_end FROM attendance
      WHERE user_id=? AND work_date=?`).get(user.id, date);
    if (!lunchStart && !lunchEnd && base?.lunch_start && base?.lunch_end) {
      lunchStart = base.lunch_start;
      lunchEnd = base.lunch_end;
    }
    if (base?.actual_in === actualIn && (base?.actual_out || null) === actualOut &&
        (base?.lunch_start || null) === lunchStart && (base?.lunch_end || null) === lunchEnd)
      bad('현재 기록과 같은 시간입니다.');
    const pending = db.prepare(`SELECT id FROM attendance_correction_requests
      WHERE user_id=? AND work_date=? AND status='pending'`).get(user.id, date);
    if (pending) bad('이 날짜의 출퇴근 수정 신청이 이미 대기 중입니다.');
    const path = user.role === 'manager' ? 'owner_only' : 'two_stage';
    const result = db.prepare(`INSERT INTO attendance_correction_requests
      (user_id,work_date,requested_in,requested_out,requested_lunch_start,requested_lunch_end,
        base_attendance_id,base_in,base_out,base_lunch_start,base_lunch_end,reason,approval_path)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(user.id,date,actualIn,actualOut,lunchStart,lunchEnd,
      base?.id || null,base?.actual_in || null,base?.actual_out || null,
      base?.lunch_start || null,base?.lunch_end || null,reason,path);
    const id = Number(result.lastInsertRowid);
    L.audit(user,'attendance.correction-request','attendance-correction',id,
      `${date} ${actualIn}~${actualOut || '-'} 신청`);
    db.exec('COMMIT');
    return { ok:true,id };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function decideAttendanceCorrection(user, id, body) {
  if (!isManagerUp(user)) denied();
  if (!Number.isSafeInteger(id) || id < 1) bad('신청 번호를 확인하세요.');
  const decision = String(body.status || '');
  if (!['approved','rejected'].includes(decision)) bad('승인 또는 반려를 선택하세요.');
  const note = String(body.note || '').trim();
  if (note.length > 300 || /[\x00-\x1f\x7f]/.test(note)) bad('처리 메모는 300자 이내로 입력하세요.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM attendance_correction_requests WHERE id=?').get(id);
    if (!row) throw new HttpError(404,'출퇴근 수정 신청을 찾을 수 없습니다.');
    const target = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
    if (!target) throw new HttpError(404,'직원 정보가 없습니다.');
    requireManagedRole(target.role);
    if (row.status !== 'pending') bad('이미 처리된 수정 신청입니다.');
    if (user.role === 'manager') {
      if (row.approval_path !== 'two_stage' || row.manager_confirmed_at ||
          target.role !== 'staff' || user.id === row.user_id) denied();
      if (decision === 'approved') {
        db.prepare(`UPDATE attendance_correction_requests SET manager_confirmed_by=?,
          manager_confirmed_at=datetime('now','localtime'),decision_note=? WHERE id=?`)
          .run(user.id,note,id);
        L.audit(user,'attendance.correction-manager-confirm','attendance-correction',id,note);
        db.exec('COMMIT');
        return {ok:true,status:'pending',stage:'pending_owner'};
      }
    } else if (row.approval_path === 'two_stage' && !row.manager_confirmed_at) denied();
    if (decision === 'rejected') {
      db.prepare(`UPDATE attendance_correction_requests SET status='rejected',
        decided_by=?,decided_at=datetime('now','localtime'),decision_note=? WHERE id=?`)
        .run(user.id,note,id);
      L.audit(user,'attendance.correction-reject','attendance-correction',id,note);
      db.exec('COMMIT');
      return {ok:true,status:'rejected'};
    }
    if (user.role !== 'owner') denied();
    const current = db.prepare(`SELECT * FROM attendance WHERE user_id=? AND work_date=?`)
      .get(row.user_id,row.work_date);
    if ((current?.id || null) !== (row.base_attendance_id || null) ||
        (current?.actual_in || null) !== (row.base_in || null) ||
        (current?.actual_out || null) !== (row.base_out || null) ||
        (current?.lunch_start || null) !== (row.base_lunch_start || null) ||
        (current?.lunch_end || null) !== (row.base_lunch_end || null))
      bad('신청 후 출퇴근 기록이 변경되었습니다. 새로 신청해 주세요.');
    const result = upsertAttendance(user,{
      user_id:row.user_id,work_date:row.work_date,
      scheduled_in:current?.scheduled_in || undefined,
      actual_in:row.requested_in,actual_out:row.requested_out,
      lunch_start:row.requested_lunch_start,lunch_end:row.requested_lunch_end,
      late_reason:current?.late_reason || '',note:current?.note || '',
    });
    db.prepare(`UPDATE attendance_correction_requests SET status='approved',
      decided_by=?,decided_at=datetime('now','localtime'),decision_note=? WHERE id=?`)
      .run(user.id,note,id);
    L.audit(user,'attendance.correction-approve','attendance-correction',id,
      `${target.name} ${row.work_date} ${row.requested_in}~${row.requested_out || '-'} ${note}`);
    db.exec('COMMIT');
    return {...result,status:'approved'};
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function cancelAttendanceCorrection(user, id) {
  requireManagedRole(user.role);
  if (!Number.isSafeInteger(id) || id < 1) bad('신청 번호를 확인하세요.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare(`UPDATE attendance_correction_requests SET status='canceled',
      decided_by=?,decided_at=datetime('now','localtime')
      WHERE id=? AND user_id=? AND status='pending'`).run(user.id,id,user.id);
    if (!result.changes) bad('취소할 수 있는 출퇴근 수정 신청이 없습니다.');
    L.audit(user,'attendance.correction-cancel','attendance-correction',id,'');
    db.exec('COMMIT');
    return {ok:true,status:'canceled'};
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/* ------------------------------ 환자 운영지표 ------------------------------ */

const STAT_FIELDS = ['new_patients', 'registered', 'visited', 'canceled', 'noshow', 'revisit',
  'ch_naver', 'ch_referral', 'ch_sign', 'ch_ad', 'ch_etc'];

function listStats(user, q) {
  if (!canViewAll(user)) denied();
  const month = q.month || L.thisMonth();
  const rows = db.prepare(`SELECT s.*, u.name AS editor FROM patient_stats s
    LEFT JOIN users u ON u.id=s.updated_by
    WHERE substr(stat_date,1,7)=? ORDER BY stat_date DESC`).all(month);
  return { month, rows, total: monthSum(month) };
}

function saveStat(user, b) {
  if (!isManagerUp(user)) denied();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.stat_date || ''))) bad('날짜를 YYYY-MM-DD 형식으로 입력하세요.');
  const v = STAT_FIELDS.map((f) => Math.max(0, Number(b[f] || 0)));
  db.prepare(`INSERT INTO patient_stats
      (stat_date,${STAT_FIELDS.join(',')},memo,updated_by,updated_at)
      VALUES (?,${STAT_FIELDS.map(() => '?').join(',')},?,?,datetime('now','localtime'))
    ON CONFLICT(stat_date) DO UPDATE SET
      ${STAT_FIELDS.map((f) => `${f}=excluded.${f}`).join(', ')},
      memo=excluded.memo, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .run(b.stat_date, ...v, b.memo || '', user.id);
  return { ok: true };
}

/** CSV 열 순서: 날짜,신환,접수(방문건수),내원,취소,노쇼,재진,네이버,소개,간판,광고,기타,메모 */
function importStats(user, b) {
  if (!isManagerUp(user)) denied();
  const text = String(b.csv || '').replace(/^﻿/, '').trim();
  if (!text) bad('CSV 내용이 비어 있습니다.');
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const out = { inserted: 0, skipped: [] };
  lines.forEach((line, i) => {
    const c = line.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c[0])) {
      if (i > 0) out.skipped.push(`${i + 1}행: 날짜 형식 오류 (${c[0] || '빈 값'})`); // 첫 줄은 머리글로 보고 건너뜀
      return;
    }
    const body = { stat_date: c[0], memo: c[12] || '' };
    STAT_FIELDS.forEach((f, k) => { body[f] = Number(c[k + 1] || 0) || 0; });
    saveStat(user, body);
    out.inserted++;
  });
  L.audit(user, 'stats.import', 'patient_stats', '', `CSV 업로드 ${out.inserted}건 반영, ${out.skipped.length}건 제외`);
  return out;
}

function monthlyStats(user, q) {
  if (!canViewAll(user)) denied();
  const n = Math.min(24, Math.max(3, Number(q.months || 12)));
  const base = q.month || L.thisMonth();
  const rows = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = L.shiftMonth(base, -i);
    rows.push({ month: m, ...monthSum(m) });
  }
  return { rows };
}

/* ----------------------------------- 설정 ---------------------------------- */

function getSettings(user) {
  if (!canViewAll(user)) denied();
  return L.allSettings();
}

function putSettings(user, b) {
  if (!isOwner(user)) denied();
  const allowed = ['clinic_name', 'work_start', 'work_end', 'work_days', 'late_grace_minutes',
    'annual_default', 'annual_hours_per_day', 'approver_role'];
  const cur = L.allSettings();
  const updates = [];
  for (const k of allowed) {
    if (b[k] === undefined) continue;
    let value = String(b[k]);
    if (k === 'clinic_name' && (!value.trim() || value.length > 80 || /[\x00-\x1f\x7f]/.test(value)))
      bad('치과 이름은 1~80자로 입력하세요.');
    if (k === 'work_start' || k === 'work_end') value = validTime(value, k === 'work_start' ? '출근시간' : '퇴근시간');
    if (k === 'work_days') value = validWorkDays(value);
    if (k === 'late_grace_minutes' && (!/^\d+$/.test(value) || Number(value) > 60)) bad('지각 유예는 0~60분입니다.');
    if (k === 'annual_default') value = String(validEntitlementDays(value));
    if (k === 'annual_hours_per_day' && (!Number.isFinite(Number(value)) || Number(value) < 1 || Number(value) > 24))
      bad('1일 근무시간은 1~24시간입니다.');
    if (k === 'approver_role' && !['owner', 'owner_manager'].includes(value)) bad('올바른 승인 권한을 선택하세요.');
    if (String(cur[k]) !== value) updates.push({ key: k, value, before: cur[k] });
  }
  if (!updates.length) return { ok: true, changed: [] };
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { key, value } of updates) L.setSetting(key, value);
    const changed = updates.map(({ key, value, before }) => `${key}: ${before} → ${value}`);
    L.audit(user, 'settings.update', 'settings', '', changed.join(', '));
    db.exec('COMMIT');
    return { ok: true, changed };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function auditLog(user, q) {
  if (!isManagerUp(user)) denied();
  const limit = Math.min(500, Number(q.limit || 100));
  return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit);
}

module.exports = {
  HttpError, login, logout, userFromToken, publicUser, dashboard,
  listStaff, createStaff, updateStaff, changePassword, getLeaveEntitlement, setLeaveEntitlement,
  registerSignup, listSignupRequests, approveSignup, rejectSignup,
  getBadge, rotateBadge, createScannerSession, scanAttendance, logoutScanner, revokeAllScannerSessions,
  listLeave, createLeave, listOvertime, overtimeSummary, createOvertime, decide, cancelRequest,
  listSchedule, saveHoliday, deleteHoliday, saveScheduleOverride, deleteScheduleOverride,
  getHolidayYear, importHolidayYear, confirmHolidayYear, parseKasiHolidays,
  clinicHours, getWeeklySchedule, setWeeklySchedule, copyWeeklySchedule,
  attendanceContext, listLateReviews, decideLateReview, listAttendance, checkIn, checkOut, upsertAttendance,
  setNightDuty,
  listAttendanceCorrections, createAttendanceCorrection, decideAttendanceCorrection,
  cancelAttendanceCorrection,
  listStats, saveStat, importStats, monthlyStats,
  getSettings, putSettings, auditLog, isManagerUp, isOwner, canViewAll, canApprove,
};
