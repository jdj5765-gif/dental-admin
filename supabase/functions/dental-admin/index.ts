import { login, logout, signup, userFromToken } from './auth.ts';
import {
  approveSignup, changePassword, createStaff, getEntitlement, listStaff,
  copyWeeklySchedule, getWeeklySchedule, putWeeklySchedule, rejectSignup, setEntitlement,
  signupRequests, updateStaff,
} from './staff.ts';
import { dashboard, canApprove } from './dashboard.ts';
import {
  checkIn, checkOut, createScannerSession, getBadge, listAttendance, logoutScanner,
  revokeScanners, rotateBadge, scanAttendance, setNightDuty, upsertAttendance,
} from './attendance.ts';
import { cancelAttendanceCorrection, createAttendanceCorrection,
  decideAttendanceCorrection, listAttendanceCorrections } from './correction.ts';
import { cancelRequest, createLeave, createOvertime, decide, listLeave,
  listOvertime, overtimeSummary, qualifyRecordedOvertime } from './leave.ts';
import { decideLateReview, listLateReviews } from './late.ts';
import { cancelCompTime, confirmCompTimePolicy, createCompTime,
  decideCompTime, getCompTime } from './comp_time.ts';
import { confirmHolidayYear, holidayYear, importKasiHolidays } from './holidays.ts';
import {
  auditLog, clinicHours, deleteHoliday, deleteOverride, getSchedule, getSettings,
  putSettings, saveHoliday, saveOverride,
} from './settings.ts';
import { beforePasswordChangeAllowed, HttpError, numberId } from './utils.ts';

