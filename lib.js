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

/** 연차 사용일수 계산: 근무요일만 카운트, 반차 0.5일, 시간차는 시간/일근무시간 */
function calcLeaveDays({ type, start_date, end_date, hours }, workDays) {
  const days = new Set(String(workDays || get('work_days')).split(',').map((s) => Number(s.trim())));
  const isWorkDay = (ds) => {
    const wd = new Date(ds + 'T00:00:00Z').getUTCDay(); // 0=일
    return days.has(wd === 0 ? 7 : wd);
  };
  if ((type === 'half_am' || type === 'half_pm' || type === 'hourly') && !isWorkDay(start_date)) return 0;
  if (type === 'half_am' || type === 'half_pm') return 0.5;
  if (type === 'hourly') {
    const per = Number(get('annual_hours_per_day') || 8);
    return Math.round((Number(hours || 0) / per) * 100) / 100;
  }
  return eachDate(start_date, end_date).filter(isWorkDay).length;
}

function leaveSummary(userId, year = today().slice(0, 4)) {
  const u = db.prepare('SELECT annual_total FROM users WHERE id=?').get(userId);
  const used = db.prepare(`SELECT COALESCE(SUM(days),0) AS d FROM leave_requests
                           WHERE user_id=? AND status='approved' AND substr(start_date,1,4)=?`).get(userId, year).d;
  const pending = db.prepare(`SELECT COALESCE(SUM(days),0) AS d FROM leave_requests
                              WHERE user_id=? AND status='pending' AND substr(start_date,1,4)=?`).get(userId, year).d;
  const total = u ? u.annual_total : 0;
  return {
    total,
    used: Math.round(used * 100) / 100,
    pending: Math.round(pending * 100) / 100,
    remain: Math.round((total - used) * 100) / 100,
  };
}

/** 지각 분 계산 (유예시간 반영) */
function calcLate(scheduledIn, actualIn) {
  const grace = Number(get('late_grace_minutes') || 0);
  const s = toMinutes(scheduledIn), a = toMinutes(actualIn);
  if (s === null || a === null) return 0;
  return Math.max(0, a - s - grace);
}

module.exports = {
  get, setSetting, allSettings, audit, koreanStamp, today, nowTime, thisMonth, shiftMonth,
  toMinutes, diffMinutes, eachDate, calcLeaveDays, leaveSummary, calcLate, pad,
};
