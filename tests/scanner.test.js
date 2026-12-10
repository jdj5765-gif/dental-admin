'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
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
      is_workday: true, work_start: '09:00', work_end: '18:00' })) }, ownerAuth);
  assert.equal(weekly.status, 200);
  const year = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 4);
  assert.equal((await request('POST', '/api/holidays',
    { work_date: `${year}-01-01`, name: '신정' }, ownerAuth)).status, 200);
  assert.equal((await request('POST', `/api/holiday-years/${year}/confirm`, {}, ownerAuth)).status, 200);
  const originalBadge = db.prepare('SELECT token,qr_secret FROM attendance_badges WHERE user_id=?').get(id);
  const original = originalBadge.token;
  assert.notEqual(originalBadge.qr_secret, original);
  assert.match(original, /^DBA1\.[A-Za-z0-9_-]{43}$/);

  const staffLogin = await request('POST', '/api/login', { username: 'badge_test', password: 'test1234' });
  const staffAuth = `Bearer ${staffLogin.data.token}`;
  assert.equal((await request('GET', `/api/staff/${id}/badge`, null, ownerAuth)).status, 403);
  const badge = await request('GET', `/api/staff/${id}/badge`, null, staffAuth);
  assert.equal(badge.status, 200);
  assert.match(badge.data.svg, /<svg/);
  assert.ok(badge.data.expires_at);
  const codeFor = (secret, expiresAt) => {
    const message = `${id}.${Math.floor(Date.parse(expiresAt) / 1000)}`;
    return `DBA2.${message}.${crypto.createHmac('sha256', secret).update(message).digest('base64url')}`;
  };
  assert.equal(badge.data.svg, await QRCode.toString(codeFor(originalBadge.qr_secret, badge.data.expires_at),
    { type: 'svg', width: 256, margin: 2 }));
  assert.equal((await request('GET', '/api/staff/1/badge', null, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/scanner/session', {}, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/scanner/revoke-all', {}, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/attendance/check-in', { work_date: '1999-01-01', time: '23:59' }, staffAuth)).status, 403);
  assert.equal((await request('POST', '/api/attendance/check-out', { work_date: '1999-01-01', time: '23:59' }, staffAuth)).status, 403);

  assert.equal((await request('POST', '/api/attendance/check-in', { work_date: '1999-01-01', time: '23:59' }, ownerAuth)).status, 400);
  assert.equal((await request('POST', '/api/attendance/check-in', {}, ownerAuth)).status, 400);
  assert.equal(db.prepare('SELECT 1 FROM attendance WHERE user_id=1 AND work_date=?').get('1999-01-01'), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM attendance WHERE user_id=1').get().n, 0);
  assert.equal((await request('POST', '/api/attendance/check-out', { work_date: '1999-01-01', time: '23:59' }, ownerAuth)).status, 400);
  assert.equal((await request('POST', '/api/attendance/check-out', {}, ownerAuth)).status, 400);

  const rotated = await request('POST', `/api/staff/${id}/badge/rotate`, {}, ownerAuth);
  assert.equal(rotated.status, 200);
  assert.equal(rotated.data.ok, true);
  assert.equal(rotated.data.svg, undefined);
  const replacementBadge = db.prepare('SELECT token,qr_secret FROM attendance_badges WHERE user_id=?').get(id);
  assert.notEqual(original, replacementBadge.token);
  assert.notEqual(originalBadge.qr_secret, replacementBadge.qr_secret);
  const newBadge = await request('GET', `/api/staff/${id}/badge`, null, staffAuth);
  assert.equal(newBadge.status, 200);
  const activeCode = codeFor(replacementBadge.qr_secret, newBadge.data.expires_at);

  const paired = await request('POST', '/api/scanner/session', {}, ownerAuth);
  assert.equal(paired.status, 200);
  assert.ok(paired.data.expires_at);
  const scannerAuth = `Scanner ${paired.data.token}`;
  assert.equal((await request('GET', '/api/staff', null, scannerAuth)).status, 401);
  assert.equal((await request('POST', '/api/attendance/scan', { code: original }, scannerAuth)).status, 400);
  // 이전 인쇄 QR을 가진 사람이 현재 유효한 만료 시각으로 DBA2를 위조해도 실패한다.
  assert.equal((await request('POST', '/api/attendance/scan',
    { code: codeFor(original, newBadge.data.expires_at) }, scannerAuth)).status, 400);
  assert.equal((await request('POST', '/api/attendance/scan',
    { code: codeFor(originalBadge.qr_secret, newBadge.data.expires_at) }, scannerAuth)).status, 400);
  const expiredCode = codeFor(replacementBadge.qr_secret, new Date(Date.now() - 1000).toISOString());
  assert.equal((await request('POST', '/api/attendance/scan', { code: expiredCode }, scannerAuth)).status, 400);
  const parts = activeCode.split('.');
  parts[3] = `${parts[3][0] === 'A' ? 'B' : 'A'}${parts[3].slice(1)}`;
  assert.equal((await request('POST', '/api/attendance/scan', { code: parts.join('.') }, scannerAuth)).status, 400);

  const first = await request('POST', '/api/attendance/scan', { code: activeCode }, scannerAuth);
  assert.equal(first.status, 200);
  assert.equal(first.data.action, 'check-in');
  assert.equal(first.data.name, '테스트 직원');
  assert.equal((await request('POST', '/api/attendance/scan', { code: activeCode }, scannerAuth)).status, 400);
  const row = db.prepare('SELECT actual_in,actual_out FROM attendance WHERE user_id=? AND work_date=?')
    .get(id, first.data.date);
  assert.equal(row.actual_in, first.data.time);
  assert.equal(row.actual_out, null);

  const past = new Date(Date.now() - 3 * 60 * 1000).toISOString();
  db.prepare('UPDATE attendance_scans SET scanned_at=? WHERE user_id=?').run(past, id);
  const second = await request('POST', '/api/attendance/scan', { code: activeCode }, scannerAuth);
  assert.equal(second.status, 200);
  assert.equal(second.data.action, 'check-out');
  db.prepare('UPDATE attendance_scans SET scanned_at=? WHERE user_id=?').run(past, id);
  assert.equal((await request('POST', '/api/attendance/scan', { code: activeCode }, scannerAuth)).status, 400);
  const finished = db.prepare('SELECT actual_out FROM attendance WHERE user_id=? AND work_date=?')
    .get(id, first.data.date);
  assert.equal(finished.actual_out, second.data.time);

  assert.equal((await request('POST', '/api/scanner/logout', {}, scannerAuth)).status, 200);
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacementBadge.token }, scannerAuth)).status, 401);

  const expired = await request('POST', '/api/scanner/session', {}, ownerAuth);
  db.prepare('UPDATE scanner_sessions SET expires_at=? WHERE token_hash=?')
    .run('2000-01-01T00:00:00.000Z', require('node:crypto').createHash('sha256').update(expired.data.token).digest('hex'));
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacementBadge.token }, `Scanner ${expired.data.token}`)).status, 401);

  const lost = await request('POST', '/api/scanner/session', {}, ownerAuth);
  const revoke = await request('POST', '/api/scanner/revoke-all', {}, ownerAuth);
  assert.equal(revoke.status, 200);
  assert.equal(revoke.data.revoked, 1);
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacementBadge.token }, `Scanner ${lost.data.token}`)).status, 401);

  const pairedBeforePasswordChange = await request('POST', '/api/scanner/session', {}, ownerAuth);
  assert.equal((await request('POST', '/api/staff/1/password',
    { password: 'new-owner-pass-12345' }, ownerAuth)).status, 200);
  assert.equal((await request('GET', '/api/me', null, ownerAuth)).status, 401);
  assert.equal((await request('POST', '/api/attendance/scan', { code: replacementBadge.token },
    `Scanner ${pairedBeforePasswordChange.data.token}`)).status, 401);
  assert.equal((await request('POST', '/api/login',
    { username: 'wonjang', password: 'new-owner-pass-12345' })).status, 200);
});
