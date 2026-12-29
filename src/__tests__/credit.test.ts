import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureDefaults, EsnafDB, type Sale } from '../db';
import { summarizeSales } from '../domain/summarizeSales';
import { addCartItem } from '../services/cartService';
import {
  addCreditPayment,
  assignOpenCredits,
  cancelCreditPayment,
  createCustomer,
  deleteCustomer,
  getAllBalances,
  getCustomerBalance,
  moveCreditSale,
  setCustomerActive,
} from '../services/creditService';
import { cancelSale, completeSale } from '../services/saleService';
import { exportSalesArchive } from '../utils/archive';
import { createChunkedBackupBlob, restoreBackupWithSafety } from '../utils/backup';
import { parseAndMigrateBackupStrict } from '../utils/backupValidator';
import { getBusinessDay, shiftDay } from '../utils/date';

vi.mock('../utils/download', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/download')>()),
  downloadBlob: vi.fn(),
}));

const today = () => getBusinessDay(Date.now(), 0);

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
});

async function sellOnCredit(customerId: string | undefined, totalKurus: number, splitCashKurus?: number) {
  await addCartItem({
    id: `ci-${Math.random()}`,
    productId: 'p-1',
    productNameSnapshot: 'Kaşar',
    categoryNameSnapshot: 'Peynir',
    priceUnitSnapshot: 'piece',
    unitPrice10kSnapshot: totalKurus * 100,
    quantityGramTenths: 0,
    quantityPieces: 1,
    lineTotalKurus: totalKurus,
  });
  return completeSale({
    paymentMethod: splitCashKurus ? 'split' : 'credit',
    discountType: 'none',
    discountInput: '',
    customerId,
    ...(splitCashKurus ? { splitCashKurus, splitSecondLeg: 'credit' as const } : {}),
  });
}

function legacyCredit(id: string, overrides: Partial<Sale> = {}): Sale {
  return {
    id,
    saleNo: `20200101-${id}`,
    createdAt: Date.now(),
    businessDay: today(),
    items: [],
    subtotalKurus: 10_000,
    discountKurus: 0,
    roundingKurus: 0,
    totalKurus: 10_000,
    paymentMethod: 'credit',
    creditNote: 'Ahmet',
    status: 'completed',
    ...overrides,
  };
}

