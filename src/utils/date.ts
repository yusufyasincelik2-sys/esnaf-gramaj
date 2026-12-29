/**
 * Compute business day (YYYY-MM-DD) for a timestamp, taking dayStartHour (0..23) into account.
 * For example, if dayStartHour is 4, 2026-12-12 02:30 belongs to business day 2026-12-11.
 */
export function getBusinessDay(timestamp: number, dayStartHour = 0): string {
  const shifted = new Date(timestamp - dayStartHour * 3600_000);
  const y = shifted.getFullYear();
  const m = (shifted.getMonth() + 1).toString().padStart(2, '0');
  const d = shifted.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Add days to a YYYY-MM-DD string. */
export function shiftDay(dayStr: string, deltaDays: number): string {
  const [y = 1970, m = 1, d = 1] = dayStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = (dt.getMonth() + 1).toString().padStart(2, '0');
  const dd = dt.getDate().toString().padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatDateTimeTr(ts: number): string {
  const d = new Date(ts);
  const dd = d.getDate().toString().padStart(2, '0');
  const mm = (d.getMonth() + 1).toString().padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = d.getHours().toString().padStart(2, '0');
  const min = d.getMinutes().toString().padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

export function formatDayTr(dayStr: string): string {
  const [y, m, d] = dayStr.split('-');
  if (!y || !m || !d) return dayStr;
  return `${d}.${m}.${y}`;
}
