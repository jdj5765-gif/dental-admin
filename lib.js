'use strict';
const { db } = require('./db.js');

const get = (k) => (db.prepare('SELECT value FROM settings WHERE key=?').get(k) || {}).value;
const setSetting = (k, v) => db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
const allSettings = () => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map((r) => [r.key, r.value]));

function audit(actor, action, targetType, targetId, detail) {
  db.prepare(`INSERT INTO audit_log (actor_id,actor_name,action,target_type,target_id,detail)
              VALUES (?,?,?,?,?,?)`)
    .run(actor ? actor.id : null, actor ? actor.name : 'system', action, targetType || '', String(targetId ?? ''), detail || '');
}

const pad = (n) => String(n).padStart(2, '0');
const koreanStamp = (date = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};
const today = () => koreanStamp().date;
const nowTime = () => koreanStamp().time;
const thisMonth = () => today().slice(0, 7);

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function toMinutes(hhmm) {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
function diffMinutes(start, end) {
  const a = toMinutes(start), b = toMinutes(end);
  if (a === null || b === null) return 0;
  return Math.max(0, b - a);
}
function eachDate(start, end) {
  const out = [];
  const d = new Date(start + 'T00:00:00');
  const last = new Date(end + 'T00:00:00');
  while (d <= last && out.length < 400) {
    out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function shiftDate(date, delta) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function weeklyScheduleConfigured(userId) {
  return db.prepare('SELECT COUNT(*) AS n FROM staff_weekly_schedules WHERE user_id=?')
    .get(userId).n === 7;
}

function clinicSchedule(weekday) {
  const clinic = db.prepare(`SELECT is_open,open_time,close_time FROM clinic_weekly_hours
    WHERE weekday=?`).get(weekday);
  if (!clinic) return null;
  const workday = Boolean(clinic.is_open);
  const opening = toMinutes(clinic.open_time);
  const startMinute = opening === null ? null : (opening + 1410) % 1440;
  const start = workday && startMinute !== null
    ? `${pad(Math.floor(startMinute / 60))}:${pad(startMinute % 60)}` : null;
  const end = workday ? (weekday === 1 || weekday === 4 ? '19:00' : clinic.close_time) : null;
  return { workday, start, end, source: 'clinic', note: '', overnight: false };
}

function effectiveSchedule(user, date) {
  const override = db.prepare(`SELECT is_workday,work_start,work_end,note
    FROM work_overrides WHERE user_id=? AND work_date=?`).get(user.id, date);
  if (override) return {
    workday: Boolean(override.is_workday),
    start: override.work_start || user.work_start,
    end: override.work_end || user.work_end,
    source: 'override', note: override.note,
    overnight: Boolean(override.is_workday && override.work_start && override.work_end && override.work_end <= override.work_start),
  };
  const holiday = db.prepare('SELECT name FROM clinic_holidays WHERE work_date=? AND closed=1').get(date);
  if (holiday) return {
    workday: false, start: user.work_start, end: user.work_end,
    source: 'holiday', note: holiday.name, overnight: false,
  };
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  const weekly = db.prepare(`SELECT is_workday,work_start,work_end FROM staff_weekly_schedules
    WHERE user_id=? AND weekday=?`).get(user.id, weekday);
  if (weekly) return {
    workday: Boolean(weekly.is_workday), start: weekly.work_start, end: weekly.work_end,
    source: 'weekly', note: '',
    overnight: Boolean(weekly.is_workday && weekly.work_end <= weekly.work_start),
  };
  const clinic = clinicSchedule(weekday);
  if (clinic) return clinic;
  const workDays = new Set(String(user.work_days || get('work_days')).split(',').map(Number));
  const workday = workDays.has(weekday);
  return {
    workday, start: user.work_start, end: user.work_end,
    source: 'legacy', note: '', overnight: workday && user.work_end <= user.work_start,
  };
}

/** 연차 사용일수 계산: 근무요일만 카운트, 반차 0.5일, 시간차는 시간/일근무시간 */
function calcLeaveDays({ type, start_date, end_date, hours }, user) {
  const isWorkDay = (date) => effectiveSchedule(user, date).workday;
  if ((type === 'half_am' || type === 'half_pm' || type === 'hourly') && !isWorkDay(start_date)) return 0;
  if (type === 'half_am' || type === 'half_pm') return 0.5;
  if (type === 'hourly') {
    const per = Number(get('annual_hours_per_day') || 8);
    return Math.round((Number(hours || 0) / per) * 100) / 100;
  }
  return eachDate(start_date, end_date).filter(isWorkDay).length;
}

function leaveSummary(userId, year = today().slice(0, 4)) {
  const entitlement = db.prepare(`SELECT days,confirmed_at FROM leave_entitlements
    WHERE user_id=? AND year=?`).get(userId, year);
  const used = db.prepare(`SELECT COALESCE(SUM(days),0) AS d FROM leave_requests
                           WHERE user_id=? AND status='approved' AND substr(start_date,1,4)=?`).get(userId, year).d;
  const pending = db.prepare(`SELECT COALESCE(SUM(days),0) AS d FROM leave_requests
                              WHERE user_id=? AND status='pending' AND substr(start_date,1,4)=?`).get(userId, year).d;
  const total = entitlement ? entitlement.days : 0;
  return {
    total,
    used: Math.round(used * 100) / 100,
    pending: Math.round(pending * 100) / 100,
    remain: Math.round((total - used) * 100) / 100,
    confirmed: Boolean(entitlement && entitlement.confirmed_at),
  };
}

/** 지각 분 계산 (유예시간 반영) */
function calcLate(scheduledIn, actualIn, afterMidnight = false) {
  const grace = Number(get('late_grace_minutes') || 0);
  const s = toMinutes(scheduledIn), a = toMinutes(actualIn);
  if (s === null || a === null) return 0;
  return Math.max(0, a + (afterMidnight ? 1440 : 0) - s - grace);
}

module.exports = {
  get, setSetting, allSettings, audit, koreanStamp, today, nowTime, thisMonth, shiftMonth,
  toMinutes, diffMinutes, eachDate, shiftDate, effectiveSchedule, weeklyScheduleConfigured,
  clinicSchedule,
  calcLeaveDays, leaveSummary, calcLate, pad,
};