describe('Customer credit ledger', () => {
  it('requires a customer for credit and keeps the cart when it is missing', async () => {
    await expect(sellOnCredit(undefined, 5000)).rejects.toThrow('müşteri seçin');
    expect((await db.cart.get('active'))?.items).toHaveLength(1);
    expect(await db.sales.count()).toBe(0);
  });

  it('tracks partial payments, rejects overpayment and restores debt on cancel', async () => {
    const c = await createCustomer({ name: 'Ahmet Bey' });
    await sellOnCredit(c.id, 50_000);
    await sellOnCredit(c.id, 30_000, 10_000); // only the credit leg becomes debt
    expect(await getCustomerBalance(c.id)).toBe(70_000);

    const p = await addCreditPayment({ customerId: c.id, amountKurus: 20_000, method: 'cash' });
    expect(await getCustomerBalance(c.id)).toBe(50_000);
    await expect(addCreditPayment({ customerId: c.id, amountKurus: 50_001, method: 'cash' })).rejects.toThrow('500,00 TL');
    await expect(addCreditPayment({ customerId: c.id, amountKurus: 0, method: 'cash' })).rejects.toThrow('Geçerli');

    await cancelCreditPayment(p.id);
    await expect(cancelCreditPayment(p.id)).rejects.toThrow('zaten iptal');
    expect(await db.creditPayments.count()).toBe(1);
    expect((await getAllBalances()).get(c.id)).toBe(70_000);
  });

  it('shows the customer in credit when a paid sale is cancelled', async () => {
    const c = await createCustomer({ name: 'Ayşe' });
    const sale = await sellOnCredit(c.id, 10_000);
    await addCreditPayment({ customerId: c.id, amountKurus: 10_000, method: 'cash' });
    await cancelSale(sale.id);
    expect(await getCustomerBalance(c.id)).toBe(-10_000);
    await expect(setCustomerActive(c.id, false)).rejects.toThrow('Bakiyesi');
  });

  it('adds payments to the register of their own day without raising revenue', async () => {
    const c = await createCustomer({ name: 'Veli' });
    const sale = await sellOnCredit(c.id, 10_000);
    const paid = await addCreditPayment({ customerId: c.id, amountKurus: 4000, method: 'cash' });
    const nextDay = shiftDay(today(), 1);
    const payments = [
      { ...paid, businessDay: nextDay },
      { ...paid, id: 'x', businessDay: nextDay, cancelledAt: 1 },
    ];

    const day1 = summarizeSales([sale], { from: today(), to: today() }, 0, payments);
    expect(day1).toMatchObject({ completedTotal: 10_000, creditGivenTotal: 10_000, cashTotal: 0 });
    const day2 = summarizeSales([], { from: nextDay, to: nextDay }, 0, payments);
    expect(day2).toMatchObject({ completedTotal: 0, cashTotal: 4000, creditSettledCash: 4000 });
  });

  it('blocks duplicate names and deleting customers with history', async () => {
    const c = await createCustomer({ name: 'İsmail  Usta' });
    expect(c.name).toBe('İsmail Usta');
    await expect(createCustomer({ name: 'ismail usta' })).rejects.toThrow('zaten kayıtlı');
    await sellOnCredit(c.id, 1000);
    await expect(deleteCustomer(c.id)).rejects.toThrow('silinemez');
    const unused = await createCustomer({ name: 'Boş' });
    await deleteCustomer(unused.id);
    expect(await db.customers.count()).toBe(1);
  });

  it('moves a sale to the right customer unless its debt is already collected', async () => {
    const wrong = await createCustomer({ name: 'Yanlış' });
    const right = await createCustomer({ name: 'Doğru' });
    const sale = await sellOnCredit(wrong.id, 10_000);
    const p = await addCreditPayment({ customerId: wrong.id, amountKurus: 1000, method: 'cash' });
    await expect(moveCreditSale(sale.id, right.id)).rejects.toThrow('tahsil edilmiş');
    await cancelCreditPayment(p.id);
    await moveCreditSale(sale.id, right.id);
    expect(await getCustomerBalance(wrong.id)).toBe(0);
    expect(await getCustomerBalance(right.id)).toBe(10_000);
  });

  it('assigns older open credits all or nothing', async () => {
    const c = await createCustomer({ name: 'Ahmet' });
    await db.sales.bulkAdd([legacyCredit('a'), legacyCredit('b'), legacyCredit('paid', { creditSettledAt: 1 })]);
    await expect(assignOpenCredits(['a', 'paid'], c.id)).rejects.toThrow('açık veresiye değil');
    expect(await getCustomerBalance(c.id)).toBe(0);
    await assignOpenCredits(['a', 'b'], c.id);
    expect(await getCustomerBalance(c.id)).toBe(20_000);
    expect(await db.sales.get('a')).toMatchObject({ customerName: 'Ahmet', creditNote: 'Ahmet' });
  });

  it('never archives customer credit sales', async () => {
    const c = await createCustomer({ name: 'Eski' });
    const old = { businessDay: '2020-01-01', customerId: c.id };
    await db.sales.bulkAdd([legacyCredit('open', old), legacyCredit('settled', { ...old, creditSettledAt: 1 })]);
    expect((await exportSalesArchive(365)).salesCount).toBe(0);
  });

  it('round-trips customers and payments through a backup and accepts v5 files', async () => {
    const c = await createCustomer({ name: 'Yedek Müşteri', phone: '0555 000 00 00' });
    await sellOnCredit(c.id, 10_000);
    await addCreditPayment({ customerId: c.id, amountKurus: 2500, method: 'transfer', note: 'elden' });
    const before = [await db.customers.toArray(), await db.creditPayments.toArray(), await db.sales.toArray()];
    const text = await (await createChunkedBackupBlob()).text();

    await Promise.all(db.tables.map(t => t.clear()));
    await restoreBackupWithSafety(parseAndMigrateBackupStrict(text));
    expect([await db.customers.toArray(), await db.creditPayments.toArray(), await db.sales.toArray()]).toEqual(before);
    expect(await getCustomerBalance(c.id)).toBe(7500);

    const orphaned = JSON.parse(text);
    orphaned.data.customers = [];
    expect(() => parseAndMigrateBackupStrict(JSON.stringify(orphaned))).toThrow('müşterisi bulunmayan');

    const v5 = JSON.parse(text);
    v5.schemaVersion = 5;
    delete v5.data.customers;
    delete v5.data.creditPayments;
    v5.data.sales = [legacyCredit('v5')];
    expect(parseAndMigrateBackupStrict(JSON.stringify(v5)).data).toMatchObject({ customers: [], creditPayments: [] });
  });

  it('upgrades an existing v5 database without losing sales', async () => {
    db.close();
    await Dexie.delete('esnaf-gramaj-db');
    const v5 = new Dexie('esnaf-gramaj-db');
    v5.version(5).stores({
      categories: 'id, name, sortOrder, isSystem',
      products: 'id, categoryId, name, isFavorite, isActive, sortOrder, updatedAt',
      cart: 'id',
      settings: 'id',
      sales: 'id, &saleNo, createdAt, businessDay, paymentMethod, status, creditSettledBusinessDay',
      stockMovements: 'id, productId, type, createdAt, saleId, [productId+createdAt], [type+createdAt]',
      counters: 'id',
    });
    await v5.table('sales').add(legacyCredit('kept'));
    v5.close();

    const upgraded = new EsnafDB();
    expect(await upgraded.sales.get('kept')).toEqual(legacyCredit('kept', { createdAt: expect.any(Number) as unknown as number }));
    expect(await upgraded.customers.count()).toBe(0);
    upgraded.close();
    await db.open();
  });
});
