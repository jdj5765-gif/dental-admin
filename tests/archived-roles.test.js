'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

test('historical director records stay readable but leave active HR workflows', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-archived-roles-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  process.env.PORT = '0';
  process.env.HOST = '127.0.0.1';
  const { db, hashPassword, seed } = require('../db.js');
  seed();
  const { salt, hash } = hashPassword('director-pass-12345');
  // Simulate a record created before the role-retirement migration.
  db.exec('DROP TRIGGER users_reject_new_director_insert');
  const legacyId = Number(db.prepare(`INSERT INTO users
    (username,name,role,hire_date,pw_salt,pw_hash)
    VALUES ('legacy_director','기존 원장','director','2025-01-01',?,?)`).run(salt, hash).lastInsertRowid);
  db.exec(`CREATE TRIGGER users_reject_new_director_insert BEFORE INSERT ON users
    WHEN NEW.role='director' BEGIN SELECT RAISE(ABORT, '원장 권한은 더 이상 사용할 수 없습니다.'); END;`);
  const date = '2026-12-04';
  const attendanceId = Number(db.prepare(`INSERT INTO attendance
    (user_id,work_date,scheduled_in,actual_in,late_minutes)
    VALUES (?,?,'10:00','10:15',10)`).run(legacyId, date).lastInsertRowid);
  db.prepare(`INSERT INTO late_reviews (attendance_id,status) VALUES (?,'pending')`).run(attendanceId);
  const leaveId = Number(db.prepare(`INSERT INTO leave_requests
    (user_id,type,start_date,end_date,days,status)
    VALUES (?,'annual',?,?,1,'pending')`).run(legacyId, date, date).lastInsertRowid);
  const overtimeId = Number(db.prepare(`INSERT INTO overtime_requests
    (user_id,work_date,start_time,end_time,minutes,status)
    VALUES (?,?,'18:00','19:00',60,'pending')`).run(legacyId, date).lastInsertRowid);
  const overrideId = Number(db.prepare(`INSERT INTO work_overrides
    (user_id,work_date,is_workday,work_start,work_end)
    VALUES (?,?,1,'10:00','19:00')`).run(legacyId, date).lastInsertRowid);

  const server = require('../server.js');
  if (!server.listening) await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function request(method, route, body, auth) {
    const response = await fetch(base + route, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  }
  const ownerLogin = await request('POST', '/api/login',
    { username: 'wonjang', password: 'owner-test-12345' });
  const owner = `Bearer ${ownerLogin.data.token}`;
  const legacyLogin = await request('POST', '/api/login',
    { username: 'legacy_director', password: 'director-pass-12345' });
  const legacy = `Bearer ${legacyLogin.data.token}`;
  assert.equal((await request('GET', '/api/staff', null, legacy)).data[0].id, legacyId);
  assert.equal((await request('GET', '/api/attendance?month=2026-12', null, legacy)).data.length, 1);
  const dashboard = (await request('GET', '/api/dashboard?month=2026-12', null, owner)).data;
  assert.equal(dashboard.leaves.some((row) => row.id === legacyId), false);
  assert.equal(dashboard.pending.leave.some((row) => row.user_id === legacyId), false);
  assert.equal(dashboard.pending.overtime.some((row) => row.user_id === legacyId), false);
  assert.equal(dashboard.pending.late.some((row) => row.user_id === legacyId), false);
  assert.equal((await request('POST', '/api/leave', { type: 'annual', start_date: date }, legacy)).status, 400);
  assert.equal((await request('POST', '/api/overtime', {
    work_date: date, start_time: '19:00', end_time: '20:00',
  }, legacy)).status, 400);
  assert.equal((await request('GET', `/api/staff/${legacyId}/badge`, null, owner)).status, 400);
  assert.equal((await request('PUT', `/api/staff/${legacyId}/weekly-schedule`, { rows: [] }, owner)).status, 400);
  assert.equal((await request('PUT', `/api/staff/${legacyId}/leave-entitlements/2026`, { days: 15 }, owner)).status, 400);
  assert.equal((await request('POST', '/api/schedule-overrides', {
    user_id: legacyId, work_date: date, is_workday: true, work_start: '10:00', work_end: '19:00',
  }, owner)).status, 400);
  assert.equal((await request('DELETE', `/api/schedule-overrides/${overrideId}`, null, owner)).status, 400);
  assert.equal((await request('POST', '/api/attendance', {
    user_id: legacyId, work_date: date, actual_in: '10:00',
  }, owner)).status, 400);
  assert.equal((await request('POST', `/api/leave/${leaveId}/decide`, { status: 'approved' }, owner)).status, 400);
  assert.equal((await request('POST', `/api/overtime/${overtimeId}/decide`, { status: 'approved' }, owner)).status, 400);
  assert.equal((await request('POST', `/api/late-reviews/${attendanceId}/decide`, { status: 'approved' }, owner)).status, 400);
  assert.equal((await request('PUT', `/api/staff/${legacyId}`, { role: 'staff' }, owner)).status, 200);
  assert.equal(db.prepare('SELECT role FROM users WHERE id=?').get(legacyId).role, 'staff');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM attendance WHERE user_id=?').get(legacyId).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leave_requests WHERE user_id=?').get(legacyId).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM overtime_requests WHERE user_id=?').get(legacyId).n, 1);
});
