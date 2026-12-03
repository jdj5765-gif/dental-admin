'use strict';
// 빈 데이터베이스에서만 실행하는 가짜 인사관리 데모 데이터.
const crypto = require('node:crypto');
const { db, seed, hashPassword } = require('./db.js');
const L = require('./lib.js');

seed();
const viewPassword = process.env.DENTAL_DEMO_VIEW_PASSWORD;
if (!viewPassword || viewPassword.length < 12)
  throw new Error('DENTAL_DEMO_VIEW_PASSWORD에 12자 이상 데모 조회용 비밀번호를 설정하세요.');
if (db.prepare("SELECT 1 FROM users WHERE username='demo_view'").get()) {
  console.log('가짜 인사관리 데이터가 이미 있습니다.');
  process.exit(0);
}
if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n !== 1 ||
    db.prepare('SELECT COUNT(*) AS n FROM attendance').get().n !== 0 ||
    db.prepare('SELECT COUNT(*) AS n FROM leave_requests').get().n !== 0)
  throw new Error('데모 데이터는 새 데이터베이스에서만 생성할 수 있습니다.');

const owner = db.prepare("SELECT id FROM users WHERE role='owner'").get();
const today = L.today();
const year = today.slice(0, 4);
const month = today.slice(0, 7);
const insertUser = db.prepare(`INSERT INTO users
  (username,name,role,position,hire_date,annual_total,pw_salt,pw_hash)
  VALUES (?,?,?,?,?,?,?,?)`);
function add(username, name, role, position, annualTotal = 15, password) {
  const { salt, hash } = hashPassword(password || crypto.randomBytes(32).toString('base64url'));
  const id = Number(insertUser.run(username, name, role, position, `${year}-01-02`, annualTotal, salt, hash).lastInsertRowid);
  db.prepare(`INSERT INTO leave_entitlements (user_id,year,days,confirmed_by,confirmed_at)
    VALUES (?,?,?,?,datetime('now','localtime'))`).run(id, year, annualTotal, owner.id);
  return id;
}

db.exec('BEGIN IMMEDIATE');
try {
  db.prepare(`INSERT OR IGNORE INTO leave_entitlements (user_id,year,days,confirmed_by,confirmed_at)
    VALUES (?,?,?,?,datetime('now','localtime'))`).run(owner.id, year, 15, owner.id);
  add('demo_view', '데모 원장', 'director', '원장', 15, viewPassword);
  add('demo_manager', '김실장', 'manager', '실장');
  const staff = [
    add('demo_hygienist', '이하늘', 'staff', '치과위생사'),
    add('demo_desk', '박서연', 'staff', '데스크'),
    add('demo_assistant', '최민준', 'staff', '진료보조'),
  ];
  const insertWeekly = db.prepare(`INSERT INTO staff_weekly_schedules
    (user_id,weekday,is_workday,work_start,work_end,updated_by) VALUES (?,?,?,?,?,?)`);
  for (const { id } of db.prepare('SELECT id FROM users').all()) {
    for (let weekday = 1; weekday <= 7; weekday++) {
      const workday = weekday <= 5;
      insertWeekly.run(id, weekday, workday ? 1 : 0,
        workday ? '09:00' : null, workday ? '18:00' : null, owner.id);
    }
  }
  const dayCount = Number(today.slice(8, 10));
  const insertAttendance = db.prepare(`INSERT INTO attendance
    (user_id,work_date,scheduled_in,actual_in,actual_out,late_minutes,late_reason)
    VALUES (?,?,?,?,?,?,?)`);
  for (let day = 1; day <= dayCount; day++) {
    const date = `${month}-${L.pad(day)}`;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const [index, id] of staff.entries()) {
      const late = day % 8 === 0 && index === 1 ? 12 : 0;
      const actualIn = late ? '09:17' : '08:58';
      insertAttendance.run(id, date, '09:00', actualIn, date === today ? null : '18:04', late,
        late ? '교통 지연' : '');
    }
  }
  db.exec(`INSERT OR IGNORE INTO late_reviews (attendance_id,status,approval_path)
    SELECT a.id,CASE WHEN u.role='owner' THEN 'recorded' ELSE 'pending' END,
      CASE WHEN u.role='owner' THEN 'none' WHEN u.role='manager' THEN 'owner_only' ELSE 'two_stage' END
    FROM attendance a JOIN users u ON u.id=a.user_id WHERE a.late_minutes>0;`);
  const insertLeave = db.prepare(`INSERT INTO leave_requests
    (user_id,type,start_date,end_date,days,reason,status,decided_by,decided_at)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  insertLeave.run(staff[0], 'annual', `${year}-06-12`, `${year}-06-12`, 1, '개인 일정',
    'approved', owner.id, new Date().toISOString());
  insertLeave.run(staff[1], 'half_pm', `${year}-12-18`, `${year}-12-18`, 0.5, '개인 일정',
    'pending', null, null);
  insertLeave.run(staff[2], 'annual', `${year}-12-22`, `${year}-12-22`, 1, '가족 일정',
    'pending', null, null);
  db.prepare(`INSERT INTO overtime_requests
    (user_id,work_date,start_time,end_time,minutes,reason,status,decided_by,decided_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(staff[0], `${month}-01`, '18:00', '19:30', 90,
    '마감 지원', 'approved', owner.id, new Date().toISOString());
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}
console.log('가짜 인사관리 데이터 생성 완료. 조회 계정: demo_view');
