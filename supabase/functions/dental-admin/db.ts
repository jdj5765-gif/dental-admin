import postgres from 'npm:postgres@3.4.3';
import { asDate, User, userPublic } from './utils.ts';

const connectionString = Deno.env.get('SUPABASE_DB_URL');
if (!connectionString) throw new Error('SUPABASE_DB_URL is required');
export const sql = postgres(connectionString, {
  prepare: false, max: 2, idle_timeout: 10, connect_timeout: 5,
});
export type Db = typeof sql;

export async function audit(db: any, actor: User | null, action: string,
  targetType = '', targetId: string | number = '', detail = '') {
  await db`insert into dental_hr.audit_log
    (actor_id,actor_name,action,target_type,target_id,detail)
    values (${actor?.id ?? null},${actor?.name ?? 'system'},${action},
      ${targetType},${String(targetId)},${detail})`;
}
export async function setting(key: string, db: any = sql): Promise<string> {
  const rows = await db`select value from dental_hr.settings where key=${key}`;
  return rows[0]?.value ?? '';
}
export async function settings(db: any = sql): Promise<Record<string, string>> {
  const rows = await db`select key,value from dental_hr.settings`;
  return Object.fromEntries(rows.map((row: any) => [row.key, row.value]));
}
export async function leaveSummary(userId: number, year: string, db: any = sql) {
  const rows = await db`
    select e.days::float8 as total, e.confirmed_at is not null as confirmed,
      coalesce(sum(r.days) filter (where r.status='approved'),0)::float8 as used,
      coalesce(sum(r.days) filter (where r.status='pending'),0)::float8 as pending
    from dental_hr.users u
    left join dental_hr.leave_entitlements e on e.user_id=u.id and e.year=${year}
    left join dental_hr.leave_requests r on r.user_id=u.id
      and to_char(r.start_date,'YYYY')=${year}
    where u.id=${userId}
    group by e.days,e.confirmed_at`;
  const row = rows[0];
  if (!row) return { total: 0, used: 0, pending: 0, remain: 0, confirmed: false };
  const total = Number(row.total ?? 0), used = Number(row.used ?? 0), pending = Number(row.pending ?? 0);
  return { total, used, pending, remain: Math.round((total - used) * 100) / 100,
    confirmed: Boolean(row.confirmed) };
}
export async function getUser(id: number, db: any = sql): Promise<User | null> {
  const rows = await db`select id,username,name,role,position,hire_date,status,
    work_start,work_end,work_days,annual_total from dental_hr.users where id=${id}`;
  return rows[0] ? userPublic(rows[0]) : null;
}
export function rowDate(row: Record<string, unknown>, ...keys: string[]) {
  const out: Record<string, unknown> = { ...row };
  for (const key of keys) if (out[key] != null) out[key] = asDate(out[key]);
  return out;
}