const SITE_ORIGINS = new Set([
  'https://doctor-bae-hr.jdj5765.chatgpt.site',
  'https://doctor-bae-hr.vercel.app',
]);
function headers(origin: string | null): Headers {
  const out = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Vary': 'Origin',
  });
  if (origin && SITE_ORIGINS.has(origin)) {
    out.set('Access-Control-Allow-Origin', origin);
    out.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    out.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    out.set('Access-Control-Max-Age', '600');
  }
  return out;
}
function response(data: unknown, status = 200, origin: string | null = null): Response {
  return new Response(JSON.stringify(data), { status, headers: headers(origin) });
}
async function body(req: Request): Promise<Record<string, unknown>> {
  const content = await req.text();
  if (content.length > 100000) throw new HttpError(413, '요청 본문이 너무 큽니다.');
  if (!content) return {};
  try {
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('not object');
    return parsed;
  } catch { throw new HttpError(400, 'JSON 형식이 올바르지 않습니다.'); }
}
function apiPath(url: URL): string {
  const index = url.pathname.indexOf('/api/');
  return index < 0 ? '' : url.pathname.slice(index);
}
async function route(req: Request, url: URL) {
  const path = apiPath(url), method = req.method;
  const authorization = req.headers.get('Authorization') || '';
  const token = /^Bearer\s+([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1] || '';
  const scannerToken = /^Scanner\s+([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1] || '';
  if (method === 'GET' && path === '/api/health') return { ok: true,
    region: Deno.env.get('SB_REGION') || '' };
  if (method === 'POST' && path === '/api/login') return login(req, await body(req));
  if (method === 'POST' && path === '/api/signup') return signup(req, await body(req));
  if (method === 'POST' && path === '/api/attendance/scan')
    return scanAttendance(scannerToken, await body(req));
  if (method === 'POST' && path === '/api/scanner/logout') return logoutScanner(scannerToken);

  const user = await userFromToken(token);
  if (!user) throw new HttpError(401, '로그인이 필요합니다.');
  const segments = path.split('/').filter(Boolean);
  const id = segments[2] && /^\d+$/.test(segments[2]) ? numberId(segments[2]) : 0;
  if (user.must_change_password &&
      !beforePasswordChangeAllowed(method,path,id,user.id,segments))
    throw new HttpError(403, '첫 로그인에서는 비밀번호를 먼저 변경하세요.');

  const input = method === 'GET' || method === 'DELETE' ? {} : await body(req);
  switch (`${method} ${path}`) {
    case 'POST /api/logout': return logout(token,user);
    case 'POST /api/scanner/session': return createScannerSession(user);
    case 'POST /api/scanner/revoke-all': return revokeScanners(user);
    case 'GET /api/me': return { user, canApprove: await canApprove(user) };
    case 'GET /api/dashboard': return dashboard(user,url.searchParams.get('month'));
    case 'GET /api/staff': return listStaff(user,url.searchParams.get('all')==='1',
      url.searchParams.get('year'));
    case 'POST /api/staff': return createStaff(user,input);
    case 'POST /api/weekly-schedules/bulk': return copyWeeklySchedule(user,input);
    case 'GET /api/signup-requests': return signupRequests(user);
    case 'GET /api/leave': return listLeave(user,url.searchParams);
    case 'POST /api/leave': return createLeave(user,input);
    case 'GET /api/overtime': return listOvertime(user,url.searchParams);
    case 'GET /api/overtime/summary': return overtimeSummary(user);
    case 'POST /api/overtime': return createOvertime(user,input);
    case 'GET /api/comp-time': return getCompTime(user,url.searchParams);
    case 'POST /api/comp-time': return createCompTime(user,input);
    case 'PUT /api/comp-time/policy': return confirmCompTimePolicy(user,input);
    case 'GET /api/late-reviews': return listLateReviews(user,url.searchParams);
    case 'GET /api/attendance': return listAttendance(user,url.searchParams);
    case 'POST /api/attendance/night-duty': return setNightDuty(user,input);
    case 'POST /api/attendance': return upsertAttendance(user,input);
    case 'GET /api/attendance-corrections':
      return listAttendanceCorrections(user,url.searchParams);
    case 'POST /api/attendance-corrections':
      return createAttendanceCorrection(user,input);
    case 'POST /api/attendance/check-in': return checkIn(user);
    case 'POST /api/attendance/check-out': return checkOut(user);
    case 'GET /api/settings': return getSettings(user);
    case 'GET /api/clinic-hours': return clinicHours(user);
    case 'PUT /api/settings': return putSettings(user,input);
    case 'GET /api/audit': return auditLog(user,url.searchParams);
    case 'GET /api/schedule': return getSchedule(user,url.searchParams.get('month'));
    case 'POST /api/holidays': return saveHoliday(user,input);
    case 'POST /api/schedule-overrides': return saveOverride(user,input);
  }
  if (segments[1] === 'holidays' && segments[2] && segments.length === 3 &&
      method === 'DELETE') return deleteHoliday(user,segments[2]);
  if (segments[1] === 'holiday-years' && segments[2] && segments.length >= 3) {
    if (method === 'GET' && segments.length === 3) return holidayYear(segments[2]);
    if (method === 'POST' && segments.length === 4) {
      if (segments[3] === 'import') return importKasiHolidays(user,segments[2]);
      if (segments[3] === 'confirm') return confirmHolidayYear(user,segments[2]);
    }
  }
  if (segments[1] === 'schedule-overrides' && id && segments.length === 3 &&
      method === 'DELETE') return deleteOverride(user,id);
  if (segments[1] === 'attendance-corrections' && id && segments.length === 4 &&
      method === 'POST') {
    if (segments[3] === 'decide') return decideAttendanceCorrection(user,id,input);
    if (segments[3] === 'cancel') return cancelAttendanceCorrection(user,id);
  }
  if (segments[1] === 'staff' && id) {
    if (segments[3] === 'weekly-schedule' && segments.length === 4) {
      if (method === 'GET') return getWeeklySchedule(user,id);
      if (method === 'PUT') return putWeeklySchedule(user,id,input);
    }
    if (method === 'GET' && segments[3] === 'badge' && segments.length === 4)
      return getBadge(user,id);
    if (method === 'POST' && segments[3] === 'badge' && segments[4] === 'rotate' &&
        segments.length === 5) return rotateBadge(user,id);
    if (method === 'POST' && segments[3] === 'password' && segments.length === 4)
      return changePassword(user,id,input);
    if (method === 'GET' && segments[3] === 'leave-entitlements' && segments.length === 5)
      return getEntitlement(user,id,segments[4]);
    if (method === 'PUT' && segments[3] === 'leave-entitlements' && segments.length === 5)
      return setEntitlement(user,id,segments[4],input);
    if (method === 'PUT' && segments.length === 3) return updateStaff(user,id,input);
  }
  if (segments[1] === 'signup-requests' && id && segments.length === 4 &&
      method === 'POST') {
    if (segments[3] === 'approve') return approveSignup(user,id,input);
    if (segments[3] === 'reject') return rejectSignup(user,id);
  }
  if ((segments[1] === 'leave' || segments[1] === 'overtime') && id &&
      segments.length === 4 && method === 'POST') {
    if (segments[3] === 'decide') return decide(user,segments[1],id,input);
    if (segments[3] === 'cancel') return cancelRequest(user,segments[1],id);
    if (segments[1] === 'overtime' && segments[3] === 'qualify')
      return qualifyRecordedOvertime(user,id,input);
  }
  if (segments[1] === 'late-reviews' && id && segments[3] === 'decide' &&
      segments.length === 4 && method === 'POST') return decideLateReview(user,id,input);
  if (segments[1] === 'comp-time' && id && segments.length === 4 && method === 'POST') {
    if (segments[3] === 'decide') return decideCompTime(user,id,input);
    if (segments[3] === 'cancel') return cancelCompTime(user,id);
  }
  throw new HttpError(404, '없는 경로입니다.');
}
Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  if (origin && !SITE_ORIGINS.has(origin))
    return response({ error: '허용되지 않은 출처입니다.' }, 403, origin);
  if (req.method === 'OPTIONS')
    return new Response(null,{status:204,headers:headers(origin)});
  try {
    return response(await route(req,new URL(req.url)),200,origin);
  } catch (error: any) {
    if (error instanceof HttpError)
      return response({ error:error.message },error.status,origin);
    console.error('dental-admin API failure', error?.name || 'Error', error?.code || '');
    return response({ error:'서버 오류가 발생했습니다.' },500,origin);
  }
});

