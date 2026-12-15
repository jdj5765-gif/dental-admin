'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

test('staff signup remains pending until manager approval', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-signup-test-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  process.env.PORT = '0';
  process.env.HOST = '127.0.0.1';
  const server = require('../server.js');
  const { db } = require('../db.js');
  if (!server.listening) await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    assert.ok(dir.startsWith(os.tmpdir()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function request(method, route, body, auth) {
    const response = await fetch(base + route, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  }

  const signup = await request('POST', '/api/signup', {
    username: 'self_staff', name: '가입 직원', password: 'pass12345',
    role: 'owner', status: 'active', annual_total: 1000,
  });
  assert.deepEqual(signup, { status: 200, data: { ok: true } });
  assert.equal(db.prepare('SELECT 1 FROM users WHERE username=?').get('self_staff'), undefined);
  const pending = db.prepare('SELECT id,username,pw_hash FROM signup_requests WHERE username=?').get('self_staff');
  assert.ok(pending.id);
  assert.notEqual(pending.pw_hash, 'pass12345');
  assert.equal((await request('POST', '/api/login', { username: 'self_staff', password: 'wrongpass' })).status, 401);
  const waiting = await request('POST', '/api/login', { username: 'self_staff', password: 'pass12345' });
  assert.equal(waiting.status, 403);
  assert.match(waiting.data.error, /승인 대기/);
  assert.equal(waiting.data.token, undefined);
  assert.equal((await request('POST', '/api/signup', { username: 'self_staff', name: '다른 이름', password: 'pass12345' })).status, 400);
  assert.equal((await request('POST', '/api/signup', { username: 'bad', name: '이름', password: 'short' })).status, 400);
  assert.equal((await request('GET', '/api/signup-requests')).status, 401);

  const owner = await request('POST', '/api/login', { username: 'wonjang', password: 'owner-test-12345' });
  const ownerAuth = `Bearer ${owner.data.token}`;
  const listed = await request('GET', '/api/signup-requests', null, ownerAuth);
  assert.equal(listed.status, 200);
  assert.equal(listed.data.length, 1);
  assert.deepEqual(Object.keys(listed.data[0]).sort(), ['created_at', 'id', 'name', 'username']);
  assert.equal((await request('POST', '/api/staff', {
    username: 'self_staff', name: '동일 이름', hire_date: '2026-01-01', password: '1234',
  }, ownerAuth)).status, 400);

  const ordinary = await request('POST', '/api/staff', {
    username: 'ordinary', name: '일반 직원', hire_date: '2026-01-01', password: 'staffpass', annual_total: 15,
  }, ownerAuth);
  assert.equal(ordinary.status, 200);
  const ordinaryLogin = await request('POST', '/api/login', { username: 'ordinary', password: 'staffpass' });
  const staffAuth = `Bearer ${ordinaryLogin.data.token}`;
  assert.equal((await request('GET', '/api/signup-requests', null, staffAuth)).status, 403);
  assert.equal((await request('POST', `/api/signup-requests/${pending.id}/approve`, { hire_date: '2026-02-01' }, staffAuth)).status, 403);
  assert.equal((await request('POST', `/api/signup-requests/${pending.id}/approve`, { hire_date: '2026-02-30' }, ownerAuth)).status, 400);
  assert.equal((await request('POST', `/api/signup-requests/${pending.id}/approve`,
    { hire_date: '2026-02-01', annual_total: 1000 }, ownerAuth)).status, 400);
  assert.equal((await request('POST', `/api/signup-requests/${pending.id}/approve`,
    { hire_date: '2026-02-01', role: 'owner', annual_total: 15 }, ownerAuth)).status, 400);

  const approved = await request('POST', `/api/signup-requests/${pending.id}/approve`,
    { hire_date: '2026-02-01', position: '위생사', annual_total: 15 }, ownerAuth);
  assert.equal(approved.status, 200);
  assert.ok(approved.data.id);
  const user = db.prepare('SELECT role,status,position,hire_date,annual_total FROM users WHERE id=?').get(approved.data.id);
  assert.equal(user.role, 'staff');
  assert.equal(user.status, 'active');
  assert.equal(user.position, '위생사');
  assert.equal(user.hire_date, '2026-02-01');
  assert.equal(user.annual_total, 15);
  assert.ok(db.prepare('SELECT token FROM attendance_badges WHERE user_id=?').get(approved.data.id));
  assert.equal(db.prepare('SELECT 1 FROM signup_requests WHERE id=?').get(pending.id), undefined);
  const activeLogin = await request('POST', '/api/login', { username: 'self_staff', password: 'pass12345' });
  assert.equal(activeLogin.status, 200);
  assert.equal(activeLogin.data.user.role, 'staff');
  assert.equal((await request('GET', `/api/staff/${approved.data.id}/badge`, null,
    `Bearer ${activeLogin.data.token}`)).status, 200);

  assert.equal((await request('POST', '/api/signup', {
    username: 'self_manager', name: '가입 실장', password: 'pass12345', role: 'manager',
  })).status, 200);
  const managerRequestId = db.prepare('SELECT id FROM signup_requests WHERE username=?').get('self_manager').id;
  const managerApproval = await request('POST', `/api/signup-requests/${managerRequestId}/approve`,
    { hire_date: '2026-02-02', role: 'manager', annual_total: 15 }, ownerAuth);
  assert.equal(managerApproval.status, 200);
  assert.equal(db.prepare('SELECT role FROM users WHERE id=?').get(managerApproval.data.id).role, 'manager');
  const managerLogin = await request('POST', '/api/login',
    { username: 'self_manager', password: 'pass12345' });
  assert.equal(managerLogin.data.user.role, 'manager');
  const managerAuth = `Bearer ${managerLogin.data.token}`;
  assert.equal((await request('POST', '/api/signup', {
    username: 'managed_signup', name: '실장 승인 직원', password: 'pass12345',
  })).status, 200);
  const managedRequestId = db.prepare('SELECT id FROM signup_requests WHERE username=?').get('managed_signup').id;
  assert.equal((await request('POST', `/api/signup-requests/${managedRequestId}/approve`,
    { hire_date: '2026-02-03', role: 'manager', annual_total: 15 }, managerAuth)).status, 403);
  const managedApproval = await request('POST', `/api/signup-requests/${managedRequestId}/approve`,
    { hire_date: '2026-02-03', role: 'staff', annual_total: 15 }, managerAuth);
  assert.equal(managedApproval.status, 200);
  assert.equal(db.prepare('SELECT role FROM users WHERE id=?').get(managedApproval.data.id).role, 'staff');

  assert.equal((await request('POST', '/api/signup', {
    username: 'reject_me', name: '거절 직원', password: 'pass12345',
  })).status, 200);
  const rejectId = db.prepare('SELECT id FROM signup_requests WHERE username=?').get('reject_me').id;
  assert.equal((await request('POST', `/api/signup-requests/${rejectId}/reject`, {}, staffAuth)).status, 403);
  assert.deepEqual(await request('POST', `/api/signup-requests/${rejectId}/reject`, {}, ownerAuth),
    { status: 200, data: { ok: true } });
  assert.equal(db.prepare('SELECT 1 FROM signup_requests WHERE id=?').get(rejectId), undefined);
  assert.equal((await request('POST', '/api/signup', {
    username: 'reject_me', name: '재신청 직원', password: 'pass12345',
  })).status, 200);
  const sample = db.prepare('SELECT pw_salt,pw_hash FROM signup_requests WHERE username=?').get('reject_me');
  const insert = db.prepare('INSERT INTO signup_requests (username,name,pw_salt,pw_hash) VALUES (?,?,?,?)');
  for (let i = 0; i < 99; i++) insert.run(`pending_${i}`, '대기 직원', sample.pw_salt, sample.pw_hash);
  assert.equal((await request('POST', '/api/signup', {
    username: 'over_cap', name: '대기 직원', password: 'pass12345',
  })).status, 429);
  assert.equal((await request('POST', `/api/staff/${ordinary.data.id}/password`,
    { password: 'temporary-pass-123' }, ownerAuth)).status, 200);
  const resetLogin = await request('POST', '/api/login',
    { username: 'ordinary', password: 'temporary-pass-123' });
  assert.equal(resetLogin.data.user.must_change_password, true);
  const resetAuth = `Bearer ${resetLogin.data.token}`;
  assert.equal((await request('GET', '/api/staff', null, resetAuth)).status, 403);
  assert.equal((await request('POST', `/api/staff/${ordinary.data.id}/password`,
    { password: 'personal-pass-123' }, resetAuth)).status, 200);
  const changedLogin = await request('POST', '/api/login',
    { username: 'ordinary', password: 'personal-pass-123' });
  assert.equal(changedLogin.data.user.must_change_password, false);
});
