'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('weekly schedule copy is atomic, role scoped, and skips unchanged targets', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-bulk-schedule-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  const { db, seed } = require('../db.js');
  const A = require('../api.js');
  seed();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const owner = db.prepare("SELECT * FROM users WHERE role='owner'").get();
  const make = (username, name, role = 'staff') => {
    const id = A.createStaff(owner, { username, name, role, hire_date: '2026-01-01',
      annual_total: 15, password: 'test-pass-12345' }).id;
    return db.prepare('SELECT * FROM users WHERE id=?').get(id);
  };
  const source = make('bulk_source', '원본 직원');
  const first = make('bulk_first', '첫째 직원');
  const second = make('bulk_second', '둘째 직원');
  const manager = make('bulk_manager', '테스트 실장', 'manager');
  const rows = Array.from({ length: 7 }, (_, index) => ({ weekday: index + 1,
    is_workday: index < 6, work_start: index < 6 ? '10:00' : null,
    work_end: index < 6 ? '19:00' : null }));
  A.setWeeklySchedule(owner, source.id, { rows });
  assert.throws(() => A.copyWeeklySchedule(first,
    { source_user_id: source.id, target_user_ids: [second.id] }), /권한/);
  assert.throws(() => A.copyWeeklySchedule(manager,
    { source_user_id: source.id, target_user_ids: [manager.id] }), /권한/);
  assert.throws(() => A.copyWeeklySchedule(owner,
    { source_user_id: first.id, target_user_ids: [second.id] }), /먼저 설정/);
  assert.throws(() => A.copyWeeklySchedule(owner,
    { source_user_id: source.id, target_user_ids: [first.id, first.id] }), /중복/);

  const leave = db.prepare(`INSERT INTO leave_requests
    (user_id,type,start_date,end_date,hours,days,reason,status)
    VALUES (?,'annual','2030-01-02','2030-01-02',0,1,'테스트','pending')`).run(second.id);
  assert.throws(() => A.copyWeeklySchedule(owner,
    { source_user_id: source.id, target_user_ids: [first.id, second.id] }), /연차/);
  assert.equal(A.getWeeklySchedule(owner, first.id).configured, false);
  db.prepare("UPDATE leave_requests SET status='canceled' WHERE id=?").run(leave.lastInsertRowid);

  assert.deepEqual(A.copyWeeklySchedule(owner,
    { source_user_id: source.id, target_user_ids: [first.id, second.id] }),
    { updated: 2, unchanged: 0 });
  assert.deepEqual(A.getWeeklySchedule(owner, first.id).rows,
    A.getWeeklySchedule(owner, source.id).rows);
  assert.deepEqual(A.copyWeeklySchedule(owner,
    { source_user_id: source.id, target_user_ids: [first.id] }),
    { updated: 0, unchanged: 1 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='schedule.weekly-copy'").get().n, 2);
  assert.deepEqual(A.copyWeeklySchedule(manager,
    { source_user_id: source.id, target_user_ids: [second.id] }),
    { updated: 0, unchanged: 1 });
});
