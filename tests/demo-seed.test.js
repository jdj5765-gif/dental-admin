'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('fresh demo seed creates only fake HR data and repeat start preserves it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-demo-seed-'));
  const dbPath = path.join(dir, 'data.db');
  const env = {
    ...process.env,
    DENTAL_DB_PATH: dbPath,
    DENTAL_OWNER_PASSWORD: 'owner-test-12345',
    DENTAL_DEMO_VIEW_PASSWORD: 'viewer-test-12345',
  };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(__dirname, '..', 'seed-demo.js');
  execFileSync(process.execPath, [script], { env });
  const db = new DatabaseSync(dbPath);
  const first = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  assert.ok(first >= 5);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM patient_stats').get().n, 0);
  assert.ok(db.prepare("SELECT 1 FROM users WHERE username='demo_view' AND role='director'").get());
  db.close();
  execFileSync(process.execPath, [script], { env });
  const after = new DatabaseSync(dbPath);
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM users').get().n, first);
  after.close();
});
