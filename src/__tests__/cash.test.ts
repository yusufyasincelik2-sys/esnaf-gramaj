import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureDefaults, type Sale } from '../db';
import {
  addCashMovement,
  cancelCashMovement,
  closeDay,
  closingDifference,
  getCashDay,
  reopenDay,
} from '../services/cashService';
import { cancelCreditPayment } from '../services/creditService';
import { cancelSale } from '../services/saleService';
import { createChunkedBackupBlob, restoreBackupWithSafety } from '../utils/backup';
import { parseAndMigrateBackupStrict } from '../utils/backupValidator';
import { getBusinessDay, shiftDay } from '../utils/date';

vi.mock('../utils/download', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/download')>()),
  downloadBlob: vi.fn(),
}));

const today = () => getBusinessDay(Date.now(), 0);
const yesterday = () => shiftDay(today(), -1);

function sale(id: string, businessDay: string, totalKurus: number, extra: Partial<Sale> = {}): Sale {
  return {
    id,
    saleNo: `no-${id}`,
    createdAt: Date.now(),
    businessDay,
    items: [],
    subtotalKurus: totalKurus,
    discountKurus: 0,
    roundingKurus: 0,
    totalKurus,
    paymentMethod: 'cash',
    status: 'completed',
    ...extra,
  };
}

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
});

describe('cash drawer', () => {
  it('counts only cash, minus expenses and cancelled movements', async () => {
    const day = today();
    await db.sales.bulkAdd([
      sale('a', day, 100_000),
      sale('b', day, 50_000, { paymentMethod: 'card' }),
      sale('c', day, 30_000, {
        paymentMethod: 'split',
        splitPayments: [
          { method: 'cash', amountKurus: 10_000 },
          { method: 'credit', amountKurus: 20_000 },
        ],
      }),
    ]);
    await db.creditPayments.add({ id: 'p', customerId: 'x', amountKurus: 5_000, method: 'cash', businessDay: day, createdAt: 1 });
    await addCashMovement({ type: 'expense', amountKurus: 20_000, note: 'Toptancı', businessDay: day });
    await addCashMovement({ type: 'withdrawal', amountKurus: 7_000, businessDay: day });
    await addCashMovement({ type: 'deposit', amountKurus: 3_000, businessDay: day });
    const wrong = await addCashMovement({ type: 'expense', amountKurus: 99_000, note: 'Yanlış', businessDay: day });
    await cancelCashMovement(wrong.id);

    const cash = await getCashDay(day);
    expect(cash.totals).toMatchObject({ cashSalesKurus: 110_000, cashCollectedKurus: 5_000, expensesKurus: 20_000 });
    expect(cash.netCashKurus).toBe(91_000);
    await expect(addCashMovement({ type: 'expense', amountKurus: 1_000, businessDay: day })).rejects.toThrow('ne için');
  });

  it('closes a day, locks it, and carries the remaining cash to the next opening', async () => {
    await db.sales.add(sale('a', yesterday(), 100_000));
    const closing = await closeDay({ businessDay: yesterday(), openingKurus: 20_000, countedKurus: 119_000, takenKurus: 90_000 });
    expect(closing.expectedKurus).toBe(120_000);
    expect(closingDifference(closing)).toBe(-1_000);
    expect((await getCashDay(today())).suggestedOpeningKurus).toBe(29_000);

    const add = () => addCashMovement({ type: 'expense', amountKurus: 100, note: 'x', businessDay: yesterday() });
    await expect(add()).rejects.toThrow('kapatılmış');
    await expect(
      closeDay({ businessDay: yesterday(), openingKurus: 0, countedKurus: 0, takenKurus: 0 }),
    ).rejects.toThrow('kapatılmış');
    await reopenDay(yesterday());
    await add();
  });

  it('rejects taking more than counted and closing a future day', async () => {
    const base = { openingKurus: 0, countedKurus: 100, takenKurus: 0 };
    await expect(closeDay({ ...base, businessDay: today(), takenKurus: 101 })).rejects.toThrow('fazlası alınamaz');
    await expect(closeDay({ ...base, businessDay: shiftDay(today(), 1) })).rejects.toThrow('İleri tarihli');
  });

  it('does not guess the opening cash when a day in between was left open', async () => {
    const twoDaysAgo = shiftDay(today(), -2);
    await closeDay({ businessDay: twoDaysAgo, openingKurus: 0, countedKurus: 10_000, takenKurus: 0 });
    await db.sales.add(sale('a', yesterday(), 5_000));
    const cash = await getCashDay(today());
    expect(cash.unclosedDays).toEqual([yesterday()]);
    expect(cash.suggestedOpeningKurus).toBeUndefined();
  });
});

describe('cancelling after a day was closed', () => {
  it("takes the cash part from today's drawer and leaves the closing as it was", async () => {
    await db.sales.add(
      sale('a', yesterday(), 30_000, {
        paymentMethod: 'split',
        splitPayments: [
          { method: 'cash', amountKurus: 10_000 },
          { method: 'card', amountKurus: 20_000 },
        ],
      }),
    );
    const before = await closeDay({ businessDay: yesterday(), openingKurus: 0, countedKurus: 10_000, takenKurus: 0 });
    expect((await cancelSale('a')).refundKurus).toBe(10_000);

    const cash = await getCashDay(today());
    expect(cash.totals.refundsKurus).toBe(10_000);
    expect(cash.suggestedOpeningKurus! + cash.netCashKurus).toBe(0);
    expect(await db.dayClosings.get(yesterday())).toEqual(before);
    await expect(reopenDay(yesterday())).rejects.toThrow('yeniden açılamaz');
  });

  it('refunds a cash payment but not a card payment', async () => {
    const payment = { customerId: 'x', amountKurus: 4_000, businessDay: yesterday(), createdAt: 1 };
    await db.creditPayments.bulkAdd([
      { ...payment, id: 'cash', method: 'cash' },
      { ...payment, id: 'card', method: 'card' },
    ]);
    await closeDay({ businessDay: yesterday(), openingKurus: 0, countedKurus: 4_000, takenKurus: 0 });
    expect(await cancelCreditPayment('cash')).toBe(4_000);
    expect(await cancelCreditPayment('card')).toBe(0);
  });

  it('adds no refund when the day is still open or is today', async () => {
    await db.sales.bulkAdd([sale('a', yesterday(), 1_000), sale('b', today(), 2_000)]);
    expect((await cancelSale('a')).refundKurus).toBe(0);
    await closeDay({ businessDay: today(), openingKurus: 0, countedKurus: 2_000, takenKurus: 0 });
    expect((await cancelSale('b')).refundKurus).toBe(0);
    expect((await getCashDay(today())).netCashKurus).toBe(0);
  });
});

describe('cash backup', () => {
  it('restores movements and closings, and rejects a damaged one', async () => {
    await addCashMovement({ type: 'expense', amountKurus: 500, note: 'Çay', businessDay: today() });
    await closeDay({ businessDay: today(), openingKurus: 1_000, countedKurus: 500, takenKurus: 0, note: 'Tamam' });
    const saved = [await db.cashMovements.toArray(), await db.dayClosings.toArray()];
    const text = await (await createChunkedBackupBlob()).text();
    await Promise.all([db.cashMovements.clear(), db.dayClosings.clear()]);
    await restoreBackupWithSafety(parseAndMigrateBackupStrict(text));
    expect([await db.cashMovements.toArray(), await db.dayClosings.toArray()]).toEqual(saved);
    expect(() => parseAndMigrateBackupStrict(text.replace('"countedKurus":500', '"countedKurus":null'))).toThrow();
  });
});
