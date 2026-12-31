import type { Table } from 'dexie';
import {
  createDefaultSettings,
  db,
  ensureDefaults,
  PIN_SETTING_KEYS,
  pickPinSettings,
  type CounterEntry,
  type Sale,
  type Settings,
} from '../db';
import {
  CURRENT_SCHEMA_VERSION,
  parseAndMigrateBackupStrict,
  WARN_BACKUP_BYTES,
  type BackupPayload,
} from './backupValidator';
import { getBusinessDay } from './date';
import { downloadBlob } from './download';

export { CURRENT_SCHEMA_VERSION, parseAndMigrateBackupStrict, WARN_BACKUP_BYTES, type BackupPayload };

const CHUNK_SIZE = 1000;

export function notifyTabsRestoreComplete(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel('esnaf-gramaj-tab');
    ch.postMessage({ type: 'restore-complete', at: Date.now() });
    ch.close();
  } catch {
    // ignore
  }
}

export function buildBackupFilename(exportedAt: number, prefix = 'esnaf-yedek'): string {
  const day = getBusinessDay(exportedAt, 0);
  return `${prefix}-${day}.json`;
}

/** O(N) keyset cursor reader so large tables don't allocate massive offset queries. */
async function streamTableJsonArray<T extends { id: string }>(table: Table<T, string>): Promise<string[]> {
  const parts: string[] = ['['];
  let lastId: string | null = null;
  let first = true;

  while (true) {
    const rows: T[] = lastId === null
      ? await table.orderBy('id').limit(CHUNK_SIZE).toArray()
      : await table.where('id').above(lastId).limit(CHUNK_SIZE).toArray();
    if (rows.length === 0) break;

    for (const row of rows) {
      parts.push(first ? JSON.stringify(row) : `,${JSON.stringify(row)}`);
      first = false;
    }
    lastId = rows[rows.length - 1]!.id;
    if (rows.length < CHUNK_SIZE) break;
  }

  parts.push(']');
  return parts;
}

/** The PIN belongs to this device: a 4-6 digit PIN could be guessed offline from its hash in a backup file. */
async function settingsForBackup(): Promise<Settings[]> {
  return (await db.settings.toArray()).map(row => {
    const copy = { ...row };
    for (const key of PIN_SETTING_KEYS) delete copy[key];
    return copy;
  });
}

/**
 * Build a chunked JSON Blob without allocating one monolithic JSON string in memory.
 * One transaction, so a sale completed meanwhile is either wholly in the file or not at all.
 */
export function createChunkedBackupBlob(exportedAt = Date.now()): Promise<Blob> {
  return db.transaction('r', db.tables, () => buildBackupBlob(exportedAt));
}

async function buildBackupBlob(exportedAt: number): Promise<Blob> {
  const [categories, products, cart, settings, counters, customers, creditPayments, cashMovements, dayClosings, suppliers, purchases, supplierPayments] = await Promise.all([
    db.categories.toArray(),
    db.products.toArray(),
    db.cart.toArray(),
    settingsForBackup(),
    db.counters.toArray(),
    db.customers.toArray(),
    db.creditPayments.toArray(),
    db.cashMovements.toArray(),
    db.dayClosings.toArray(),
    db.suppliers.toArray(),
    db.purchases.toArray(),
    db.supplierPayments.toArray(),
  ]);

  const salesParts = await streamTableJsonArray(db.sales);
  const stockParts = await streamTableJsonArray(db.stockMovements);

  const blobParts: BlobPart[] = [
    `{"schemaVersion":${CURRENT_SCHEMA_VERSION},"app":"esnaf-gramaj","exportedAt":${exportedAt},"data":{`,
    `"categories":${JSON.stringify(categories)},`,
    `"products":${JSON.stringify(products)},`,
    `"cart":${JSON.stringify(cart)},`,
    `"settings":${JSON.stringify(settings)},`,
    `"counters":${JSON.stringify(counters)},`,
    `"customers":${JSON.stringify(customers)},`,
    `"creditPayments":${JSON.stringify(creditPayments)},`,
    `"cashMovements":${JSON.stringify(cashMovements)},`,
    `"dayClosings":${JSON.stringify(dayClosings)},`,
    `"suppliers":${JSON.stringify(suppliers)},`,
    `"purchases":${JSON.stringify(purchases)},`,
    `"supplierPayments":${JSON.stringify(supplierPayments)},`,
    `"sales":`,
    ...salesParts,
    `,"stockMovements":`,
    ...stockParts,
    `}}`,
  ];

  return new Blob(blobParts, { type: 'application/json;charset=utf-8' });
}

