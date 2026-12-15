import { sql, audit, leaveSummary } from './db.ts';
import { clinicDefaultHours } from './schedule_policy.ts';
import { hashPassword, newToken } from './auth.ts';
import {
  bad, denied, durationMinutes, HttpError, canViewAll, managerUp, owner, numberId, validDate,
  validDays, validTime, validYear, requireManagedRole, text, userPublic, type User, type Role,
  today,
} from './utils.ts';

const roles: Role[] = ['owner', 'manager', 'staff'];
const statuses = ['active', 'leave', 'resigned'];
function workDays(input: unknown): string {
  const values = String(input ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!values.length || values.some((x) => !/^[1-7]$/.test(x)) ||
      new Set(values).size !== values.length)
    bad('근무요일을 확인하세요.');
  return values.map(Number).sort().join(',');
}
function staffFields(input: any, defaults?: User) {
  const name = text(input?.name ?? defaults?.name, 50, '이름');
  if (name.length < 2) bad('이름은 2자 이상 입력하세요.');
  const role = String(input?.role ?? defaults?.role ?? 'staff') as Role;
  if (!roles.includes(role) && !(defaults?.role === 'director' && role === 'director'))
    bad('올바른 권한을 선택하세요.');
  const status = String(input?.status ?? defaults?.status ?? 'active');
  if (!statuses.includes(status)) bad('올바른 재직 상태를 선택하세요.');
  return {
    name, role, status,
    position: text(input?.position ?? defaults?.position ?? '', 80, '직책'),
    hire_date: validDate(input?.hire_date ?? defaults?.hire_date),
    work_start: validTime(input?.work_start ?? defaults?.work_start ?? '09:00'),
    work_end: validTime(input?.work_end ?? defaults?.work_end ?? '18:00'),
    work_days: workDays(input?.work_days ?? defaults?.work_days ?? '1,2,3,4,5'),
  };
}
export async function listStaff(actor: User, all = false, yearInput?: unknown) {
  const rows = canViewAll(actor)
    ? all
      ? await sql`select * from dental_hr.users order by role,name`
      : await sql`select * from dental_hr.users where status<>'resigned' order by role,name`
    : await sql`select * from dental_hr.users where id=${actor.id}`;
  const year = yearInput ? validYear(yearInput) : today().slice(0, 4);
  return Promise.all(rows.map(async (row: any) => ({
    ...userPublic(row), created_at: row.created_at,
    schedule_configured: (await sql`select count(*)::integer as n from dental_hr.staff_weekly_schedules
      where user_id=${row.id}`)[0].n===7,
    leave: await leaveSummary(Number(row.id), year),
  })));
}
export async function createStaff(actor: User, input: any) {
  if (!managerUp(actor)) denied();
  const username = String(input?.username ?? '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) bad('아이디는 영문·숫자·밑줄 3~20자로 입력하세요.');
  const fields = staffFields(input);
  if (!owner(actor) && fields.role !== 'staff') denied();
  const password = String(input?.password ?? '');
  if (password.length < 8 || password.length > 128) bad('초기 비밀번호는 8~128자로 입력하세요.');
  const annual = validDays(input?.annual_total);
  const credential = await hashPassword(password);
  try {
    return await sql.begin(async (tx: any) => {
      const result = await tx`insert into dental_hr.users
        (username,name,role,position,hire_date,status,work_start,work_end,work_days,
          annual_total,pw_salt,pw_hash,pw_iterations)
        values (${username},${fields.name},${fields.role},${fields.position},${fields.hire_date},
          ${fields.status},${fields.work_start},${fields.work_end},${fields.work_days},
          ${annual},${credential.salt},${credential.hash},${credential.iterations})
        returning id`;
      const id = Number(result[0].id), year = today().slice(0,4);
      if (fields.role !== 'owner') await tx`insert into dental_hr.leave_entitlements
        (user_id,year,days,confirmed_by,confirmed_at)
        values (${id},${year},${annual},${actor.id},now())`;
      if (fields.role !== 'owner') await tx`insert into dental_hr.attendance_badges (user_id,token)
        values (${id},${'DBA1.' + newToken()})`;
      await audit(tx, actor, 'staff.create', 'user', id, `${fields.name} (${fields.role})`);
      return { id };
    });
  } catch (error: any) {
    if (error?.code === '23505') bad('이미 사용 중인 아이디입니다.');
    throw error;
  }
}
export async function updateStaff(actor: User, idInput: unknown, input: any) {
  if (!managerUp(actor)) denied();
  const id = numberId(idInput);
  return sql.begin(async (tx: any) => {
    const rows = await tx`select * from dental_hr.users where id=${id} for update`;
    if (!rows[0]) throw new HttpError(404, '직원을 찾을 수 없습니다.');
    const previous = userPublic(rows[0]), fields = staffFields(input, previous);
    if (!owner(actor) && (previous.role !== 'staff' || fields.role !== 'staff')) denied();
    if (['owner','director'].includes(previous.role) &&
        ['work_start','work_end','work_days'].some((key) =>
          String(fields[key as keyof typeof fields]) !== String(previous[key as keyof User])))
      bad('근태 관리 대상이 아닌 계정의 근무시간은 수정할 수 없습니다.');
    if (previous.role === 'director' && fields.role === 'director' &&
        ['name','position','hire_date'].some((key) =>
          String(fields[key as keyof typeof fields]) !== String(previous[key as keyof User])))
      bad('기존 원장 계정은 권한 변경 또는 퇴사 처리만 할 수 있습니다.');
    const changes: string[] = [];
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      if (String(fields[key]) !== String(previous[key as keyof User]))
        changes.push(`${key}: ${previous[key as keyof User]} → ${fields[key]}`);
    }
    await tx`update dental_hr.users set name=${fields.name},role=${fields.role},
      position=${fields.position},hire_date=${fields.hire_date},status=${fields.status},
      work_start=${fields.work_start},work_end=${fields.work_end},work_days=${fields.work_days}
      where id=${id}`;
    if (fields.status === 'resigned') await tx`delete from dental_hr.sessions where user_id=${id}`;
    if (fields.status === 'resigned' || !['owner','manager'].includes(fields.role))
      await tx`update dental_hr.scanner_sessions set revoked_at=now()
        where created_by=${id} and revoked_at is null`;
    if (changes.length) await audit(tx, actor, 'staff.update', 'user', id,
      `${previous.name} / ${changes.join(', ')}`);
    return { ok: true, changes };
  });
}
export async function changePassword(actor: User, idInput: unknown, input: any) {
  const id = numberId(idInput);
  const targetRows = await sql`select role from dental_hr.users where id=${id}`;
  if (!targetRows[0]) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  const self = actor.id === id;
  if (!owner(actor) && !self && !(actor.role === 'manager' && targetRows[0].role === 'staff'))
    denied();
  const password = String(input?.password ?? '');
  if (password.length < 8 || password.length > 128) bad('비밀번호는 8~128자여야 합니다.');
  const credential = await hashPassword(password);
  return sql.begin(async (tx: any) => {
    await tx`update dental_hr.users set pw_salt=${credential.salt},
      pw_hash=${credential.hash},pw_iterations=${credential.iterations},
      must_change_password=${!self} where id=${id}`;
    await tx`delete from dental_hr.sessions where user_id=${id}`;
    await tx`update dental_hr.scanner_sessions set revoked_at=now()
      where created_by=${id} and revoked_at is null`;
    await audit(tx, actor, 'staff.password', 'user', id, '비밀번호 변경');
    return { ok: true };
  });
}
export async function signupRequests(actor: User) {
  if (!managerUp(actor)) denied();
  return sql`select id,username,name,created_at from dental_hr.signup_requests
    order by created_at,id`;
}
export async function approveSignup(actor: User, idInput: unknown, input: any) {
  if (!managerUp(actor)) denied();
  const id = numberId(idInput);
  const hireDate = validDate(input?.hire_date);
  const position = text(input?.position ?? '', 80, '직책');
  const annual = validDays(input?.annual_total);
  const role = String(input?.role ?? 'staff');
  if (role !== 'staff' && role !== 'manager') bad('승인 권한은 직원 또는 실장만 선택하세요.');
  if (role === 'manager' && !owner(actor)) denied();
  return sql.begin(async (tx: any) => {
    const rows = await tx`select * from dental_hr.signup_requests where id=${id} for update`;
    const request = rows[0];
    if (!request) throw new HttpError(404, '가입 신청을 찾을 수 없습니다.');
    const user = await tx`insert into dental_hr.users
      (username,name,role,position,hire_date,status,work_start,work_end,work_days,
        annual_total,pw_salt,pw_hash,pw_iterations)
      select ${request.username},${request.name},${role},${position},${hireDate},'active',
        (select value from dental_hr.settings where key='work_start'),
        (select value from dental_hr.settings where key='work_end'),
        (select value from dental_hr.settings where key='work_days'),
        ${annual},${request.pw_salt},${request.pw_hash},${request.pw_iterations}
      returning id`;
    const userId = Number(user[0].id), year = today().slice(0, 4);
    await tx`insert into dental_hr.leave_entitlements (user_id,year,days,confirmed_by,confirmed_at)
      values (${userId},${year},${annual},${actor.id},now())`;
    await tx`insert into dental_hr.attendance_badges (user_id,token)
      values (${userId},${'DBA1.' + newToken()})`;
    await tx`delete from dental_hr.signup_requests where id=${id}`;
    await audit(tx, actor, 'staff.signup-approve', 'user', userId,
      `${request.name} ${role} 가입 승인`);
    return { id: userId };
  });
}
export async function rejectSignup(actor: User, idInput: unknown) {
  if (!managerUp(actor)) denied();
  const id = numberId(idInput);
  return sql.begin(async (tx: any) => {
    const rows = await tx`delete from dental_hr.signup_requests where id=${id}
      returning name`;
    if (!rows[0]) throw new HttpError(404, '가입 신청을 찾을 수 없습니다.');
    await audit(tx, actor, 'staff.signup-reject', 'signup_request', id,
      `${rows[0].name} 가입 거절`);
    return { ok: true };
  });
}
export async function getEntitlement(actor: User, idInput: unknown, yearInput: unknown) {
  const id = numberId(idInput), year = validYear(yearInput);
  if (!canViewAll(actor) && actor.id !== id) denied();
  const exists = await sql`select 1 from dental_hr.users where id=${id}`;
  if (!exists[0]) throw new HttpError(404, '직원을 찾을 수 없습니다.');
  return { year, ...await leaveSummary(id, year) };
}
export async function setEntitlement(actor: User, idInput: unknown, yearInput: unknown, input: any) {
  if (!managerUp(actor)) denied();
  const id = numberId(idInput), year = validYear(yearInput), days = validDays(input?.days);
  return sql.begin(async (tx: any) => {
    const target = await tx`select role from dental_hr.users where id=${id} for update`;
    if (!target[0]) throw new HttpError(404, '직원을 찾을 수 없습니다.');
    requireManagedRole(target[0].role);
    if (!owner(actor) && target[0].role !== 'staff') denied();
    const summary = await leaveSummary(id, year, tx);
    if (days < summary.used) bad(`이미 승인된 연차 ${summary.used}일보다 적게 설정할 수 없습니다.`);
    await tx`insert into dental_hr.leave_entitlements
      (user_id,year,days,confirmed_by,confirmed_at)
      values (${id},${year},${days},${actor.id},now())
      on conflict (user_id,year) do update set
        days=excluded.days,confirmed_by=excluded.confirmed_by,confirmed_at=excluded.confirmed_at`;
    if (year === today().slice(0,4))
      await tx`update dental_hr.users set annual_total=${days} where id=${id}`;
    await audit(tx, actor, 'leave.entitlement', 'user', id,
      `${year}년 지급 연차 ${days}일 확인`);
    return { year, ...await leaveSummary(id, year, tx) };
  });
}

