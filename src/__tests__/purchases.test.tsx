// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CashMovements } from '../components/cash/CashMovements';
import { db, ensureDefaults, type Product } from '../db';
import { PurchasesPage } from '../pages/PurchasesPage';
import { cancelCashMovement, closeDay, getCashDay, reopenDay } from '../services/cashService';
import {
  addPurchase,
  addSupplierPayment,
  calcUnitCost10k,
  cancelPurchase,
  cancelSupplierPayment,
  createSupplier,
  deleteSupplier,
  getAllSupplierBalances,
  getSupplierBalance,
  setSupplierActive,
  updateSupplier,
} from '../services/supplierService';
import { createChunkedBackupBlob } from '../utils/backup';
import { parseAndMigrateBackupStrict } from '../utils/backupValidator';
import { getBusinessDay, shiftDay } from '../utils/date';

const today = () => getBusinessDay(Date.now(), 0);
const yesterday = () => shiftDay(today(), -1);
const close = (businessDay: string) => closeDay({ businessDay, openingKurus: 0, countedKurus: 0, takenKurus: 0 });

async function addProduct(id: string, extra: Partial<Product> = {}): Promise<void> {
  await db.products.add({
    id,
    categoryId: 'cat-diger',
    name: `Ürün ${id}`,
    unitPrice10k: 1_000_000, // 100 TL
    priceUnit: 'kg',
    isFavorite: false,
    isActive: true,
    sortOrder: 1,
    trackStock: true,
    stockQty: 5_000,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  });
}

const line = (productId: string, quantity: number, lineTotalKurus: number, updateCost = true) => ({
  productId,
  quantity,
  lineTotalKurus,
  updateCost,
});

/** A payment as if made yesterday, with its drawer expense. */
async function moveToYesterday(paymentId: string): Promise<void> {
  await db.supplierPayments.update(paymentId, { businessDay: yesterday() });
  await db.cashMovements.filter(m => m.supplierPaymentId === paymentId).modify({ businessDay: yesterday() });
}

let supplierId = '';

window.scrollTo = () => {}; // not in jsdom

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
  supplierId = (await createSupplier({ name: 'Hal Kardeşler' })).id;
});

afterEach(cleanup);

describe('unit cost', () => {
  it('is per price unit and rounds half-up', () => {
    expect(calcUnitCost10k('kg', 125_000, 50_000)).toBe(400_000); // 12,5 kg = 500 TL -> 40 TL/kg
    expect(calcUnitCost10k('g', 5_000, 10_000)).toBe(2_000); // 500 g = 100 TL -> 0,20 TL/g
    expect(calcUnitCost10k('piece', 24, 12_000)).toBe(50_000); // 24 = 120 TL -> 5 TL
    expect(calcUnitCost10k('piece', 3, 1_000)).toBe(33_333);
    expect(calcUnitCost10k('piece', 3, 2_000)).toBe(66_667);
    expect(calcUnitCost10k('piece', 8, 1)).toBe(13); // 12,5 -> 13
    expect(calcUnitCost10k('kg', 30_000, 10_000)).toBe(333_333);
  });

  it('refuses values that cannot be a price', () => {
    expect(calcUnitCost10k('piece', 1_000_000, 1)).toBeNull();
    expect(calcUnitCost10k('piece', 0, 100)).toBeNull();
    expect(calcUnitCost10k('kg', 1, Number.MAX_SAFE_INTEGER)).toBeNull();
  });
});

describe('suppliers', () => {
  it('refuses duplicate and too short names', async () => {
    await expect(createSupplier({ name: ' HAL  kardeşler ' })).rejects.toThrow('zaten kayıtlı');
    await expect(createSupplier({ name: 'a' })).rejects.toThrow('en az 2');
    const other = await createSupplier({ name: 'Peynirci' });
    await expect(updateSupplier(other.id, { name: 'Hal Kardeşler' })).rejects.toThrow('zaten kayıtlı');
    await updateSupplier(other.id, { name: 'peynirci', phone: ' 0555 ' });
    expect(await db.suppliers.get(other.id)).toMatchObject({ name: 'peynirci', phone: '0555' });
  });

  it('can only be deleted without records and made passive with a zero balance', async () => {
    await addProduct('a');
    await addPurchase({ supplierId, items: [line('a', 10_000, 5_000)], paidKurus: 0, method: 'cash' });
    await expect(deleteSupplier(supplierId)).rejects.toThrow('silinemez');
    await expect(setSupplierActive(supplierId, false)).rejects.toThrow('sıfır olmayan');
    await addSupplierPayment({ supplierId, amountKurus: 5_000, method: 'card' });
    await setSupplierActive(supplierId, false);
    await expect(
      addPurchase({ supplierId, items: [line('a', 10_000, 5_000)], paidKurus: 0, method: 'cash' }),
    ).rejects.toThrow('pasif');
    const empty = await createSupplier({ name: 'Boş' });
    await deleteSupplier(empty.id);
    expect(await db.suppliers.get(empty.id)).toBeUndefined();
  });
});

