import { audit, rowDate, sql } from './db.ts';
import { upsertAttendanceInTransaction } from './attendance.ts';
import { correctionDecision, resolveCorrectionLunch } from './correction_policy.ts';
import { manualAttendanceTimes } from './reconcile.ts';
import { requireStaffSchedule, scheduleFor } from './schedule.ts';
import { bad, canViewAll, denied, HttpError, managerUp, monthBounds, monthNow,
  numberId, requireManagedRole, text, today, validDate, validMonth, validTime,
  type User } from './utils.ts';

export async function listAttendanceCorrections(actor: User, query: URLSearchParams) {
  const month = validMonth(query.get('month') || monthNow());
  const bounds = monthBounds(month);
  const wanted = query.get('user_id');
  const id = canViewAll(actor) && wanted ? numberId(wanted) : actor.id;
  const all = canViewAll(actor) && !wanted;
  const rows = all
    ? await sql`select r.*,u.name,u.role,m.name as manager_name,d.name as decider_name
      from dental_hr.attendance_correction_requests r
      join dental_hr.users u on u.id=r.user_id
      left join dental_hr.users m on m.id=r.manager_confirmed_by
      left join dental_hr.users d on d.id=r.decided_by
      where r.work_date>=${bounds.start} and r.work_date<${bounds.end}
      order by r.work_date desc,r.id desc`
    : await sql`select r.*,u.name,u.role,m.name as manager_name,d.name as decider_name
      from dental_hr.attendance_correction_requests r
      join dental_hr.users u on u.id=r.user_id
      left join dental_hr.users m on m.id=r.manager_confirmed_by
      left join dental_hr.users d on d.id=r.decided_by
      where r.work_date>=${bounds.start} and r.work_date<${bounds.end}
        and r.user_id=${id} order by r.work_date desc,r.id desc`;
  return rows.map((r: any) => rowDate(r,'work_date'));
}

export async function createAttendanceCorrection(actor: User, input: any) {
  requireManagedRole(actor.role);
  if (actor.status !== 'active') denied();
  const date = validDate(input?.work_date);
  if (date > today()) bad('미래 날짜의 출퇴근 수정은 신청할 수 없습니다.');
  const requestedIn = validTime(input?.actual_in);
  const requestedOut = input?.actual_out ? validTime(input.actual_out) : null;
  const reason = text(input?.reason,500,'신청 사유');
  if (!reason) bad('수정 신청 사유를 입력하세요.');
  return sql.begin(async (tx: any) => {
    await tx`select id from dental_hr.users where id=${actor.id} for update`;
    const schedule = await scheduleFor(actor,date,tx);
    await requireStaffSchedule(actor,schedule,tx);
    if (!schedule.is_workday) bad('비근무일은 근무표를 먼저 확인해 주세요.');
    const times = manualAttendanceTimes(date,schedule.work_start || actor.work_start,
      schedule.work_end,schedule.overnight,requestedIn,requestedOut);
    if (times.actualInAt && times.actualOutAt &&
        times.actualOutAt.getTime()-times.actualInAt.getTime()>24*60*60*1000)
      bad('출퇴근 시간은 24시간 이내여야 합니다.');
    const base = (await tx`select id,actual_in,actual_out,lunch_start,lunch_end
      from dental_hr.attendance where user_id=${actor.id} and work_date=${date} for update`)[0];
    const lunch=resolveCorrectionLunch(input,base ?? null);
    const requestedLunchStart=lunch.lunch_start;
    const requestedLunchEnd=lunch.lunch_end;
    if (base?.actual_in===requestedIn && (base?.actual_out || null)===requestedOut &&
        (base?.lunch_start || null)===requestedLunchStart &&
        (base?.lunch_end || null)===requestedLunchEnd)
      bad('현재 기록과 같은 시간입니다.');
    const path = actor.role === 'manager' ? 'owner_only' : 'two_stage';
    const rows = await tx`insert into dental_hr.attendance_correction_requests
      (user_id,work_date,requested_in,requested_out,requested_lunch_start,
        requested_lunch_end,base_attendance_id,base_in,base_out,
        base_lunch_start,base_lunch_end,reason,approval_path)
      values (${actor.id},${date},${requestedIn},${requestedOut},
        ${requestedLunchStart},${requestedLunchEnd},${base?.id ?? null},
        ${base?.actual_in ?? null},${base?.actual_out ?? null},
        ${base?.lunch_start ?? null},${base?.lunch_end ?? null},${reason},${path})
      on conflict (user_id,work_date) where status='pending' do nothing returning id`;
    if (!rows[0]) bad('이 날짜의 출퇴근 수정 신청이 이미 대기 중입니다.');
    const id = Number(rows[0].id);
    await audit(tx,actor,'attendance.correction-request','attendance-correction',id,
      `${date} ${requestedIn}~${requestedOut || '-'} 신청`);
    return { ok:true,id };
  });
}