export async function getWeeklySchedule(actor: User, idInput: unknown) {
  const id = numberId(idInput);
  if (!canViewAll(actor) && actor.id !== id) denied();
  const rows = await sql`select * from dental_hr.users where id=${id}`;
  if (!rows[0]) throw new HttpError(404,'직원을 찾을 수 없습니다.');
  const saved = await sql`select weekday,is_workday,work_start,work_end
    from dental_hr.staff_weekly_schedules where user_id=${id}`;
  const clinic = await sql`select weekday,is_open,open_time,close_time
    from dental_hr.clinic_weekly_hours`;
  const byDay = new Map(saved.map((r: any) => [Number(r.weekday),r]));
  const clinicByDay = new Map(clinic.map((r: any) => [Number(r.weekday),r]));
  return { user_id:id,configured:saved.length===7,rows:Array.from({length:7},(_,i) => {
    const weekday=i+1, row:any=byDay.get(weekday);
    const defaults=clinicDefaultHours(weekday,clinicByDay.get(weekday) as any ?? null);
    const is_workday=row ? Boolean(row.is_workday) : defaults.is_workday;
    return {weekday,is_workday,work_start:is_workday ? String(row?.work_start||defaults.work_start).slice(0,5) : null,
      work_end:is_workday ? String(row?.work_end||defaults.work_end).slice(0,5) : null};
  })};
}
export async function putWeeklySchedule(actor: User, idInput: unknown, input: any) {
  if (!managerUp(actor)) denied();
  const id=numberId(idInput), target=await sql`select role from dental_hr.users where id=${id}`;
  if (!target[0]) throw new HttpError(404,'직원을 찾을 수 없습니다.');
  requireManagedRole(target[0].role);
  if (!owner(actor) && target[0].role!=='staff') denied();
  const rows=input?.rows;
  if (!Array.isArray(rows) || rows.length!==7 ||
      new Set(rows.map((d: any)=>Number(d?.weekday))).size!==7) bad('월요일부터 일요일까지 7개 근무표를 입력하세요.');
  const normalized=rows.map((d: any)=>{
    const weekday=Number(d?.weekday);
    if (!Number.isInteger(weekday)||weekday<1||weekday>7||typeof d?.is_workday!=='boolean')
      bad('근무요일을 확인하세요.');
    const start=d.is_workday ? validTime(d.work_start) : null;
    const end=d.is_workday ? validTime(d.work_end) : null;
    if (start && end && (start===end || durationMinutes(start,end)>16*60))
      bad('근무시간은 16시간 이내로 입력하세요.');
    return {weekday,is_workday:d.is_workday,work_start:start,work_end:end};
  });
  await sql.begin(async (tx: any)=>{
    const existing=await tx`select weekday,is_workday,work_start,work_end
      from dental_hr.staff_weekly_schedules where user_id=${id} order by weekday for update`;
    const unchanged=existing.length===7 && normalized.every((d:any)=>{
      const old=existing.find((r:any)=>Number(r.weekday)===d.weekday);
      return old && Boolean(old.is_workday)===d.is_workday &&
        String(old.work_start||'')===String(d.work_start||'') &&
        String(old.work_end||'')===String(d.work_end||'');
    });
    if (unchanged) return;
    const leave=await tx`select id from dental_hr.leave_requests where user_id=${id}
      and (status='pending' or (status='approved' and end_date>=${today()})) limit 1`;
    if (leave[0]) bad('신청 또는 승인된 연차가 있습니다. 근무표 변경 전에 해당 연차를 확인하세요.');
    await tx`delete from dental_hr.staff_weekly_schedules where user_id=${id}`;
    for (const d of normalized) await tx`insert into dental_hr.staff_weekly_schedules
      (user_id,weekday,is_workday,work_start,work_end)
      values (${id},${d.weekday},${d.is_workday},${d.work_start},${d.work_end})`;
    await audit(tx,actor,'staff.weekly-schedule','user',id,'요일별 근무표 변경');
  });
  return getWeeklySchedule(actor,id);
}

