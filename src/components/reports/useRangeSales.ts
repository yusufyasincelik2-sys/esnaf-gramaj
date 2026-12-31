import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Sale } from '../../db';
import { ALL_PRESET_LIMIT, type DayRange, type PeriodPreset } from '../../domain/reportPeriods';

/**
 * Sales of the period, newest first; undefined while loading.
 * useLiveQuery keeps the previous period's result until the new one arrives, so results carry their key.
 */
export function useRangeSales(
  preset: PeriodPreset,
  range: DayRange | null,
  options: { withCreditSettledInRange?: boolean } = {},
): Sale[] | undefined {
  const { withCreditSettledInRange = false } = options;
  const from = range?.from ?? '';
  const to = range?.to ?? '';
  const key = `${preset === 'all'}|${from}|${to}`;
  const loaded = useLiveQuery(
    async () => {
      if (!from) return { key, sales: [] as Sale[] };
      if (preset === 'all') {
        return { key, sales: await db.sales.orderBy('createdAt').reverse().limit(ALL_PRESET_LIMIT).toArray() };
      }
      const [byBusinessDay, bySettledDay] = await Promise.all([
        db.sales.where('businessDay').between(from, to, true, true).toArray(),
        withCreditSettledInRange
          ? db.sales.where('creditSettledBusinessDay').between(from, to, true, true).toArray()
          : [],
      ]);
      const merged = new Map<string, Sale>();
      for (const s of byBusinessDay) merged.set(s.id, s);
      for (const s of bySettledDay) merged.set(s.id, s);
      return { key, sales: Array.from(merged.values()).sort((a, b) => b.createdAt - a.createdAt) };
    },
    [key, withCreditSettledInRange],
  );
  return loaded?.key === key ? loaded.sales : undefined;
}
