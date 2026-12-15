import QRCode from 'npm:qrcode@1.5.4';
import { sql, audit, getUser, rowDate, setting } from './db.ts';
import { hashToken, newToken } from './auth.ts';
import { badgeCodeUserId, issueBadgeCode, verifyBadgeCode } from './badge_code.ts';
import { lateMinutes, requireStaffSchedule, scanDaySchedule, scanWorkDate, scheduleFor, scheduledStartAt } from './schedule.ts';
import { syncQrOvertime } from './leave.ts';
import { syncLateReview } from './late.ts';
import { syncCompTimeUse } from './comp_time.ts';
import { nightDutySchedule, scanAction, type ScanAction } from './attendance_policy.ts';
import { requireHolidayYear } from './holidays.ts';
import { lateCalculationChanged, manualAttendanceTimes } from './reconcile.ts';
import {
  bad, denied, HttpError, kstStamp, managerUp, numberId, text, userPublic,
  validDate, validMonth, validTime, requireManagedRole, today, weekday, type User,
} from './utils.ts';

function badgeAccess(actor: User, target: User) {
  requireManagedRole(target.role);
}
export async function getBadge(actor: User, idInput: unknown) {
  const id = numberId(idInput), target = await getUser(id);
  if (!target) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  badgeAccess(actor,target);
  if (actor.id !== id || target.status !== 'active') denied();
  let rows = await sql`select qr_secret,issued_at from dental_hr.attendance_badges where user_id=${id}`;
  if (!rows[0]) {
    const token = 'DBA1.' + newToken();
    rows = await sql`insert into dental_hr.attendance_badges (user_id,token)
      values (${id},${token}) returning qr_secret,issued_at`;
    await audit(sql,actor,'badge.issue','user',id,`${target.name} 출퇴근 QR 발급`);
  }
  const badge = rows[0];
  const dynamic = await issueBadgeCode(String(badge.qr_secret),id);
  return { svg: await QRCode.toString(dynamic.code,{ type:'svg',width:256,margin:2 }),
    expires_at: dynamic.expires_at };
}
export async function rotateBadge(actor: User, idInput: unknown) {
  const id = numberId(idInput), target = await getUser(id);
  if (!target) throw new HttpError(404,'직원을 찾을 수 없습니다.');
  badgeAccess(actor,target);
  if (!managerUp(actor) && actor.id !== id) denied();
  const token = 'DBA1.' + newToken();
  const qrSecret = newToken();
  await sql`insert into dental_hr.attendance_badges (user_id,token,qr_secret)
    values (${id},${token},${qrSecret}) on conflict (user_id) do update
      set token=excluded.token,qr_secret=excluded.qr_secret,issued_at=now()`;
  await audit(sql,actor,'badge.rotate','user',id,`${target.name} 출퇴근 QR 재발급`);
  return { ok:true };
}
export async function createScannerSession(actor: User) {
  if (!managerUp(actor)) denied();
  const token = newToken(), hash = await hashToken(token);
  const expiresAt = new Date(Date.now()+30*24*3600*1000).toISOString();
  await sql`insert into dental_hr.scanner_sessions (token_hash,created_by,expires_at)
    values (${hash},${actor.id},${expiresAt})`;
  await audit(sql,actor,'scanner.connect','scanner','','출퇴근 스캐너 연결');
  return { token, expires_at: expiresAt };
}
async function requireScanner(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401,'스캐너 인증이 필요합니다.');
  const hash = await hashToken(token);
  const rows = await sql`select s.* from dental_hr.scanner_sessions s
    join dental_hr.users u on u.id=s.created_by
    where s.token_hash=${hash} and s.expires_at>now() and s.revoked_at is null
      and u.status='active' and u.role in ('owner','manager')`;
  if (!rows[0]) throw new HttpError(401,'스캐너 연결이 만료되었습니다.');
  return hash;
}
export async function logoutScanner(token: string) {
  const hash = await requireScanner(token);
  await sql`update dental_hr.scanner_sessions set revoked_at=now() where token_hash=${hash}`;
  await audit(sql,null,'scanner.disconnect','scanner','','출퇴근 스캐너 연결 해제');
  return { ok:true };
}
export async function revokeScanners(actor: User) {
  if (!managerUp(actor)) denied();
  const rows = await sql`update dental_hr.scanner_sessions set revoked_at=now()
    where revoked_at is null and expires_at>now() returning token_hash`;
  await audit(sql,actor,'scanner.revoke-all','scanner','',`${rows.length}개 스캐너 연결 해제`);
  return { ok:true, revoked:rows.length };
}
export async function scanAttendance(scannerToken: string, input: any) {
  const scannerHash=await requireScanner(scannerToken);
  const code = String(input?.code ?? '').trim();
  const targetId = badgeCodeUserId(code);
  if (targetId === null) throw new HttpError(400,'로그인 화면에서 새 출퇴근 QR을 열어 주세요.');
  const now = new Date(), stamp = kstStamp(now);
  return sql.begin(async (tx: any) => {
    const targets = await tx`select u.*,b.qr_secret as badge_secret from dental_hr.attendance_badges b
      join dental_hr.users u on u.id=b.user_id where b.user_id=${targetId} for update of u,b`;
    if (!targets[0] || targets[0].status !== 'active' ||
        targets[0].role === 'director' || targets[0].role === 'owner')
      bad('사용할 수 없는 직원 QR입니다.');
    if (!await verifyBadgeCode(code,String(targets[0].badge_secret),targetId,now.getTime()))
      bad('출퇴근 QR이 만료되었거나 올바르지 않습니다. 새 QR을 열어 주세요.');
    const target = userPublic(targets[0]);
    const recent = await tx`select scanned_at from dental_hr.attendance_scans
      where user_id=${target.id} order by id desc limit 1`;
    if (recent[0] && now.getTime()-new Date(recent[0].scanned_at).getTime()<120000)
      bad('방금 스캔했습니다. 2분 뒤 다시 시도하세요.');
    const { date, schedule: planned } = await scanWorkDate(target,now,tx);
    const rows = await tx`select * from dental_hr.attendance
      where user_id=${target.id} and work_date=${date} for update`;
    const record = rows[0];
    const schedule = nightDutySchedule(scanDaySchedule(planned,stamp.time),
      Boolean(record?.night_duty));
    let earlyExit=false;
    if (record?.actual_in && !record.lunch_start_at && !record.actual_out &&
        stamp.time>='13:00' && stamp.time<'15:00') {
      const leave=await tx`select id from dental_hr.leave_requests
        where user_id=${target.id} and start_date<=${date}::date and end_date>=${date}::date
          and status='approved' and type in ('half_pm','hourly') limit 1`;
      const comp=await tx`select id from dental_hr.comp_time_requests
        where user_id=${target.id} and work_date=${date}::date and status='approved'
          and requested_out_at<=${stamp.time} limit 1`;
      earlyExit=Boolean(leave[0] || comp[0]);
    }
    const action: ScanAction=scanAction(record,now,date,earlyExit);
    if (action==='check-in') {
      if (record?.actual_out) bad('출퇴근 기록을 확인해 주세요.');
      const grace = Number(await setting('late_grace_minutes',tx) || 0);
      const late = lateMinutes(schedule,now,grace);
      const scheduledIn = schedule.work_start || stamp.time;
      if (record) await tx`update dental_hr.attendance set actual_in=${stamp.time},
        actual_in_at=${now.toISOString()},late_minutes=${late} where id=${record.id}`;
      else {
        const inserted=await tx`insert into dental_hr.attendance
        (user_id,work_date,scheduled_in,actual_in,actual_in_at,late_minutes)
        values (${target.id},${date},${scheduledIn},${stamp.time},${now.toISOString()},${late})
        returning id`;
        await syncLateReview(tx,Number(inserted[0].id),target,late);
      }
      if (record) await syncLateReview(tx,Number(record.id),target,late);
    } else if (action==='lunch-start') {
      await tx`update dental_hr.attendance set lunch_start=${stamp.time},
        lunch_start_at=${now.toISOString()} where id=${record.id}`;
    } else if (action==='lunch-end') {
      await tx`update dental_hr.attendance set lunch_end=${stamp.time},
        lunch_end_at=${now.toISOString()} where id=${record.id}`;
      await syncQrOvertime(tx,target,date,schedule,null);
    } else {
      await tx`update dental_hr.attendance set actual_out=${stamp.time},
        actual_out_at=${now.toISOString()} where id=${record.id}`;
      await syncQrOvertime(tx,target,date,schedule,now);
      await syncCompTimeUse(tx,target,date,now);
    }
    await tx`insert into dental_hr.attendance_scans
      (user_id,scanner_token_hash,action,scanned_at)
      values (${target.id},${scannerHash},${action},${now.toISOString()})`;
    await audit(tx,null,`attendance.qr.${action}`,'attendance',`${target.id}/${date}`,
      `${target.name} ${stamp.time} QR 스캔`);
    return { action,name:target.name,date,time:stamp.time };
  });
}
export async function listAttendance(actor: User, query: URLSearchParams) {
  const month = validMonth(query.get('month') || kstStamp().date.slice(0,7));
  const next = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),1))
    .toISOString().slice(0,7)+'-01';
  const wanted = query.get('user_id'), id = wanted && managerUp(actor) ? numberId(wanted) : actor.id;
  const all = managerUp(actor) && !wanted;
  const rows = all
    ? await sql`select a.*,u.name,u.position,e.name as editor from dental_hr.attendance a
      join dental_hr.users u on u.id=a.user_id
      left join dental_hr.users e on e.id=a.updated_by
      where a.work_date>=${month+'-01'} and a.work_date<${next}
      order by a.work_date desc,u.name`
    : await sql`select a.*,u.name,u.position,e.name as editor from dental_hr.attendance a
      join dental_hr.users u on u.id=a.user_id
      left join dental_hr.users e on e.id=a.updated_by
      where a.work_date>=${month+'-01'} and a.work_date<${next}
        and a.user_id=${id} order by a.work_date desc,u.name`;
  return rows.map((row: any) => rowDate(row,'work_date'));
}
export async function setNightDuty(actor: User, input: any) {
  if (!managerUp(actor)) denied();
  const date=validDate(input?.work_date);
  if (date>today() || ![1,4].includes(weekday(date)))
    bad('야간진료 담당은 오늘까지의 월요일·목요일에만 지정할 수 있습니다.');
  if (!Array.isArray(input?.user_ids) || input.user_ids.length>100)
    bad('야간진료 담당 직원 목록을 확인하세요.');
  const selected=input.user_ids.map(numberId);
  if (new Set(selected).size!==selected.length) bad('직원 목록에 중복이 있습니다.');
  return sql.begin(async (tx:any)=>{
    const candidates=await tx`select distinct user_id from dental_hr.attendance
      where work_date=${date}::date and actual_in is not null order by user_id`;
    const users=new Map<number,User>();
    for (const candidate of candidates) {
      const rows=await tx`select * from dental_hr.users where id=${candidate.user_id} for update`;
      if (rows[0]) users.set(Number(candidate.user_id),userPublic(rows[0]));
    }
    const attendance=await tx`select * from dental_hr.attendance
      where work_date=${date}::date and actual_in is not null order by user_id for update`;
    const eligible=attendance.filter((a:any)=>{
      const user=users.get(Number(a.user_id));
      return user?.status==='active' && ['manager','staff'].includes(user.role);
    });
    const ids=new Set(eligible.map((a:any)=>Number(a.user_id)));
    if (selected.some((id:number)=>!ids.has(id)))
      bad('당일 출근한 직원만 야간진료 담당으로 지정할 수 있습니다.');
    let changed=0;
    for (const attendanceRow of eligible) {
      const user=users.get(Number(attendanceRow.user_id))!;
      const duty=selected.includes(user.id);
      if (Boolean(attendanceRow.night_duty)===duty) continue;
      await tx`update dental_hr.attendance set night_duty=${duty},
        updated_by=${actor.id},updated_at=now() where id=${attendanceRow.id}`;
      const schedule=nightDutySchedule(await scheduleFor(user,date,tx),duty);
      await syncQrOvertime(tx,user,date,schedule,
        attendanceRow.actual_out_at ? new Date(attendanceRow.actual_out_at) : null);
      await audit(tx,actor,'attendance.night-duty','attendance',
        `${user.id}/${date}`,`${user.name} ${duty?'야간진료 담당':'일반 근무'} 지정`);
      changed++;
    }
    return {ok:true,work_date:date,user_ids:selected,changed};
  });
}
export async function checkIn(actor: User) {
  if (!managerUp(actor)) denied();
  requireManagedRole(actor.role);
  const now = new Date(), stamp = kstStamp(now);
  const { date,schedule } = await scanWorkDate(actor,now);
  await requireStaffSchedule(actor,schedule);
  if (!schedule.is_workday) bad('휴무일에는 출퇴근을 기록할 수 없습니다. 날짜별 근무 예외를 먼저 등록하세요.');
  await requireHolidayYear(date.slice(0,4));
  const late = lateMinutes(schedule,now,Number(await setting('late_grace_minutes')||0));
  await sql.begin(async (tx:any)=>{
    const rows=await tx`insert into dental_hr.attendance
      (user_id,work_date,scheduled_in,actual_in,actual_in_at,late_minutes)
      values (${actor.id},${date},${schedule.work_start||actor.work_start},
        ${stamp.time},${now.toISOString()},${late})
      on conflict (user_id,work_date) do update set
        actual_in=excluded.actual_in,actual_in_at=excluded.actual_in_at,
        late_minutes=excluded.late_minutes
      where dental_hr.attendance.actual_in is null returning id`;
    if (!rows[0]) bad('이미 출근 기록이 있습니다.');
    await syncLateReview(tx,Number(rows[0].id),actor,late);
    await audit(tx,actor,'attendance.checkin','attendance',date,stamp.time);
  });
  return {ok:true,time:stamp.time,late_minutes:late};
}
export async function checkOut(actor: User) {
  if (!managerUp(actor)) denied();
  requireManagedRole(actor.role);
  const now = new Date(), stamp = kstStamp(now), {date,schedule}=await scanWorkDate(actor,now);
  await requireStaffSchedule(actor,schedule);
  if (!schedule.is_workday) bad('휴무일에는 출퇴근을 기록할 수 없습니다. 날짜별 근무 예외를 먼저 등록하세요.');
  await requireHolidayYear(date.slice(0,4));
  await sql.begin(async (tx:any)=>{
    await tx`select id from dental_hr.users where id=${actor.id} for update`;
    const rows=await tx`update dental_hr.attendance set actual_out=${stamp.time},
      actual_out_at=${now.toISOString()} where user_id=${actor.id} and work_date=${date}
        and actual_in is not null and actual_out is null returning id`;
    if (!rows[0]) bad('출근 기록이 없거나 이미 퇴근했습니다.');
    await syncQrOvertime(tx,actor,date,schedule,now);
    await syncCompTimeUse(tx,actor,date,now);
    await audit(tx,actor,'attendance.checkout','attendance',date,stamp.time);
  });
  return {ok:true,time:stamp.time};
}
export async function upsertAttendanceInTransaction(actor: User,input: any,tx: any) {
  if (!managerUp(actor)) denied();
  const id=numberId(input?.user_id), target=await getUser(id,tx);
  if (!target) bad('직원과 날짜를 확인하세요.');
  requireManagedRole(target!.role);
  const date=validDate(input?.work_date), schedule=await scheduleFor(target!,date,tx);
  await requireStaffSchedule(target!,schedule,tx);
  const scheduled=validTime(input?.scheduled_in || schedule.work_start || target!.work_start);
  const actualIn=input?.actual_in ? validTime(input.actual_in) : null;
  const actualOut=input?.actual_out ? validTime(input.actual_out) : null;
  const hasLunchInput=Object.hasOwn(input ?? {},'lunch_start') ||
    Object.hasOwn(input ?? {},'lunch_end');
  const inputLunchStart=input?.lunch_start ? validTime(input.lunch_start) : null;
  const inputLunchEnd=input?.lunch_end ? validTime(input.lunch_end) : null;
  if (hasLunchInput && Boolean(inputLunchStart)!==Boolean(inputLunchEnd))
    bad('점심 시작과 끝 시각을 함께 입력하세요.');
  if (actualOut && !actualIn) bad('퇴근 시각을 입력하려면 출근 시각도 필요합니다.');
  const {actualInAt,actualOutAt}=manualAttendanceTimes(date,
    schedule.work_start||scheduled,schedule.work_end,schedule.overnight,actualIn,actualOut);
  if (actualInAt && actualOutAt && actualOutAt.getTime()-actualInAt.getTime()>24*60*60*1000)
    bad('출퇴근 시간은 24시간 이내여야 합니다.');
  const late=actualInAt && schedule.is_workday
    ? Math.max(0,Math.floor((actualInAt.getTime()-
       scheduledStartAt(date,scheduled).getTime())/60000)-Number(await setting('late_grace_minutes',tx)||0)) : 0;
  const reason=text(input?.late_reason??'',300,'지각 사유');
  const note=text(input?.note??'',500,'메모');
  const result=await (async ()=>{
    await tx`select id from dental_hr.users where id=${id} for update`;
    const previous=(await tx`select * from dental_hr.attendance
      where user_id=${id} and work_date=${date} for update`)[0];
    const lunchStart=hasLunchInput ? inputLunchStart : previous?.lunch_start ?? null;
    const lunchEnd=hasLunchInput ? inputLunchEnd : previous?.lunch_end ?? null;
    const lunchStartAt=lunchStart ? scheduledStartAt(date,lunchStart) : null;
    const lunchEndAt=lunchEnd ? scheduledStartAt(date,lunchEnd) : null;
    if ((lunchStartAt && (!actualInAt || lunchStartAt<=actualInAt ||
        (actualOutAt && lunchStartAt>=actualOutAt))) ||
        (lunchEndAt && (!lunchStartAt || lunchEndAt<=lunchStartAt ||
        (actualOutAt && lunchEndAt>=actualOutAt))))
      bad('점심 기록은 출근과 퇴근 사이에 순서대로 입력하세요.');
    const effectiveSchedule=nightDutySchedule(schedule,Boolean(previous?.night_duty));
    const lateChanged=lateCalculationChanged(previous,scheduled,actualIn,late);
    const priorReview=previous ? (await tx`select * from dental_hr.late_reviews
      where attendance_id=${previous.id} for update`)[0] : null;
    const lateReviewReset=Boolean(lateChanged && priorReview &&
      (priorReview.manager_confirmed_at ||
       ['approved','rejected'].includes(String(priorReview.status))));
    const excused=lateChanged ? false : Boolean(previous?.excused);
    const saved=await tx`insert into dental_hr.attendance
    (user_id,work_date,scheduled_in,actual_in,actual_out,actual_in_at,actual_out_at,
      lunch_start,lunch_end,lunch_start_at,lunch_end_at,late_minutes,late_reason,
      excused,note,updated_by,updated_at)
    values (${id},${date},${scheduled},${actualIn},${actualOut},
      ${actualInAt?.toISOString()??null},${actualOutAt?.toISOString()??null},
      ${lunchStart},${lunchEnd},${lunchStartAt?.toISOString()??null},
      ${lunchEndAt?.toISOString()??null},${late},
      ${reason},${excused},${note},${actor.id},now())
    on conflict (user_id,work_date) do update set
      scheduled_in=excluded.scheduled_in,actual_in=excluded.actual_in,
      actual_out=excluded.actual_out,actual_in_at=excluded.actual_in_at,
      actual_out_at=excluded.actual_out_at,lunch_start=excluded.lunch_start,
      lunch_end=excluded.lunch_end,lunch_start_at=excluded.lunch_start_at,
      lunch_end_at=excluded.lunch_end_at,late_minutes=excluded.late_minutes,
      late_reason=excluded.late_reason,excused=excluded.excused,note=excluded.note,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at returning id`;
    if (lateChanged) await syncLateReview(tx,Number(saved[0].id),target!,late);
    if (lateReviewReset) await audit(tx,actor,'late.review-reset','attendance',Number(saved[0].id),
      `${target!.name} ${date} 이전 상태 ${priorReview.status}`);
    const overtime=await syncQrOvertime(tx,target!,date,effectiveSchedule,actualOutAt);
    await syncCompTimeUse(tx,target!,date,actualOutAt);
    await audit(tx,actor,'attendance.edit','attendance',`${target!.name}/${date}`,
      `${actualIn||'-'}~${actualOut||'-'} 지각 ${late}분`);
    return {lateReviewReset,overtimeReviewReset:overtime.reviewReset};
  })();
  return {ok:true,late_minutes:late,late_review_reset:result.lateReviewReset,
    overtime_review_reset:result.overtimeReviewReset};
}

export async function upsertAttendance(actor: User,input: any) {
  if (!managerUp(actor)) denied();
  return sql.begin((tx:any)=>upsertAttendanceInTransaction(actor,input,tx));
}

