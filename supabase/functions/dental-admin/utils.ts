export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const bad = (message: string): never => { throw new HttpError(400, message); };
export const denied = (): never => { throw new HttpError(403, '권한이 없습니다.'); };

// director remains readable for accounts created before the role was retired.
export type Role = 'owner' | 'director' | 'manager' | 'staff';
export type User = {
  id: number; username: string; name: string; role: Role; position: string;
  hire_date: string; status: 'active' | 'leave' | 'resigned';
  work_start: string; work_end: string; work_days: string; annual_total: number;
  must_change_password: boolean;
};
export const managerUp = (u: User) => u.role === 'owner' || u.role === 'manager';
export const canViewAll = (u: User) => managerUp(u);
export const owner = (u: User) => u.role === 'owner';
export function requireManagedRole(role: Role) {
  if (role === 'director' || role === 'owner') bad('근태 관리 대상이 아닙니다.');
}
export function beforePasswordChangeAllowed(method: string, path: string,
  targetId: number, userId: number, segments: string[]) {
  return method==='GET' && path==='/api/me' ||
    method==='POST' && path==='/api/logout' ||
    method==='POST' && segments[1]==='staff' && targetId===userId &&
      segments[3]==='password' && segments.length===4;
}
export type ApprovalPath = 'two_stage' | 'owner_only' | 'none';
export function approvalPath(u: User): ApprovalPath {
  return u.role === 'owner' ? 'none' : u.role === 'manager' ? 'owner_only' : 'two_stage';
}

export function kstStamp(at = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
export const today = () => kstStamp().date;
export const monthNow = () => today().slice(0, 7);
export function validDate(input: unknown): string {
  const value = String(input ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) bad('날짜를 YYYY-MM-DD 형식으로 입력하세요.');
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    bad('올바른 날짜를 입력하세요.');
  return value;
}
export function validMonth(input: unknown): string {
  const value = String(input ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) bad('조회 월이 올바르지 않습니다.');
  return value;
}
export function validTime(input: unknown): string {
  const value = String(input ?? '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) bad('시간을 HH:MM 형식으로 입력하세요.');
  return value;
}
export function validDays(value: unknown): number {
  if (value === '' || value === null || value === undefined) bad('지급 연차 일수를 입력하세요.');
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 365 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-8)
    bad('지급 연차는 0~365일 사이, 소수 둘째 자리까지 입력하세요.');
  return n;
}
export function validYear(value: unknown): string {
  const y = String(value ?? '');
  if (!/^\d{4}$/.test(y)) bad('연도를 4자리로 입력하세요.');
  return y;
}
export const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
export function durationMinutes(start: string, end: string): number {
  const s = minutes(validTime(start)), e = minutes(validTime(end));
  return e > s ? e - s : 1440 + e - s;
}
export function shiftDate(date: string, offset: number): string {
  const d = new Date(`${validDate(date)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
export function weekday(date: string): number {
  const day = new Date(`${validDate(date)}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}
export function shiftMonth(month: string, offset: number): string {
  const [year, m] = validMonth(month).split('-').map(Number);
  const d = new Date(Date.UTC(year, m - 1 + offset, 1));
  return d.toISOString().slice(0, 7);
}
export function monthBounds(month: string) {
  return { start: `${validMonth(month)}-01`, end: `${shiftMonth(month, 1)}-01` };
}
export function dayRange(start: string, end: string, max = 366): string[] {
  const first = validDate(start), last = validDate(end);
  if (first > last) bad('종료일이 시작일보다 빠릅니다.');
  const days: string[] = [];
  for (let current = first; current <= last; current = shiftDate(current, 1)) {
    if (days.length >= max) bad('기간이 너무 깁니다.');
    days.push(current);
  }
  return days;
}
export function text(value: unknown, max: number, label: string): string {
  const s = String(value ?? '').trim();
  if (s.length > max || /[\x00-\x1f\x7f]/.test(s)) bad(`${label}을(를) 확인하세요.`);
  return s;
}
export function numberId(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) bad('올바른 ID가 아닙니다.');
  return n;
}
export function asDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').slice(0, 10);
}
export function asTime(value: unknown): string | null {
  return value == null ? null : String(value).slice(0, 5);
}
export function userPublic(row: Record<string, unknown>): User {
  return {
    id: Number(row.id), username: String(row.username), name: String(row.name),
    role: row.role as Role, position: String(row.position || ''),
    hire_date: asDate(row.hire_date), status: row.status as User['status'],
    work_start: asTime(row.work_start)!, work_end: asTime(row.work_end)!,
    work_days: String(row.work_days), annual_total: Number(row.annual_total),
    must_change_password: Boolean(row.must_change_password),
  };
}

