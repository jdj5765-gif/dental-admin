import { audit, getUser, rowDate, sql } from './db.ts';
import { requireHolidayYear } from './holidays.ts';
import { requireStaffSchedule, scheduleFor, scheduledEndAt,
  scheduledStartAt } from './schedule.ts';
import { actualUsageMinutes } from './comp_time_math.ts';
import {
  approvalPath, asDate, bad, canViewAll, denied, HttpError, kstStamp, minutes,
  numberId, owner, text, today, validDate, validMonth, validTime, weekday,
  type User,
} from './utils.ts';

type Policy = { enabled: boolean; agreement_confirmed_at: string | null;
  agreement_effective_date: string | null; agreement_confirmed_by_name: string | null };

async function policy(db: any = sql): Promise<Policy> {
  const rows = await db`select p.agreement_confirmed_at,p.agreement_effective_date,
      u.name as agreement_confirmed_by_name
    from dental_hr.comp_time_policy p left join dental_hr.users u
      on u.id=p.agreement_confirmed_by where p.singleton=true`;
  const row = rows[0];
  return {
    enabled: Boolean(row?.agreement_confirmed_at && row?.agreement_effective_date),
    agreement_confirmed_at: row?.agreement_confirmed_at?.toISOString?.() ??
      row?.agreement_confirmed_at ?? null,
    agreement_effective_date: row?.agreement_effective_date
      ? asDate(row.agreement_effective_date) : null,
    agreement_confirmed_by_name: row?.agreement_confirmed_by_name ?? null,
  };
}

async function balance(userId: number, db: any, p: Policy) {
  const rows = await db`
    select
      coalesce((select sum(ceil(o.qualified_minutes * 1.5))::integer
        from dental_hr.overtime_requests o
        where o.user_id=${userId} and o.status in ('approved','recorded')
          and o.work_date>=${p.agreement_effective_date}::date),0)::integer as earned_minutes,
      coalesce((select sum(r.consumed_minutes)::integer
        from dental_hr.comp_time_requests r
        where r.user_id=${userId} and r.status='consumed'),0)::integer as used_minutes,
      coalesce((select sum(r.requested_minutes)::integer
        from dental_hr.comp_time_requests r
        where r.user_id=${userId} and r.status in ('pending','approved')
          and r.work_date>=${today()}::date),0)::integer as reserved_minutes`;
  const row = rows[0];
  const earned = Number(row.earned_minutes), used = Number(row.used_minutes);
  const reserved = Number(row.reserved_minutes);
  return { earned_minutes: earned, used_minutes: used,
    reserved_minutes: reserved, available_minutes: earned - used - reserved };
}

async function lunchWindow(db: any, date: string) {
  const rows=await db`select lunch_start,lunch_end from dental_hr.clinic_weekly_hours
    where weekday=${weekday(date)}`;
  const row=rows[0];
  return row?.lunch_start && row?.lunch_end
    ? { start:scheduledStartAt(date,String(row.lunch_start).slice(0,5)),
        end:scheduledStartAt(date,String(row.lunch_end).slice(0,5)) }
    : { start:null, end:null };
}

async function expirePastRequests() {
  await sql.begin(async (tx: any) => {
    const rows=await tx`update dental_hr.comp_time_requests
      set status='expired' where work_date<${today()}::date
        and status in ('pending','approved') and actual_out_at is null
      returning id,user_id,work_date`;
    for (const row of rows)
      await audit(tx,null,'comp-time.expired','comp-time',row.id,
        `미사용 ${asDate(row.work_date)}`);
  });
}

export async function getCompTime(actor: User, query: URLSearchParams) {
  await expirePastRequests();
  const month = query.get('month') ? validMonth(query.get('month')) : null;
  const wanted = query.get('user_id');
  const targetId = wanted && canViewAll(actor) ? numberId(wanted) : actor.id;
  const showAll = canViewAll(actor) && !wanted;
  const p = await policy();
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
  return { ...p, balance: await balance(targetId,sql,p),
    requests: rows.map((r: any) => ({ ...rowDate(r,'work_date'),
      id:Number(r.id),user_id:Number(r.user_id),
      requested_minutes: Number(r.requested_minutes),
      consumed_minutes: Number(r.consumed_minutes) })) };
}

