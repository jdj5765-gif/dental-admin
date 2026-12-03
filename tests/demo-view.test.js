'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('demo viewer can read HR data but cannot change it or issue a badge', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-demo-view-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  process.env.DENTAL_DEMO_VIEW_PASSWORD = 'viewer-test-12345';
  process.env.PORT = '0';
  process.env.HOST = '127.0.0.1';
  execFileSync(process.execPath, [path.join(__dirname, '..', 'seed-demo.js')], { env: process.env });
  const server = require('../server.js');
  const { db } = require('../db.js');
  if (!server.listening) await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'demo_view', password: 'viewer-test-12345' }),
  });
  assert.equal(login.status, 200);
  const { token, user } = await login.json();
  const auth = { Authorization: `Bearer ${token}` };
  assert.equal((await fetch(`${base}/api/dashboard`, { headers: auth })).status, 200);
  assert.equal((await fetch(`${base}/api/staff/${user.id}/badge`, { headers: auth })).status, 403);
  assert.equal((await fetch(`${base}/api/leave`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'annual', start_date: '2026-12-21' }),
  })).status, 403);
  assert.equal((await fetch(`${base}/api/overtime`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ work_date: '2026-12-21', start_time: '18:00', end_time: '19:00' }),
  })).status, 403);
  assert.equal((await fetch(`${base}/api/logout`, { method: 'POST', headers: auth })).status, 200);
});
