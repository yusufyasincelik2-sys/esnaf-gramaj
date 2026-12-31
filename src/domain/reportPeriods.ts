import type { Sale } from '../db';
import { formatDayTr } from '../utils/date';
import { divHalfUpBigInt } from './money';

export type PeriodPreset = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'lastMonth' | 'all' | 'custom';

export interface DayRange {
  from: string;
  to: string;
}

/** "Son 1000" is a number of sales, not a span of days. */
export const ALL_PRESET_LIMIT = 1000;

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Calendar arithmetic in UTC, so clock changes never make a day shorter or longer. */
export function addDays(day: string, delta: number): string {
  return fromMs(toMs(day) + delta * DAY_MS);
}

/** Number of days in the range, both ends included. */
export function countDays(range: DayRange): number {
  return Math.round((toMs(range.to) - toMs(range.from)) / DAY_MS) + 1;
}

function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

function previousMonth(day: string): DayRange {
  const to = addDays(monthStart(day), -1);
  return { from: monthStart(to), to };
}

export function getPeriodRange(preset: PeriodPreset, today: string, customFrom = '', customTo = ''): DayRange {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const day = addDays(today, -1);
      return { from: day, to: day };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'thisMonth':
      return { from: monthStart(today), to: today };
    case 'lastMonth':
      return previousMonth(today);
    case 'all':
      return { from: '0000-01-01', to: '9999-12-31' };
    case 'custom': {
      // A cleared date input means "same as the other one", not "since the beginning"
      const a = customFrom || customTo || today;
      const b = customTo || customFrom || today;
      return a <= b ? { from: a, to: b } : { from: b, to: a };
    }
  }
}

export function formatRangeTr(range: DayRange): string {
  return range.from === range.to
    ? formatDayTr(range.from)
    : `${formatDayTr(range.from)} - ${formatDayTr(range.to)}`;
}

export interface Comparison {
  range: DayRange;
  label: string;
}

export function getComparison(preset: PeriodPreset, range: DayRange, today: string): Comparison | null {
  if (preset === 'all') return null;

  if (preset === 'thisMonth') {
    const prev = previousMonth(today);
    const sameDay = `${prev.to.slice(0, 7)}-${today.slice(8)}`;
    const isShorter = sameDay > prev.to;
    const compared = { from: prev.from, to: isShorter ? prev.to : sameDay };
    return {
      range: compared,
      label: isShorter
        ? `Geçen ayın tamamına göre (${formatRangeTr(compared)}, geçen ay daha kısa)`
        : `Geçen ayın aynı günlerine göre (${formatRangeTr(compared)})`,
    };
  }

  if (preset === 'lastMonth') {
    const compared = previousMonth(range.from);
    return { range: compared, label: `Bir önceki aya göre (${formatRangeTr(compared)})` };
  }

  // Days that have not come yet are not compared with real ones
  const current = { from: range.from, to: range.to > today ? today : range.to };
  if (current.from > current.to || current.from < '1900') return null;
  const compared = { from: addDays(current.from, -countDays(current)), to: addDays(current.from, -1) };
  if (current.from === today) return { range: compared, label: 'Dünün tamamına göre' };
  if (preset === 'yesterday') return { range: compared, label: `Bir önceki güne göre (${formatRangeTr(compared)})` };
  return { range: compared, label: `Önceki ${countDays(current)} güne göre (${formatRangeTr(compared)})` };
}

export interface Change {
  diff: number;
  direction: 'up' | 'down' | 'same';
  /** Size of the change in 0.1 percent; null when the base is zero or negative. */
  percentTenths: number | null;
}

export function calcChange(current: number, previous: number): Change {
  const diff = current - previous;
  return {
    diff,
    direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'same',
    percentTenths: previous > 0 ? divHalfUpBigInt(BigInt(Math.abs(diff)) * 1000n, BigInt(previous)) : null,
  };
}

