export type OvertimeAction = 'keep_manual'|'none'|'insert'|'unchanged'|'update'|'cancel'|'delete';
export function overtimePlan(existing: any, start: string | null, end: string,
  minutes: number): {action: OvertimeAction; reviewReset: boolean} {
  if (existing?.source==='manual') return {action:'keep_manual',reviewReset:false};
  if (!existing) return {action:minutes>0?'insert':'none',reviewReset:false};
  const reviewReset=Boolean(existing.manager_confirmed_at ||
    ['approved','rejected'].includes(String(existing.status)));
  if (minutes<=0) return {action:existing.status==='canceled'?'unchanged':
    reviewReset?'cancel':'delete',reviewReset};
  if (existing.status!=='canceled' && Number(existing.minutes)===minutes &&
      String(existing.start_time)===String(start) && String(existing.end_time)===end)
    return {action:'unchanged',reviewReset:false};
  return {action:'update',reviewReset};
}
export function lateCalculationChanged(previous: any, scheduled: string,
  actualIn: string | null, late: number) {
  return !previous || String(previous.scheduled_in)!==scheduled ||
    (previous.actual_in==null ? null : String(previous.actual_in))!==actualIn ||
    Number(previous.late_minutes)!==late;
}
export function previousShiftEligible(startAt: Date, endAt: Date, at: Date,
  hasOpen: boolean, overnight: boolean) {
  const time=at.getTime();
  if (time<startAt.getTime()) return false;
  if (hasOpen) return time<=endAt.getTime()+8*60*60*1000;
  return overnight && time<=endAt.getTime()+60*60*1000;
}
export function manualAttendanceTimes(workDate:string,workStart:string,
  workEnd:string|null,overnight:boolean,actualIn:string|null,actualOut:string|null) {
  const clock=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3));
  const at=(value:string)=>new Date(`${workDate}T${value}:00+09:00`);
  let inAt=actualIn ? at(actualIn) : null;
  if (inAt && overnight && workEnd) {
    const cutoff=Math.min(clock(workEnd)+240,clock(workStart)-1);
    if (clock(actualIn!)<=cutoff) inAt=new Date(inAt.getTime()+24*60*60*1000);
  }
  let outAt=actualOut ? at(actualOut) : null;
  if (outAt && inAt && outAt<=inAt)
    outAt=new Date(outAt.getTime()+24*60*60*1000);
  return {actualInAt:inAt,actualOutAt:outAt};
}
