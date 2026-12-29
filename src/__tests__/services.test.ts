import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureDefaults } from '../db';
import { summarizeSales } from '../domain/summarizeSales';
import {
  addCartItem,
  parkActiveCart,
  recallParkedCart,
  undoAddCartItem,
  updateCartDiscount,
} from '../services/cartService';
import { deleteCategory, moveCategory, saveCategory } from '../services/categoryService';
import {
  applySectorTemplate,
  bulkUpdateProductPrices,
  moveProductOrder,
  saveProduct,
} from '../services/productService';
import { createCustomer } from '../services/creditService';
import { cancelSale, completeSale, settleCreditSale } from '../services/saleService';
import { applyStockMovement } from '../services/stockService';
import { exportSalesArchive, pruneArchivedSales, restoreSalesArchive } from '../utils/archive';
import { restoreBackupWithSafety } from '../utils/backup';
import { parseAndMigrateBackupStrict } from '../utils/backupValidator';
import { getBusinessDay, shiftDay } from '../utils/date';
import { downloadBlob } from '../utils/download';

vi.mock('../utils/download', async importOriginal => {
  const actual = await importOriginal<typeof import('../utils/download')>();
  return {
    ...actual,
    downloadBlob: vi.fn(),
  };
});

async function resetDb() {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
}

