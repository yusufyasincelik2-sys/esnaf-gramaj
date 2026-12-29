import { db, type Sale, type Settings, type StockMovement } from '../db';
import { isSaleCreditSale } from '../services/saleService';
import { ARCHIVE_APP_ID, parseArchiveStrict } from './backupValidator';
import { getBusinessDay, shiftDay } from './date';
import { downloadBlob } from './download';

const KEEP_RECENT_DAYS = 30;

function isArchivable(sale: Sale, settings: Settings | undefined, now: number, days: number): boolean {
  const cutoffDay = shiftDay(getBusinessDay(now, settings?.dayStartHour ?? 0), -days);
  if (sale.businessDay >= cutoffDay) return false;
  if (sale.status === 'cancelled' || !isSaleCreditSale(sale)) return true;
  // Open credit stays; so does every customer credit sale, since balances are computed from them
  return !sale.customerId && Boolean(sale.creditSettledAt);
}

/**
 * Step 1: download sales older than `olderThanDays` (minimum 30 days kept) as an archive file.
 * Deletes nothing: a browser cannot tell whether the download really reached the disk.
 */
export async function exportSalesArchive(olderThanDays = 365): Promise<{
  salesCount: number;
  filename: string | null;
}> {
  const days = Math.max(KEEP_RECENT_DAYS, olderThanDays);
  const now = Date.now();
  const settings = await db.settings.get('main');
  const cutoffDay = shiftDay(getBusinessDay(now, settings?.dayStartHour ?? 0), -days);

  const candidates = await db.sales.where('businessDay').below(cutoffDay).toArray();
  const sales = candidates.filter(s => isArchivable(s, settings, now, days));
  if (sales.length === 0) return { salesCount: 0, filename: null };

  const saleIds = new Set(sales.map(s => s.id));
  const cutoffMs = now - days * 86_400_000;
  const oldMovements = await db.stockMovements.where('createdAt').below(cutoffMs).toArray();
  const linkedMovements = await db.stockMovements.where('saleId').anyOf([...saleIds]).toArray();
  const movements = new Map<string, StockMovement>();
  for (const m of oldMovements) if (!m.saleId) movements.set(m.id, m);
  for (const m of linkedMovements) movements.set(m.id, m);

  const filename = `esnaf-arsiv-${cutoffDay}.json`;
  const payload = {
    app: ARCHIVE_APP_ID,
    archivedAt: now,
    cutoffDay,
    salesCount: sales.length,
    movementsCount: movements.size,
    sales,
    stockMovements: [...movements.values()],
  };
  downloadBlob(new Blob([JSON.stringify(payload)], { type: 'application/json;charset=utf-8' }), filename);
  return { salesCount: sales.length, filename };
}

/**
 * Step 2: remove from the active database only the records that the given archive file really contains.
 * A record that differs from its copy in the file, or is no longer archivable, is kept.
 */
export async function pruneArchivedSales(archiveText: string): Promise<{ removedSales: number; keptSales: number }> {
  const { rawSales, rawStockMovements } = parseArchiveStrict(archiveText);
  const now = Date.now();
  let removedSales = 0;

  await db.transaction('rw', [db.sales, db.stockMovements, db.settings], async () => {
    const settings = await db.settings.get('main');
    const saleCopies = new Map(rawSales.map(s => [s.id, JSON.stringify(s)]));
    const storedSales = (await db.sales.bulkGet([...saleCopies.keys()])).filter(s => s !== undefined);
    const saleIds = new Set(
      storedSales
        .filter(s => isArchivable(s, settings, now, KEEP_RECENT_DAYS) && JSON.stringify(s) === saleCopies.get(s.id))
        .map(s => s.id),
    );

    const movementCopies = new Map(rawStockMovements.map(m => [m.id, JSON.stringify(m)]));
    const storedMovements = (await db.stockMovements.bulkGet([...movementCopies.keys()])).filter(m => m !== undefined);
    const movementIds = storedMovements
      .filter(m => (!m.saleId || saleIds.has(m.saleId)) && JSON.stringify(m) === movementCopies.get(m.id))
      .map(m => m.id);

    await db.sales.bulkDelete([...saleIds]);
    await db.stockMovements.bulkDelete(movementIds);
    removedSales = saleIds.size;
  });

  return { removedSales, keptSales: rawSales.length - removedSales };
}

/** Bring archived records back. Existing records win; stock quantities are not touched. */
export async function restoreSalesArchive(archiveText: string): Promise<{ restoredSales: number; skippedSales: number }> {
  const { sales, stockMovements } = parseArchiveStrict(archiveText);
  let restoredSales = 0;

  await db.transaction('rw', [db.sales, db.stockMovements], async () => {
    const existingIds = new Set(await db.sales.where('id').anyOf(sales.map(s => s.id)).primaryKeys());
    const usedNos = new Set(
      (await db.sales.where('saleNo').anyOf(sales.map(s => s.saleNo)).toArray()).map(s => s.saleNo),
    );
    const missing = sales.filter(s => !existingIds.has(s.id) && !usedNos.has(s.saleNo));
    await db.sales.bulkAdd(missing);
    restoredSales = missing.length;

    const availableSaleIds = new Set([...existingIds, ...missing.map(s => s.id)]);
    const existingMovementIds = new Set(
      await db.stockMovements.where('id').anyOf(stockMovements.map(m => m.id)).primaryKeys(),
    );
    await db.stockMovements.bulkAdd(
      stockMovements.filter(m => !existingMovementIds.has(m.id) && (!m.saleId || availableSaleIds.has(m.saleId))),
    );
  });

  return { restoredSales, skippedSales: sales.length - restoredSales };
}
