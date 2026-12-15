import { audit, rowDate, sql } from './db.ts';
import { actualUsageMinutes, availableMinutes, isTenMinuteRequest } from './comp_time_math.ts';
import { requireStaffSchedule, scheduleFor, scheduledEndAt, scheduledStartAt } from './schedule.ts';
import {
  approvalPath, asDate, bad, canViewAll, denied, HttpError, numberId, owner,
  requireManagedRole, shiftDate, text, today, validDate, validMonth, validTime,
  weekday, type User,
} from './utils.ts';

type Policy = { effective_date: string; confirmed_at: Date };

export async function activeCompTimePolicy(db: any = sql): Promise<Policy | null> {
  const rows = await db`select agreement_effective_date,agreement_confirmed_at
    from dental_hr.comp_time_policy where singleton=true`;
  const row = rows[0];
  if (!row?.agreement_confirmed_at || !row.agreement_effective_date) return null;
  const effective = asDate(row.agreement_effective_date);
  if (effective > today()) return null;
  return { effective_date: effective, confirmed_at: row.agreement_confirmed_at };
}

async function requirePolicy(db: any): Promise<Policy> {
  const policy = await activeCompTimePolicy(db);
  if (!policy) throw new HttpError(409,
    '보상휴가 서면합의 적용일이 확인된 뒤 조기퇴근을 신청할 수 있습니다.');
  return policy;
}

async function balanceFor(userId: number, policy: Policy | null, db: any) {
  const trackedRows = await db`select coalesce(sum(minutes),0)::integer as minutes
    from dental_hr.overtime_requests where user_id=${userId}
      and status in ('approved','recorded')`;
  // Statutory overtime pay is handled separately. The full approved duration
  // earns an equal amount of internal early-departure credit.
  const earnedRows = policy ? await db`select coalesce(sum(minutes),0)::integer as minutes
    from dental_hr.overtime_requests where user_id=${userId}
      and status='approved' and work_date>=${policy.effective_date}::date` : [];
  const usageRows = await db`select
      coalesce(sum(requested_minutes) filter (where status in ('pending','approved')),0)::integer as reserved,
      coalesce(sum(consumed_minutes) filter (where status='consumed'),0)::integer as consumed
    from dental_hr.comp_time_requests where user_id=${userId}`;
  const earned = Number(earnedRows[0]?.minutes ?? 0);
  const reserved = Number(usageRows[0]?.reserved ?? 0);
  const consumed = Number(usageRows[0]?.consumed ?? 0);
  const rawAvailable = availableMinutes(earned,reserved,consumed);
  return { tracked_minutes: Number(trackedRows[0]?.minutes ?? 0), earned_minutes: earned,
    reserved_minutes: reserved, consumed_minutes: consumed,
    available_minutes: Math.max(0,rawAvailable), shortfall_minutes: Math.max(0,-rawAvailable) };
}

function lunchBreak(date: string): [Date,Date] | [null,null] {
  if (weekday(date)>5) return [null,null];
  return [scheduledStartAt(date,'13:00'),scheduledStartAt(date,'14:30')];
}

function requestedOutDate(date: string, start: Date, end: Date, clock: string): Date {
  const candidates = [date,shiftDate(date,1)].map((d)=>scheduledStartAt(d,clock))
    .filter((d)=>d>=start && d<end);
  if (candidates.length!==1) bad('조기퇴근 시각은 해당 근무의 시작과 종료 사이여야 합니다.');
  return candidates[0];
}

export async function getCompTime(actor: User, query: URLSearchParams) {
  const month = query.get('month') ? validMonth(query.get('month')) : null;
  const wanted = query.get('user_id');
  const targetId = wanted && canViewAll(actor) ? numberId(wanted) : actor.id;
  const showAll = canViewAll(actor) && !wanted;
  const policy = await activeCompTimePolicy();
  const rows = showAll
    ? await sql`select r.*,u.name,u.position from dental_hr.comp_time_requests r
      join dental_hr.users u on u.id=r.user_id
      where (${month}::text is null or to_char(r.work_date,'YYYY-MM')=${month})
      order by r.work_date desc,r.id desc`
    : await sql`select r.*,u.name,u.position from dental_hr.comp_time_requests r
      join dental_hr.users u on u.id=r.user_id
      where r.user_id=${targetId} and
        (${month}::text is null or to_char(r.work_date,'YYYY-MM')=${month})
      order by r.work_date desc,r.id desc`;
  return { enabled: Boolean(policy), effective_date: policy?.effective_date ?? null,
    balance: await balanceFor(targetId,policy,sql),
    requests: rows.map((r: any) => ({ ...rowDate(r,'work_date'),
      id: Number(r.id), user_id: Number(r.user_id),
      requested_minutes: Number(r.requested_minutes),
      consumed_minutes: Number(r.consumed_minutes) })) };
}

