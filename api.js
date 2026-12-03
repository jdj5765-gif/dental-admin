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
const canViewAll = (u) => isManagerUp(u) || u.role === 'director';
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
  const exp = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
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
  const staffOnly = !canViewAll(user);

  const staff = db.prepare(`SELECT ${USER_COLS} FROM users WHERE status!='resigned' ORDER BY role, name`).all();
  const leaves = (staffOnly ? staff.filter((s) => s.id === user.id) : staff)
    .map((s) => ({ id: s.id, name: s.name, position: s.position, ...L.leaveSummary(s.id, month.slice(0, 4)) }));

  const mine = staffOnly ? ` AND user_id=${user.id}` : '';
  const overtime = db.prepare(`SELECT COALESCE(SUM(minutes),0) AS m, COUNT(*) AS c
    FROM overtime_requests WHERE status='approved' AND substr(work_date,1,7)=?${mine}`).get(month);
  const otByUser = db.prepare(`SELECT u.id, u.name, COALESCE(SUM(o.minutes),0) AS minutes
    FROM users u LEFT JOIN overtime_requests o
      ON o.user_id=u.id AND o.status='approved' AND substr(o.work_date,1,7)=?
    WHERE u.status!='resigned'${staffOnly ? ` AND u.id=${user.id}` : ''}
    GROUP BY u.id ORDER BY minutes DESC`).all(month);

  const mineA = staffOnly ? ` AND a.user_id=${user.id}` : '';
  const late = db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(a.late_minutes),0) AS m
    FROM attendance a WHERE a.late_minutes>0 AND a.excused=0 AND substr(a.work_date,1,7)=?${mineA}`).get(month);
  const lateList = db.prepare(`SELECT a.*, u.name FROM attendance a JOIN users u ON u.id=a.user_id
    WHERE a.late_minutes>0 AND substr(a.work_date,1,7)=?${mineA}
    ORDER BY a.work_date DESC LIMIT 20`).all(month);

  const mineR = staffOnly ? ` AND r.user_id=${user.id}` : '';
  const pendingLeave = db.prepare(`SELECT r.*, u.name FROM leave_requests r JOIN users u ON u.id=r.user_id
    WHERE r.status='pending'${mineR} ORDER BY r.created_at`).all();
  const pendingOt = db.prepare(`SELECT r.*, u.name FROM overtime_requests r JOIN users u ON u.id=r.user_id
    WHERE r.status='pending'${mineR} ORDER BY r.created_at`).all();

  const myToday = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?')
    .get(user.id, L.today()) || null;

  return {
    month,
    leaves, overtime: { minutes: overtime.m, count: overtime.c, byUser: otByUser },
    late: { count: late.c, minutes: late.m, list: lateList },
    pending: { leave: pendingLeave, overtime: pendingOt },
    myToday, canApprove: canApprove(user), today: L.today(),
  };
}

/* --------------------------------- 직원 관리 -------------------------------- */

function listStaff(user, q) {
  const rows = canViewAll(user)
    ? db.prepare(`SELECT ${USER_COLS} FROM users ${q.all === '1' ? '' : "WHERE status!='resigned'"} ORDER BY role, name`).all()
    : db.prepare(`SELECT ${USER_COLS} FROM users WHERE id=?`).all(user.id);
  return rows.map((r) => ({ ...r, leave: L.leaveSummary(r.id) }));
}

function createStaff(user, b) {
  if (!isManagerUp(user)) denied();
  const role = String(b.role || 'staff');
  if (!['owner', 'director', 'manager', 'staff'].includes(role)) bad('올바른 권한을 선택하세요.');
  if (role !== 'staff' && !isOwner(user)) denied();
  if (!b.username || !b.name || !b.hire_date) bad('아이디, 이름, 입사일은 필수입니다.');
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(b.username)) bad('아이디는 영문·숫자·밑줄 3~20자로 입력하세요.');
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(b.username) ||
      db.prepare('SELECT 1 FROM signup_requests WHERE username=?').get(b.username))
    bad('이미 사용 중인 아이디입니다.');
  if (!b.password || String(b.password).length < 8) bad('초기 비밀번호는 8자 이상 입력하세요.');
  const { salt, hash } = hashPassword(String(b.password));
  const r = db.prepare(`INSERT INTO users
    (username,name,role,position,hire_date,status,work_start,work_end,work_days,annual_total,pw_salt,pw_hash)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    b.username, b.name, role, b.position || '', b.hire_date, b.status || 'active',
    b.work_start || L.get('work_start'), b.work_end || L.get('work_end'),
    b.work_days || L.get('work_days'), Number(b.annual_total ?? L.get('annual_default')), salt, hash);
  issueBadge(Number(r.lastInsertRowid));
  L.audit(user, 'staff.create', 'user', r.lastInsertRowid, `${b.name} (${role})`);
  return { id: Number(r.lastInsertRowid) };
}

