'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

test('legacy users migrate and three roles enforce attendance permissions', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-roles-test-'));
  const dbPath = path.join(dir, 'data.db');
  const old = new DatabaseSync(dbPath);
  old.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner','manager','staff')),
      position TEXT NOT NULL DEFAULT '', hire_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','leave','resigned')),
      work_start TEXT NOT NULL DEFAULT '09:00', work_end TEXT NOT NULL DEFAULT '18:00',
      work_days TEXT NOT NULL DEFAULT '1,2,3,4,5', annual_total REAL NOT NULL DEFAULT 15,
      pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      work_date TEXT NOT NULL, scheduled_in TEXT NOT NULL, actual_in TEXT, actual_out TEXT,
      late_minutes INTEGER NOT NULL DEFAULT 0, late_reason TEXT NOT NULL DEFAULT '',
      excused INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
      updated_by INTEGER REFERENCES users(id), updated_at TEXT,
      UNIQUE(user_id,work_date)
    );`);
  const salt = 'legacy-salt';
  const hash = crypto.scryptSync('legacy-pass', salt, 64).toString('hex');
  old.prepare(`INSERT INTO users (id,username,name,role,hire_date,pw_salt,pw_hash)
    VALUES (7,'legacy_owner','기존 대표원장','owner','2020-01-01',?,?)`).run(salt, hash);
  old.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)')
    .run('legacy-session', 7, new Date(Date.now() + 3600000).toISOString());
  old.prepare(`INSERT INTO attendance (user_id,work_date,scheduled_in,actual_in)
    VALUES (7,'2026-11-30','09:00','09:03')`).run();
  old.close();

  process.env.DENTAL_DB_PATH = dbPath;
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

  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('SELECT actual_in FROM attendance WHERE user_id=7').get().actual_in, '09:03');
  assert.equal(db.prepare('SELECT user_id FROM sessions WHERE token=?').get('legacy-session').user_id, 7);
  async function request(method, route, body, auth) {
    const response = await fetch(base + route, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  }
  assert.equal((await request('GET', '/api/me', null, 'Bearer legacy-session')).data.user.id, 7);
  const ownerLogin = await request('POST', '/api/login',
    { username: 'legacy_owner', password: 'legacy-pass' });
  assert.equal(ownerLogin.status, 200);
  const owner = `Bearer ${ownerLogin.data.token}`;
  async function create(username, role) {
    const created = await request('POST', '/api/staff', {
      username, name: username, role, hire_date: '2026-01-01', password: 'pass12345', annual_total: 15,
    }, owner);
    assert.equal(created.status, 200);
    const login = await request('POST', '/api/login', { username, password: 'pass12345' });
    assert.equal(login.status, 200);
    return { id: created.data.id, auth: `Bearer ${login.data.token}` };
  }
  const manager = await create('manager_one', 'manager');
  const staff = await create('staff_one', 'staff');
  assert.ok(staff.id > 7);
  assert.equal((await request('GET', '/api/me', null, staff.auth)).data.user.role, 'staff');

  assert.equal((await request('POST', '/api/staff', {
    username: 'retired_role', name: '기존 원장', role: 'director', hire_date: '2026-01-01',
    password: 'pass12345', annual_total: 15,
  }, owner)).status, 400);
  assert.throws(() => db.prepare(`INSERT INTO users
    (username,name,role,hire_date,pw_salt,pw_hash) VALUES ('direct_db','기존 원장','director','2026-01-01',?,?)`)
    .run(salt, hash), /원장 권한/);

  assert.equal((await request('POST', '/api/staff', {
    username: 'elevated', name: '가짜 원장', role: 'director', hire_date: '2026-01-01',
  }, manager.auth)).status, 400);
  assert.equal((await request('POST', '/api/staff', {
    username: 'elevated_owner', name: '가짜 대표원장', role: 'owner', hire_date: '2026-01-01',
  }, manager.auth)).status, 403);
  assert.equal((await request('PUT', `/api/staff/${staff.id}`, { role: 'manager' }, manager.auth)).status, 403);
  assert.equal((await request('PUT', `/api/staff/${staff.id}`, { role: 'director' }, owner)).status, 400);
  assert.equal((await request('POST', '/api/staff', {
    username: 'manager_staff', name: '새 직원', role: 'staff', hire_date: '2026-01-01', password: 'staff-test-12345', annual_total: 15,
  }, manager.auth)).status, 200);
  assert.equal((await request('POST', '/api/staff', {
    username: 'staff_creates_staff', name: '새 직원', role: 'staff', hire_date: '2026-01-01',
  }, staff.auth)).status, 403);

  const date = new Date().toLocaleDateString('sv-SE');
  const row = { user_id: staff.id, work_date: date, actual_in: '09:01', actual_out: '18:00' };
  assert.equal((await request('GET', '/api/staff/7/badge', null, owner)).status, 400);
  assert.equal((await request('POST', '/api/attendance/check-in', {}, owner)).status, 400);
  assert.equal((await request('POST', '/api/attendance/check-out', {}, owner)).status, 400);
  assert.equal((await request('POST', '/api/attendance', { ...row, user_id: 7 }, owner)).status, 400);
  assert.equal((await request('POST', '/api/overtime', {
    user_id: 7, work_date: date, start_time: '18:00', end_time: '19:00',
  }, owner)).status, 400);
  assert.equal((await request('PUT', '/api/staff/7/weekly-schedule', { rows: [] }, owner)).status, 400);
  assert.equal((await request('PUT', '/api/staff/7', { work_start: '10:00' }, owner)).status, 400);
  assert.equal((await request('GET', '/api/dashboard', null, owner)).data.myToday, null);
  assert.equal((await request('POST', '/api/attendance', row, staff.auth)).status, 403);
  assert.equal((await request('POST', '/api/attendance/check-in', {}, staff.auth)).status, 403);
  assert.equal((await request('POST', '/api/attendance/check-out', {}, staff.auth)).status, 403);
  assert.equal((await request('POST', '/api/attendance', row, manager.auth)).status, 200);
  assert.equal((await request('POST', '/api/attendance', { ...row, actual_in: '09:02' }, owner)).status, 200);
  const staffAttendance = await request('GET', `/api/attendance?month=${date.slice(0, 7)}`, null, staff.auth);
  assert.equal(staffAttendance.status, 200);
  assert.ok(staffAttendance.data.every((r) => r.user_id === staff.id));
  assert.ok((await request('GET', '/api/staff', null, staff.auth)).data.every((r) => r.id === staff.id));
  assert.equal((await request('GET', '/api/dashboard', null, staff.auth)).status, 200);
  assert.equal((await request('GET', '/api/leave', null, staff.auth)).status, 200);
  assert.equal((await request('GET', '/api/overtime', null, staff.auth)).status, 200);
  assert.equal((await request('GET', '/api/stats', null, staff.auth)).status, 403);
  assert.equal((await request('GET', '/api/stats/monthly', null, staff.auth)).status, 403);
  assert.equal((await request('GET', '/api/settings', null, staff.auth)).status, 403);
  assert.equal((await request('POST', '/api/stats', { stat_date: date }, staff.auth)).status, 403);
  assert.equal((await request('PUT', '/api/settings', { clinic_name: '변경' }, staff.auth)).status, 403);
  assert.equal((await request('GET', '/api/audit', null, staff.auth)).status, 403);
  assert.equal((await request('POST', '/api/scanner/session', {}, staff.auth)).status, 403);
  assert.equal((await request('GET', '/api/signup-requests', null, staff.auth)).status, 403);
  assert.equal((await request('GET', `/api/staff/${manager.id}/badge`, null, staff.auth)).status, 403);
  assert.equal((await request('GET', `/api/staff/${staff.id}/badge`, null, staff.auth)).status, 200);

  assert.equal((await request('PUT', `/api/staff/${manager.id}`, { status: 'resigned' }, owner)).status, 200);
  assert.equal((await request('POST', '/api/attendance', row, manager.auth)).status, 401);
});
