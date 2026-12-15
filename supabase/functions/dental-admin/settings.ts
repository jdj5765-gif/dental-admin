import { sql, audit, settings } from './db.ts';
import { ensureKasiHolidays } from './holidays.ts';
import {
  asDate, bad, canViewAll, denied, durationMinutes, HttpError, managerUp, monthBounds,
  numberId, owner, requireManagedRole, text, validDate, validDays, validMonth, validTime, type User,
} from './utils.ts';

export async function getSettings(actor: User) {
  if (!canViewAll(actor)) denied();
  return settings();
}
export async function clinicHours(_actor: User) {
  return sql`select weekday,is_open,open_time,close_time,lunch_start,lunch_end
    from dental_hr.clinic_weekly_hours order by weekday`;
}
export async function putSettings(actor: User, input: any) {
  if (!owner(actor)) denied();
  const current = await settings(), changed: string[] = [];
  const allowed = ['clinic_name','work_start','work_end','work_days','late_grace_minutes',
    'annual_default','annual_hours_per_day','approver_role'];
  const next: Record<string,string> = {};
  for (const key of allowed) {
    if (input?.[key] === undefined) continue;
    const raw = input[key];
    if (key === 'clinic_name') next[key] = text(raw,100,'치과 이름');
    else if (key === 'work_start' || key === 'work_end') next[key] = validTime(raw);
    else if (key === 'work_days') {
      const values = String(raw).split(',').map((s)=>s.trim()).filter(Boolean);
      if (!values.length || values.some((s)=>!/^[1-7]$/.test(s)) ||
          new Set(values).size!==values.length) bad('근무요일을 확인하세요.');
      next[key]=values.map(Number).sort().join(',');
    } else if (key === 'late_grace_minutes') {
      const n=Number(raw);
      if (!Number.isSafeInteger(n)||n<0||n>120) bad('지각 유예는 0~120분으로 입력하세요.');
      next[key]=String(n);
    } else if (key === 'annual_default') next[key]=String(validDays(raw));
    else if (key === 'annual_hours_per_day') {
      const n=Number(raw);
      if (!Number.isFinite(n)||n<=0||n>16) bad('하루 연차 시간은 1~16시간으로 입력하세요.');
      next[key]=String(n);
    } else {
      if (!['owner','owner_manager'].includes(String(raw))) bad('승인 권한을 확인하세요.');
      next[key]=String(raw);
    }
    if (next[key]!==current[key]) changed.push(`${key}: ${current[key]} → ${next[key]}`);
  }
  if (next.work_start || next.work_end) {
    const start=next.work_start||current.work_start,end=next.work_end||current.work_end;
    if (start===end||durationMinutes(start,end)>16*60) bad('기본 근무시간은 16시간 이내로 입력하세요.');
  }
  await sql.begin(async (tx:any)=>{
    for (const [key,value] of Object.entries(next))
      await tx`insert into dental_hr.settings (key,value) values (${key},${value})
        on conflict (key) do update set value=excluded.value`;
    if (changed.length) await audit(tx,actor,'settings.update','settings','',changed.join(', '));
  });
  return {ok:true,changed};
}
export async function auditLog(actor: User, query: URLSearchParams) {
  if (!managerUp(actor)) denied();
  const limit=Math.max(1,Math.min(500,Number(query.get('limit')||100)));
  return sql`select * from dental_hr.audit_log order by id desc limit ${limit}`;
}
export async function getSchedule(actor: User, monthInput: unknown) {
  const month=validMonth(monthInput), bounds=monthBounds(month);
  const holidayImport=await ensureKasiHolidays(actor,month.slice(0,4));
  const holidays=await sql`select work_date,name,closed,note,source,source_url,fetched_at,updated_at
    from dental_hr.clinic_holidays where work_date>=${bounds.start}
      and work_date<${bounds.end} order by work_date`;
  const overrides=canViewAll(actor)
    ? await sql`select o.*,u.name from dental_hr.work_overrides o
      join dental_hr.users u on u.id=o.user_id
      where o.work_date>=${bounds.start} and o.work_date<${bounds.end}
      order by o.work_date,u.name`
    : await sql`select o.*,u.name from dental_hr.work_overrides o
      join dental_hr.users u on u.id=o.user_id
      where o.work_date>=${bounds.start} and o.work_date<${bounds.end}
        and o.user_id=${actor.id} order by o.work_date`;
  return {month,holiday_year:holidayImport.year,holiday_import_error:holidayImport.error,
    holidays:holidays.map((r:any)=>({...r,work_date:asDate(r.work_date)})),
    overrides:overrides.map((r:any)=>({...r,id:Number(r.id),user_id:Number(r.user_id),
      work_date:asDate(r.work_date)}))};
}
async function approvedLeaveOn(db:any,userId:number|null,date:string) {
  const rows=userId
    ? await db`select 1 from dental_hr.leave_requests where status='approved'
      and user_id=${userId} and start_date<=${date} and end_date>=${date} limit 1`
    : await db`select 1 from dental_hr.leave_requests where status='approved'
      and start_date<=${date} and end_date>=${date} limit 1`;
  return rows.length>0;
}
export async function saveHoliday(actor: User,input:any) {
  if (!managerUp(actor)) denied();
  const date=validDate(input?.work_date),name=text(input?.name,100,'휴무 이름');
  if (!name) bad('휴무 이름을 입력하세요.');
  const note=text(input?.note??'',300,'메모');
  return sql.begin(async (tx:any)=>{
    if (await approvedLeaveOn(tx,null,date))
      bad('승인된 연차가 있는 날짜입니다. 먼저 해당 연차를 확인하세요.');
    await tx`insert into dental_hr.clinic_holidays
      (work_date,name,closed,note,source,source_url,fetched_at,updated_by,updated_at)
      values (${date},${name},true,${note},'manual',null,null,${actor.id},now())
      on conflict (work_date) do update set name=excluded.name,closed=true,
        note=excluded.note,source='manual',source_url=null,fetched_at=null,
        updated_by=excluded.updated_by,updated_at=excluded.updated_at`;
    await tx`update dental_hr.holiday_years set reviewed_at=null where year=${date.slice(0,4)}
      and reviewed_at is not null`;
    await audit(tx,actor,'schedule.holiday','holiday',date,name);
    return {ok:true};
  });
}
export async function deleteHoliday(actor: User,dateInput:unknown) {
  if (!managerUp(actor)) denied();
  const date=validDate(dateInput);
  return sql.begin(async (tx:any)=>{
    if (await approvedLeaveOn(tx,null,date))
      bad('승인된 연차가 있는 날짜입니다. 먼저 해당 연차를 확인하세요.');
    const rows=await tx`delete from dental_hr.clinic_holidays where work_date=${date} returning work_date`;
    if (!rows[0]) throw new HttpError(404,'휴무일을 찾을 수 없습니다.');
    await tx`update dental_hr.holiday_years set reviewed_at=null where year=${date.slice(0,4)}
      and reviewed_at is not null`;
    await audit(tx,actor,'schedule.holiday-delete','holiday',date);
    return {ok:true};
  });
}
export async function saveOverride(actor: User,input:any) {
  if (!managerUp(actor)) denied();
  const userId=numberId(input?.user_id),date=validDate(input?.work_date);
  const target=await sql`select role from dental_hr.users where id=${userId}`;
  if (!target[0]) throw new HttpError(404,'직원을 찾을 수 없습니다.');
  requireManagedRole(target[0].role);
  if (!owner(actor)&&target[0].role!=='staff') denied();
  const isWorkday=input?.is_workday===true||['true','1','on'].includes(String(input?.is_workday));
  const start=isWorkday?validTime(input?.work_start):null;
  const end=isWorkday?validTime(input?.work_end):null;
  if (isWorkday&&(start===end||durationMinutes(start!,end!)>16*60))
    bad('근무시간은 16시간 이내로 입력하세요.');
  const note=text(input?.note??'',300,'메모');
  return sql.begin(async (tx:any)=>{
    if (await approvedLeaveOn(tx,userId,date))
      bad('승인된 연차가 있는 날짜입니다. 먼저 해당 연차를 확인하세요.');
    const rows=await tx`insert into dental_hr.work_overrides
      (user_id,work_date,is_workday,work_start,work_end,note,updated_by,updated_at)
      values (${userId},${date},${isWorkday},${start},${end},${note},${actor.id},now())
      on conflict (user_id,work_date) do update set
        is_workday=excluded.is_workday,work_start=excluded.work_start,
        work_end=excluded.work_end,note=excluded.note,
        updated_by=excluded.updated_by,updated_at=excluded.updated_at returning id`;
    await audit(tx,actor,'schedule.override','user',userId,`${date} ${isWorkday?'근무':'휴무'}`);
    return {ok:true,id:Number(rows[0].id)};
  });
}
export async function deleteOverride(actor: User,idInput:unknown) {
  if (!managerUp(actor)) denied();
  const id=numberId(idInput);
  return sql.begin(async (tx:any)=>{
    const rows=await tx`select o.*,u.role from dental_hr.work_overrides o
      join dental_hr.users u on u.id=o.user_id where o.id=${id} for update of o`;
    if (!rows[0]) throw new HttpError(404,'근무 예외를 찾을 수 없습니다.');
    const row=rows[0];
    requireManagedRole(row.role);
    if (!owner(actor)&&row.role!=='staff') denied();
    const date=asDate(row.work_date);
    if (await approvedLeaveOn(tx,Number(row.user_id),date))
      bad('승인된 연차가 있는 날짜입니다. 먼저 해당 연차를 확인하세요.');
    await tx`delete from dental_hr.work_overrides where id=${id}`;
    await audit(tx,actor,'schedule.override-delete','user',row.user_id,date);
    return {ok:true};
  });
}

