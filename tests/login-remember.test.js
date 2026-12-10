'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

test('remembered login lasts seven days while ordinary login lasts twelve hours', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-login-test-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  process.env.PORT = '0';
  process.env.HOST = '127.0.0.1';
  const server = require('../server.js');
  const { db } = require('../db.js');
  if (!server.listening) await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const login = async (remember) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'wonjang', password: 'owner-test-12345', remember }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).token;
  };
  const started = Date.now();
  const shortToken = await login(false);
  const longToken = await login(true);
  const expiry = (token) => Date.parse(db.prepare('SELECT expires_at FROM sessions WHERE token=?').get(token).expires_at);
  const minute = 60 * 1000;
  assert.ok(Math.abs(expiry(shortToken) - started - 12 * 60 * minute) < minute);
  assert.ok(Math.abs(expiry(longToken) - started - 7 * 24 * 60 * minute) < minute);
});