describe('addPurchase', () => {
  it('updates stock and cost, pays partly from the drawer and leaves the rest as debt', async () => {
    await addProduct('a', { costPrice10k: 300_000 });
    await addProduct('b', { priceUnit: 'piece', trackStock: false, stockQty: undefined });
    const p = await addPurchase({
      supplierId,
      items: [line('a', 100_000, 40_000), line('b', 10, 20_000, false)],
      paidKurus: 25_000,
      method: 'cash',
      note: ' Fatura 7 ',
    });
    expect(p).toMatchObject({ totalKurus: 60_000, note: 'Fatura 7', supplierName: 'Hal Kardeşler', businessDay: today() });
    expect(p.items[0]).toMatchObject({ unit: 'g', newCostPrice10k: 400_000, previousCostPrice10k: 300_000 });
    expect(p.items[1]!.unit).toBe('piece');
    expect(p.items[1]!.newCostPrice10k).toBeUndefined();

    expect(await db.products.get('a')).toMatchObject({ stockQty: 105_000, costPrice10k: 400_000 });
    const b = await db.products.get('b');
    expect(b?.stockQty).toBeUndefined();
    expect(b?.costPrice10k).toBeUndefined();
    expect(b?.trackStock).toBe(false);
    const moves = await db.stockMovements.toArray();
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ productId: 'a', type: 'in', quantityDelta: 100_000, purchaseId: p.id });

    expect(await getSupplierBalance(supplierId)).toBe(35_000);
    expect((await getAllSupplierBalances()).get(supplierId)).toBe(35_000);
    const day = await getCashDay(today());
    expect(day.totals.expensesKurus).toBe(25_000);
    expect(day.netCashKurus).toBe(-25_000);
    expect(day.movements[0]!.note).toBe('Toptancı: Hal Kardeşler');
  });

  it('keeps card and transfer payments out of the drawer', async () => {
    await addProduct('a');
    await addPurchase({ supplierId, items: [line('a', 10_000, 9_000)], paidKurus: 9_000, method: 'transfer' });
    expect(await getSupplierBalance(supplierId)).toBe(0);
    expect(await db.cashMovements.count()).toBe(0);
  });

  it('refuses bad input without writing anything', async () => {
    await addProduct('a');
    const tryAdd = (items: ReturnType<typeof line>[], paidKurus = 0) =>
      addPurchase({ supplierId, items, paidKurus, method: 'cash' });
    await expect(tryAdd([])).rejects.toThrow('En az bir ürün');
    await expect(tryAdd([line('a', 1.5, 100)])).rejects.toThrow('miktar');
    await expect(tryAdd([line('a', 0, 100)])).rejects.toThrow('miktar');
    await expect(tryAdd([line('a', 10, -1)])).rejects.toThrow('tutar');
    await expect(tryAdd([line('a', 10, 100)], 101)).rejects.toThrow('fazla olamaz');
    await expect(tryAdd([line('a', 10, 100)], -1)).rejects.toThrow('ödeme tutarı');
    await expect(tryAdd([line('a', 10, 100), line('a', 10, 100)])).rejects.toThrow('iki kez');
    await expect(tryAdd([line('a', 10, 100), line('yok', 10, 100)])).rejects.toThrow('bulunamadı');
    expect((await db.products.get('a'))!.stockQty).toBe(5_000);
    expect(await db.purchases.count()).toBe(0);
    expect(await db.stockMovements.count()).toBe(0);
  });

  it('refuses a cash payment on a closed day but accepts debt and card', async () => {
    await addProduct('a');
    await close(today());
    const items = [line('a', 10_000, 9_000)];
    await expect(addPurchase({ supplierId, items, paidKurus: 1, method: 'cash' })).rejects.toThrow('kapatılmış');
    expect(await db.purchases.count()).toBe(0);
    expect(await db.supplierPayments.count()).toBe(0);
    expect((await db.products.get('a'))!.stockQty).toBe(5_000);
    await addPurchase({ supplierId, items, paidKurus: 1_000, method: 'card' });
    await expect(addSupplierPayment({ supplierId, amountKurus: 500, method: 'cash' })).rejects.toThrow('kapatılmış');
    expect(await getSupplierBalance(supplierId)).toBe(8_000);
  });
});

