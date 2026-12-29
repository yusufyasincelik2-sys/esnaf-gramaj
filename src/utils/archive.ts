import { db } from '../db';
import { isSaleCreditSale } from '../services/saleService';
import { getBusinessDay, shiftDay } from './date';
import { downloadBlob } from './download';

const KEEP_RECENT_DAYS = 30;

/**
 * Archive sales older than `olderThanDays` (minimum 30 days kept).
 * NEVER archives unsettled credit sales or their linked stockMovements, and never deletes counters.
 */
export async function archiveOldSales(olderThanDays = 365): Promise<{
  archivedSalesCount: number;
  archivedMovementsCount: number;
  filename: string | null;
}> {
  const safeDays = Math.max(KEEP_RECENT_DAYS, olderThanDays);
  const now = Date.now();
  const settings = await db.settings.get('main');
  const todayDay = getBusinessDay(now, settings?.dayStartHour ?? 0);
  const cutoffDay = shiftDay(todayDay, -safeDays);

  const candidateSales = await db.sales.where('businessDay').below(cutoffDay).toArray();
  // Exclude any open (unsettled) non-cancelled credit sale
  const archivableSales = candidateSales.filter(s => {
    if (s.status !== 'cancelled' && isSaleCreditSale(s) && !s.creditSettledAt) {
      return false;
    }
    return true;
  });

  if (archivableSales.length === 0) {
    return { archivedSalesCount: 0, archivedMovementsCount: 0, filename: null };
  }

  const archivableSaleIds = new Set(archivableSales.map(s => s.id));
  const cutoffMs = now - safeDays * 86_400_000;
  const candidateMovements = await db.stockMovements.where('createdAt').below(cutoffMs).toArray();
  // Keep any movement linked to an active (non-archived) sale
  const archivableMovements = candidateMovements.filter(m => !m.saleId || archivableSaleIds.has(m.saleId));

  const payload = {
    app: 'esnaf-gramaj-archive',
    archivedAt: now,
    cutoffDay,
    salesCount: archivableSales.length,
    movementsCount: archivableMovements.length,
    sales: archivableSales,
    stockMovements: archivableMovements,
  };

  const filename = `esnaf-arsiv-${cutoffDay}.json`;
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, filename);

  await db.transaction('rw', [db.sales, db.stockMovements], async () => {
    await db.sales.bulkDelete(archivableSales.map(s => s.id));
    if (archivableMovements.length > 0) {
      await db.stockMovements.bulkDelete(archivableMovements.map(m => m.id));
    }
  });

  return {
    archivedSalesCount: archivableSales.length,
    archivedMovementsCount: archivableMovements.length,
    filename,
  };
}
