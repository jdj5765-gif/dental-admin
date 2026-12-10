import { sql, audit } from './db.ts';
import { bad, HttpError, userPublic, type User } from './utils.ts';

const iterations = 210000;
const encoder = new TextEncoder();
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}
export async function hashPassword(password: string, salt = b64url(random(16)), count = iterations) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64url(salt) as BufferSource, iterations: count }, key, 256));
  return { salt, hash: b64url(derived), iterations: count };
}
export async function verifyPassword(password: string, salt: string, hash: string, count: number) {
  const candidate = await hashPassword(password, salt, count);
  const a = encoder.encode(candidate.hash), b = encoder.encode(hash);
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) mismatch |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return mismatch === 0;
}
export async function hashToken(token: string) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
}
export function newToken() { return b64url(random(32)); }

async function limit(key: string, max: number, minutes: number) {
  const rows = await sql`
    insert into dental_hr.rate_limits as r (key,window_start,attempts)
    values (${key},now(),1)
    on conflict (key) do update set
      attempts=case when r.window_start < now() - (${minutes} * interval '1 minute')
        then 1 else r.attempts+1 end,
      window_start=case when r.window_start < now() - (${minutes} * interval '1 minute')
        then now() else r.window_start end
    returning attempts`;
  if (Number(rows[0].attempts) > max) throw new HttpError(429, '요청이 많습니다. 잠시 후 다시 시도하세요.');
}
function identity(input: any) {
  const username = String(input?.username ?? '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) bad('아이디는 영문·숫자·밑줄 3~20자로 입력하세요.');
  return username;
}
function clientKey(req: Request) {
  const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown';
  return ip.replace(/[^0-9a-fA-F.:]/g, '').slice(0, 64) || 'unknown';
}
export async function login(req: Request, input: any) {
  const username = identity(input);
  const password = String(input?.password ?? '');
  if (password.length > 128) bad('비밀번호를 확인하세요.');
  const ip = clientKey(req);
  await limit(`login:ip:${ip}`, 30, 15);
  await limit(`login:user:${username.toLowerCase()}`, 10, 15);
  const rows = await sql`select * from dental_hr.users where username=${username}`;
  const u = rows[0];
  if (!u) {
    const pending = await sql`select pw_salt,pw_hash,pw_iterations from dental_hr.signup_requests
      where username=${username}`;
    if (pending[0] && await verifyPassword(password, pending[0].pw_salt,
      pending[0].pw_hash, Number(pending[0].pw_iterations)))
      throw new HttpError(403, '가입 승인 대기 중입니다. 대표원장 또는 실장 승인 후 로그인해 주세요.');
    throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
  }
  if (!await verifyPassword(password, u.pw_salt, u.pw_hash, Number(u.pw_iterations)))
    throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
  if (u.status === 'resigned') throw new HttpError(403, '퇴사 처리된 계정입니다.');
  const token = newToken();
  const tokenHash = await hashToken(token);
  const sessionHours = input?.remember === true ? 7 * 24 : 12;
  await sql`insert into dental_hr.sessions (token_hash,user_id,expires_at)
    values (${tokenHash},${u.id},now()+(${sessionHours} * interval '1 hour'))`;
  const user = userPublic(u);
  await audit(sql, user, 'login', 'user', user.id);
  return { token, user };
}
export async function logout(token: string, user: User) {
  if (token) await sql`delete from dental_hr.sessions where token_hash=${await hashToken(token)}`;
  await audit(sql, user, 'logout', 'user', user.id);
  return { ok: true };
}
export async function userFromToken(token: string): Promise<User | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const rows = await sql`select u.* from dental_hr.sessions s
    join dental_hr.users u on u.id=s.user_id
    where s.token_hash=${await hashToken(token)} and s.expires_at>now()
      and u.status<>'resigned'`;
  return rows[0] ? userPublic(rows[0]) : null;
}
export async function signup(req: Request, input: any) {
  const username = identity(input);
  const name = String(input?.name ?? '').trim();
  const password = String(input?.password ?? '');
  if (name.length < 2 || name.length > 50 || /[\x00-\x1f\x7f]/.test(name))
    bad('이름은 2~50자로 입력하세요.');
  if (password.length < 8 || password.length > 128) bad('비밀번호는 8~128자로 입력하세요.');
  await limit(`signup:ip:${clientKey(req)}`, 5, 60);
  await limit('signup:global', 100, 60);
  const existing = await sql`select 1 from dental_hr.users where username=${username}
    union all select 1 from dental_hr.signup_requests where username=${username} limit 1`;
  if (existing.length) bad('이미 사용 중이거나 승인 대기 중인 아이디입니다.');
  const pending = await sql`select count(*)::integer as count from dental_hr.signup_requests`;
  if (pending[0].count >= 100) throw new HttpError(429, '가입 신청이 많습니다. 대표원장 또는 실장에게 문의해 주세요.');
  const credential = await hashPassword(password);
  try {
    await sql`insert into dental_hr.signup_requests
      (username,name,pw_salt,pw_hash,pw_iterations)
      values (${username},${name},${credential.salt},${credential.hash},${credential.iterations})`;
  } catch (error: any) {
    if (error?.code === '23505') bad('이미 사용 중이거나 승인 대기 중인 아이디입니다.');
    throw error;
  }
  await audit(sql, null, 'staff.signup', 'signup_request', username, `${name} 가입 신청`);
  return { ok: true };
}

