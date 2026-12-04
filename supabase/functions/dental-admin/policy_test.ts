import { beforePasswordChangeAllowed, canViewAll, requireManagedRole, type User } from './utils.ts';
import { lateCalculationChanged, manualAttendanceTimes, overtimePlan,
  previousShiftEligible } from './reconcile.ts';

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
