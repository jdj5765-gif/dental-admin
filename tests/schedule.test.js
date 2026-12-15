'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('holiday and employee override determine leave, lateness, and overnight work date', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-schedule-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  const { db, seed } = require('../db.js');
  const A = require('../api.js');
  const L = require('../lib.js');
  seed();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const owner = db.prepare("SELECT * FROM users WHERE role='owner'").get();
  const managerId = A.createStaff(owner,{username:'schedule_manager',name:'일정 실장',role:'manager',
    hire_date:'2026-01-01',annual_total:15,password:'manager-test-12345'}).id;
  const manager = db.prepare('SELECT * FROM users WHERE id=?').get(managerId);
  const staffId = A.createStaff(owner, {
    username: 'shift_staff', name: '교대 직원', hire_date: '2026-01-01',
    annual_total: 15, password: 'staff-test-12345',
  }).id;
  const staff = db.prepare('SELECT * FROM users WHERE id=?').get(staffId);
  assert.equal(A.getWeeklySchedule(staff, staffId).configured, false);
  assert.equal(A.listStaff(owner, {}).find((r) => r.id === staffId).schedule_configured, false);
  assert.equal(A.clinicHours().find((r) => r.weekday === 1).close_time, '21:00');
  A.setWeeklySchedule(owner, staffId, { rows: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1, is_workday: index < 6,
    work_start: index < 6 ? index === 5 ? '09:30' : '10:00' : null,
    work_end: index < 6 ? index === 5 ? '14:00' : '19:00' : null,
  })) });
  assert.equal(A.getWeeklySchedule(staff, staffId).configured, true);
  assert.equal(L.effectiveSchedule(staff, '2026-12-26').end, '14:00');
  assert.equal(L.effectiveSchedule(staff, '2026-12-27').workday, false);

  A.saveHoliday(owner, { work_date: '2026-12-25', name: '치과 휴무', note: '공휴일' });
  assert.equal(A.getHolidayYear(owner, '2026').reviewed_at, null);
  assert.equal(A.confirmHolidayYear(owner, '2026').reviewed, true);
  assert.ok(A.getHolidayYear(owner, '2026').reviewed_at);
  A.saveHoliday(owner, { work_date: '2026-12-24', name: '임시 휴무' });
  assert.equal(A.getHolidayYear(owner, '2026').reviewed_at, null);
  assert.ok(A.getHolidayYear(owner, '2026').reviewed_by);
  A.confirmHolidayYear(owner, '2026');
  assert.equal(L.effectiveSchedule(staff, '2026-12-25').source, 'holiday');
  assert.throws(() => A.createLeave(staff, { type: 'annual', start_date: '2026-12-25' }), /근무요일/);
  assert.equal(A.listSchedule(staff, { month: '2026-12' }).holidays.find((h) =>
    h.work_date === '2026-12-25').note, '공휴일');

  A.saveScheduleOverride(owner, {
    user_id: staffId, work_date: '2026-12-25', is_workday: '1',
    work_start: '10:00', work_end: '19:00', note: '공휴일 당직',
  });
  assert.deepEqual({ workday: L.effectiveSchedule(staff, '2026-12-25').workday,
    start: L.effectiveSchedule(staff, '2026-12-25').start }, { workday: true, start: '10:00' });
  const leave = A.createLeave(staff, { type: 'annual', start_date: '2026-12-25' });
  const overrideId = A.listSchedule(owner, { month: '2026-12' }).overrides[0].id;
  A.deleteScheduleOverride(owner, overrideId);
  A.decide('leave', manager, leave.id, { status: 'approved' });
  assert.throws(() => A.decide('leave', owner, leave.id, { status: 'approved' }), /근무일정이 변경/);
  A.upsertAttendance(owner, { user_id: staffId, work_date: '2026-12-25', actual_in: '09:30' });
  assert.equal(db.prepare('SELECT late_minutes FROM attendance WHERE user_id=? AND work_date=?')
    .get(staffId, '2026-12-25').late_minutes, 0);

  A.saveScheduleOverride(owner, {
    user_id: staffId, work_date: '2026-12-26', is_workday: true,
    work_start: '22:00', work_end: '06:00', note: '야간 근무',
  });
  const context = A.attendanceContext(staff, new Date('2026-12-26T16:00:00.000Z'));
  assert.equal(context.date, '2026-12-26');
  assert.equal(context.time, '01:00');
  assert.equal(context.afterMidnight, true);
  assert.equal(L.calcLate(context.schedule.start, context.time, context.afterMidnight), 175);
  db.prepare(`INSERT INTO attendance (user_id,work_date,scheduled_in,actual_in)
    VALUES (?,?,?,?)`).run(staffId, '2026-12-26', '22:00', '22:03');
  const staleCheckout = A.attendanceContext(staff, new Date('2026-12-27T08:00:00.000Z'));
  assert.equal(staleCheckout.date, '2026-12-27');
});

test('KASI holiday parser validates source year, range and unique dates', () => {
  const { parseKasiHolidays } = require('../api.js');
  const rows = Array.from({ length: 12 }, (_, index) =>
    `<tr><td>휴일 ${index + 1}</td><td>${index + 1}월 1일</td><td></td><td></td></tr>`).join('');
  const html = `2027년 달력자료<h2>국경일과 공휴일</h2><table>${rows}</table>`;
  assert.equal(parseKasiHolidays(html, '2027').items.length, 12);
  assert.throws(() => parseKasiHolidays(html, '2026'), /연도가 일치/);
});