function validHireDate(value) {
  const date = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) bad('입사일을 YYYY-MM-DD 형식으로 입력하세요.');
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
    bad('올바른 입사일을 입력하세요.');
  return date;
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
  const position = String(b.position || '').trim();
  if (position.length > 80 || /[\x00-\x1f\x7f]/.test(position)) bad('직책은 80자 이내로 입력하세요.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const request = db.prepare('SELECT * FROM signup_requests WHERE id=?').get(id);
    if (!request) throw new HttpError(404, '가입 신청을 찾을 수 없습니다.');
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(request.username))
      bad('이미 사용 중인 아이디입니다.');
    const result = db.prepare(`INSERT INTO users
      (username,name,role,position,hire_date,status,work_start,work_end,work_days,annual_total,pw_salt,pw_hash)
      VALUES (?,?,'staff',? ,?,'active',?,?,?,?,?,?)`).run(
      request.username, request.name, position, hireDate,
      L.get('work_start'), L.get('work_end'), L.get('work_days'), Number(L.get('annual_default')),
      request.pw_salt, request.pw_hash);
    const userId = Number(result.lastInsertRowid);
    issueBadge(userId);
    db.prepare('DELETE FROM signup_requests WHERE id=?').run(id);
    L.audit(user, 'staff.signup-approve', 'user', userId, `${request.name} 가입 승인`);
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
  // QR에는 계정 ID나 로그인 자격 증명 대신 출퇴근 전용 난수를 담는다.
  const token = `DBA1.${crypto.randomBytes(32).toString('base64url')}`;
  const issuedAt = new Date().toISOString();
  db.prepare(`INSERT INTO attendance_badges (user_id,token,issued_at) VALUES (?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET token=excluded.token, issued_at=excluded.issued_at`)
    .run(userId, token, issuedAt);
  return { token, issued_at: issuedAt };
}

function badgeTarget(user, id) {
  const target = db.prepare('SELECT id,name FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  if (!isManagerUp(user) && user.id !== id) denied();
  return target;
}

async function getBadge(user, id) {
  const target = badgeTarget(user, id);
  let badge = db.prepare('SELECT token,issued_at FROM attendance_badges WHERE user_id=?').get(id);
  if (!badge) {
    badge = issueBadge(id);
    L.audit(user, 'badge.issue', 'user', id, `${target.name} 출퇴근 QR 발급`);
  }
  return {
    svg: await QRCode.toString(badge.token, { type: 'svg', width: 256, margin: 2 }),
    issued_at: badge.issued_at,
  };
}

async function rotateBadge(user, id) {
  const target = badgeTarget(user, id);
  issueBadge(id);
  L.audit(user, 'badge.rotate', 'user', id, `${target.name} 출퇴근 QR 재발급`);
  return getBadge(user, id);
}

const scannerHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const localStamp = L.koreanStamp;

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

function scanAttendance(token, body) {
  requireScanner(token);
  const code = String(body.code || '').trim();
  if (!/^DBA1\.[A-Za-z0-9_-]{43}$/.test(code)) bad('등록된 직원 QR이 아닙니다.');
  const target = db.prepare(`SELECT u.* FROM attendance_badges b
    JOIN users u ON u.id=b.user_id WHERE b.token=?`).get(code);
  if (!target || target.status !== 'active') bad('사용할 수 없는 직원 QR입니다.');

  const now = new Date();
  const { date, time } = localStamp(now);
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
      const late = L.calcLate(target.work_start, time);
      if (exist) db.prepare('UPDATE attendance SET actual_in=?,late_minutes=? WHERE id=?')
        .run(time, late, exist.id);
      else db.prepare(`INSERT INTO attendance (user_id,work_date,scheduled_in,actual_in,late_minutes)
        VALUES (?,?,?,?,?)`).run(target.id, date, target.work_start, time, late);
    } else {
      if (exist.actual_out) bad('오늘 출퇴근 기록이 이미 완료되었습니다.');
      action = 'check-out';
      db.prepare('UPDATE attendance SET actual_out=? WHERE id=?').run(time, exist.id);
    }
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
  if (b.role !== undefined && !['owner', 'director', 'manager', 'staff'].includes(String(b.role)))
    bad('올바른 권한을 선택하세요.');

  const fields = ['name', 'role', 'position', 'hire_date', 'status', 'work_start', 'work_end', 'work_days', 'annual_total'];
  const changes = [];
  for (const f of fields) {
    if (b[f] === undefined) continue;
    const nv = f === 'annual_total' ? Number(b[f]) : String(b[f]);
    if (String(target[f]) !== String(nv)) changes.push(`${f}: ${target[f]} → ${nv}`);
    db.prepare(`UPDATE users SET ${f}=? WHERE id=?`).run(nv, id);
  }
  if (changes.length) L.audit(user, 'staff.update', 'user', id, `${target.name} / ` + changes.join(', '));
  return { ok: true, changes };
}