describe('supplier payments', () => {
  beforeEach(async () => {
    await addProduct('a');
    await addPurchase({ supplierId, items: [line('a', 10_000, 10_000)], paidKurus: 0, method: 'cash' });
  });

  it('cannot exceed the debt', async () => {
    await expect(addSupplierPayment({ supplierId, amountKurus: 10_001, method: 'cash' })).rejects.toThrow('100,00 TL');
    await addSupplierPayment({ supplierId, amountKurus: 10_000, method: 'cash' });
    await expect(addSupplierPayment({ supplierId, amountKurus: 1, method: 'cash' })).rejects.toThrow('borcunuz yok');
  });

  it('cancels the drawer expense while the day is open, only once', async () => {
    const pay = await addSupplierPayment({ supplierId, amountKurus: 4_000, method: 'cash' });
    const expense = (await db.cashMovements.toArray())[0]!;
    await expect(cancelCashMovement(expense.id)).rejects.toThrow('toptancı sayfasından');
    expect(await cancelSupplierPayment(pay.id)).toBe(0);
    await expect(cancelSupplierPayment(pay.id)).rejects.toThrow('zaten iptal');
    expect(await getSupplierBalance(supplierId)).toBe(10_000);
    expect((await getCashDay(today())).netCashKurus).toBe(0);
  });

  it("leaves a closed day alone and puts the cash into today's drawer", async () => {
    const pay = await addSupplierPayment({ supplierId, amountKurus: 4_000, method: 'cash' });
    await moveToYesterday(pay.id);
    await close(yesterday());
    expect(await cancelSupplierPayment(pay.id)).toBe(4_000);
    expect((await getCashDay(yesterday())).totals.expensesKurus).toBe(4_000);
    const day = await getCashDay(today());
    expect(day.totals.depositsKurus).toBe(4_000);
    expect(day.movements[0]!.note).toBe('İptal edilen toptancı ödemesi (Hal Kardeşler)');
    await expect(cancelCashMovement(day.movements[0]!.id)).rejects.toThrow('kasadan iptal edilemez');

    // Reopening does not change either side: the expense stays, the deposit stays
    await reopenDay(yesterday());
    expect((await getCashDay(yesterday())).netCashKurus).toBe(-4_000);
    expect((await getCashDay(today())).netCashKurus).toBe(4_000);
  });

  it('refuses when today is closed too', async () => {
    const pay = await addSupplierPayment({ supplierId, amountKurus: 4_000, method: 'cash' });
    await close(today());
    await expect(cancelSupplierPayment(pay.id)).rejects.toThrow('yeniden açın');
    expect((await db.supplierPayments.get(pay.id))!.cancelledAt).toBeUndefined();
    await reopenDay(today());
    await cancelSupplierPayment(pay.id);
    expect((await getCashDay(today())).netCashKurus).toBe(0);
  });
});

