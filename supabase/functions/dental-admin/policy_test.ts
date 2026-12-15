import { beforePasswordChangeAllowed, canViewAll, requireManagedRole, type User } from './utils.ts';
import { lateCalculationChanged, manualAttendanceTimes, overtimePlan,
  previousShiftEligible } from './reconcile.ts';
import { clinicDefaultSchedule, scanDaySchedule } from './schedule_policy.ts';
import { lunchOvertimeMinutes, nightDutySchedule, scanAction } from './attendance_policy.ts';

Deno.test('weekday QR scans distinguish lunch work from evening checkout',()=>{
  const date='2026-12-14';
  const at=(clock:string)=>new Date(`${date}T${clock}:00+09:00`);
  const present={actual_in:'09:30'};
  if (scanAction(null,at('09:30'),date)!=='check-in' ||
      scanAction(present,at('14:40'),date)!=='lunch-start' ||
      scanAction(present,at('19:00'),date)!=='check-out' ||
      scanAction(present,at('13:20'),date,true)!=='check-out')
    throw new Error('QR lunch/checkout classification failed');
  const started={...present,lunch_start_at:at('13:20')};
  if (scanAction(started,at('14:30'),date)!=='lunch-end' ||
      scanAction({...started,lunch_end_at:at('14:30')},at('19:00'),date)!=='check-out')
    throw new Error('QR return/checkout classification failed');
  if (lunchOvertimeMinutes(date,at('09:30'),at('13:20'),at('14:30'))!==10 ||
      lunchOvertimeMinutes(date,at('09:30'),at('14:40'),at('15:00'))!==80)
    throw new Error('lunch work should accrue after 13:10, capped at 14:30');
});

Deno.test('forced password change permits self identity and password only',()=>{
  const cases:[string,string,number,number,string[],boolean][]=[
    ['GET','/api/me',0,1,['api','me'],true],
    ['POST','/api/staff/1/password',1,1,['api','staff','1','password'],true],
    ['POST','/api/staff/2/password',2,1,['api','staff','2','password'],false],
    ['GET','/api/staff',0,1,['api','staff'],false],
  ];
  for (const [method,path,id,userId,segments,expected] of cases)
    if (beforePasswordChangeAllowed(method,path,id,userId,segments)!==expected)
      throw new Error(`${method} ${path} wrong password gate`);
});
Deno.test('legacy director sees own HR data only',()=>{
  const user={id:1,role:'director'} as User;
  if (canViewAll(user)) throw new Error('director got staff-wide access');
  if (!canViewAll({id:2,role:'manager'} as User) ||
      !canViewAll({id:3,role:'owner'} as User))
    throw new Error('admins lost staff-wide access');
});
Deno.test('management-only and retired roles cannot enter employee workflows',()=>{
  for (const role of ['owner','director'] as const) {
    let rejected=false;
    try { requireManagedRole(role); } catch { rejected=true; }
    if (!rejected) throw new Error(`${role} entered managed-staff workflow`);
  }
  for (const role of ['manager','staff'] as const) requireManagedRole(role);
});
Deno.test('reconciliation preserves unchanged approval and flags changed review',()=>{
  const existing={source:'qr',status:'approved',start_time:'18:00',end_time:'19:00',
    minutes:60,manager_confirmed_at:'2026-12-03T10:00:00Z'};
  if (overtimePlan(existing,'18:00','19:00',60).action!=='unchanged')
    throw new Error('unchanged overtime lost approval');
  const changed=overtimePlan(existing,'18:00','20:00',120);
  if (changed.action!=='update'||!changed.reviewReset) throw new Error('changed overtime did not reset review');
  if (overtimePlan({...existing,source:'manual'},'18:00','20:00',120).action!=='keep_manual')
    throw new Error('manual correction overwritten by QR');
  if (lateCalculationChanged({scheduled_in:'10:00',actual_in:'10:05',late_minutes:0},
    '10:00','10:05',0)) throw new Error('unchanged lateness reset review');
  if (!lateCalculationChanged({scheduled_in:'10:00',actual_in:'10:05',late_minutes:0},
    '10:00','10:20',15)) throw new Error('changed lateness kept review');
});
Deno.test('forgotten overnight checkout does not capture next afternoon scan',()=>{
  const start=new Date('2026-12-02T13:00:00Z'); // 22:00 KST
  const end=new Date('2026-12-02T17:00:00Z'); // 02:00 KST next day
  if (!previousShiftEligible(start,end,new Date('2026-12-02T18:00:00Z'),true,true))
    throw new Error('overnight checkout window too short');
  if (previousShiftEligible(start,end,new Date('2026-12-03T08:00:00Z'),true,true))
    throw new Error('next afternoon scan attached to prior shift');
});
Deno.test('manual attendance dates handle early normal and overnight shifts',()=>{
  const early=manualAttendanceTimes('2026-12-03','10:00','19:00',false,'09:30','19:30');
  if (early.actualInAt?.toISOString()!=='2026-12-03T00:30:00.000Z')
    throw new Error('early check-in moved to next day');
  const late=manualAttendanceTimes('2026-12-03','10:00','19:00',false,'10:20','20:00');
  if (late.actualInAt?.toISOString()!=='2026-12-03T01:20:00.000Z')
    throw new Error('normal late check-in wrong date');
  const overnight=manualAttendanceTimes('2026-12-03','22:00','02:00',true,'21:30','02:30');
  if (overnight.actualInAt?.toISOString()!=='2026-12-03T12:30:00.000Z'||
      overnight.actualOutAt?.toISOString()!=='2026-12-03T17:30:00.000Z')
    throw new Error('overnight check-in/out dates wrong');
  const afterMidnight=manualAttendanceTimes('2026-12-03','22:00','02:00',true,'00:30','03:00');
  if (afterMidnight.actualInAt?.toISOString()!=='2026-12-03T15:30:00.000Z')
    throw new Error('after-midnight arrival wrong work date');
});
Deno.test('clinic hours give a default shift before opening without false night overtime',()=>{
  const monday='2026-12-14';
  const clinic=clinicDefaultSchedule(monday,{is_open:true,open_time:'10:00',close_time:'21:00'});
  if (clinic.work_start!=='09:30'||clinic.work_end!=='19:00'||clinic.source!=='clinic')
    throw new Error('Monday regular shift created false night overtime');
  const tuesday=clinicDefaultSchedule('2026-12-15',
    {is_open:true,open_time:'10:00',close_time:'19:00'});
  const saturday=clinicDefaultSchedule('2026-12-19',
    {is_open:true,open_time:'09:30',close_time:'14:00'});
  if (tuesday.work_start!=='09:30'||tuesday.work_end!=='19:00'||
      saturday.work_start!=='09:00'||saturday.work_end!=='14:00')
    throw new Error('clinic opening and closing times were not applied');
});
Deno.test('a QR scan on a closed day records attendance without lateness or automatic overtime',()=>{
  const closed=clinicDefaultSchedule('2026-12-20',
    {is_open:false,open_time:null,close_time:null});
  const actual=scanDaySchedule(closed,'09:11');
  if (!actual.is_workday||actual.work_start!=='09:11'||actual.work_end!==null||
      actual.source!=='scan')
    throw new Error('closed-day QR scan produced a planned shift or overtime');
});
