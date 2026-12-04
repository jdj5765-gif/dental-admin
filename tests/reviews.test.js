'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('overtime and lateness require manager then owner; own records follow role path', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-reviews-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  const { db, seed } = require('../db.js');
  const A = require('../api.js');
  seed();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const owner = db.prepare("SELECT * FROM users WHERE role='owner'").get();
  const create = (username, name, role) => {
    const id = A.createStaff(owner, { username, name, role, hire_date: '2026-01-01',
      annual_total: 15, password: 'long-test-pass-123' }).id;
    return db.prepare('SELECT * FROM users WHERE id=?').get(id);
  };
  const manager = create('test_manager', '테스트 실장', 'manager');
  const staff = create('test_staff', '테스트 직원', 'staff');
  const otherStaff = create('test_other_staff', '다른 직원', 'staff');
  const date = '2026-12-03';

  const overtime = A.createOvertime(staff, { work_date: date, start_time: '18:00',
    end_time: '19:30', reason: '마감' });
  assert.equal(overtime.status, 'pending');
  assert.throws(() => A.decide('overtime', owner, overtime.id, { status: 'approved' }), /실장 확인/);
  assert.throws(() => A.decide('overtime', otherStaff, overtime.id, { status: 'approved' }), /권한/);
  assert.equal(A.decide('overtime', manager, overtime.id, { status: 'approved' }).status, 'manager_confirmed');
  assert.equal(db.prepare('SELECT status FROM overtime_requests WHERE id=?').get(overtime.id).status, 'pending');
  assert.equal(A.decide('overtime', owner, overtime.id, { status: 'approved' }).status, 'approved');
  assert.equal(A.overtimeSummary(staff).approved_minutes, 90);
  assert.equal(A.overtimeSummary(manager).approved_minutes, 0);
  const correction = { work_date: date, user_id: staff.id, start_time: '18:00',
    end_time: '20:00', reason: '마감 정정' };
  assert.throws(() => A.createOvertime(manager, correction), /승인 초기화/);
  assert.throws(() => A.createOvertime(staff, { ...correction, confirm_correction: true }), /승인 초기화/);
  assert.equal(A.createOvertime(manager, { ...correction, confirm_correction: true }).status, 'pending');
  assert.equal(A.overtimeSummary(staff).approved_minutes, 0);
  assert.equal(db.prepare('SELECT manager_confirmed_by FROM overtime_requests WHERE id=?')
    .get(overtime.id).manager_confirmed_by, null);
  assert.throws(() => A.decide('overtime', owner, overtime.id, { status: 'approved' }), /실장 확인/);
  assert.equal(A.createOvertime(manager, { work_date: date, start_time: '18:00',
    end_time: '19:00' }).status, 'pending');
  const ownManagerOvertime = db.prepare(`SELECT id FROM overtime_requests WHERE user_id=?`).get(manager.id);
  assert.throws(() => A.decide('overtime', manager, ownManagerOvertime.id, { status: 'approved' }), /권한/);
  A.decide('overtime', owner, ownManagerOvertime.id, { status: 'approved' });
  assert.equal(A.createOvertime(owner, { work_date: date, start_time: '18:00',
    end_time: '19:00' }).status, 'recorded');
  assert.equal(A.overtimeSummary(owner).approved_minutes, 60);
  assert.equal(A.overtimeSummary(manager).approved_minutes, 60);

  A.upsertAttendance(manager, { user_id: staff.id, work_date: date,
    actual_in: '10:30', actual_out: '19:00' });
  const review = A.listLateReviews(owner, { month: '2026-12' }).find((r) => r.user_id === staff.id);
  assert.equal(review.status, 'pending');
  assert.throws(() => A.decideLateReview(owner, review.attendance_id, { status: 'approved' }), /실장 확인/);
  assert.equal(A.decideLateReview(manager, review.attendance_id, { status: 'approved' }).status,
    'manager_confirmed');
  assert.equal(A.decideLateReview(owner, review.attendance_id, { status: 'rejected' }).status, 'rejected');
  assert.equal(db.prepare('SELECT excused FROM attendance WHERE id=?').get(review.attendance_id).excused, 1);
  A.upsertAttendance(manager, { user_id: staff.id, work_date: date, actual_in: '10:31',
    actual_out: '19:00' });
  const revised = db.prepare('SELECT * FROM late_reviews WHERE attendance_id=?').get(review.attendance_id);
  assert.equal(revised.status, 'pending');
  assert.equal(revised.manager_confirmed_by, null);
  assert.equal(db.prepare('SELECT excused FROM attendance WHERE id=?').get(review.attendance_id).excused, 0);

  A.upsertAttendance(owner, { user_id: manager.id, work_date: date, actual_in: '10:30' });
  const managerReview = A.listLateReviews(owner, { month: '2026-12' }).find((r) => r.user_id === manager.id);
  assert.equal(managerReview.approval_path, 'owner_only');
  assert.equal(A.decideLateReview(owner, managerReview.attendance_id, { status: 'approved' }).status, 'approved');
  A.upsertAttendance(owner, { user_id: owner.id, work_date: date, actual_in: '10:30' });
  const ownerReview = A.listLateReviews(owner, { month: '2026-12' }).find((r) => r.user_id === owner.id);
  assert.equal(ownerReview.status, 'recorded');
  assert.equal(ownerReview.final_confirmed_by, null);
});