describe('cancelPurchase', () => {
  const buy = (paidKurus = 0) =>
    addPurchase({ supplierId, items: [line('a', 10_000, 10_000)], paidKurus, method: 'cash' });

  it('takes back stock, cost and its own payment; later payments become credit', async () => {
    await addProduct('a', { costPrice10k: 70_000 });
    const p = await buy(3_000);
    await addSupplierPayment({ supplierId, amountKurus: 2_000, method: 'card' });
    expect(await cancelPurchase(p.id)).toEqual({ cashReturnedKurus: 0, stockNotReversed: [] });
    expect(await db.products.get('a')).toMatchObject({ stockQty: 5_000, costPrice10k: 70_000 });
    expect(await getSupplierBalance(supplierId)).toBe(-2_000);
    expect((await getCashDay(today())).netCashKurus).toBe(0);
    const reversal = await db.stockMovements.where('type').equals('adjustment').first();
    expect(reversal).toMatchObject({ quantityDelta: -10_000, purchaseId: p.id });
    await expect(cancelPurchase(p.id)).rejects.toThrow('zaten iptal');
    expect((await db.products.get('a'))!.stockQty).toBe(5_000);
  });

  it('clears a cost that did not exist before', async () => {
    await addProduct('a');
    const p = await buy();
    expect((await db.products.get('a'))!.costPrice10k).toBe(1_000_000);
    await cancelPurchase(p.id);
    expect((await db.products.get('a'))!.costPrice10k).toBeUndefined();
  });

  it('keeps a cost that was changed afterwards', async () => {
    await addProduct('a', { costPrice10k: 70_000 });
    const p = await buy();
    await db.products.update('a', { costPrice10k: 90_000 });
    await cancelPurchase(p.id);
    expect((await db.products.get('a'))!.costPrice10k).toBe(90_000);
  });

  it('never brings back the cost of a cancelled purchase', async () => {
    await addProduct('a', { costPrice10k: 100_000 });
    const buy = async (total: number, createdAt: number) => {
      const p = await addPurchase({ supplierId, items: [line('a', 10_000, total)], paidKurus: 0, method: 'cash' });
      await db.purchases.update(p.id, { createdAt });
      return p.id;
    };
    const cost = async () => (await db.products.get('a'))?.costPrice10k;

    // Same delivery entered twice: cancelling the first keeps the second one's cost
    const a = await buy(2_000, 1_000);
    const b = await buy(2_000, 2_000);
    await cancelPurchase(a);
    expect(await cost()).toBe(200_000);
    await cancelPurchase(b);
    expect(await cost()).toBe(100_000);

    // Mistyped first, then right, both cancelled
    const wrong = await buy(20_000, 3_000);
    const right = await buy(2_000, 4_000);
    await cancelPurchase(wrong);
    await cancelPurchase(right);
    expect(await cost()).toBe(100_000);
  });

  it('does not cancel an already cancelled payment again', async () => {
    await addProduct('a');
    const p = await buy(3_000);
    const pay = (await db.supplierPayments.toArray())[0]!;
    await moveToYesterday(pay.id);
    await close(yesterday());
    expect(await cancelSupplierPayment(pay.id)).toBe(3_000);
    expect((await cancelPurchase(p.id)).cashReturnedKurus).toBe(0);
    expect((await getCashDay(today())).totals.depositsKurus).toBe(3_000);
  });

  it('rolls everything back when the cash cannot be returned', async () => {
    await addProduct('a', { costPrice10k: 70_000 });
    const p = await buy(3_000);
    await close(today());
    await expect(cancelPurchase(p.id)).rejects.toThrow('yeniden açın');
    expect((await db.purchases.get(p.id))!.cancelledAt).toBeUndefined();
    expect(await db.products.get('a')).toMatchObject({ stockQty: 15_000, costPrice10k: 1_000_000 });
  });

  it('leaves stock alone when nothing was added, the movement is gone, the unit changed or the product is deleted', async () => {
    await addProduct('a', { trackStock: false });
    const untracked = await buy();
    await db.products.update('a', { trackStock: true, stockQty: 700 });
    expect((await cancelPurchase(untracked.id)).stockNotReversed).toEqual(['Ürün a']);
    expect((await db.products.get('a'))!.stockQty).toBe(700);

    const archived = await buy();
    await db.stockMovements.clear();
    expect((await cancelPurchase(archived.id)).stockNotReversed).toEqual(['Ürün a']);
    expect((await db.products.get('a'))!.stockQty).toBe(10_700);

    const unitChanged = await buy();
    await db.products.update('a', { priceUnit: 'piece', stockQty: 3 });
    expect((await cancelPurchase(unitChanged.id)).stockNotReversed).toEqual(['Ürün a']);
    expect((await db.products.get('a'))!.stockQty).toBe(3);

    const deleted = await buy();
    await db.products.delete('a');
    expect((await cancelPurchase(deleted.id)).stockNotReversed).toEqual([]);
    expect(await getSupplierBalance(supplierId)).toBe(0);
  });
});