export async function confirmCompTimePolicy(actor: User, input: any) {
  if (!owner(actor)) denied();
  if (input?.agreement_confirmed !== true) bad('근로자대표 서면 합의 확인이 필요합니다.');
  const effectiveDate = validDate(input?.agreement_effective_date);
  if (effectiveDate > today()) bad('합의 효력일은 오늘 이후일 수 없습니다.');
  return sql.begin(async (tx: any) => {
    const previous = await policy(tx);
    if (previous.enabled && previous.agreement_effective_date !== effectiveDate)
      throw new HttpError(409,'이미 확인한 합의 효력일은 변경할 수 없습니다.');
    if (!previous.enabled) {
      await tx`update dental_hr.comp_time_policy
        set agreement_confirmed_at=now(),agreement_confirmed_by=${actor.id},
          agreement_effective_date=${effectiveDate} where singleton=true`;
      await audit(tx,actor,'comp-time.agreement-confirm','comp-time-policy','1',
        `근로자대표 서면 합의 확인, 효력일 ${effectiveDate}`);
    }
    return policy(tx);
  });
}

export async function createCompTime(actor: User, input: any) {
  const date = validDate(input?.work_date);
  if (date < today()) bad('지난 날짜로 조기퇴근을 신청할 수 없습니다.');
  const requestedOut = validTime(input?.requested_out_at);
  const reason = text(input?.reason ?? input?.note ?? '',300,'신청 사유');
  return sql.begin(async (tx: any) => {
    await tx`select id from dental_hr.users where id=${actor.id} for update`;
    const p = await policy(tx);
    if (!p.enabled) bad('근로자대표 서면 합의가 확인된 뒤 신청할 수 있습니다.');
    if (date < p.agreement_effective_date!) bad('서면 합의 효력일 이전에는 신청할 수 없습니다.');
    await requireHolidayYear(date.slice(0,4),tx);
    const schedule = await scheduleFor(actor,date,tx);
    await requireStaffSchedule(actor,schedule,tx);
    if (!schedule.is_workday || schedule.overnight || !schedule.work_start || !schedule.work_end)
      bad('조기퇴근을 신청할 수 없는 근무일입니다.');
    const start = minutes(schedule.work_start!), end = minutes(schedule.work_end!);
    const out = minutes(requestedOut);
    if (out <= start || out >= end) bad('신청 퇴근 시각은 근무 시작 뒤, 예정 종료 전이어야 합니다.');
    const lunch=await lunchWindow(tx,date);
    const requested=actualUsageMinutes(scheduledEndAt(schedule),
      scheduledStartAt(date,requestedOut),1440,lunch.start,lunch.end);
    if (requested<=0) bad('신청한 조기퇴근 시간에 실제 근무 시간이 없습니다.');
    if (date===today() && requestedOut<=kstStamp().time)
      bad('이미 지난 시각으로 조기퇴근을 신청할 수 없습니다.');
    const leave = await tx`select id from dental_hr.leave_requests
      where user_id=${actor.id} and start_date<=${date} and end_date>=${date}
        and status in ('pending','approved') limit 1`;
    if (leave[0]) bad('해당 날짜에 연차 신청이 있습니다.');
    const attended = await tx`select actual_out from dental_hr.attendance
      where user_id=${actor.id} and work_date=${date}`;
    if (attended[0]?.actual_out) bad('이미 퇴근한 날짜입니다.');
    const existing = await tx`select id from dental_hr.comp_time_requests
      where user_id=${actor.id} and work_date=${date}
        and status in ('pending','approved','consumed') limit 1`;
    if (existing[0]) bad('해당 날짜의 조기퇴근 신청이 이미 있습니다.');
    const b = await balance(actor.id,tx,p);
    if (b.available_minutes < requested)
      bad(`사용 가능한 보상휴가 ${b.available_minutes}분을 초과합니다.`);
    const path = approvalPath(actor);
    const rows = await tx`insert into dental_hr.comp_time_requests
      (user_id,work_date,requested_out_at,requested_minutes,reason,approval_path,status)
      values (${actor.id},${date},${requestedOut},${requested},${reason},${path},
        ${path==='none'?'approved':'pending'}) returning id`;
    const id = Number(rows[0].id);
    await audit(tx,actor,'comp-time.create','comp-time',id,
      `${date} ${requestedOut}, ${requested}분`);
    return { id, requested_minutes: requested, status: path==='none'?'approved':'pending' };
  });
}

