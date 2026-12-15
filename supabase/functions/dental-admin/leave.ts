import { sql, audit, getUser, leaveSummary, rowDate, setting } from './db.ts';
import { leaveDays, scheduledEndAt, type WorkSchedule } from './schedule.ts';
import { requireHolidayYear } from './holidays.ts';
import { overtimePlan } from './reconcile.ts';
import { lunchOvertimeMinutes } from './attendance_policy.ts';
import {
  approvalPath, asDate, bad, canViewAll, denied, durationMinutes, HttpError,
  kstStamp, managerUp, numberId, owner, requireManagedRole, text, validDate, validMonth, type User,
} from './utils.ts';

const leaveTypes = ['annual','half_am','half_pm','hourly'];
async function requireNoCompTimeOverlap(db: any, userId: number,
  start: string, end: string) {
  const rows=await db`select work_date from dental_hr.comp_time_requests
    where user_id=${userId} and work_date between ${start}::date and ${end}::date
      and status in ('pending','approved','consumed') limit 1`;
  if (rows[0]) bad(`${asDate(rows[0].work_date)}에 조기퇴근 신청 또는 사용 기록이 있어 연차와 중복할 수 없습니다.`);
}
export async function listLeave(actor: User, query: URLSearchParams) {
  const month = query.get('month'), status = query.get('status'), wanted = query.get('user_id');
  const range = month ? [`${validMonth(month)}-01`,
    `${new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),1)).toISOString().slice(0,7)}-01`] : null;
  const userId = canViewAll(actor) && wanted ? numberId(wanted) : actor.id;
  const rows = canViewAll(actor) && !wanted
    ? await sql`select r.*,u.name,u.position,u.role,d.name as decider from dental_hr.leave_requests r
      join dental_hr.users u on u.id=r.user_id left join dental_hr.users d on d.id=r.decided_by
      where (${status}::text is null or r.status=${status})
        and (${range?.[0] ?? null}::date is null or
          (r.start_date<${range?.[1] ?? null}::date and r.end_date>=${range?.[0] ?? null}::date))
      order by r.start_date desc,r.id desc`
    : await sql`select r.*,u.name,u.position,u.role,d.name as decider from dental_hr.leave_requests r
      join dental_hr.users u on u.id=r.user_id left join dental_hr.users d on d.id=r.decided_by
      where r.user_id=${userId} and (${status}::text is null or r.status=${status})
        and (${range?.[0] ?? null}::date is null or
          (r.start_date<${range?.[1] ?? null}::date and r.end_date>=${range?.[0] ?? null}::date))
      order by r.start_date desc,r.id desc`;
  return rows.map((row: any) => {
    const mapped = rowDate(row,'start_date','end_date');
    mapped.hours = Number(row.hours); mapped.days = Number(row.days);
    return mapped;
  });
}
export async function createLeave(actor: User, input: any) {
  const userId = input?.user_id && managerUp(actor) ? numberId(input.user_id) : actor.id;
  const type = String(input?.type || 'annual');
  if (!leaveTypes.includes(type)) bad('연차 종류를 확인하세요.');
  const start = validDate(input?.start_date);
  const end = type === 'annual' ? validDate(input?.end_date || start) : start;
  if (end < start) bad('종료일이 시작일보다 빠릅니다.');
  if (end.slice(0,4) !== start.slice(0,4)) bad('연도를 넘는 연차는 연도별로 나누어 신청하세요.');
  const hours = type === 'hourly' ? Number(input?.hours) : 0;
  const reason = text(input?.reason ?? '', 300, '사유');
  return sql.begin(async (tx: any) => {
    const locked=await tx`select id from dental_hr.users where id=${userId} for update`;
    if (!locked[0]) bad('직원 정보가 없습니다.');
  const target=await getUser(userId,tx);
    if (!target) bad('직원 정보가 없습니다.');
    requireManagedRole(target!.role);
    await requireHolidayYear(start.slice(0,4),tx);
    await requireNoCompTimeOverlap(tx,userId,start,end);
    const perDay=Number(await setting('annual_hours_per_day',tx)||8);
    const days=await leaveDays(target!,type,start,end,hours,perDay,tx);
    if (days<=0) bad('근무일이 아닙니다. 기간을 확인하세요.');
    const summary=await leaveSummary(userId,start.slice(0,4),tx);
    if (!summary.confirmed) bad(`${start.slice(0,4)}년 지급 연차를 관리자가 먼저 확인해야 합니다.`);
    if (days>summary.remain) bad(`잔여 연차(${summary.remain}일)를 초과합니다. 신청 ${days}일`);
    const rows=await tx`insert into dental_hr.leave_requests
      (user_id,type,start_date,end_date,hours,days,reason,approval_path)
      values (${userId},${type},${start},${end},${hours},${days},${reason},${approvalPath(target!)})
      returning id`;
    const id=Number(rows[0].id);
    await audit(tx,actor,'leave.create','leave',id,
      `${target!.name} ${start}~${end} ${days}일`);
    return {id,days};
  });
}
export async function listOvertime(actor: User, query: URLSearchParams) {
  const month = query.get('month'), status = query.get('status'), wanted = query.get('user_id');
  const range = month ? [`${validMonth(month)}-01`,
    `${new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),1)).toISOString().slice(0,7)}-01`] : null;
  const userId = canViewAll(actor) && wanted ? numberId(wanted) : actor.id;
  const rows = canViewAll(actor) && !wanted
    ? await sql`select r.*,u.name,u.position,u.role,d.name as decider from dental_hr.overtime_requests r
      join dental_hr.users u on u.id=r.user_id left join dental_hr.users d on d.id=r.decided_by
      where (${status}::text is null or r.status=${status})
        and (${range?.[0] ?? null}::date is null or
          (r.work_date>=${range?.[0] ?? null}::date and r.work_date<${range?.[1] ?? null}::date))
      order by r.work_date desc,r.id desc`
    : await sql`select r.*,u.name,u.position,u.role,d.name as decider from dental_hr.overtime_requests r
      join dental_hr.users u on u.id=r.user_id left join dental_hr.users d on d.id=r.decided_by
      where r.user_id=${userId} and (${status}::text is null or r.status=${status})
        and (${range?.[0] ?? null}::date is null or
          (r.work_date>=${range?.[0] ?? null}::date and r.work_date<${range?.[1] ?? null}::date))
      order by r.work_date desc,r.id desc`;
  return rows.map((row: any) => rowDate(row,'work_date'));
}
export async function overtimeSummary(actor: User) {
  const rows = await sql`select coalesce(sum(minutes),0)::integer as approved_minutes
    from dental_hr.overtime_requests where user_id=${actor.id}
      and status in ('approved','recorded')`;
  return { approved_minutes: Number(rows[0]?.approved_minutes ?? 0) };
}
export async function createOvertime(actor: User, input: any) {
  const userId = input?.user_id && managerUp(actor) ? numberId(input.user_id) : actor.id;
  const target = await getUser(userId);
  if (!target) bad('직원 정보가 없습니다.');
  requireManagedRole(target!.role);
  const date = validDate(input?.work_date);
  const start = String(input?.start_time ?? ''), end = String(input?.end_time ?? '');
  if (start === end) bad('시작·종료 시간이 같을 수 없습니다.');
  const minutes = durationMinutes(start,end);
  if (minutes < 1 || minutes > 16*60) bad('초과근무 시간은 16시간 이내로 입력하세요.');
  const reason = text(input?.reason ?? '', 300, '사유');
  const path=approvalPath(target!);
  return sql.begin(async (tx: any) => {
    await tx`select id from dental_hr.users where id=${userId} for update`;
    const previous=(await tx`select * from dental_hr.overtime_requests
      where user_id=${userId} and work_date=${date} for update`)[0];
    const reviewReset=Boolean(previous && (previous.manager_confirmed_at ||
      ['approved','rejected','recorded'].includes(String(previous.status))));
    if (reviewReset && !managerUp(actor)) denied();
    if (reviewReset && input?.confirm_correction!==true)
      throw new HttpError(409,'이미 확인된 연장근무입니다. 관리자가 수정 및 재확인을 명시해야 합니다.');
    const rows=await tx`insert into dental_hr.overtime_requests
      (user_id,work_date,start_time,end_time,minutes,reason,source,approval_path,status)
      values (${userId},${date},${start},${end},${minutes},${reason},'manual',${path},
        ${path==='none'?'recorded':'pending'})
      on conflict (user_id,work_date) do update set
        start_time=excluded.start_time,end_time=excluded.end_time,
        minutes=excluded.minutes,reason=excluded.reason,source='manual',
        approval_path=excluded.approval_path,status=excluded.status,
        qualified_minutes=0,manager_confirmed_by=null,manager_confirmed_at=null,decided_by=null,
        decided_at=null,decide_note='' returning id`;
    const id=Number(rows[0].id);
    await audit(tx,actor,reviewReset?'overtime.review-reset':'overtime.manual','overtime',id,
      `${target!.name} ${date} ${minutes}분${reviewReset?` (이전 상태 ${previous.status})`:''}`);
    return {id,minutes,review_reset:reviewReset};
  });
}
export async function syncQrOvertime(tx: any, user: User, workDate: string,
  schedule: WorkSchedule, checkoutAt: Date | null) {
  const scheduledEnd=scheduledEndAt(schedule);
  const attendance=(await tx`select actual_in_at,lunch_start_at,lunch_end_at
    from dental_hr.attendance where user_id=${user.id} and work_date=${workDate}`)[0];
  const lunchMinutes=lunchOvertimeMinutes(workDate,attendance?.actual_in_at ?? null,
    attendance?.lunch_start_at ?? null,attendance?.lunch_end_at ?? null);
  const afterHoursMinutes=scheduledEnd && checkoutAt ? Math.min(1440-lunchMinutes,Math.max(0,
    Math.floor((checkoutAt.getTime()-scheduledEnd.getTime())/60000))) : 0;
  const minutes=lunchMinutes+afterHoursMinutes;
  const path=approvalPath(user);
  const startTime=lunchMinutes>0 ? '13:10' : schedule.work_end;
  const endTime=afterHoursMinutes>0 && checkoutAt ? kstStamp(checkoutAt).time :
    lunchMinutes>0 ? kstStamp(new Date(attendance.lunch_start_at)).time :
    checkoutAt ? kstStamp(checkoutAt).time : '';
  const reason=`QR ${lunchMinutes ? `점심 근무 ${lunchMinutes}분` : ''}${lunchMinutes && afterHoursMinutes ? ' · ' : ''}${afterHoursMinutes ? `퇴근 후 ${afterHoursMinutes}분` : ''}`;
  const existing=(await tx`select * from dental_hr.overtime_requests
    where user_id=${user.id} and work_date=${workDate} for update`)[0];
  let plan=overtimePlan(existing,startTime,endTime,minutes);
  if (plan.action==='unchanged' && existing?.source==='qr' && minutes>0 &&
      (Number(existing.lunch_minutes)!==lunchMinutes ||
       Number(existing.after_hours_minutes)!==afterHoursMinutes))
    plan={action:'update',reviewReset:Boolean(existing.manager_confirmed_at ||
      ['approved','rejected'].includes(String(existing.status)))};
  if (plan.action==='none'||plan.action==='keep_manual'||plan.action==='unchanged')
    return {changed:false,reviewReset:false};
  if (plan.action==='delete') {
    await tx`delete from dental_hr.overtime_requests where id=${existing.id}`;
    await audit(tx,null,'overtime.qr-delete','overtime',existing.id,
      `${user.name} ${workDate} 예정 종료 이전 퇴근`);
  } else if (plan.action==='cancel') {
    await tx`update dental_hr.overtime_requests set status='canceled' where id=${existing.id}`;
    await audit(tx,null,'overtime.review-reset','overtime',existing.id,
      `${user.name} ${workDate} 이전 상태 ${existing.status}, 예정 종료 이전 퇴근`);
  } else if (plan.action==='insert') {
    const rows=await tx`insert into dental_hr.overtime_requests
      (user_id,work_date,start_time,end_time,minutes,lunch_minutes,
        after_hours_minutes,reason,source,approval_path,status)
      values (${user.id},${workDate},${startTime},${endTime},${minutes},
        ${lunchMinutes},${afterHoursMinutes},${reason},'qr',${path},
        ${path==='none'?'recorded':'pending'}) returning id`;
    await audit(tx,null,'overtime.qr','overtime',Number(rows[0].id),
      `${user.name} ${workDate} ${minutes}분`);
  } else {
    await tx`update dental_hr.overtime_requests set
      start_time=${startTime},end_time=${endTime},minutes=${minutes},
      lunch_minutes=${lunchMinutes},after_hours_minutes=${afterHoursMinutes},reason=${reason},
      approval_path=${path},status=${path==='none'?'recorded':'pending'},
      qualified_minutes=0,manager_confirmed_by=null,manager_confirmed_at=null,
      decided_by=null,decided_at=null,decide_note='' where id=${existing.id}`;
    await audit(tx,null,plan.reviewReset?'overtime.review-reset':'overtime.qr-update',
      'overtime',existing.id,
      `${user.name} ${workDate} ${minutes}분${plan.reviewReset?` (이전 상태 ${existing.status})`:''}`);
  }
  return {changed:true,reviewReset:plan.reviewReset};
}
export async function decide(actor: User, kind: 'leave'|'overtime', idInput: unknown, input: any) {
  const id = numberId(idInput);
  const status = String(input?.status);
  if (!['approved','rejected'].includes(status)) bad('승인 또는 반려를 선택하세요.');
  const note = text(input?.note ?? '', 300, '처리 메모');
  return sql.begin(async (tx: any) => {
    if (kind === 'leave') {
      const targetRow=await tx`select user_id from dental_hr.leave_requests where id=${id}`;
      if (!targetRow[0]) throw new HttpError(404, '신청 내역이 없습니다.');
      await tx`select id from dental_hr.users where id=${targetRow[0].user_id} for update`;
      const rows = await tx`select * from dental_hr.leave_requests where id=${id} for update`;
      const row = rows[0];
      if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
      const target=await getUser(Number(row.user_id),tx);
      if (!target) throw new HttpError(404,'직원 정보가 없습니다.');
      requireManagedRole(target.role);
      if (row.status !== 'pending') bad('이미 처리된 신청입니다.');
      if (actor.id===Number(row.user_id) && !owner(actor)) denied();
      if (row.approval_path==='two_stage' && !row.manager_confirmed_at) {
        if (actor.role!=='manager' || actor.id===Number(row.user_id)) denied();
        if (status!=='approved') bad('실장은 1차 확인만 할 수 있습니다.');
        await tx`update dental_hr.leave_requests set manager_confirmed_by=${actor.id},
          manager_confirmed_at=now(),decide_note=${note} where id=${id}`;
        await audit(tx,actor,'leave.manager-confirm','leave',id,note);
        return {ok:true,status:'pending',stage:'pending_owner'};
      }
      if (!owner(actor)) denied();
      if (status === 'approved') {
        await requireNoCompTimeOverlap(tx,Number(row.user_id),
          asDate(row.start_date),asDate(row.end_date));
        const recalculated=await leaveDays(target,String(row.type),asDate(row.start_date),
          asDate(row.end_date),Number(row.hours),
          Number(await setting('annual_hours_per_day',tx)||8),tx);
        if (Math.abs(recalculated-Number(row.days))>0.001)
          throw new HttpError(409,'근무표가 변경되어 연차 일수가 달라졌습니다. 신청을 다시 작성하세요.');
        const summary = await leaveSummary(Number(row.user_id), asDate(row.start_date).slice(0,4), tx);
        if (!summary.confirmed) bad('해당 연도 지급 연차를 관리자가 먼저 확인해야 합니다.');
        if (Number(row.days) > summary.remain)
          bad(`잔여 연차(${summary.remain}일)를 초과합니다. 신청 ${row.days}일`);
      }
      await tx`update dental_hr.leave_requests set status=${status},
        decided_by=${actor.id},decided_at=now(),decide_note=${note} where id=${id}`;
      await audit(tx,actor,`leave.${status}`,'leave',id,note);
    } else {
      const targetRow=await tx`select user_id from dental_hr.overtime_requests where id=${id}`;
      if (!targetRow[0]) throw new HttpError(404, '신청 내역이 없습니다.');
      await tx`select id from dental_hr.users where id=${targetRow[0].user_id} for update`;
      const rows = await tx`select * from dental_hr.overtime_requests where id=${id} for update`;
      const row=rows[0];
      if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
      const target=await getUser(Number(row.user_id),tx);
      if (!target) throw new HttpError(404,'직원 정보가 없습니다.');
      requireManagedRole(target.role);
      if (row.status !== 'pending') bad('이미 처리된 신청입니다.');
      if (row.approval_path==='none') denied();
      if (row.approval_path==='two_stage' && !row.manager_confirmed_at) {
        if (actor.role!=='manager' || actor.id===Number(row.user_id)) denied();
        if (status!=='approved') bad('실장은 1차 확인만 할 수 있습니다.');
        await tx`update dental_hr.overtime_requests set manager_confirmed_by=${actor.id},
          manager_confirmed_at=now(),decide_note=${note} where id=${id}`;
        await audit(tx,actor,'overtime.manager-confirm','overtime',id,note);
        return {ok:true,status:'pending',stage:'pending_owner'};
      } else if (actor.role!=='owner' || actor.id===Number(row.user_id)) denied();
      await tx`update dental_hr.overtime_requests set status=${status},
        qualified_minutes=0,decided_by=${actor.id},
        decided_at=now(),decide_note=${note} where id=${id}`;
      await audit(tx,actor,`overtime.${status}`,'overtime',id,note);
    }
    return { ok: true, status };
  });
}
export async function qualifyRecordedOvertime(actor: User, idInput: unknown, input: any) {
  if (!owner(actor)) denied();
  throw new HttpError(409,'보상휴가 전환 기준을 정하기 전에는 대상 시간을 확정할 수 없습니다.');
}
export async function cancelRequest(actor: User, kind: 'leave'|'overtime', idInput: unknown) {
  const id = numberId(idInput);
  return sql.begin(async (tx: any) => {
    if (kind==='overtime') {
      const targetRow=await tx`select user_id from dental_hr.overtime_requests where id=${id}`;
      if (!targetRow[0]) throw new HttpError(404, '신청 내역이 없습니다.');
      await tx`select id from dental_hr.users where id=${targetRow[0].user_id} for update`;
    }
    const rows = kind === 'leave'
      ? await tx`select user_id,status from dental_hr.leave_requests where id=${id} for update`
      : await tx`select user_id,status from dental_hr.overtime_requests where id=${id} for update`;
    const row = rows[0];
    if (!row) throw new HttpError(404, '신청 내역이 없습니다.');
    const target=await getUser(Number(row.user_id),tx);
    if (!target) throw new HttpError(404,'직원 정보가 없습니다.');
    requireManagedRole(target.role);
    if (Number(row.user_id) !== actor.id && !owner(actor)) denied();
    if (row.status !== 'pending' && !owner(actor)) bad('승인된 신청은 대표원장만 취소할 수 있습니다.');
    if (kind === 'leave')
      await tx`update dental_hr.leave_requests set status='canceled' where id=${id}`;
    else
      await tx`update dental_hr.overtime_requests set status='canceled' where id=${id}`;
    await audit(tx,actor,`${kind}.cancel`,kind,id);
    return { ok: true };
  });
}

