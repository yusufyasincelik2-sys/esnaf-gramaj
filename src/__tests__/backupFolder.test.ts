import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureDefaults } from '../db';
import { backupToFolder, chooseBackupFolder, saveBackup, selectOldBackups, type BackupFolder } from '../utils/backupFolder';
import { createChunkedBackupBlob } from '../utils/backup';
import { parseAndMigrateBackupStrict } from '../utils/backupValidator';
import { downloadBlob } from '../utils/download';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../utils/deviceStore', () => ({
  getDeviceValue: async (k: string) => store.get(k),
  setDeviceValue: async (k: string, v: unknown) => void store.set(k, v),
  deleteDeviceValue: async (k: string) => void store.delete(k),
}));
vi.mock('../utils/download', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/download')>()),
  downloadBlob: vi.fn(),
}));

function fakeFolder(opts: { permission?: PermissionState; afterAsk?: PermissionState; damage?: boolean; files?: string[] } = {}) {
  const files = new Map<string, string>((opts.files ?? []).map(n => [n, '']));
  const requestPermission = vi.fn(async () => opts.afterAsk ?? 'granted');
  const folder = {
    queryPermission: async () => opts.permission ?? 'granted',
    requestPermission,
    getFileHandle: async (name: string, o?: { create?: boolean }) => {
      if (!files.has(name) && !o?.create) throw new DOMException('', 'NotFoundError');
      return {
        createWritable: async () => ({
          write: async (b: Blob) => {
            const text = await new Response(b).text();
            files.set(name, opts.damage ? text.slice(0, 50) : text);
          },
          close: async () => undefined,
        }),
        getFile: async () => ({ text: async () => files.get(name)! }),
      };
    },
    removeEntry: async (name: string) => void files.delete(name),
    values: async function* () {
      for (const name of files.keys()) yield { kind: 'file', name };
    },
  };
  return { folder: folder as unknown as BackupFolder, files, requestPermission };
}

const lastBackupAt = async () => (await db.settings.get('main'))?.lastBackupAt;

beforeEach(async () => {
  store.clear();
  vi.clearAllMocks();
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
});

describe('backup folder', () => {
  it('writes a restorable backup and leaves other files alone', async () => {
    const { folder, files } = fakeFolder({ files: ['fatura.pdf'] });
    store.set('backupFolder', folder);
    const result = await backupToFolder({ mayAsk: false });
    expect(result.status).toBe('saved');
    const name = [...files.keys()].find(n => n.startsWith('esnaf-yedek-'))!;
    expect(parseAndMigrateBackupStrict(files.get(name)!).data.categories.length).toBeGreaterThan(0);
    expect(files.has('fatura.pdf')).toBe(true);
    expect(await lastBackupAt()).toBeGreaterThan(0);
  });

  it('does not count a damaged file as a backup', async () => {
    const { folder, files } = fakeFolder({ damage: true });
    store.set('backupFolder', folder);
    await expect(backupToFolder({ mayAsk: false })).rejects.toThrow();
    expect(files.size).toBe(0);
    expect(await lastBackupAt()).toBeUndefined();
  });

  it('is one snapshot even when records are written meanwhile', async () => {
    const customer = { id: 'c1', name: 'Ayşe', isActive: true, createdAt: 1, updatedAt: 1 };
    const blob = createChunkedBackupBlob();
    const write = db.transaction('rw', [db.customers, db.creditPayments], async () => {
      await db.customers.add(customer);
      await db.creditPayments.add({ id: 'k1', customerId: 'c1', amountKurus: 100, method: 'cash', businessDay: '2026-12-31', createdAt: 1 });
    });
    const { data } = parseAndMigrateBackupStrict(await (await blob).text());
    await write;
    expect(data.customers.length).toBe(data.creditPayments.length);
  });

  it('fills in the collection day of credit sales from very old backups', () => {
    const sale = {
      id: 's1', saleNo: '20260105-0001', createdAt: 1, businessDay: '2026-01-05', items: [], subtotalKurus: 100, discountKurus: 0,
      roundingKurus: 0, totalKurus: 100, paymentMethod: 'credit', status: 'completed',
      creditSettledAt: new Date(2026, 0, 10, 2, 0).getTime(),
    };
    const text = JSON.stringify({
      schemaVersion: 4, app: 'esnaf-gramaj', exportedAt: 1,
      data: { categories: [], products: [], settings: [{ id: 'main', dayStartHour: 4 }], sales: [sale] },
    });
    expect(parseAndMigrateBackupStrict(text).data.sales[0]).toMatchObject({
      creditSettledBusinessDay: '2026-01-09',
      creditSettledMethod: 'cash',
    });
  });

  it('asks for permission only when allowed to', async () => {
    const { folder, requestPermission } = fakeFolder({ permission: 'prompt' });
    store.set('backupFolder', folder);
    expect(await backupToFolder({ mayAsk: false })).toEqual({ status: 'needs-permission' });
    expect(requestPermission).not.toHaveBeenCalled();
    expect((await backupToFolder({ mayAsk: true })).status).toBe('saved');
  });

  it('downloads the backup when the folder cannot be used', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    store.set('backupFolder', fakeFolder({ permission: 'prompt', afterAsk: 'denied' }).folder);
    expect(await saveBackup()).toContain('dosya indirildi');
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("refuses the app's own folder", async () => {
    vi.stubGlobal('showDirectoryPicker', async () => fakeFolder({ files: ['Baslat.bat'] }).folder);
    await expect(chooseBackupFolder()).rejects.toThrow('kendi klasörü');
    expect(store.has('backupFolder')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('thins out only its own old files, keeping the last one of each month', () => {
    const name = (month: string, day: number, id = 'ab12') =>
      `esnaf-yedek-2026-${month}-${String(day).padStart(2, '0')}-190000-${id}.json`;
    const days = (month: string, n: number) => Array.from({ length: n }, (_, i) => name(month, i + 1));
    const others = [name('01', 1, 'zz99'), 'esnaf-yedek-2026-01-01.json', 'esnaf-oto-yedek-2026-01-01.json'];
    expect(selectOldBackups([...days('10', 3), ...days('11', 2), ...days('12', 29), ...others], 'ab12').sort()).toEqual([
      name('10', 1),
      name('10', 2),
      name('11', 1),
    ]);
  });
});
