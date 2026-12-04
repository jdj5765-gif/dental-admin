import { sql, leaveSummary, rowDate, setting } from './db.ts';
import { asDate, canViewAll, monthBounds, monthNow, shiftMonth, today, validMonth, type User } from './utils.ts';
import { scanWorkDate, scheduleFor } from './schedule.ts';

export async function canApprove(user: User) {
  const mode = await setting('approver_role');
  return mode === 'owner_manager'
    ? user.role === 'owner' || user.role === 'manager'
    : user.role === 'owner';
}
export async function dashboard(user: User, monthInput?: unknown) {
  const month = validMonth(monthInput || monthNow());
  const bounds = monthBounds(month), staffOnly = !canViewAll(user);
  const staff = staffOnly
    ? await sql`select id,name,position,status,work_start,work_end,work_days from dental_hr.users
      where status<>'resigned' and id=${user.id} order by name`
    : await sql`select id,name,position,status,work_start,work_end,work_days from dental_hr.users
      where status<>'resigned' and role in ('manager','staff') order by role,name`;
  const leaves = await Promise.all(staff.map(async (row: any) => ({
    id: Number(row.id), name: row.name, position: row.position,
    ...await leaveSummary(Number(row.id), month.slice(0,4)),
  })));
  const ot = staffOnly
    ? await sql`select coalesce(sum(minutes),0)::integer as minutes,
      count(*)::integer as count from dental_hr.overtime_requests
      where status in ('approved','recorded') and work_date>=${bounds.start}
        and work_date<${bounds.end} and user_id=${user.id}`
    : await sql`select coalesce(sum(minutes),0)::integer as minutes,
      count(*)::integer as count from dental_hr.overtime_requests
      where status in ('approved','recorded') and work_date>=${bounds.start}
        and work_date<${bounds.end} and user_id in
        (select id from dental_hr.users where role in ('manager','staff'))`;
  const byUser = staffOnly
    ? await sql`select u.id,u.name,coalesce(sum(o.minutes),0)::integer as minutes
      from dental_hr.users u left join dental_hr.overtime_requests o
        on o.user_id=u.id and o.status in ('approved','recorded')
        and o.work_date>=${bounds.start} and o.work_date<${bounds.end}
      where u.status<>'resigned' and u.id=${user.id}
      group by u.id order by minutes desc`
    : await sql`select u.id,u.name,coalesce(sum(o.minutes),0)::integer as minutes
      from dental_hr.users u left join dental_hr.overtime_requests o
        on o.user_id=u.id and o.status in ('approved','recorded')
        and o.work_date>=${bounds.start} and o.work_date<${bounds.end}
      where u.status<>'resigned' and u.role in ('manager','staff') group by u.id order by minutes desc`;
  const lateAgg = staffOnly
    ? await sql`select count(*)::integer as count,
      coalesce(sum(a.late_minutes),0)::integer as minutes from dental_hr.attendance a
      join dental_hr.late_reviews r on r.attendance_id=a.id
      where a.late_minutes>0 and r.status in ('approved','recorded')
        and a.work_date>=${bounds.start} and a.work_date<${bounds.end} and a.user_id=${user.id}`
    : await sql`select count(*)::integer as count,
      coalesce(sum(a.late_minutes),0)::integer as minutes from dental_hr.attendance a
      join dental_hr.late_reviews r on r.attendance_id=a.id
      where a.late_minutes>0 and r.status in ('approved','recorded')
        and a.work_date>=${bounds.start} and a.work_date<${bounds.end}
        and a.user_id in (select id from dental_hr.users where role in ('manager','staff'))`;
  const lateRows = staffOnly
    ? await sql`select a.*,u.name,r.status as review_status,r.manager_confirmed_at from dental_hr.attendance a
      join dental_hr.users u on u.id=a.user_id
      join dental_hr.late_reviews r on r.attendance_id=a.id
      where a.late_minutes>0 and a.work_date>=${bounds.start}
        and a.work_date<${bounds.end} and a.user_id=${user.id}
      order by a.work_date desc limit 20`
    : await sql`select a.*,u.name,r.status as review_status,r.manager_confirmed_at from dental_hr.attendance a
      join dental_hr.users u on u.id=a.user_id
      join dental_hr.late_reviews r on r.attendance_id=a.id
      where a.late_minutes>0 and a.work_date>=${bounds.start}
        and a.work_date<${bounds.end} and u.role in ('manager','staff')
      order by a.work_date desc limit 20`;
  const pendingLeave = staffOnly
    ? await sql`select r.*,u.name from dental_hr.leave_requests r
      join dental_hr.users u on u.id=r.user_id where r.status='pending'
        and r.user_id=${user.id} order by r.created_at`
    : await sql`select r.*,u.name from dental_hr.leave_requests r
      join dental_hr.users u on u.id=r.user_id where r.status='pending'
      and u.role in ('manager','staff') order by r.created_at`;
  const pendingOt = staffOnly
    ? await sql`select r.*,u.name from dental_hr.overtime_requests r
      join dental_hr.users u on u.id=r.user_id where r.status='pending'
        and r.user_id=${user.id} order by r.created_at`
    : await sql`select r.*,u.name from dental_hr.overtime_requests r
      join dental_hr.users u on u.id=r.user_id where r.status='pending'
      and u.role in ('manager','staff') order by r.created_at`;
  const pendingLate = staffOnly
    ? await sql`select r.*,a.user_id,a.work_date,a.late_minutes,u.name
      from dental_hr.late_reviews r join dental_hr.attendance a on a.id=r.attendance_id
      join dental_hr.users u on u.id=a.user_id
      where r.status='pending' and a.user_id=${user.id}
        and a.work_date>=${bounds.start} and a.work_date<${bounds.end}
      order by a.work_date desc`
    : await sql`select r.*,a.user_id,a.work_date,a.late_minutes,u.name
      from dental_hr.late_reviews r join dental_hr.attendance a on a.id=r.attendance_id
      join dental_hr.users u on u.id=a.user_id
      where r.status='pending' and a.work_date>=${bounds.start} and a.work_date<${bounds.end}
      and u.role in ('manager','staff') order by a.work_date desc`;
  const scanDate = (await scanWorkDate(user)).date;
  const myToday = user.role === 'owner' || user.role === 'director' ? [] :
    await sql`select * from dental_hr.attendance where user_id=${user.id}
      and work_date=${scanDate}`;
  const todayDate = today();
  const todayAttendance = staffOnly ? null : await Promise.all(staff.map(async (member: any) => {
    const memberUser = { ...user, id:Number(member.id), work_start:member.work_start,
      work_end:member.work_end, work_days:member.work_days };
    const schedule = await scheduleFor(memberUser,todayDate);
    const records = await sql`select actual_in,actual_out,late_minutes from dental_hr.attendance
      where user_id=${member.id} and work_date=${todayDate}`;
    const record = records[0];
    return {
      user_id:Number(member.id),name:member.name,position:member.position,
      scheduled_start:schedule.work_start,scheduled_end:schedule.work_end,
      in_at:record?.actual_in ?? null,out_at:record?.actual_out ?? null,
      actual_in:record?.actual_in ?? null,actual_out:record?.actual_out ?? null,
      late_minutes:Number(record?.late_minutes ?? 0),
      status:member.status==='leave'||!schedule.is_workday?'off':
        Number(record?.late_minutes ?? 0)>0?'late':
        record?.actual_out?'out':record?.actual_in?'in':'missing',
    };
  }));
  const pendingCompTime = staffOnly
    ? await sql`select r.*,u.name from dental_hr.comp_time_requests r
      join dental_hr.users u on u.id=r.user_id
      where r.user_id=${user.id} and r.status='pending' and r.work_date>=${todayDate}
      order by r.work_date,r.id`
    : await sql`select r.*,u.name from dental_hr.comp_time_requests r
      join dental_hr.users u on u.id=r.user_id
      where r.status='pending' and r.work_date>=${todayDate}
      and u.role in ('manager','staff') order by r.work_date,r.id`;
  return {
    month, prevMonth: shiftMonth(month,-1), today: today(), canApprove: await canApprove(user),
    leaves,
    overtime: { minutes: Number(ot[0].minutes), count: Number(ot[0].count),
      byUser: byUser.map((row: any) => ({ id: Number(row.id), name: row.name, minutes: Number(row.minutes) })) },
    late: { count: Number(lateAgg[0].count), minutes: Number(lateAgg[0].minutes),
      list: lateRows.map((row: any) => rowDate(row,'work_date')) },
    pending: {
      leave: pendingLeave.map((row: any) => rowDate(row,'start_date','end_date')),
      overtime: pendingOt.map((row: any) => rowDate(row,'work_date')),
      late: pendingLate.map((row: any) => rowDate(row,'work_date')),
      compTime: pendingCompTime.map((row: any) => rowDate(row,'work_date')),
    },
    myToday: myToday[0] ? rowDate(myToday[0],'work_date') : null,
    todayAttendance,
  };
}

