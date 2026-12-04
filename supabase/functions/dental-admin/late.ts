import { audit, sql, rowDate } from './db.ts';
import { approvalPath, bad, canViewAll, denied, HttpError, monthBounds,
  monthNow, numberId, requireManagedRole, text, validMonth, type User } from './utils.ts';

export async function syncLateReview(tx: any, attendanceId: number, user: User,
  lateMinutes: number) {
  if (lateMinutes <= 0) {
    await tx`delete from dental_hr.late_reviews where attendance_id=${attendanceId}`;
    return;
  }
  const path=approvalPath(user);
  await tx`insert into dental_hr.late_reviews (attendance_id,approval_path,status)
    values (${attendanceId},${path},${path==='none'?'recorded':'pending'})
    on conflict (attendance_id) do update set approval_path=excluded.approval_path,
      status=excluded.status,manager_confirmed_by=null,manager_confirmed_at=null,
      final_confirmed_by=null,final_confirmed_at=null,note=''`;
}

export async function listLateReviews(actor: User, query: URLSearchParams) {
  const month=validMonth(query.get('month')||monthNow()), bounds=monthBounds(month);
  const wanted=query.get('user_id');
  const userId=canViewAll(actor) && wanted ? numberId(wanted) : actor.id;
  const rows=canViewAll(actor) && !wanted
    ? await sql`select r.*,a.user_id,a.work_date,a.scheduled_in,a.actual_in,
      a.late_minutes,a.late_reason,a.excused,a.note as attendance_note,
      u.name,u.position,u.role,m.name as manager_name,f.name as final_name
      from dental_hr.late_reviews r join dental_hr.attendance a on a.id=r.attendance_id
      join dental_hr.users u on u.id=a.user_id
      left join dental_hr.users m on m.id=r.manager_confirmed_by
      left join dental_hr.users f on f.id=r.final_confirmed_by
      where a.work_date>=${bounds.start} and a.work_date<${bounds.end}
      order by a.work_date desc,u.name`
    : await sql`select r.*,a.user_id,a.work_date,a.scheduled_in,a.actual_in,
      a.late_minutes,a.late_reason,a.excused,a.note as attendance_note,
      u.name,u.position,u.role,m.name as manager_name,f.name as final_name
      from dental_hr.late_reviews r join dental_hr.attendance a on a.id=r.attendance_id
      join dental_hr.users u on u.id=a.user_id
      left join dental_hr.users m on m.id=r.manager_confirmed_by
      left join dental_hr.users f on f.id=r.final_confirmed_by
      where a.work_date>=${bounds.start} and a.work_date<${bounds.end}
        and a.user_id=${userId} order by a.work_date desc,u.name`;
  return rows.map((r:any)=>rowDate(r,'work_date'));
}

export async function decideLateReview(actor: User, attendanceIdInput: unknown, input: any) {
  const attendanceId=numberId(attendanceIdInput), status=String(input?.status||'');
  if (status!=='approved' && status!=='rejected') bad('승인 또는 반려를 선택하세요.');
  const note=text(input?.note??'',300,'처리 메모');
  return sql.begin(async (tx:any)=>{
    const rows=await tx`select r.*,a.user_id from dental_hr.late_reviews r
      join dental_hr.attendance a on a.id=r.attendance_id
      where r.attendance_id=${attendanceId} for update of r,a`;
    const row=rows[0];
    if (!row) throw new HttpError(404,'지각 검토 기록을 찾을 수 없습니다.');
    const target=await tx`select role from dental_hr.users where id=${row.user_id}`;
    if (!target[0]) throw new HttpError(404,'직원 정보가 없습니다.');
    requireManagedRole(target[0].role);
    if (row.status!=='pending') bad('이미 처리된 기록입니다.');
    if (row.approval_path==='none') denied();
    if (row.approval_path==='two_stage' && !row.manager_confirmed_at) {
      if (actor.role!=='manager' || actor.id===Number(row.user_id)) denied();
      if (status!=='approved') bad('실장은 1차 확인만 할 수 있습니다.');
      await tx`update dental_hr.late_reviews set manager_confirmed_by=${actor.id},
        manager_confirmed_at=now(),note=${note} where attendance_id=${attendanceId}`;
      await audit(tx,actor,'late.manager-confirm','attendance',attendanceId,note);
      return {ok:true,status:'pending',stage:'pending_owner'};
    } else if (actor.role!=='owner' || actor.id===Number(row.user_id)) denied();
    await tx`update dental_hr.late_reviews set status=${status},
      final_confirmed_by=${actor.id},final_confirmed_at=now(),note=${note}
      where attendance_id=${attendanceId}`;
    await tx`update dental_hr.attendance set excused=${status==='rejected'} where id=${attendanceId}`;
    await audit(tx,actor,`late.${status}`,'attendance',attendanceId,note);
    return {ok:true,status};
  });
}