export async function confirmCompTimePolicy(actor: User, input: any) {
  if (!owner(actor)) denied();
  if (input?.confirmed!==true) bad('근로자대표 서면합의 확인을 선택하세요.');
  const effectiveDate=validDate(input?.effective_date);
  return sql.begin(async (tx: any) => {
    const rows=await tx`select agreement_confirmed_at,agreement_effective_date
      from dental_hr.comp_time_policy where singleton=true for update`;
    if (!rows[0]) throw new HttpError(500,'보상휴가 정책을 찾을 수 없습니다.');
    if (rows[0].agreement_confirmed_at) {
      if (asDate(rows[0].agreement_effective_date)!==effectiveDate)
        throw new HttpError(409,'이미 확인된 적용일을 변경할 수 없습니다.');
      return {ok:true,effective_date:effectiveDate};
    }
    await tx`update dental_hr.comp_time_policy set agreement_confirmed_at=now(),
      agreement_confirmed_by=${actor.id},agreement_effective_date=${effectiveDate}::date
      where singleton=true`;
    await audit(tx,actor,'comp-time.policy-confirm','comp-time-policy',effectiveDate,
      '근로자대표 서면합의 적용일 확인');
    return {ok:true,effective_date:effectiveDate};
  });
}

export async function createCompTime(actor: User, input: any) {
  requireManagedRole(actor.role);
  const date=validDate(input?.work_date);
  if (date<today()) bad('지난 날짜의 조기퇴근은 신청할 수 없습니다.');
  const clock=validTime(input?.requested_out_at);
  const reason=text(input?.reason??'',300,'사유');
  return sql.begin(async (tx: any) => {
    await tx`select id from dental_hr.users where id=${actor.id} for update`;
    const policy=await requirePolicy(tx);
    if (date<policy.effective_date) bad('보상휴가 적용일 이전에는 신청할 수 없습니다.');
    const schedule=await scheduleFor(actor,date,tx);
    await requireStaffSchedule(actor,schedule,tx);
    if (!schedule.is_workday || !schedule.work_start || !schedule.work_end)
      bad('근무일에만 조기퇴근을 신청할 수 있습니다.');
    const start=scheduledStartAt(date,schedule.work_start!), end=scheduledEndAt(schedule)!;
    const plannedOut=requestedOutDate(date,start,end,clock);
    const [breakStart,breakEnd]=lunchBreak(date);
    const requested=actualUsageMinutes(end,plannedOut,1440,breakStart,breakEnd);
    if (!isTenMinuteRequest(requested))
      bad('조기퇴근은 실제 근무시간 기준 10분 단위로 신청하세요.');
    const leave=await tx`select id from dental_hr.leave_requests
      where user_id=${actor.id} and start_date<=${date}::date and end_date>=${date}::date
        and status in ('pending','approved') limit 1`;
    if (leave[0]) bad('같은 날짜에 연차 신청 또는 사용 내역이 있습니다.');
    const attendance=await tx`select actual_out from dental_hr.attendance
      where user_id=${actor.id} and work_date=${date}`;
    if (attendance[0]?.actual_out) bad('이미 퇴근한 날짜에는 신청할 수 없습니다.');
    const balance=await balanceFor(actor.id,policy,tx);
    if (requested>balance.available_minutes)
      bad(`사용 가능한 보상시간(${balance.available_minutes}분)을 초과합니다.`);
    const path=approvalPath(actor);
    const rows=await tx`insert into dental_hr.comp_time_requests
      (user_id,work_date,requested_out_at,requested_minutes,reason,approval_path)
      values (${actor.id},${date},${clock},${requested},${reason},${path}) returning id`;
    await audit(tx,actor,'comp-time.request','comp-time',Number(rows[0].id),
      `${date} ${requested}분 조기퇴근 신청`);
    return {id:Number(rows[0].id),requested_minutes:requested};
  });
}