export async function copyWeeklySchedule(actor: User, input: any) {
  if (!managerUp(actor)) denied();
  const sourceId = numberId(input?.source_user_id);
  const rawTargets = input?.target_user_ids;
  if (!Array.isArray(rawTargets) || rawTargets.length < 1 || rawTargets.length > 50)
    bad('대상 직원을 1~50명 선택하세요.');
  const targetIds = rawTargets.map(numberId);
  if (new Set(targetIds).size !== targetIds.length || targetIds.includes(sourceId))
    bad('복사 대상 직원이 중복되었거나 원본 직원과 같습니다.');
  return sql.begin(async (tx: any) => {
    // Lock users in a consistent order before checking any schedule or leave state.
    const users = new Map<number, any>();
    for (const id of [sourceId, ...targetIds].sort((a, b) => a - b)) {
      const found = await tx`select id,name,role,status from dental_hr.users where id=${id} for update`;
      if (!found[0]) throw new HttpError(404, '직원을 찾을 수 없습니다.');
      users.set(id, found[0]);
    }
    const source = users.get(sourceId);
    requireManagedRole(source.role);
    if (source.status !== 'active') bad('재직 중인 직원의 근무표만 복사할 수 있습니다.');
    const saved = await tx`select weekday,is_workday,work_start,work_end
      from dental_hr.staff_weekly_schedules where user_id=${sourceId} order by weekday`;
    if (saved.length !== 7 || saved.some((row: any, index: number) => Number(row.weekday) !== index + 1))
      bad('원본 직원의 요일 근무표를 먼저 설정하세요.');
    const rows = saved.map((row: any) => ({
      weekday: Number(row.weekday), is_workday: Boolean(row.is_workday),
      work_start: row.is_workday ? validTime(row.work_start) : null,
      work_end: row.is_workday ? validTime(row.work_end) : null,
    }));
    for (const row of rows) if (row.is_workday &&
        (row.work_start === row.work_end || durationMinutes(row.work_start, row.work_end) > 16 * 60))
      bad('원본 직원의 근무시간을 확인하세요.');

    const changed: number[] = [];
    for (const id of targetIds) {
      const target = users.get(id);
      requireManagedRole(target.role);
      if (!owner(actor) && target.role !== 'staff') denied();
      if (target.status !== 'active') bad(`${target.name}님은 재직 중이 아닙니다.`);
      const existing = await tx`select weekday,is_workday,work_start,work_end
        from dental_hr.staff_weekly_schedules where user_id=${id} order by weekday`;
      const unchanged = existing.length === 7 && rows.every((row: any, index: number) => {
        const old = existing[index];
        return Number(old.weekday) === row.weekday && Boolean(old.is_workday) === row.is_workday &&
          String(old.work_start || '') === String(row.work_start || '') &&
          String(old.work_end || '') === String(row.work_end || '');
      });
      if (unchanged) continue;
      const leave = await tx`select id from dental_hr.leave_requests where user_id=${id}
        and (status='pending' or (status='approved' and end_date>=${today()})) limit 1`;
      if (leave[0]) bad(`${target.name}님에게 신청 또는 승인된 연차가 있습니다. 먼저 확인해 주세요.`);
      changed.push(id);
    }
    for (const id of changed) {
      await tx`delete from dental_hr.staff_weekly_schedules where user_id=${id}`;
      for (const row of rows) await tx`insert into dental_hr.staff_weekly_schedules
        (user_id,weekday,is_workday,work_start,work_end)
        values (${id},${row.weekday},${row.is_workday},${row.work_start},${row.work_end})`;
      await audit(tx, actor, 'staff.weekly-schedule-copy', 'user', id,
        `${source.name} 직원의 요일 근무표 복사`);
    }
    return { updated: changed.length, unchanged: targetIds.length - changed.length };
  });
}