export async function decideCompTime(actor: User, idInput: unknown, input: any) {
  const id=numberId(idInput), status=String(input?.status);
  if (status!=='approved' && status!=='rejected') bad('승인 또는 반려를 선택하세요.');
  const note=text(input?.note ?? '',300,'처리 메모');
  return sql.begin(async (tx: any) => {
    const target=await tx`select user_id from dental_hr.comp_time_requests where id=${id}`;
    if (!target[0]) throw new HttpError(404,'조기퇴근 신청이 없습니다.');
    await tx`select id from dental_hr.users where id=${target[0].user_id} for update`;
    const rows=await tx`select * from dental_hr.comp_time_requests where id=${id} for update`;
    const row=rows[0];
    if (!row) throw new HttpError(404,'조기퇴근 신청이 없습니다.');
    if (row.status!=='pending') bad('이미 처리된 신청입니다.');
    if (asDate(row.work_date)<today()) bad('지난 날짜의 신청은 승인할 수 없습니다.');
    if (row.approval_path==='two_stage' && !row.manager_confirmed_at) {
      if (actor.role!=='manager' || actor.id===Number(row.user_id)) denied();
      if (status!=='approved') bad('실장은 1차 확인만 할 수 있습니다.');
      await tx`update dental_hr.comp_time_requests set
        manager_confirmed_by=${actor.id},manager_confirmed_at=now(),decide_note=${note}
        where id=${id}`;
      await audit(tx,actor,'comp-time.manager-confirm','comp-time',id,note);
      return {ok:true,status:'pending',stage:'pending_owner'};
    }
    if (!owner(actor) || actor.id===Number(row.user_id)) denied();
    const p=await policy(tx);
    if (!p.enabled) bad('근로자대표 서면 합의를 먼저 확인하세요.');
    if (status==='approved') {
      const attendance=await tx`select actual_out from dental_hr.attendance
        where user_id=${row.user_id} and work_date=${row.work_date}`;
      if (attendance[0]?.actual_out)
        bad('이미 퇴근한 날짜의 조기퇴근은 승인할 수 없습니다.');
      const b=await balance(Number(row.user_id),tx,p);
      if (b.available_minutes<0) bad('보상휴가 잔액이 부족해 승인할 수 없습니다.');
    }
    await tx`update dental_hr.comp_time_requests set status=${status},
      decided_by=${actor.id},decided_at=now(),decide_note=${note} where id=${id}`;
    await audit(tx,actor,`comp-time.${status}`,'comp-time',id,note);
    return {ok:true,status};
  });
}

export async function cancelCompTime(actor: User, idInput: unknown) {
  const id=numberId(idInput);
  return sql.begin(async (tx: any) => {
    const target=await tx`select user_id from dental_hr.comp_time_requests where id=${id}`;
    if (!target[0]) throw new HttpError(404,'조기퇴근 신청이 없습니다.');
    await tx`select id from dental_hr.users where id=${target[0].user_id} for update`;
    const rows=await tx`select * from dental_hr.comp_time_requests where id=${id} for update`;
    const row=rows[0];
    if (!row) throw new HttpError(404,'조기퇴근 신청이 없습니다.');
    if (Number(row.user_id)!==actor.id && !owner(actor)) denied();
    if (row.status!=='pending' && row.status!=='approved') bad('취소할 수 없는 신청입니다.');
    const attendance=await tx`select actual_out from dental_hr.attendance
      where user_id=${row.user_id} and work_date=${row.work_date}`;
    if (row.actual_out_at || attendance[0]?.actual_out)
      bad('퇴근이 기록되어 취소할 수 없습니다.');
    await tx`update dental_hr.comp_time_requests set status='canceled' where id=${id}`;
    await audit(tx,actor,'comp-time.cancel','comp-time',id);
    return {ok:true};
  });
}

// Attendance remains authoritative. An early scan never disappears just because
// it lacks an approved request; only approved time is deducted from the bank.
export async function syncCompTimeUse(tx: any, user: User, date: string,
  actualOutAt: Date | null) {
  const rows=await tx`select * from dental_hr.comp_time_requests
    where user_id=${user.id} and work_date=${date}
      and status in ('approved','consumed','expired') for update`;
  const row=rows[0];
  if (!row) return {consumed_minutes:0};
  const p=await policy(tx);
  if (!p.enabled) return {consumed_minutes:0};
  const schedule=await scheduleFor(user,date,tx);
  const end=scheduledEndAt(schedule);
  const lunch=await lunchWindow(tx,date);
  const consumed=actualUsageMinutes(end,actualOutAt,Number(row.requested_minutes),
    lunch.start,lunch.end);
  const status=actualOutAt ? (consumed>0?'consumed':'expired') : 'approved';
  if (row.status===status && Number(row.consumed_minutes)===consumed) return {consumed_minutes:consumed};
  await tx`update dental_hr.comp_time_requests set status=${status},
    consumed_minutes=${consumed},actual_out_at=${actualOutAt?.toISOString()??null}
    where id=${row.id}`;
  await audit(tx,null,'comp-time.reconcile','comp-time',row.id,
    `${user.name} ${date} ${consumed}분, ${status}`);
  return {consumed_minutes:consumed};
}
