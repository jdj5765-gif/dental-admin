'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

test('clinic hours supply a default schedule and QR check-in needs no staff schedule', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-auto-schedule-'));
  process.env.DENTAL_DB_PATH = path.join(dir, 'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  const { db, seed } = require('../db.js');
  const A = require('../api.js');
  const L = require('../lib.js');
  seed();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const owner = db.prepare("SELECT * FROM users WHERE role='owner'").get();
  const id = A.createStaff(owner, {
    username: 'auto_staff', name: '자동 직원', hire_date: '2026-01-01',
    annual_total: 15, password: 'staff-test-12345',
  }).id;
  const staff = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  const weekly = A.getWeeklySchedule(staff, id);
  assert.equal(weekly.configured, false);
  assert.deepEqual(weekly.rows.map((row) => [row.weekday,row.is_workday,row.work_start,row.work_end]), [
    [1,1,'09:30','19:00'],[2,1,'09:30','19:00'],[3,1,'09:30','19:00'],
    [4,1,'09:30','19:00'],[5,1,'09:30','18:30'],[6,1,'09:00','14:00'],
    [7,0,null,null],
  ]);
  assert.equal(L.effectiveSchedule(staff,'2026-12-14').source,'clinic');
  assert.equal(L.effectiveSchedule(staff,'2026-12-14').end,'19:00');
  assert.equal(L.effectiveSchedule(staff,'2026-12-20').workday,false);

  const scanner = A.createScannerSession(owner);
  const badge = await A.getBadge(staff,id);
  const secret = db.prepare('SELECT qr_secret FROM attendance_badges WHERE user_id=?').get(id).qr_secret;
  const expires = Math.floor(Date.parse(badge.expires_at)/1000);
  const code = `DBA2.${id}.${expires}.${crypto.createHmac('sha256',secret)
    .update(`${id}.${expires}`).digest('base64url')}`;
  const result = A.scanAttendance(scanner.token,{code});
  assert.equal(result.action,'check-in');
  const recorded = db.prepare('SELECT scheduled_in,actual_in FROM attendance WHERE user_id=? AND work_date=?')
    .get(id,result.date);
  const schedule = L.effectiveSchedule(staff,result.date);
  assert.equal(recorded.scheduled_in,schedule.workday ? schedule.start : '');
  assert.equal(recorded.actual_in,result.time);

  const closedId = A.createStaff(owner, {
    username: 'closed_staff', name: '휴진일 직원', hire_date: '2026-01-01',
    annual_total: 15, password: 'staff-test-12345',
  }).id;
  const todayWeekday = new Date(`${result.date}T00:00:00Z`).getUTCDay() || 7;
  db.prepare('UPDATE clinic_weekly_hours SET is_open=0 WHERE weekday=?').run(todayWeekday);
  const closedStaff = db.prepare('SELECT * FROM users WHERE id=?').get(closedId);
  const closedBadge = await A.getBadge(closedStaff,closedId);
  const closedSecret = db.prepare('SELECT qr_secret FROM attendance_badges WHERE user_id=?')
    .get(closedId).qr_secret;
  const closedExpires = Math.floor(Date.parse(closedBadge.expires_at)/1000);
  const closedCode = `DBA2.${closedId}.${closedExpires}.${crypto.createHmac('sha256',closedSecret)
    .update(`${closedId}.${closedExpires}`).digest('base64url')}`;
  const closedScan = A.scanAttendance(scanner.token,{code:closedCode});
  assert.equal(closedScan.action,'check-in');
  assert.equal(db.prepare('SELECT scheduled_in FROM attendance WHERE user_id=? AND work_date=?')
    .get(closedId,result.date).scheduled_in,'');
});