function changePassword(user, id, b) {
  const target = db.prepare('SELECT role FROM users WHERE id=?').get(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  const self = user.id === Number(id);
  const managerResettingStaff = user.role === 'manager' && target.role === 'staff';
  if (!isOwner(user) && !self && !managerResettingStaff) denied();
  if (!b.password || String(b.password).length < 8) bad('비밀번호는 8자 이상이어야 합니다.');
  const { salt, hash } = hashPassword(String(b.password));
  db.prepare('UPDATE users SET pw_salt=?, pw_hash=? WHERE id=?').run(salt, hash, id);
  L.audit(user, 'staff.password', 'user', id, '비밀번호 변경');
  return { ok: true };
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
  return db.prepare(`SELECT r.*, u.name, u.position, d.name AS decider
    FROM leave_requests r JOIN users u ON u.id=r.user_id
    LEFT JOIN users d ON d.id=r.decided_by
    WHERE ${w.join(' AND ')} ORDER BY r.start_date DESC, r.id DESC`).all(...p);
}

function createLeave(user, b) {
  const uid = b.user_id && isManagerUp(user) ? Number(b.user_id) : user.id;
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) bad('직원 정보가 없습니다.');
  const type = b.type || 'annual';
  const start = b.start_date;
  const end = type === 'annual' ? (b.end_date || b.start_date) : b.start_date;
  if (!start) bad('날짜를 입력하세요.');
  if (end < start) bad('종료일이 시작일보다 빠릅니다.');
  if (String(start).slice(0, 4) !== String(end).slice(0, 4))
    bad('연도를 넘는 연차는 연도별로 나누어 신청하세요.');
  const hours = type === 'hourly' ? Number(b.hours || 0) : 0;
  if (type === 'hourly' && hours <= 0) bad('시간차는 사용 시간을 입력하세요.');

  const days = L.calcLeaveDays({ type, start_date: start, end_date: end, hours }, target.work_days);
  if (days <= 0) bad('근무요일이 아닙니다. 기간을 확인하세요.');
  const sum = L.leaveSummary(uid, String(start).slice(0, 4));
  if (days > sum.remain) bad(`잔여 연차(${sum.remain}일)를 초과합니다. 신청 ${days}일`);

  const r = db.prepare(`INSERT INTO leave_requests
    (user_id,type,start_date,end_date,hours,days,reason) VALUES (?,?,?,?,?,?,?)`)
    .run(uid, type, start, end, hours, days, b.reason || '');
  L.audit(user, 'leave.create', 'leave', r.lastInsertRowid, `${target.name} ${start}~${end} ${days}일`);
  return { id: Number(r.lastInsertRowid), days };
}