/** 125 -> "%12,5" */
export function formatPercentTenths(tenths: number): string {
  const abs = Math.abs(tenths);
  const whole = Math.floor(abs / 10).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${tenths < 0 ? '-' : ''}%${whole}${abs % 10 ? `,${abs % 10}` : ''}`;
}

export type BucketSize = 'day' | 'week' | 'month' | 'year';

export interface RevenueBucket extends DayRange {
  totalKurus: number;
  saleCount: number;
}

export interface RevenueSeries {
  size: BucketSize;
  buckets: RevenueBucket[];
  bestDay: { day: string; totalKurus: number } | null;
}

const MAX_DAILY = 62;
const MAX_WEEKLY = 26 * 7;
const MAX_MONTHLY = 36 * 31;

function bucketStart(day: string, size: BucketSize): string {
  if (size === 'day') return day;
  if (size === 'month') return monthStart(day);
  if (size === 'year') return `${day.slice(0, 4)}-01-01`;
  const mondayOffset = (new Date(toMs(day)).getUTCDay() + 6) % 7;
  return addDays(day, -mondayOffset);
}

function nextBucketStart(start: string, size: BucketSize): string {
  if (size === 'day') return addDays(start, 1);
  if (size === 'week') return addDays(start, 7);
  return bucketStart(addDays(start, size === 'month' ? 31 : 366), size);
}

/** Revenue by business day of the sale. Null for a single day or when no day has passed yet. */
export function buildRevenueSeries(sales: Sale[], range: DayRange, today: string): RevenueSeries | null {
  const byDay = new Map<string, { totalKurus: number; saleCount: number }>();
  let firstSaleDay = '';
  let lastSaleDay = '';
  for (const s of sales) {
    if (s.status === 'cancelled' || s.businessDay < range.from || s.businessDay > range.to) continue;
    const day = byDay.get(s.businessDay);
    if (day) {
      day.totalKurus += s.totalKurus;
      day.saleCount++;
    } else {
      byDay.set(s.businessDay, { totalKurus: s.totalKurus, saleCount: 1 });
      if (!firstSaleDay || s.businessDay < firstSaleDay) firstSaleDay = s.businessDay;
      if (s.businessDay > lastSaleDay) lastSaleDay = s.businessDay;
    }
  }

  const lastNeeded = lastSaleDay > today ? lastSaleDay : today;
  const span = { from: range.from, to: range.to > lastNeeded ? lastNeeded : range.to };
  if (span.from >= span.to) return null;
  // A mistyped year must not draw thousands of empty bars
  if (countDays(span) > MAX_MONTHLY) {
    if (!firstSaleDay) return null;
    span.from = firstSaleDay;
    if (span.from >= span.to) return null;
  }

  const days = countDays(span);
  const size: BucketSize =
    days <= MAX_DAILY ? 'day' : days <= MAX_WEEKLY ? 'week' : days <= MAX_MONTHLY ? 'month' : 'year';

  const buckets: RevenueBucket[] = [];
  const indexByStart = new Map<string, number>();
  for (let start = bucketStart(span.from, size); start <= span.to; start = nextBucketStart(start, size)) {
    const end = addDays(nextBucketStart(start, size), -1);
    indexByStart.set(start, buckets.length);
    buckets.push({
      from: start < span.from ? span.from : start,
      to: end > span.to ? span.to : end,
      totalKurus: 0,
      saleCount: 0,
    });
  }

  let bestDay: RevenueSeries['bestDay'] = null;
  for (const [day, value] of byDay) {
    const bucket = buckets[indexByStart.get(bucketStart(day, size)) ?? -1];
    if (bucket) {
      bucket.totalKurus += value.totalKurus;
      bucket.saleCount += value.saleCount;
    }
    if (
      value.totalKurus > 0 &&
      (!bestDay || value.totalKurus > bestDay.totalKurus || (value.totalKurus === bestDay.totalKurus && day < bestDay.day))
    ) {
      bestDay = { day, totalKurus: value.totalKurus };
    }
  }
  return { size, buckets, bestDay };
}
