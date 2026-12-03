'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

test('QR attendance is scoped, one-way, and revocable', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-qr-test-'));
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

  const request = async (method, route, body, auth) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };

  const ownerLogin = await request('POST', '/api/login', { username: 'wonjang', password: 'owner-test-12345' });
  assert.equal(ownerLogin.status, 200);
  const ownerAuth = `Bearer ${ownerLogin.data.token}`;
  const created = await request('POST', '/api/staff', {
    username: 'badge_test', name: '테스트 직원', hire_date: '2026-01-01', password: 'test1234', annual_total: 15,
  }, ownerAuth);
  assert.equal(created.status, 200);
  const id = created.data.id;
  const weekly = await request('PUT', `/api/staff/${id}/weekly-schedule`, { rows:
    Array.from({ length: 7 }, (_, index) => ({ weekday: index + 1,
      is_workday: index < 5, work_start: index < 5 ? '09:00' : null,
      work_end: index < 5 ? '18:00' : null })) }, ownerAuth);
  assert.equal(weekly.status, 200);
  const year = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 4);
  assert.equal((await request('POST', '/api/holidays',
    { work_date: `${year}-01-01`, name: '신정' }, ownerAuth)).status, 200);
  assert.equal((await request('POST', `/api/holiday-years/${year}/confirm`, {}, ownerAuth)).status, 200);
  const original = db.prepare('SELECT token FROM attendance_badges WHERE user_id=?').get(id).token;
  assert.match(original, /^DBA1\.[A-Za-z0-9_-]{43}$/);

  const badge = await request('GET', `/api/staff/${id}/badge`, null, ownerAuth);
  assert.equal(badge.status, 200);
  assert.match(badge.data.svg, /<svg/);
  assert.ok(badge.data.issued_at);

  const staffLogin = await request('POST', '/api/login', { username: 'badge_test', password: 'test1234' });
  const staffAuth = `Bearer ${staffLogin.data.token}`;
  assert.equal((await request('GET', '/api/staff/1/badge', null, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/scanner/session', {}, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/scanner/revoke-all', {}, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/attendance/check-in', { work_date: '1999-01-01', time: '23:59' }, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/attendance/check-out', { work_date: '1999-01-01', time: '23:59' }, staffAuth)).status, 403);

  const manualIn = await request('POST', '/api/attendance/check-in', { work_date: '1999-01-01', time: '23:59' }, ownerAuth);
  assert.equal(manualIn.status, 200);
  assert.equal((await request('POST', '/api/attendance/check-in', {}, ownerAuth)).status, 400);
  assert.equal(db.prepare('SELECT 1 FROM attendance WHERE user_id=1 AND work_date=?').get('1999-01-01'), undefined);
  const ownerDate = require('../lib.js').today();
  assert.equal(db.prepare('SELECT actual_in FROM attendance WHERE user_id=1 AND work_date=?').get(ownerDate).actual_in, manualIn.data.time);
  const manualOut = await request('POST', '/api/attendance/check-out', { work_date: '1999-01-01', time: '23:59' }, ownerAuth);
  assert.equal(manualOut.status, 200);
  assert.equal((await request('POST', '/api/attendance/check-out', {}, ownerAuth)).status, 400);

  const rotated = await request('POST', `/api/staff/${id}/badge/rotate`, {}, ownerAuth);
  assert.equal(rotated.status, 200);
  const replacement = db.prepare('SELECT token FROM attendance_badges WHERE user_id=?').get(id).token;
  assert.notEqual(original, replacement);

  const paired = await request('POST', '/api/scanner/session', {}, ownerAuth);
  assert.equal(paired.status, 200);
  assert.ok(paired.data.expires_at);
  const scannerAuth = `Scanner ${paired.data.token}`;
  assert.equal((await request('GET', '/api/staff', null, scannerAuth)).status, 401);
  assert.equal((await request('POST', '/api/attendance/scan', { code: original }, scannerAuth)).status, 400);

  const first = await request('POST', '/api/attendance/scan', { code: replacement }, scannerAuth);
  assert.equal(first.status, 200);
  assert.equal(first.data.action, 'check-in');
  assert.equal(first.data.name, '테스트 직원');
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacement }, scannerAuth)).status, 400);
  const row = db.prepare('SELECT actual_in,actual_out FROM attendance WHERE user_id=? AND work_date=?')
    .get(id, first.data.date);
  assert.equal(row.actual_in, first.data.time);
  assert.equal(row.actual_out, null);

  const past = new Date(Date.now() - 3 * 60 * 1000).toISOString();
  db.prepare('UPDATE attendance_scans SET scanned_at=? WHERE user_id=?').run(past, id);
  const second = await request('POST', '/api/attendance/scan', { code: replacement }, scannerAuth);
  assert.equal(second.status, 200);
  assert.equal(second.data.action, 'check-out');
  db.prepare('UPDATE attendance_scans SET scanned_at=? WHERE user_id=?').run(past, id);
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacement }, scannerAuth)).status, 400);
  const finished = db.prepare('SELECT actual_out FROM attendance WHERE user_id=? AND work_date=?')
    .get(id, first.data.date);
  assert.equal(finished.actual_out, second.data.time);

  assert.equal((await request('POST', '/api/scanner/logout', {}, scannerAuth)).status, 200);
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacement }, scannerAuth)).status, 401);

  const expired = await request('POST', '/api/scanner/session', {}, ownerAuth);
  db.prepare('UPDATE scanner_sessions SET expires_at=? WHERE token_hash=?')
    .run('2000-01-01T00:00:00.000Z', require('node:crypto').createHash('sha256').update(expired.data.token).digest('hex'));
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacement }, `Scanner ${expired.data.token}`)).status, 401);

  const lost = await request('POST', '/api/scanner/session', {}, ownerAuth);
  const revoke = await request('POST', '/api/scanner/revoke-all', {}, ownerAuth);
  assert.equal(revoke.status, 200);
  assert.equal(revoke.data.revoked, 1);
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacement }, `Scanner ${lost.data.token}`)).status, 401);

  const pairedBeforePasswordChange = await request('POST', '/api/scanner/session', {}, ownerAuth);
  assert.equal((await request('POST', '/api/staff/1/password',
    { password: 'new-owner-pass-12345' }, ownerAuth)).status, 200);
  assert.equal((await request('GET', '/api/me', null, ownerAuth)).status, 401);
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacement },
    `Scanner ${pairedBeforePasswordChange.data.token}`)).status, 401);
  assert.equal((await request('POST', '/api/login',
    { username: 'wonjang', password: 'new-owner-pass-12345' })).status, 200);
});