function decide(kind, user, id, b) {
  if (!canApprove(user)) denied();
  const table = kind === 'leave' ? 'leave_requests' : 'overtime_requests';
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
    if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
    if (row.status !== 'pending') bad('이미 처리된 신청입니다.');
    const status = b.status === 'approved' ? 'approved' : 'rejected';
    if (kind === 'leave' && status === 'approved') {
      const remain = L.leaveSummary(row.user_id, row.start_date.slice(0, 4)).remain;
      if (row.days > remain) bad(`잔여 연차(${remain}일)를 초과합니다. 신청 ${row.days}일`);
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

function cancelRequest(kind, user, id) {
  const table = kind === 'leave' ? 'leave_requests' : 'overtime_requests';
  const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
  if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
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
  return db.prepare(`SELECT r.*, u.name, u.position, d.name AS decider
    FROM overtime_requests r JOIN users u ON u.id=r.user_id
    LEFT JOIN users d ON d.id=r.decided_by
    WHERE ${w.join(' AND ')} ORDER BY r.work_date DESC, r.id DESC`).all(...p);
}

function createOvertime(user, b) {
  const uid = b.user_id && isManagerUp(user) ? Number(b.user_id) : user.id;
  if (!b.work_date || !b.start_time || !b.end_time) bad('날짜와 시작·종료 시간을 입력하세요.');
  const minutes = L.diffMinutes(b.start_time, b.end_time);
  if (minutes <= 0) bad('종료 시간이 시작 시간보다 빠릅니다.');
  const r = db.prepare(`INSERT INTO overtime_requests
    (user_id,work_date,start_time,end_time,minutes,reason) VALUES (?,?,?,?,?,?)`)
    .run(uid, b.work_date, b.start_time, b.end_time, minutes, b.reason || '');
  const who = db.prepare('SELECT name FROM users WHERE id=?').get(uid).name;
  L.audit(user, 'overtime.create', 'overtime', r.lastInsertRowid, `${who} ${b.work_date} ${minutes}분`);
  return { id: Number(r.lastInsertRowid), minutes };
}

/* ------------------------------ 지각 · 출퇴근 ------------------------------ */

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

function checkIn(user) {
  if (!isManagerUp(user)) denied();
  const { date, time } = localStamp();
  const exist = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(user.id, date);
  if (exist && exist.actual_in) bad('이미 출근 기록이 있습니다.');
  const late = L.calcLate(user.work_start, time);
  if (exist) db.prepare('UPDATE attendance SET actual_in=?, late_minutes=? WHERE id=?').run(time, late, exist.id);
  else db.prepare(`INSERT INTO attendance (user_id,work_date,scheduled_in,actual_in,late_minutes)
                   VALUES (?,?,?,?,?)`).run(user.id, date, user.work_start, time, late);
  L.audit(user, 'attendance.checkin', 'attendance', date, `${time}${late > 0 ? ` (지각 ${late}분)` : ''}`);
  return { ok: true, time, late_minutes: late };
}

function checkOut(user) {
  if (!isManagerUp(user)) denied();
  const { date, time } = localStamp();
  const exist = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(user.id, date);
  if (!exist || !exist.actual_in) bad('출근 기록이 먼저 필요합니다.');
  if (exist.actual_out) bad('이미 퇴근 기록이 있습니다.');
  db.prepare('UPDATE attendance SET actual_out=? WHERE id=?').run(time, exist.id);
  L.audit(user, 'attendance.checkout', 'attendance', date, time);
  return { ok: true, time };
}

function upsertAttendance(user, b) {
  if (!isManagerUp(user)) denied();
  const uid = Number(b.user_id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target || !b.work_date) bad('직원과 날짜를 확인하세요.');
  const scheduled = b.scheduled_in || target.work_start;
  const late = b.actual_in ? L.calcLate(scheduled, b.actual_in) : 0;
  const prev = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?').get(uid, b.work_date);

  db.prepare(`INSERT INTO attendance
      (user_id,work_date,scheduled_in,actual_in,actual_out,late_minutes,late_reason,excused,note,updated_by,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,datetime('now','localtime'))
    ON CONFLICT(user_id,work_date) DO UPDATE SET
      scheduled_in=excluded.scheduled_in, actual_in=excluded.actual_in, actual_out=excluded.actual_out,
      late_minutes=excluded.late_minutes, late_reason=excluded.late_reason, excused=excluded.excused,
      note=excluded.note, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .run(uid, b.work_date, scheduled, b.actual_in || null, b.actual_out || null, late,
      b.late_reason || '', b.excused ? 1 : 0, b.note || '', user.id);

  const before = prev ? `이전 ${prev.actual_in || '-'}~${prev.actual_out || '-'} 지각 ${prev.late_minutes}분` : '신규';
  L.audit(user, 'attendance.edit', 'attendance', `${target.name}/${b.work_date}`,
    `${before} → ${b.actual_in || '-'}~${b.actual_out || '-'} 지각 ${late}분${b.excused ? ' (예외처리)' : ''} ${b.late_reason || ''}`);
  return { ok: true, late_minutes: late };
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
  const changed = [];
  for (const k of allowed) {
    if (b[k] === undefined) continue;
    if (String(cur[k]) !== String(b[k])) changed.push(`${k}: ${cur[k]} → ${b[k]}`);
    L.setSetting(k, b[k]);
  }
  if (changed.length) L.audit(user, 'settings.update', 'settings', '', changed.join(', '));
  return { ok: true, changed };
}

function auditLog(user, q) {
  if (!isManagerUp(user)) denied();
  const limit = Math.min(500, Number(q.limit || 100));
  return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit);
}

module.exports = {
  HttpError, login, logout, userFromToken, publicUser, dashboard,
  listStaff, createStaff, updateStaff, changePassword,
  registerSignup, listSignupRequests, approveSignup, rejectSignup,
  getBadge, rotateBadge, createScannerSession, scanAttendance, logoutScanner, revokeAllScannerSessions,
  listLeave, createLeave, listOvertime, createOvertime, decide, cancelRequest,
  listAttendance, checkIn, checkOut, upsertAttendance,
  listStats, saveStat, importStats, monthlyStats,
  getSettings, putSettings, auditLog, isManagerUp, isOwner, canViewAll, canApprove,
};
