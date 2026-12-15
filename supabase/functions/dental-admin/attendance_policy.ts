import { bad, kstStamp, weekday } from './utils.ts';
import type { WorkSchedule } from './schedule_policy.ts';

export type ScanAction = 'check-in' | 'lunch-start' | 'lunch-end' | 'check-out';

export function scanAction(record: {
  actual_in?: string | null; actual_out?: string | null;
  lunch_start_at?: Date | string | null; lunch_end_at?: Date | string | null;
} | null, at: Date, workDate: string, earlyExit = false): ScanAction {
  if (!record?.actual_in) return 'check-in';
  if (record.actual_out) bad('출퇴근 기록이 이미 완료되었습니다.');
  const day = weekday(workDate);
  if (day > 5) return 'check-out';
  const clock = kstStamp(at).time;
  if (!record.lunch_start_at) {
    if (!earlyExit && clock >= '13:00' && clock < '15:00') return 'lunch-start';
    return 'check-out';
  }
  if (!record.lunch_end_at) {
    const lunchStart = new Date(record.lunch_start_at);
    if (at > lunchStart && clock <= '15:30') return 'lunch-end';
  }
  return 'check-out';
}

export function lunchOvertimeMinutes(workDate: string,
  actualInAt: Date | string | null, lunchStartAt: Date | string | null,
  lunchEndAt: Date | string | null): number {
  if (!actualInAt || !lunchStartAt || !lunchEndAt) return 0;
  const actualIn = new Date(actualInAt).getTime();
  const lunchStart = new Date(lunchStartAt).getTime();
  const lunchEnd = new Date(lunchEndAt).getTime();
  if (!Number.isFinite(actualIn) || !Number.isFinite(lunchStart) ||
      !Number.isFinite(lunchEnd) || lunchEnd <= lunchStart) return 0;
  const threshold = new Date(`${workDate}T13:10:00+09:00`).getTime();
  const limit = new Date(`${workDate}T14:30:00+09:00`).getTime();
  return Math.max(0,Math.floor((Math.min(lunchStart,limit)-
    Math.max(actualIn,threshold))/60000));
}

export function nightDutySchedule(schedule: WorkSchedule, nightDuty: boolean): WorkSchedule {
  const day = weekday(schedule.work_date);
  if (!nightDuty || !schedule.is_workday || (day!==1 && day!==4)) return schedule;
  return { ...schedule, work_end: '21:00', overnight: false };
}
