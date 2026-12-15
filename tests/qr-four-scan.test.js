'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

test('four QR scans record lunch work, and night duty recalculates overtime', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'dental-four-scan-'));
  process.env.DENTAL_DB_PATH = path.join(dir,'data.db');
  process.env.DENTAL_OWNER_PASSWORD = 'owner-test-12345';
  const {db,seed} = require('../db.js');
  const A = require('../api.js');
  seed();
  t.after(() => { db.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const owner = db.prepare("SELECT * FROM users WHERE role='owner'").get();
  const staffId = A.createStaff(owner, {username:'lunch_staff',name:'점심 직원',
    hire_date:'2026-01-01',annual_total:15,password:'staff-test-12345'}).id;
  const staff = db.prepare('SELECT * FROM users WHERE id=?').get(staffId);
  const scanner = A.createScannerSession(owner);
  await A.getBadge(staff,staffId);
  const secret = db.prepare('SELECT qr_secret FROM attendance_badges WHERE user_id=?')
    .get(staffId).qr_secret;
  const scanAt = (time) => {
    const at = new Date(`2026-12-14T${time}:00+09:00`);
    const expiry = Math.ceil((at.getTime()+30_000)/1000);
    const message = `${staffId}.${expiry}`;
    const code = `DBA2.${message}.${crypto.createHmac('sha256',secret)
      .update(message).digest('base64url')}`;
    return A.scanAttendance(scanner.token,{code},at);
  };
  assert.equal(scanAt('09:30').action,'check-in');
  assert.throws(() => A.setNightDuty(staff,{work_date:'2026-12-14',user_ids:[staffId]}),/권한/);
  assert.equal(scanAt('13:40').action,'lunch-start');
  assert.equal(scanAt('14:30').action,'lunch-end');
  assert.equal(scanAt('21:00').action,'check-out');
  const record = db.prepare('SELECT * FROM attendance WHERE user_id=? AND work_date=?')
    .get(staffId,'2026-12-14');
  assert.deepEqual([record.actual_in,record.lunch_start,record.lunch_end,record.actual_out],
    ['09:30','13:40','14:30','21:00']);
  const overtime = () => db.prepare(`SELECT minutes,lunch_minutes,after_hours_minutes,status
    FROM overtime_requests WHERE user_id=? AND work_date=?`).get(staffId,'2026-12-14');
  assert.deepEqual([overtime().lunch_minutes,overtime().after_hours_minutes,overtime().minutes],
    [30,120,150]);
  assert.equal(overtime().status,'pending');
  assert.deepEqual(A.setNightDuty(owner,{work_date:'2026-12-14',user_ids:[staffId]}),
    {ok:true,updated:1,selected:[staffId]});
  assert.deepEqual([overtime().lunch_minutes,overtime().after_hours_minutes,overtime().minutes],
    [30,0,30]);
  assert.equal(db.prepare('SELECT night_duty FROM attendance WHERE id=?').get(record.id).night_duty,1);
  assert.equal(A.setNightDuty(owner,{work_date:'2026-12-14',user_ids:[]}).updated,1);
  assert.equal(overtime().minutes,150);
  // The same database also verifies correction of missed lunch scans.
  const id = A.createStaff(owner,{username:'manual_lunch',name:'수정 직원',
    hire_date:'2026-01-01',annual_total:15,password:'staff-test-12345'}).id;
  A.upsertAttendance(owner,{user_id:id,work_date:'2026-12-15',actual_in:'09:30',
    actual_out:'19:00',lunch_start:'13:40',lunch_end:'14:30'});
  const manualOvertime = db.prepare(`SELECT minutes,lunch_minutes,after_hours_minutes
    FROM overtime_requests WHERE user_id=? AND work_date=?`).get(id,'2026-12-15');
  assert.deepEqual([manualOvertime.minutes,manualOvertime.lunch_minutes,manualOvertime.after_hours_minutes],
    [30,30,0]);
  A.upsertAttendance(owner,{user_id:id,work_date:'2026-12-15',actual_in:'09:30',
    actual_out:'19:00',lunch_start:'',lunch_end:''});
  assert.equal(db.prepare('SELECT 1 FROM overtime_requests WHERE user_id=?').get(id),undefined);

  const lateId = A.createStaff(owner,{username:'late_lunch',name:'늦은 점심',
    hire_date:'2026-01-01',annual_total:15,password:'staff-test-12345'}).id;
  const lateStaff = db.prepare('SELECT * FROM users WHERE id=?').get(lateId);
  A.getBadge(lateStaff,lateId);
  const lateSecret = db.prepare('SELECT qr_secret FROM attendance_badges WHERE user_id=?')
    .get(lateId).qr_secret;
  const scanLate = (time) => {
    const at = new Date(`2026-12-15T${time}:00+09:00`);
    const message = `${lateId}.${Math.ceil((at.getTime()+30_000)/1000)}`;
    const code = `DBA2.${message}.${crypto.createHmac('sha256',lateSecret)
      .update(message).digest('base64url')}`;
    return A.scanAttendance(scanner.token,{code},at);
  };
  assert.equal(scanLate('09:30').action,'check-in');
  assert.equal(scanLate('14:40').action,'lunch-start');
  assert.equal(scanLate('15:10').action,'lunch-end');
  assert.equal(scanLate('19:00').action,'check-out');
  assert.equal(db.prepare('SELECT lunch_minutes FROM overtime_requests WHERE user_id=?')
    .get(lateId).lunch_minutes,80);
});
