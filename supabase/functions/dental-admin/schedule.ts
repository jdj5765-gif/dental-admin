import { sql } from './db.ts';
import {
  bad, dayRange, durationMinutes, kstStamp, minutes, shiftDate, validDate,
  weekday, type User,
} from './utils.ts';

export type WorkSchedule = {
  work_date: string; is_workday: boolean; work_start: string | null;
  work_end: string | null; overnight: boolean; source: 'override' | 'holiday' | 'weekly' | 'legacy';
  note: string;
};
export async function scheduleFor(user: User, dateInput: unknown, db: any = sql): Promise<WorkSchedule> {
  const date = validDate(dateInput);
  const override = await db`select is_workday,work_start,work_end,note from dental_hr.work_overrides
    where user_id=${user.id} and work_date=${date}`;
  if (override[0]) {
    const row = override[0];
    return { work_date: date, is_workday: Boolean(row.is_workday),
      work_start: row.is_workday ? String(row.work_start).slice(0,5) : null,
      work_end: row.is_workday ? String(row.work_end).slice(0,5) : null,
      overnight: Boolean(row.is_workday && row.work_end <= row.work_start),
      source: 'override', note: String(row.note ?? '') };
  }
  const holiday = await db`select closed,name,note from dental_hr.clinic_holidays
    where work_date=${date}`;
  if (holiday[0]?.closed) return { work_date: date, is_workday: false,
    work_start: null, work_end: null, overnight: false, source: 'holiday',
    note: String(holiday[0].name ?? '') };
  const weekly = await db`select is_workday,work_start,work_end from dental_hr.staff_weekly_schedules
    where user_id=${user.id} and weekday=${weekday(date)}`;
  if (weekly[0]) {
    const row = weekly[0], isWorkday = Boolean(row.is_workday);
    const start = isWorkday ? String(row.work_start).slice(0,5) : null;
    const end = isWorkday ? String(row.work_end).slice(0,5) : null;
    return { work_date:date,is_workday:isWorkday,work_start:start,work_end:end,
      overnight:Boolean(isWorkday && end! <= start!),source:'weekly',note:'' };
  }
  const isWorkday = user.work_days.split(',').includes(String(weekday(date)));
  return { work_date: date, is_workday: isWorkday,
    work_start: isWorkday ? user.work_start : null,
    work_end: isWorkday ? user.work_end : null,
    overnight: isWorkday && user.work_end <= user.work_start,
    source: 'legacy', note: '' };
}
export async function leaveDays(user: User, type: string, start: string, end: string,
  hours: number, hoursPerDay: number, db: any = sql): Promise<number> {
  const dates = dayRange(start, end, 366);
  if (type === 'half_am' || type === 'half_pm' || type === 'hourly') {
    if (dates.length !== 1) bad('반차와 시간차는 하루만 신청할 수 있습니다.');
    const schedule = await scheduleFor(user, start, db);
    if (!schedule.is_workday) bad('근무일이 아닙니다. 날짜를 확인하세요.');
    if (type === 'hourly') {
      const duration = durationMinutes(schedule.work_start!, schedule.work_end!);
      if (!Number.isFinite(hours) || hours <= 0 || hours > Math.min(hoursPerDay, duration / 60))
        bad('시간차 사용 시간을 확인하세요.');
      return Math.round((hours / hoursPerDay) * 100) / 100;
    }
    return 0.5;
  }
  if (type !== 'annual') bad('연차 종류를 확인하세요.');
  let total = 0;
  for (const date of dates) if ((await scheduleFor(user, date, db)).is_workday) total++;
  return total;
}
export function scheduledStartAt(date: string, time: string): Date {
  return new Date(`${validDate(date)}T${time}:00+09:00`);
}
export function scheduledEndAt(schedule: WorkSchedule): Date | null {
  if (!schedule.is_workday || !schedule.work_end) return null;
  return scheduledStartAt(schedule.overnight ? shiftDate(schedule.work_date,1) :
    schedule.work_date, schedule.work_end);
}
export function lateMinutes(schedule: WorkSchedule, actualAt: Date, graceMinutes: number): number {
  if (!schedule.is_workday || !schedule.work_start) return 0;
  const delta = Math.floor((actualAt.getTime() - scheduledStartAt(schedule.work_date, schedule.work_start).getTime()) / 60000);
  return Math.max(0, delta - graceMinutes);
}
export async function requireStaffSchedule(user: User, schedule: WorkSchedule, db:any=sql) {
  if (schedule.source==='override') return;
  const rows=await db`select count(*)::integer as n from dental_hr.staff_weekly_schedules
    where user_id=${user.id}`;
  if (Number(rows[0].n)!==7) bad('직원 요일별 근무표를 먼저 저장하세요.');
}
export async function scanWorkDate(user: User, at = new Date(), db: any = sql) {
  const { date, time } = kstStamp(at);
  const previous = shiftDate(date, -1);
  const yesterday = await scheduleFor(user, previous, db);
  if (yesterday.is_workday) {
    const open = await db`select actual_in,actual_out from dental_hr.attendance
      where user_id=${user.id} and work_date=${previous}`;
    const elapsed = (at.getTime()-scheduledStartAt(previous,yesterday.work_start!).getTime())/60000;
    const endMinutes = minutes(yesterday.work_end!);
    if ((open[0]?.actual_in && !open[0]?.actual_out && elapsed >= 0 &&
         elapsed <= (yesterday.overnight ? 24*60 : 18*60)) ||
        (yesterday.overnight && elapsed >= 0 && elapsed <= 24*60 &&
         minutes(time) <= endMinutes + 60))
      return { date: previous, schedule: yesterday };
  }
  return { date, schedule: await scheduleFor(user, date, db) };
}