it('survives a backup round trip', async () => {
  await addProduct('a', { costPrice10k: 70_000 });
  const p = await addPurchase({
    supplierId,
    items: [line('a', 10_000, 10_000)],
    paidKurus: 3_000,
    method: 'cash',
    note: 'Fatura 7',
  });
  await cancelPurchase(p.id);
  await addPurchase({ supplierId, items: [line('a', 20_000, 9_000)], paidKurus: 0, method: 'cash' });
  const blob = await createChunkedBackupBlob();
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  const { data } = parseAndMigrateBackupStrict(text);
  expect(data.suppliers).toEqual(await db.suppliers.toArray());
  expect(data.purchases).toEqual(await db.purchases.toArray());
  expect(data.supplierPayments).toEqual(await db.supplierPayments.toArray());
  expect(data.cashMovements).toEqual(await db.cashMovements.toArray());
  expect(data.stockMovements).toEqual(await db.stockMovements.toArray());
});

describe('screens', () => {
  const handlers = () => ({
    onOk: vi.fn(),
    onErr: vi.fn(),
    askConfirm: vi.fn((_opts: unknown, onConfirm: () => void) => onConfirm()),
  });

  it('records a purchase with a new supplier, then pays and cancels from the supplier page', async () => {
    await addProduct('a', { name: 'Domates' });
    const h = handlers();
    render(<PurchasesPage {...h} />);
    fireEvent.change(screen.getByLabelText(/Kimden aldınız/), { target: { value: 'Manav Ali' } });
    fireEvent.click(await screen.findByRole('button', { name: '+ Yeni toptancı: Manav Ali' }));
    await screen.findByText(/Mevcut borcunuz/);
    fireEvent.change(screen.getByLabelText(/Ne aldınız/), { target: { value: 'doma' } });
    fireEvent.click(await screen.findByRole('button', { name: '+ Domates' }));
    fireEvent.change(screen.getByLabelText('Miktar (kg)'), { target: { value: '2,5' } });
    fireEvent.change(screen.getByLabelText('Toplam tutar (TL)'), { target: { value: '300' } });
    expect(screen.getByText('120,00 TL/kg')).toBeInTheDocument();
    expect(screen.getByText(/satış fiyatından/)).toBeInTheDocument();
    expect(screen.getByLabelText('Alış fiyatını güncelle')).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Alışı Kaydet' }));
    expect(h.onErr).toHaveBeenLastCalledWith('Şimdi ne kadar ödediğinizi seçin.');
    fireEvent.click(screen.getByRole('button', { name: 'Bir kısmı' }));
    fireEvent.change(screen.getByLabelText('Ödenen tutar (TL)'), { target: { value: '100' } });
    const save = screen.getByRole('button', { name: 'Alışı Kaydet' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(h.onOk).toHaveBeenCalledWith(expect.stringContaining('Borca yazılan: 200,00 TL')));
    expect(await db.purchases.count()).toBe(1);
    expect((await db.products.get('a'))!.stockQty).toBe(30_000);

    // The supplier list, not the picker of the form that was just emptied
    fireEvent.click(await screen.findByText('Manav Ali', { selector: '.supplier-name-btn' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tamamı' }));
    expect(screen.getByLabelText('Tutar (TL)')).toHaveValue('200,00');
    fireEvent.click(screen.getByRole('button', { name: 'Ödemeyi Kaydet' }));
    await screen.findByText('Ödenecek borç yok.');

    const row = screen.getByText('Mal alışı').closest('.list-row')!;
    fireEvent.click(row.querySelector('button')!);
    await screen.findByText('Toptancıdan Alacağınız');
    expect((await db.products.get('a'))!.stockQty).toBe(5_000);
    expect(h.onErr).toHaveBeenCalledTimes(1);
  });

  it('shows where to cancel instead of a cancel button in the cash page', async () => {
    await addProduct('a');
    await addPurchase({ supplierId, items: [line('a', 10_000, 10_000)], paidKurus: 10_000, method: 'cash' });
    render(<CashMovements cash={await getCashDay(today())} monthExpensesKurus={0} {...handlers()} />);
    expect(screen.getByText('Toptancı: Hal Kardeşler')).toBeInTheDocument();
    expect(screen.getByText(/İptal için: Ürünler/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İptal Et' })).not.toBeInTheDocument();
  });
});
