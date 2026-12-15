'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('leave balances are yearly and approval cannot overbook', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-leave-year-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  const { db, seed } = require('../db.js');
  const A = require('../api.js');
  const L = require('../lib.js');
  seed();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const owner = db.prepare("SELECT * FROM users WHERE username='wonjang'").get();
  const managerId = A.createStaff(owner,{username:'leave_manager',name:'연차 실장',role:'manager',
    hire_date:'2026-01-01',annual_total:15,password:'manager-test-12345'}).id;
  const manager = db.prepare('SELECT * FROM users WHERE id=?').get(managerId);
  const id = A.createStaff(owner, {
    username: 'leave_staff', name: '연차 직원', hire_date: '2026-01-01',
    annual_total: 1, password: 'staff-test-12345',
  }).id;
  const staff = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  A.setWeeklySchedule(owner, id, { rows: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1, is_workday: index < 5,
    work_start: index < 5 ? '09:00' : null, work_end: index < 5 ? '18:00' : null,
  })) });
  for (const year of ['2025', '2026']) {
    A.saveHoliday(owner, { work_date: `${year}-01-01`, name: '신정' });
    A.confirmHolidayYear(owner, year);
  }
  assert.equal(L.leaveSummary(id, '2025').confirmed, false);
  assert.throws(() => A.createLeave(staff, { type: 'annual', start_date: '2025-06-12' }), /먼저 확인/);
  A.setLeaveEntitlement(owner, id, '2025', { days: 1 });
  const old = A.createLeave(staff, { type: 'annual', start_date: '2025-06-12' });
  assert.equal(A.decide('leave', manager, old.id, { status: 'approved' }).stage,'pending_owner');
  A.decide('leave', owner, old.id, { status: 'approved' });
  assert.deepEqual(L.leaveSummary(id, '2026'), { total: 1, used: 0, pending: 0, remain: 1, confirmed: true });
  const first = A.createLeave(staff, { type: 'annual', start_date: '2026-06-12' });
  const second = A.createLeave(staff, { type: 'annual', start_date: '2026-06-19' });
  A.decide('leave', manager, first.id, { status: 'approved' });
  A.decide('leave', manager, second.id, { status: 'approved' });
  A.decide('leave', owner, first.id, { status: 'approved' });
  assert.throws(() => A.decide('leave', owner, second.id, { status: 'approved' }), /잔여 연차/);
  assert.equal(db.prepare('SELECT status FROM leave_requests WHERE id=?').get(second.id).status, 'pending');
  assert.deepEqual(L.leaveSummary(id, '2026'), { total: 1, used: 1, pending: 1, remain: 0, confirmed: true });
  A.setLeaveEntitlement(owner, id, '2027', { days: 3 });
  assert.equal(L.leaveSummary(id, '2025').total, 1);
  assert.equal(L.leaveSummary(id, '2026').total, 1);
  assert.equal(L.leaveSummary(id, '2027').total, 3);
  assert.throws(() => A.setLeaveEntitlement(owner, id, '2026', { days: 0 }), /승인된 연차/);
  assert.throws(() => A.createLeave(staff, {
    type: 'annual', start_date: '2026-12-31', end_date: '2027-01-01',
  }), /연도별/);
  for (const type of ['half_am', 'half_pm', 'hourly']) {
    assert.throws(() => A.createLeave(staff, {
      type, start_date: '2026-06-13', hours: 2,
    }), /근무요일/);
  }
  const spanningUserId = A.createStaff(owner, {
    username: 'spanning_staff', name: '기간 직원', hire_date: '2026-01-01',
    annual_total: 40, password: 'staff-test-12345',
  }).id;
  const spanningStaff = db.prepare('SELECT * FROM users WHERE id=?').get(spanningUserId);
  A.setWeeklySchedule(owner, spanningUserId, { rows: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1, is_workday: index < 5,
    work_start: index < 5 ? '09:00' : null, work_end: index < 5 ? '18:00' : null,
  })) });
  const spanning = A.createLeave(spanningStaff, {
    type: 'annual', start_date: '2026-01-30', end_date: '2026-03-02',
  });
  assert.ok(A.listLeave(spanningStaff, { month: '2026-02' }).some((r) => r.id === spanning.id));
  assert.equal(A.listLeave(spanningStaff, { month: '2026-04' }).length, 0);
});

test('attendance date and time use Asia/Seoul at UTC midnight boundary', () => {
  const { koreanStamp } = require('../lib.js');
  assert.deepEqual(koreanStamp(new Date('2026-12-02T15:05:00Z')),
    { date: '2026-12-03', time: '00:05' });
});
