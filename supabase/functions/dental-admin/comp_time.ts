import { audit, rowDate, sql } from './db.ts';
import { bad, canViewAll, denied, HttpError, numberId, owner, requireManagedRole, validMonth, type User } from './utils.ts';

const pausedMessage = '보상휴가 전환 기준을 정할 때까지 조기퇴근 신청과 사용을 중단했습니다.';

// Approved clock time is an informational tally. It is not a spendable
// compensatory-leave balance or a calculation of statutory overtime pay.
export async function getCompTime(actor: User, query: URLSearchParams) {
  const month = query.get('month') ? validMonth(query.get('month')) : null;
  const wanted = query.get('user_id');
  const targetId = wanted && canViewAll(actor) ? numberId(wanted) : actor.id;
  const showAll = canViewAll(actor) && !wanted;
  const totals = await sql`select coalesce(sum(minutes),0)::integer as tracked_minutes
    from dental_hr.overtime_requests where user_id=${targetId}
      and status in ('approved','recorded')`;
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
  return {
    enabled: false,
    balance: { tracked_minutes: Number(totals[0]?.tracked_minutes ?? 0),
      earned_minutes: 0, available_minutes: 0 },
    requests: rows.map((r: any) => ({ ...rowDate(r,'work_date'),
      id: Number(r.id), user_id: Number(r.user_id),
      requested_minutes: Number(r.requested_minutes),
      consumed_minutes: Number(r.consumed_minutes) })),
  };
}

export async function confirmCompTimePolicy(actor: User, _input: any) {
  if (!owner(actor)) denied();
  throw new HttpError(409, pausedMessage);
}

export async function createCompTime(_actor: User, _input: any) {
  throw new HttpError(409, pausedMessage);
}

export async function decideCompTime(_actor: User, _idInput: unknown, _input: any) {
  throw new HttpError(409, pausedMessage);
}

// Existing requests can still be canceled so they do not block annual leave.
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

export async function syncCompTimeUse(_tx: any, _user: User, _date: string,
  _actualOutAt: Date | null) {
  return { consumed_minutes: 0 };
}
