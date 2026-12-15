import { bad, weekday } from './utils.ts';

export type WorkSchedule = {
  work_date: string; is_workday: boolean; work_start: string | null;
  work_end: string | null; overnight: boolean;
  source: 'override' | 'holiday' | 'weekly' | 'clinic' | 'scan';
  note: string;
};

export function clinicDefaultHours(day: number, hours: {
  is_open: boolean; open_time: string | null; close_time: string | null;
} | null): Pick<WorkSchedule, 'is_workday' | 'work_start' | 'work_end'> {
  if (!hours?.is_open || !hours.open_time || !hours.close_time)
    return { is_workday: false, work_start: null, work_end: null };
  const [hour, minute] = hours.open_time.split(':').map(Number);
  const startMinute = hour * 60 + minute - 30;
  if (startMinute < 0) bad('치과 운영 시작 시간을 확인하세요.');
  const start = `${String(Math.floor(startMinute / 60)).padStart(2, '0')}:${String(startMinute % 60).padStart(2, '0')}`;
  const end = day === 1 || day === 4 ? '19:00' : hours.close_time;
  return { is_workday: true, work_start: start, work_end: end };
}

export function clinicDefaultSchedule(date: string, hours: {
  is_open: boolean; open_time: string | null; close_time: string | null;
} | null): WorkSchedule {
  return { work_date: date, ...clinicDefaultHours(weekday(date),hours),
    overnight: false, source: 'clinic', note: '' };
}

export function scanDaySchedule(schedule: WorkSchedule, scannedTime: string): WorkSchedule {
  return schedule.is_workday ? schedule : { ...schedule, is_workday: true,
    work_start: scannedTime, work_end: null, overnight: false, source: 'scan' };
}
