'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('attendance corrections require staged approval and preserve a changed original', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-correction-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  const { db, seed } = require('../db.js');
  const A = require('../api.js');
  seed();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const owner = db.prepare("SELECT * FROM users WHERE role='owner'").get();
  const make = (username, role) => {
    const id = A.createStaff(owner, { username, name: username, role,
      hire_date: '2026-01-01', annual_total: 15, password: 'test-pass-12345' }).id;
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    A.setWeeklySchedule(owner, id, { rows: Array.from({ length: 7 }, (_, i) => ({
      weekday: i + 1, is_workday: i < 6,
      work_start: i < 6 ? '10:00' : null, work_end: i < 6 ? '19:00' : null,
    })) });
    return user;
  };
  const manager = make('correction_manager', 'manager');
  const staff = make('correction_staff', 'staff');
  const date = '2026-12-14';
  const request = { work_date: date, actual_in: '10:05', actual_out: '19:00', reason: '출근 누락' };

  assert.throws(() => A.createAttendanceCorrection(owner, request), /권한|대상/);
  const first = A.createAttendanceCorrection(staff, request);
  assert.throws(() => A.createAttendanceCorrection(staff, request), /이미 대기/);
  assert.equal(A.listAttendanceCorrections(staff, { month: '2026-12' }).length, 1);
  assert.throws(() => A.decideAttendanceCorrection(owner, first.id,
    { status: 'approved' }), /권한/);
  assert.throws(() => A.decideAttendanceCorrection(staff, first.id,
    { status: 'approved' }), /권한/);
  assert.deepEqual(A.decideAttendanceCorrection(manager, first.id,
    { status: 'approved' }), { ok: true, status: 'pending', stage: 'pending_owner' });
  assert.equal(A.decideAttendanceCorrection(owner, first.id,
    { status: 'approved' }).status, 'approved');
  assert.equal(db.prepare('SELECT actual_in FROM attendance WHERE user_id=? AND work_date=?')
    .get(staff.id, date).actual_in, '10:05');
  assert.throws(() => A.decideAttendanceCorrection(owner, first.id,
    { status: 'approved' }), /이미 처리/);

  const second = A.createAttendanceCorrection(staff, { ...request, actual_in: '10:07' });
  A.decideAttendanceCorrection(manager, second.id, { status: 'approved' });
  A.upsertAttendance(owner, { user_id: staff.id, work_date: date,
    actual_in: '10:06', actual_out: '19:00' });
  assert.throws(() => A.decideAttendanceCorrection(owner, second.id,
    { status: 'approved' }), /변경/);
  assert.equal(db.prepare('SELECT status FROM attendance_correction_requests WHERE id=?')
    .get(second.id).status, 'pending');
  assert.equal(A.cancelAttendanceCorrection(staff, second.id).status, 'canceled');
  assert.throws(() => A.cancelAttendanceCorrection(manager, second.id), /취소/);

  const ownManager = A.createAttendanceCorrection(manager, {
    work_date: date, actual_in: '10:02', reason: '출근 누락',
  });
  assert.throws(() => A.decideAttendanceCorrection(manager, ownManager.id,
    { status: 'approved' }), /권한/);
  assert.equal(A.decideAttendanceCorrection(owner, ownManager.id,
    { status: 'approved' }).status, 'approved');
  A.upsertAttendance(owner, { user_id: staff.id, work_date: date,
    actual_in: '10:06', actual_out: '19:00', lunch_start: '13:20', lunch_end: '14:30' });
  const lunchPreserved = A.createAttendanceCorrection(staff, {
    ...request, actual_in: '10:08', lunch_start: '', lunch_end: '',
  });
  A.decideAttendanceCorrection(manager, lunchPreserved.id, { status: 'approved' });
  A.decideAttendanceCorrection(owner, lunchPreserved.id, { status: 'approved' });
  const preserved = db.prepare('SELECT lunch_start,lunch_end FROM attendance WHERE user_id=? AND work_date=?')
    .get(staff.id, date);
  assert.equal(preserved.lunch_start, '13:20');
  assert.equal(preserved.lunch_end, '14:30');
  assert.equal(A.listAttendanceCorrections(staff, { month: '2026-12' })
    .every((r) => r.user_id === staff.id), true);
  assert.equal(A.listAttendanceCorrections(manager, { month: '2026-12' }).length, 4);
});