export async function decideCompTime(actor: User, idInput: unknown, input: any) {
  const id=numberId(idInput), status=String(input?.status??'');
  if (status!=='approved' && status!=='rejected') bad('승인 또는 반려를 선택하세요.');
  const note=text(input?.note??'',300,'처리 메모');
  return sql.begin(async (tx: any) => {
    const target=await tx`select user_id from dental_hr.comp_time_requests where id=${id}`;
    if (!target[0]) throw new HttpError(404,'조기퇴근 신청이 없습니다.');
    await tx`select id from dental_hr.users where id=${target[0].user_id} for update`;
    const row=(await tx`select * from dental_hr.comp_time_requests where id=${id} for update`)[0];
    if (!row || row.status!=='pending') bad('이미 처리된 조기퇴근 신청입니다.');
    const roleRows=await tx`select role from dental_hr.users where id=${row.user_id}`;
    if (!roleRows[0]) throw new HttpError(404,'직원 정보가 없습니다.');
    requireManagedRole(roleRows[0].role);
    if (actor.id===Number(row.user_id)) denied();
    if (row.approval_path==='two_stage' && !row.manager_confirmed_at) {
      if (actor.role!=='manager') denied();
      if (status!=='approved') bad('실장은 1차 확인만 할 수 있습니다.');
      await tx`update dental_hr.comp_time_requests set manager_confirmed_by=${actor.id},
        manager_confirmed_at=now(),decide_note=${note} where id=${id}`;
      await audit(tx,actor,'comp-time.manager-confirm','comp-time',id,note);
      return {ok:true,status:'pending',stage:'pending_owner'};
    }
    if (!owner(actor)) denied();
    const policy=await requirePolicy(tx);
    if (asDate(row.work_date)<policy.effective_date)
      bad('보상휴가 적용일 이전 신청은 처리할 수 없습니다.');
    if (status==='approved') {
      const attendance=await tx`select actual_out from dental_hr.attendance
        where user_id=${row.user_id} and work_date=${row.work_date}`;
      if (attendance[0]?.actual_out) bad('이미 퇴근한 신청은 승인할 수 없습니다.');
      const balance=await balanceFor(Number(row.user_id),policy,tx);
      if (balance.shortfall_minutes)
        bad('확정된 초과근무가 줄어 보상시간 잔액이 부족합니다.');
    }
    await tx`update dental_hr.comp_time_requests set status=${status},
      decided_by=${actor.id},decided_at=now(),decide_note=${note} where id=${id}`;
    await audit(tx,actor,`comp-time.${status}`,'comp-time',id,note);
    return {ok:true,status};
  });
}

export async function cancelCompTime(actor: User, idInput: unknown) {
  const id = numberId(idInput);
  return sql.begin(async (tx: any) => {
    const target = await tx`select user_id from dental_hr.comp_time_requests where id=${id}`;
    if (!target[0]) throw new HttpError(404,'조기퇴근 신청이 없습니다.');
    await tx`select id from dental_hr.users where id=${target[0].user_id} for update`;
    const row = (await tx`select * from dental_hr.comp_time_requests
      where id=${id} for update`)[0];
    if (!row) throw new HttpError(404,'조기퇴근 신청이 없습니다.');
    const targetRole=await tx`select role from dental_hr.users where id=${row.user_id}`;
    if (!targetRole[0]) throw new HttpError(404,'직원 정보가 없습니다.');
    requireManagedRole(targetRole[0].role);
    if (Number(row.user_id)!==actor.id && !owner(actor)) denied();
    if (row.status!=='pending' && row.status!=='approved') bad('취소할 수 없는 신청입니다.');
    const attendance = await tx`select actual_out from dental_hr.attendance
      where user_id=${row.user_id} and work_date=${row.work_date}`;
    if (row.actual_out_at || attendance[0]?.actual_out)
      bad('퇴근이 기록되어 취소할 수 없습니다.');
    await tx`update dental_hr.comp_time_requests set status='canceled' where id=${id}`;
    await audit(tx,actor,'comp-time.cancel','comp-time',id);
    return {ok:true};
  });
}

export async function syncCompTimeUse(tx: any, user: User, date: string,
  actualOutAt: Date | null) {
  const rows=await tx`select * from dental_hr.comp_time_requests
    where user_id=${user.id} and work_date=${date}::date and
      (status in ('pending','approved','consumed') or
        (status='expired' and decided_at is not null)) for update`;
  const row=rows[0];
  if (!row) return {consumed_minutes:0};
  if (row.status==='pending') {
    if (actualOutAt) {
      await tx`update dental_hr.comp_time_requests set status='expired',
        actual_out_at=${actualOutAt.toISOString()} where id=${row.id}`;
      await audit(tx,null,'comp-time.expired','comp-time',Number(row.id),
        '승인 전 퇴근으로 신청 종료');
    }
    return {consumed_minutes:0};
  }
  if (!actualOutAt) {
    if (row.status==='consumed' || row.status==='expired') {
      await tx`update dental_hr.comp_time_requests set status='approved',
        consumed_minutes=0,actual_out_at=null where id=${row.id}`;
      await audit(tx,null,'comp-time.reconcile','comp-time',Number(row.id),
        '퇴근 기록 제거로 사용 시간 복구');
    }
    return {consumed_minutes:0};
  }
  const schedule=await scheduleFor(user,date,tx);
  const [breakStart,breakEnd]=lunchBreak(date);
  const used=actualUsageMinutes(scheduledEndAt(schedule),actualOutAt,
    Number(row.requested_minutes),breakStart,breakEnd);
  const status=used>0?'consumed':'expired';
  if (row.status!==status || Number(row.consumed_minutes)!==used ||
      !row.actual_out_at || new Date(row.actual_out_at).getTime()!==actualOutAt.getTime()) {
    await tx`update dental_hr.comp_time_requests set status=${status},
      consumed_minutes=${used},actual_out_at=${actualOutAt.toISOString()} where id=${row.id}`;
    await audit(tx,null,'comp-time.reconcile','comp-time',Number(row.id),
      `${date} 실제 사용 ${used}분`);
  }
  return {consumed_minutes:used};
}
