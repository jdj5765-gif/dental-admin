export function actualUsageMinutes(scheduledEnd: Date | null,
  actualOut: Date | null, requestedMinutes: number,
  breakStart: Date | null = null, breakEnd: Date | null = null): number {
  if (!scheduledEnd || !actualOut) return 0;
  const end=scheduledEnd.getTime(), out=actualOut.getTime();
  if (out>=end) return 0;
  const total=end-out;
  const unpaid=breakStart && breakEnd ? Math.max(0,
    Math.min(end,breakEnd.getTime())-Math.max(out,breakStart.getTime())) : 0;
  return Math.min(requestedMinutes, Math.max(0,Math.floor((total-unpaid)/60000)));
}

export function isTenMinuteRequest(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 10 && Number(value) <= 1440 &&
    Number(value) % 10 === 0;
}

export function availableMinutes(earned: number, reserved: number, consumed: number): number {
  return earned - reserved - consumed;
}