export async function createBackupPayload(): Promise<BackupPayload> {
  const [categories, products, cart, settings, sales, stockMovements, counters, customers, creditPayments, cashMovements, dayClosings, suppliers, purchases, supplierPayments] = await Promise.all([
    db.categories.toArray(),
    db.products.toArray(),
    db.cart.toArray(),
    settingsForBackup(),
    db.sales.toArray(),
    db.stockMovements.toArray(),
    db.counters.toArray(),
    db.customers.toArray(),
    db.creditPayments.toArray(),
    db.cashMovements.toArray(),
    db.dayClosings.toArray(),
    db.suppliers.toArray(),
    db.purchases.toArray(),
    db.supplierPayments.toArray(),
  ]);
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    app: 'esnaf-gramaj',
    exportedAt: Date.now(),
    data: { categories, products, cart, settings, sales, stockMovements, counters, customers, creditPayments, cashMovements, dayClosings, suppliers, purchases, supplierPayments },
  };
}

/** Only a file that can be restored counts as a backup. */
async function markBackedUp(blob: Blob, exportedAt: number): Promise<void> {
  try {
    parseAndMigrateBackupStrict(await blob.text());
  } catch (err) {
    const reason = err instanceof Error ? ` (${err.message})` : '';
    throw new Error(`Yedek dosyası oluştu ama denetimden geçmedi${reason}. Bu dosyaya güvenmeyin.`);
  }
  await db.settings.update('main', { lastBackupAt: exportedAt });
}

export async function exportAndDownloadBackup(): Promise<string> {
  const exportedAt = Date.now();
  const filename = buildBackupFilename(exportedAt, 'esnaf-yedek');
  const blob = await createChunkedBackupBlob(exportedAt);
  downloadBlob(blob, filename);
  await markBackedUp(blob, exportedAt);
  return filename;
}

export async function shareBackupViaWebShare(): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const exportedAt = Date.now();
  const filename = buildBackupFilename(exportedAt, 'esnaf-yedek');
  const blob = await createChunkedBackupBlob(exportedAt);
  const file = new File([blob], filename, { type: 'application/json' });
  if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
    return 'unsupported';
  }
  try {
    await navigator.share({
      title: 'Esnaf Gramaj Yedeği',
      text: `Esnaf Gramaj yedek dosyası (${filename})`,
      files: [file],
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
  await markBackedUp(blob, exportedAt);
  return 'shared';
}

async function bulkPutChunked<T>(table: Table<T, string>, rows: T[]): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    await table.bulkPut(rows.slice(i, i + CHUNK_SIZE));
  }
}

/** Re-seed counters from restored sales so v1-v4 backups never hit ConstraintError on &saleNo. */
function buildReseededCounters(sales: Sale[], existingCounters: CounterEntry[]): CounterEntry[] {
  const maxByDay = new Map<string, number>();
  for (const c of existingCounters) {
    if (c.id.startsWith('saleSeq:')) {
      const day = c.id.slice('saleSeq:'.length);
      maxByDay.set(day, Math.max(maxByDay.get(day) ?? 0, c.seq));
    }
  }
  for (const s of sales) {
    const parts = s.saleNo.split('-');
    const seq = Number(parts[parts.length - 1]);
    if (Number.isFinite(seq) && seq > 0) {
      maxByDay.set(s.businessDay, Math.max(maxByDay.get(s.businessDay) ?? 0, seq));
    }
  }
  return Array.from(maxByDay.entries()).map(([day, seq]) => ({ id: `saleSeq:${day}`, seq }));
}

export async function restoreBackupWithSafety(payload: BackupPayload): Promise<{ autoBackupFile: string }> {
  const now = Date.now();
  const autoBackupFile = buildBackupFilename(now, 'esnaf-oto-yedek');
  const autoBlob = await createChunkedBackupBlob(now);
  downloadBlob(autoBlob, autoBackupFile);

  const reseededCounters = buildReseededCounters(payload.data.sales, payload.data.counters);

  await db.transaction(
    'rw',
    db.tables,
    async () => {
      const current = await db.settings.get('main');
      await Promise.all(db.tables.map(t => t.clear()));
      await bulkPutChunked(db.categories, payload.data.categories);
      await bulkPutChunked(db.products, payload.data.products);
      await bulkPutChunked(db.cart, payload.data.cart);
      await db.settings.put({
        ...(payload.data.settings[0] ?? createDefaultSettings()),
        ...pickPinSettings(current),
      });
      await bulkPutChunked(db.sales, payload.data.sales);
      await bulkPutChunked(db.stockMovements, payload.data.stockMovements);
      await bulkPutChunked(db.counters, reseededCounters);
      await bulkPutChunked(db.customers, payload.data.customers);
      await bulkPutChunked(db.creditPayments, payload.data.creditPayments);
      await bulkPutChunked(db.cashMovements, payload.data.cashMovements);
      await bulkPutChunked(db.dayClosings, payload.data.dayClosings);
      await bulkPutChunked(db.suppliers, payload.data.suppliers);
      await bulkPutChunked(db.purchases, payload.data.purchases);
      await bulkPutChunked(db.supplierPayments, payload.data.supplierPayments);
    },
  );

  await ensureDefaults();
  notifyTabsRestoreComplete();
  return { autoBackupFile };
}