describe('IndexedDB Services (BUG-03, BUG-04, BUG-08, BUG-09)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('isolates discount per DraftCart across park & recall (BUG-04)', async () => {
    await addCartItem({
      id: 'i1',
      productId: 'p1',
      productNameSnapshot: 'Kaşar',
      categoryNameSnapshot: 'Peynir',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 4000000,
      quantityGramTenths: 5000,
      quantityPieces: 0,
      lineTotalKurus: 20000,
    });
    await updateCartDiscount('tl', '25');
    await parkActiveCart('Müşteri A');

    const activeAfterPark = await db.cart.get('active');
    expect(activeAfterPark?.items).toHaveLength(0);
    expect(activeAfterPark?.discountType).toBe('none');
    expect(activeAfterPark?.discountInput).toBe('');

    const parked = (await db.cart.toArray()).find(c => c.id.startsWith('park-'));
    expect(parked).toBeDefined();
    expect(parked?.discountType).toBe('tl');
    expect(parked?.discountInput).toBe('25');

    await recallParkedCart(parked!.id);
    const recalled = await db.cart.get('active');
    expect(recalled?.discountType).toBe('tl');
    expect(recalled?.discountInput).toBe('25');
  });

  it('prevents ghost stock & double refund on cancelSale (BUG-03)', async () => {
    await db.products.put({
      id: 'p-elma',
      categoryId: 'cat-diger',
      name: 'Elma',
      unitPrice10k: 800000,
      priceUnit: 'kg',
      isFavorite: false,
      isActive: true,
      sortOrder: 1,
      trackStock: true,
      stockQty: 10000, // 1000 g
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await addCartItem({
      id: 'i1',
      productId: 'p-elma',
      productNameSnapshot: 'Elma',
      categoryNameSnapshot: 'Diğer',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 800000,
      quantityGramTenths: 5000, // 500 g
      quantityPieces: 0,
      lineTotalKurus: 4000,
    });

    // Complete sale with stockEnabled = false (no stock deducted!)
    const settingsOff = await db.settings.get('main');
    const sale = await completeSale({
      paymentMethod: 'cash',
      discountType: 'none',
      discountInput: '',
      settings: { ...settingsOff!, stockEnabled: false },
    });

    // Now enable stock and cancel the sale -> must NOT add ghost +500g
    await cancelSale(sale.id);
    const elmaAfter = await db.products.get('p-elma');
    expect(elmaAfter?.stockQty).toBe(10000);

    // Second cancel must throw
    await expect(cancelSale(sale.id)).rejects.toThrow();
  });

  it('deducts stock and restores exactly once when stockEnabled = true', async () => {
    await db.products.put({
      id: 'p-kasar',
      categoryId: 'cat-diger',
      name: 'Kaşar',
      unitPrice10k: 3500000,
      priceUnit: 'kg',
      isFavorite: false,
      isActive: true,
      sortOrder: 2,
      trackStock: true,
      stockQty: 20000, // 2000 g
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await addCartItem({
      id: 'i1',
      productId: 'p-kasar',
      productNameSnapshot: 'Kaşar',
      categoryNameSnapshot: 'Diğer',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 3500000,
      quantityGramTenths: 5000, // 500 g
      quantityPieces: 0,
      lineTotalKurus: 17500,
    });

    const settingsOn = { ...(await db.settings.get('main'))!, stockEnabled: true };
    const sale = await completeSale({
      paymentMethod: 'card',
      discountType: 'none',
      discountInput: '',
      settings: settingsOn,
    });
    expect(sale.roundingKurus).toBe(0);
    expect((await db.products.get('p-kasar'))?.stockQty).toBe(15000);

    await cancelSale(sale.id);
    expect((await db.products.get('p-kasar'))?.stockQty).toBe(20000);
  });

  it('rejects empty adjustment in stockService (prevents silent zeroing)', async () => {
    await db.products.put({
      id: 'p-adet',
      categoryId: 'cat-diger',
      name: 'Ekmek',
      unitPrice10k: 100000,
      priceUnit: 'piece',
      isFavorite: false,
      isActive: true,
      sortOrder: 3,
      trackStock: true,
      stockQty: 15,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await expect(
      applyStockMovement({ productId: 'p-adet', moveType: 'adjustment', rawQty: '' }),
    ).rejects.toThrow();
    expect((await db.products.get('p-adet'))?.stockQty).toBe(15);
  });

  it('supports 2-leg split payment (cash rounding only on cash leg) and credit settlement', async () => {
    await addCartItem({
      id: 'i1',
      productId: 'p-mix',
      productNameSnapshot: 'Karışık',
      categoryNameSnapshot: 'Kuruyemiş',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 4000000,
      quantityGramTenths: 5000,
      quantityPieces: 0,
      lineTotalKurus: 20023, // 200,23 TL
    });

    const settings = { ...(await db.settings.get('main'))!, cashRounding: '0.50' as const };
    // Split: 100,23 TL cash (rounds to 100,00 TL, -23 kuruş), 100,00 TL card (no rounding)
    const splitSale = await completeSale({
      paymentMethod: 'cash',
      discountType: 'none',
      discountInput: '',
      settings,
      splitCashKurus: 10023,
    });
    expect(splitSale.roundingKurus).toBe(-23);
    expect(splitSale.totalKurus).toBe(20000);
    expect(splitSale.splitPayments).toEqual([
      { method: 'cash', amountKurus: 10000 },
      { method: 'card', amountKurus: 10000 },
    ]);

    await addCartItem({
      id: 'i2',
      productId: 'p-mix',
      productNameSnapshot: 'Kaşar',
      categoryNameSnapshot: 'Peynir',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 3000000,
      quantityGramTenths: 5000,
      quantityPieces: 0,
      lineTotalKurus: 15000,
    });

    const creditSale = await completeSale({
      paymentMethod: 'credit',
      discountType: 'none',
      discountInput: '',
      settings,
      customerId: (await createCustomer({ name: 'Ahmet Bey' })).id,
    });
    expect(creditSale.paymentMethod).toBe('credit');
    expect(creditSale.customerName).toBe('Ahmet Bey');
    expect(creditSale.creditSettledAt).toBeUndefined();

    // Only credit without a customer (older records) is settled per sale
    await expect(settleCreditSale(creditSale.id)).rejects.toThrow('müşteri hesabında');
    await db.sales.update(creditSale.id, { customerId: undefined });
    await settleCreditSale(creditSale.id);
    const settled = await db.sales.get(creditSale.id);
    expect(settled?.creditSettledAt).toBeTypeOf('number');
  });

  it('supports Nakit+Veresiye split, settleCreditSale method/businessDay, and summarizeSales', async () => {
    await addCartItem({
      id: 'i-split-credit',
      productId: 'p1',
      productNameSnapshot: 'Antep Fıstığı',
      categoryNameSnapshot: 'Kuruyemiş',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 6000000,
      quantityGramTenths: 5000,
      quantityPieces: 0,
      lineTotalKurus: 30000,
      lineCostKurus: 20000,
    });

    const settings = { ...(await db.settings.get('main'))!, creditEnabled: true };
    const splitCredit = await completeSale({
      paymentMethod: 'split',
      discountType: 'none',
      discountInput: '',
      settings,
      splitCashKurus: 10000,
      splitSecondLeg: 'credit',
      customerId: (await createCustomer({ name: 'Mehmet Usta' })).id,
    });

    expect(splitCredit.paymentMethod).toBe('split');
    expect(splitCredit.splitPayments).toEqual([
      { method: 'cash', amountKurus: 10000 },
      { method: 'credit', amountKurus: 20000 },
    ]);

    const today = splitCredit.businessDay;
    const beforeSettle = summarizeSales([splitCredit], { from: today, to: today }, 10);
    expect(beforeSettle.cashTotal).toBe(10000);
    expect(beforeSettle.creditGivenTotal).toBe(20000);
    expect(beforeSettle.knownProfitTotal).toBe(10000);
    expect(beforeSettle.estimatedVatKurus).toBeGreaterThan(0);

    await db.sales.update(splitCredit.id, { customerId: undefined });
    await settleCreditSale(splitCredit.id, 'card', settings.dayStartHour);
    const afterSettleRow = await db.sales.get(splitCredit.id);
    expect(afterSettleRow?.creditSettledMethod).toBe('card');
    expect(afterSettleRow?.creditSettledBusinessDay).toBe(getBusinessDay(Date.now(), settings.dayStartHour));

    const afterSettle = summarizeSales([afterSettleRow!], { from: today, to: today }, 0);
    expect(afterSettle.creditGivenTotal).toBe(20000);
    expect(afterSettle.creditSettledTotal).toBe(20000);
    expect(afterSettle.creditSettledCard).toBe(20000);
  });

  it('supports undoAddCartItem for both new and merged items', async () => {
    const res1 = await addCartItem({
      id: 'u1',
      productId: 'p-elma',
      productNameSnapshot: 'Elma',
      categoryNameSnapshot: 'Meyve',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 800000,
      quantityGramTenths: 5000,
      quantityPieces: 0,
      lineTotalKurus: 4000,
    });
    expect((await db.cart.get('active'))?.items).toHaveLength(1);

    const res2 = await addCartItem({
      id: 'u2',
      productId: 'p-elma',
      productNameSnapshot: 'Elma',
      categoryNameSnapshot: 'Meyve',
      priceUnitSnapshot: 'kg',
      unitPrice10kSnapshot: 800000,
      quantityGramTenths: 2500,
      quantityPieces: 0,
      lineTotalKurus: 2000,
    });
    expect((await db.cart.get('active'))?.items[0]?.quantityGramTenths).toBe(7500);

    await undoAddCartItem(res2);
    expect((await db.cart.get('active'))?.items[0]?.quantityGramTenths).toBe(5000);

    await undoAddCartItem(res1);
    expect((await db.cart.get('active'))?.items).toHaveLength(0);
  });

  it('handles productService (kg->piece stock reset, order, bulk prices, template) and categoryService', async () => {
    await saveCategory({ editingId: null, name: 'Baharat', color: '#8a5a18' });
    const cats = await db.categories.toArray();
    const nutsCat = cats.find(c => c.name === 'Baharat')!;
    expect(nutsCat).toBeDefined();

    await saveProduct({
      editingId: null,
      name: 'Fındık',
      categoryId: nutsCat.id,
      unitPrice10k: 5000000,
      priceUnit: 'kg',
      isFavorite: true,
      isActive: true,
      trackStock: true,
      stockQty: 10000,
    });
    await saveProduct({
      editingId: null,
      name: 'Badem',
      categoryId: nutsCat.id,
      unitPrice10k: 6000000,
      priceUnit: 'kg',
      isFavorite: false,
      isActive: true,
      trackStock: false,
    });

    const prods = await db.products.toArray();
    const findik = prods.find(p => p.name === 'Fındık')!;
    const badem = prods.find(p => p.name === 'Badem')!;
    expect(findik.sortOrder).toBeLessThan(badem.sortOrder!);

    await moveProductOrder(badem.id, -1);
    expect((await db.products.get(badem.id))?.sortOrder).toBe(1);

    // kg -> piece without explicit stockQty resets stock to 0
    await saveProduct({
      editingId: findik.id,
      name: 'Fındık',
      categoryId: nutsCat.id,
      unitPrice10k: 5000000,
      priceUnit: 'piece',
      isFavorite: true,
      isActive: true,
      trackStock: true,
    });
    expect((await db.products.get(findik.id))?.stockQty).toBe(0);

    const updatedCount = await bulkUpdateProductPrices([{ id: badem.id, unitPrice10k: 6500000 }]);
    expect(updatedCount).toBe(1);
    expect((await db.products.get(badem.id))?.unitPrice10k).toBe(6500000);

    await moveCategory(nutsCat.id, 1);
    await deleteCategory(nutsCat);
    const afterDelete = await db.products.get(badem.id);
    expect(afterDelete?.categoryId).toBe('cat-diger');

    const tpl = await applySectorTemplate('manav');
    expect(tpl.addedProducts).toBeGreaterThan(0);
  });

  it('archives old sales only after the saved file is verified, and restores them', async () => {
    const today = getBusinessDay(Date.now(), 0);
    const oldDay = shiftDay(today, -400);
    const recentDay = shiftDay(today, -10);
    const oldTs = Date.now() - 400 * 86_400_000;
    const recentTs = Date.now() - 10 * 86_400_000;

    await db.sales.bulkPut([
      {
        id: 's-old-cash',
        saleNo: `${oldDay.replace(/-/g, '')}-0001`,
        createdAt: oldTs,
        businessDay: oldDay,
        items: [],
        subtotalKurus: 1000,
        discountType: 'none',
        discountValue: 0,
        discountKurus: 0,
        roundingKurus: 0,
        totalKurus: 1000,
        paymentMethod: 'cash',
        status: 'completed',
      },
      {
        id: 's-old-open-credit',
        saleNo: `${oldDay.replace(/-/g, '')}-0002`,
        createdAt: oldTs,
        businessDay: oldDay,
        items: [],
        subtotalKurus: 2000,
        discountType: 'none',
        discountValue: 0,
        discountKurus: 0,
        roundingKurus: 0,
        totalKurus: 2000,
        paymentMethod: 'credit',
        status: 'completed',
      },
      {
        id: 's-recent',
        saleNo: `${recentDay.replace(/-/g, '')}-0001`,
        createdAt: recentTs,
        businessDay: recentDay,
        items: [],
        subtotalKurus: 3000,
        discountType: 'none',
        discountValue: 0,
        discountKurus: 0,
        roundingKurus: 0,
        totalKurus: 3000,
        paymentMethod: 'cash',
        status: 'completed',
      },
    ]);

    await db.stockMovements.bulkPut(
      ['s-old-cash', 's-old-open-credit'].map(saleId => ({
        id: `sm-${saleId}`,
        productId: 'p-1',
        productNameSnapshot: 'Elma',
        type: 'sale' as const,
        quantityDelta: -100,
        unit: 'g' as const,
        saleId,
        createdAt: oldTs,
      })),
    );

    const res = await exportSalesArchive(365);
    expect(res.salesCount).toBe(1);
    // Downloading alone must never delete anything
    expect(await db.sales.count()).toBe(3);

    const archiveText = await vi.mocked(downloadBlob).mock.lastCall![0].text();
    await expect(pruneArchivedSales('{"app":"esnaf-gramaj"}')).rejects.toThrow('arşivi değil');
    await expect(pruneArchivedSales(archiveText.slice(0, -20))).rejects.toThrow();
    const missingRow = JSON.stringify({ ...JSON.parse(archiveText), sales: [] });
    await expect(pruneArchivedSales(missingRow)).rejects.toThrow('kayıt sayısı');
    expect(await db.sales.count()).toBe(3);

    // A sale changed after the export is not covered by the file, so it stays
    await db.sales.update('s-old-cash', { status: 'cancelled' });
    expect(await pruneArchivedSales(archiveText)).toEqual({ removedSales: 0, keptSales: 1 });
    await db.sales.update('s-old-cash', { status: 'completed' });

    expect(await pruneArchivedSales(archiveText)).toEqual({ removedSales: 1, keptSales: 0 });
    expect(await db.sales.get('s-old-cash')).toBeUndefined();
    expect(await db.sales.get('s-old-open-credit')).toBeDefined();
    expect(await db.sales.get('s-recent')).toBeDefined();
    expect(await db.stockMovements.toCollection().primaryKeys()).toEqual(['sm-s-old-open-credit']);

    expect(await restoreSalesArchive(archiveText)).toEqual({ restoredSales: 1, skippedSales: 0 });
    expect(await db.sales.get('s-old-cash')).toMatchObject({ totalKurus: 1000, businessDay: oldDay });
    expect(await db.stockMovements.count()).toBe(2);
    expect(await restoreSalesArchive(archiveText)).toEqual({ restoredSales: 0, skippedSales: 1 });
  });

  it('re-seeds counters when restoring a v4 backup', async () => {
    const v4Backup = parseAndMigrateBackupStrict(
      JSON.stringify({
        app: 'esnaf-gramaj',
        schemaVersion: 4,
        exportedAt: Date.now(),
        data: {
          categories: [],
          products: [],
          cart: [],
          settings: [],
          sales: [
            {
              id: 's-v4',
              saleNo: '20261210-0012',
              createdAt: 1700000000000,
              businessDay: '2026-12-10',
              items: [],
              subtotalKurus: 5000,
              discountType: 'none',
              discountValue: 0,
              discountKurus: 0,
              roundingKurus: 0,
              totalKurus: 5000,
              paymentMethod: 'cash',
              status: 'completed',
            },
          ],
          stockMovements: [],
        },
      }),
    );

    await restoreBackupWithSafety(v4Backup);
    const counter = await db.counters.get('saleSeq:2026-12-10');
    expect(counter?.seq).toBe(12);
  });
});
