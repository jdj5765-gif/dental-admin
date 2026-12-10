'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('legacy SQLite printed badges gain independent private QR secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-badge-migration-'));
  const env = { ...process.env, DENTAL_DB_PATH: path.join(dir, 'data.db'),
    DENTAL_OWNER_PASSWORD: 'owner-test-12345' };
  const repo = path.join(__dirname, '..');
  try {
    execFileSync(process.execPath, ['-e', `
      const {db}=require('./db.js');
      db.exec('DROP TABLE attendance_badges;');
      db.exec('CREATE TABLE attendance_badges (user_id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, issued_at TEXT NOT NULL);');
      db.prepare('INSERT INTO attendance_badges VALUES (?,?,?)').run(1,'DBA1.legacy-printed',new Date().toISOString());
      db.close();
    `], { cwd: repo, env });
    const migrated = JSON.parse(execFileSync(process.execPath, ['-e', `
      const {db}=require('./db.js');
      process.stdout.write(JSON.stringify(db.prepare('SELECT token,qr_secret FROM attendance_badges WHERE user_id=1').get()));
      db.close();
    `], { cwd: repo, env, encoding: 'utf8' }));
    assert.equal(migrated.token, 'DBA1.legacy-printed');
    assert.match(migrated.qr_secret, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(migrated.qr_secret, migrated.token);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