export async function decideAttendanceCorrection(actor: User, idInput: unknown,
  input: any) {
  if (!managerUp(actor)) denied();
  const id = numberId(idInput);
  const decision = String(input?.status || '');
  const note = text(input?.note ?? '',300,'처리 메모');
  return sql.begin(async (tx: any) => {
    const lookup = await tx`select user_id from dental_hr.attendance_correction_requests
      where id=${id}`;
    if (!lookup[0]) throw new HttpError(404,'출퇴근 수정 신청을 찾을 수 없습니다.');
    const targets = await tx`select id,name,role,status from dental_hr.users
      where id=${lookup[0].user_id} for update`;
    const target = targets[0];
    if (!target) throw new HttpError(404,'직원 정보가 없습니다.');
    const rows = await tx`select * from dental_hr.attendance_correction_requests
      where id=${id} for update`;
    const row = rows[0];
    if (!row) throw new HttpError(404,'출퇴근 수정 신청을 찾을 수 없습니다.');
    if (Number(row.user_id) !== Number(target.id))
      bad('수정 신청의 직원 정보가 변경되었습니다. 다시 확인해 주세요.');
    requireManagedRole(target.role);
    const stage = correctionDecision(actor.role,actor.id,Number(row.user_id),
      String(row.approval_path),row.manager_confirmed_at,String(row.status),decision);
    if (stage === 'manager_confirm') {
      await tx`update dental_hr.attendance_correction_requests set
        manager_confirmed_by=${actor.id},manager_confirmed_at=now(),
        decision_note=${note} where id=${id}`;
      await audit(tx,actor,'attendance.correction-manager-confirm',
        'attendance-correction',id,note);
      return { ok:true,status:'pending',stage:'pending_owner' };
    }
    if (stage === 'manager_reject') {
      await tx`update dental_hr.attendance_correction_requests set
        status='rejected',decided_by=${actor.id},decided_at=now(),
        decision_note=${note} where id=${id}`;
      await audit(tx,actor,'attendance.correction-manager-reject',
        'attendance-correction',id,note);
      return { ok:true,status:'rejected' };
    }
    if (stage === 'final_reject') {
      await tx`update dental_hr.attendance_correction_requests set
        status='rejected',decided_by=${actor.id},decided_at=now(),
        decision_note=${note} where id=${id}`;
      await audit(tx,actor,'attendance.correction-reject','attendance-correction',id,note);
      return { ok:true,status:'rejected' };
    }
    const date = validDate(row.work_date instanceof Date
      ? row.work_date.toISOString().slice(0,10) : row.work_date);
    const current = (await tx`select * from dental_hr.attendance
      where user_id=${row.user_id} and work_date=${date} for update`)[0];
    if ((current?.id == null ? null : Number(current.id)) !==
        (row.base_attendance_id == null ? null : Number(row.base_attendance_id)) ||
        (current?.actual_in || null)!==(row.base_in || null) ||
        (current?.actual_out || null)!==(row.base_out || null) ||
        (current?.lunch_start || null)!==(row.base_lunch_start || null) ||
        (current?.lunch_end || null)!==(row.base_lunch_end || null))
      bad('신청 후 출퇴근 기록이 변경되었습니다. 기존 신청을 취소하고 다시 신청해 주세요.');
    const result = await upsertAttendanceInTransaction(actor,{
      user_id:Number(row.user_id),work_date:date,
      scheduled_in:current?.scheduled_in || undefined,
      actual_in:row.requested_in,actual_out:row.requested_out,
      lunch_start:row.requested_lunch_start,lunch_end:row.requested_lunch_end,
      late_reason:current?.late_reason || '',note:current?.note || '',
    },tx);
    await tx`update dental_hr.attendance_correction_requests set
      status='approved',decided_by=${actor.id},decided_at=now(),
      decision_note=${note} where id=${id}`;
    await audit(tx,actor,'attendance.correction-approve','attendance-correction',id,
      `${target.name} ${date} ${String(row.requested_in)}~${String(row.requested_out || '-')} ${note}`);
    return { ...result,status:'approved' };
  });
}

export async function cancelAttendanceCorrection(actor: User, idInput: unknown) {
  requireManagedRole(actor.role);
  const id = numberId(idInput);
  return sql.begin(async (tx: any) => {
    const rows = await tx`update dental_hr.attendance_correction_requests set
      status='canceled',decided_by=${actor.id},decided_at=now()
      where id=${id} and user_id=${actor.id} and status='pending'
      returning id`;
    if (!rows[0]) bad('취소할 수 있는 출퇴근 수정 신청이 없습니다.');
    await audit(tx,actor,'attendance.correction-cancel','attendance-correction',id,'');
    return { ok:true,status:'canceled' };
  });
}
