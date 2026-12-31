// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmModal, type ConfirmOptions } from '../components/ConfirmModal';
import { formatLimitInput, parseLimitInput } from '../components/credit/creditLimitInput';
import { createDefaultSettings, db, ensureDefaults, type CreditPayment, type Sale, type Settings } from '../db';
import { CreditPage } from '../pages/CreditPage';
import { SalePage } from '../pages/SalePage';
import { addCartItem } from '../services/cartService';
import {
  addCreditPayment,
  calcCustomerCredit,
  cancelCreditPayment,
  createCustomer,
  getAllBalances,
  getAllCustomerCredits,
  getCustomerBalance,
  getUnpaidAge,
  moveCreditSale,
  setCustomerActive,
  updateCustomer,
} from '../services/creditService';
import { completeSale, CreditLimitError } from '../services/saleService';
import { getBusinessDay, shiftDay } from '../utils/date';

const today = getBusinessDay(Date.now(), 0);
const daysAgo = (n: number) => shiftDay(today, -n);
const handlers = () => ({ onOk: vi.fn(), onErr: vi.fn(), askConfirm: vi.fn() });

let seq = 0;
function creditSale(customerId: string, ago: number, totalKurus: number, overrides: Partial<Sale> = {}): Sale {
  seq++;
  return {
    id: `s-${seq}`,
    saleNo: `no-${seq}`,
    createdAt: Date.now() - ago * 86_400_000,
    businessDay: daysAgo(ago),
    items: [],
    subtotalKurus: totalKurus,
    discountKurus: 0,
    roundingKurus: 0,
    totalKurus,
    paymentMethod: 'credit',
    customerId,
    status: 'completed',
    ...overrides,
  };
}

function payment(customerId: string, ago: number, amountKurus: number, overrides: Partial<CreditPayment> = {}): CreditPayment {
  seq++;
  return {
    id: `p-${seq}`,
    customerId,
    amountKurus,
    method: 'cash',
    businessDay: daysAgo(ago),
    createdAt: Date.now() - ago * 86_400_000,
    ...overrides,
  };
}

async function fillCart(totalKurus: number, productId = 'p-1') {
  await addCartItem({
    id: `ci-${++seq}`,
    productId,
    productNameSnapshot: 'Kaşar',
    categoryNameSnapshot: 'Peynir',
    priceUnitSnapshot: 'piece',
    unitPrice10kSnapshot: totalKurus * 100,
    quantityGramTenths: 0,
    quantityPieces: 1,
    lineTotalKurus: totalKurus,
  });
}

const sell = (customerId: string, extra: object = {}) =>
  completeSale({ paymentMethod: 'credit', discountType: 'none', discountInput: '', customerId, ...extra });

window.scrollTo = () => {}; // not in jsdom

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
});
afterEach(() => cleanup());

describe('Overdue credit', () => {
  it('settles the oldest sales first and ignores cancelled records', () => {
    const sales = [
      creditSale('a', 10, 5000),
      creditSale('a', 50, 10_000),
      creditSale('a', 90, 99_000, { status: 'cancelled' }),
    ];
    const oldest = (payments: CreditPayment[]) => calcCustomerCredit(sales, payments).oldestUnpaidDay;
    expect(oldest([])).toBe(daysAgo(50));
    expect(oldest([payment('a', 1, 9999)])).toBe(daysAgo(50));
    expect(oldest([payment('a', 1, 10_000)])).toBe(daysAgo(10));
    expect(oldest([payment('a', 1, 10_000, { cancelledAt: 1 })])).toBe(daysAgo(50));

    const paid = calcCustomerCredit(sales, [payment('a', 3, 15_000), payment('a', 1, 1, { cancelledAt: 1 })]);
    expect(paid).toEqual({ balanceKurus: 0, lastPaymentDay: daysAgo(3) });
    expect(getUnpaidAge(paid, today)).toBeUndefined();
    const inCredit = calcCustomerCredit([], [payment('a', 3, 100)]);
    expect(inCredit).toEqual({ balanceKurus: -100, lastPaymentDay: daysAgo(3) });
  });

  it('counts calendar days across month and clock changes and never goes below zero', () => {
    const credit = { balanceKurus: 1, oldestUnpaidDay: '2026-02-27' };
    expect(getUnpaidAge(credit, '2026-04-01')).toBe(33);
    expect(getUnpaidAge(credit, '2026-02-20')).toBe(0);
  });

  it('counts only the credit leg of split sales and follows a moved sale', async () => {
    const a = await createCustomer({ name: 'Yanlış' });
    const b = await createCustomer({ name: 'Doğru' });
    const sale = creditSale(a.id, 40, 10_000, {
      paymentMethod: 'split',
      splitPayments: [
        { method: 'cash', amountKurus: 4000 },
        { method: 'credit', amountKurus: 6000 },
      ],
    });
    await db.sales.bulkAdd([sale, creditSale(b.id, 5, 1000)]);
    await moveCreditSale(sale.id, b.id);
    const credits = await getAllCustomerCredits();
    expect(credits.get(a.id)).toBeUndefined();
    expect(credits.get(b.id)).toEqual({ balanceKurus: 7000, oldestUnpaidDay: daysAgo(40) });
  });

  it('agrees with the single customer balance for thousands of sales', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `c-${i}`);
    await db.sales.bulkAdd(Array.from({ length: 3000 }, (_, i) => creditSale(ids[i % 40]!, i % 100, 100 + i)));
    await db.creditPayments.bulkAdd(ids.map((id, i) => payment(id, 1, 5000 * i)));
    const balances = await getAllBalances();
    expect(balances.size).toBe(40);
    for (const id of ['c-0', 'c-17', 'c-39']) expect(balances.get(id)).toBe(await getCustomerBalance(id));
  });

  it('filters and sorts by waiting time in the ledger', async () => {
    const late = await createCustomer({ name: 'Geciken' });
    const big = await createCustomer({ name: 'Büyük' });
    await db.sales.bulkAdd([creditSale(late.id, 42, 3000), creditSale(big.id, 2, 90_000)]);
    const { container } = render(<CreditPage {...handlers()} />);
    const names = () => [...container.querySelectorAll('.customer-name-btn')].map(b => b.textContent);
    expect(await screen.findByText('42 gündür ödenmedi')).toHaveClass('pill-warn');
    expect(names()).toEqual(['Büyük', 'Geciken']);
    fireEvent.change(screen.getByLabelText('Sırala'), { target: { value: 'oldest' } });
    expect(names()).toEqual(['Geciken', 'Büyük']);
    fireEvent.click(screen.getByRole('button', { name: '30+ gün geciken (1) · 30,00 TL' }));
    expect(names()).toEqual(['Geciken']);
  });

  it('lists a passive customer who owes again after a payment is cancelled', async () => {
    const c = await createCustomer({ name: 'Pasif Borçlu' });
    await db.sales.add(creditSale(c.id, 3, 5000));
    const p = await addCreditPayment({ customerId: c.id, amountKurus: 5000, method: 'card' });
    await setCustomerActive(c.id, false);
    await cancelCreditPayment(p.id);
    render(<CreditPage {...handlers()} />);
    expect(await screen.findByRole('button', { name: 'Pasif Borçlu' })).toBeInTheDocument();
  });
});

describe('Credit limit', () => {
  it('reads limits like other TL fields', () => {
    expect(parseLimitInput(' ')).toBeNull();
    expect(parseLimitInput('0')).toBe(0);
    expect(parseLimitInput('1.250')).toBe(125_000);
    expect(parseLimitInput('1250,50')).toBe(125_050);
    expect(() => parseLimitInput('-5')).toThrow('Geçerli');
    expect(() => parseLimitInput('abc')).toThrow('Geçerli');
    expect(formatLimitInput(125_000)).toBe('1250');
    expect(formatLimitInput(125_050)).toBe('1250,50');
    expect(formatLimitInput(undefined)).toBe('');
  });

  it('keeps the limit unless it is changed or removed on purpose', async () => {
    const c = await createCustomer({ name: 'Limitli', creditLimitKurus: 0 });
    await updateCustomer(c.id, { name: 'Limitli Bey' });
    expect((await db.customers.get(c.id))?.creditLimitKurus).toBe(0);
    await updateCustomer(c.id, { name: 'Limitli Bey', creditLimitKurus: null });
    expect((await db.customers.get(c.id))?.creditLimitKurus).toBeUndefined();
    await expect(updateCustomer(c.id, { name: 'Limitli Bey', creditLimitKurus: -1 })).rejects.toThrow('limiti');
  });

  it('allows the exact limit, asks above it and writes nothing until confirmed', async () => {
    const c = await createCustomer({ name: 'Ali', creditLimitKurus: 10_000 });
    await fillCart(10_000);
    await sell(c.id);
    await fillCart(1);
    const error = await sell(c.id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CreditLimitError);
    expect(error).toMatchObject({ customerName: 'Ali', limitKurus: 10_000, balanceKurus: 10_000, newBalanceKurus: 10_001 });
    expect(await db.sales.count()).toBe(1);
    expect((await db.cart.get('active'))?.items).toHaveLength(1);
    await sell(c.id, { creditLimitConfirmed: true });
    expect(await getCustomerBalance(c.id)).toBe(10_001);
  });

  it('checks only the credit leg and leaves cash sales alone', async () => {
    const c = await createCustomer({ name: 'Veli', creditLimitKurus: 3000 });
    await fillCart(10_000);
    await sell(c.id, { paymentMethod: 'split', splitCashKurus: 7000, splitSecondLeg: 'credit' });
    await fillCart(10_000);
    await sell(c.id, { paymentMethod: 'cash' });
    expect(await getCustomerBalance(c.id)).toBe(3000);
  });

  it('refuses a passive customer', async () => {
    const c = await createCustomer({ name: 'Pasif' });
    await setCustomerActive(c.id, false);
    await fillCart(100);
    await expect(sell(c.id)).rejects.toThrow('pasif');
    expect(await db.sales.count()).toBe(0);
  });

  it('shows and saves the limit in the edit form and marks a customer above it', async () => {
    const c = await createCustomer({ name: 'Ayşe', creditLimitKurus: 125_000 });
    await db.sales.add(creditSale(c.id, 1, 130_000));
    const h = handlers();
    render(<CreditPage {...h} />);
    expect(await screen.findByText('Limit aşıldı')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ayşe' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Bilgileri Düzenle' }));
    expect(screen.getByLabelText('Veresiye limiti (TL)')).toHaveValue('1250');
    fireEvent.change(screen.getByLabelText('Telefon'), { target: { value: '0555 111 22 33' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(h.onOk).toHaveBeenCalledWith('Müşteri güncellendi.'));
    expect(await db.customers.get(c.id)).toMatchObject({ phone: '0555 111 22 33', creditLimitKurus: 125_000 });
  });
});

function SaleHost(props: { settings: Settings; onOk: (t: string) => void; onErr: (t: string) => void }) {
  const [state, setState] = useState<(ConfirmOptions & { onConfirm: () => void }) | null>(null);
  return (
    <>
      <SalePage {...props} onGoProducts={() => {}} askConfirm={(o, onConfirm) => setState({ ...o, onConfirm })} />
      <ConfirmModal state={state} onClose={() => setState(null)} />
    </>
  );
}

describe('SalePage with a credit limit', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} });
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps both confirmations and the split payment when stock and limit warn together', async () => {
    const c = await createCustomer({ name: 'Hasan', creditLimitKurus: 2000 });
    await db.products.add({
      id: 'p-low', categoryId: 'cat-diger', name: 'Kaşar', unitPrice10k: 1_000_000, priceUnit: 'piece',
      isFavorite: false, isActive: true, sortOrder: 1, trackStock: true, stockQty: 0, createdAt: 1, updatedAt: 1,
    });
    await fillCart(10_000, 'p-low');
    const h = { onOk: vi.fn(), onErr: vi.fn() };
    render(<SaleHost {...h} settings={{ ...createDefaultSettings(), stockEnabled: true, creditEnabled: true }} />);

    fireEvent.click(await screen.findByRole('button', { name: '+ Böl (Parçalı)' }));
    fireEvent.change(screen.getByLabelText(/Nakit Payı/), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('2. ödeme yöntemi'), { target: { value: 'credit' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Hasan/ }));
    expect(await screen.findByText('Kalan limit: 20,00 TL')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Satışı Tamamla/ }));

    expect(await screen.findByText('Yetersiz Stok Uyarısı')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yine de Tamamla' }));
    expect(await screen.findByText('Veresiye Limiti Aşılıyor')).toBeInTheDocument();
    expect(await db.sales.count()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Yine de Tamamla' }));

    await waitFor(() => expect(h.onOk).toHaveBeenCalledWith(expect.stringContaining('Satış tamamlandı')));
    expect(await db.sales.toArray()).toMatchObject([
      {
        paymentMethod: 'split',
        customerId: c.id,
        splitPayments: [
          { method: 'cash', amountKurus: 4000 },
          { method: 'credit', amountKurus: 6000 },
        ],
      },
    ]);
    expect(screen.queryByText('Veresiye Limiti Aşılıyor')).not.toBeInTheDocument();
    expect(h.onErr).not.toHaveBeenCalled();
  });

  it('forgets the chosen customer when the last cart line is removed', async () => {
    await createCustomer({ name: 'Önceki' });
    await fillCart(1000);
    render(<SaleHost onOk={vi.fn()} onErr={vi.fn()} settings={{ ...createDefaultSettings(), creditEnabled: true }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Veresiye' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Önceki/ }));
    expect(await screen.findByText('Mevcut borç: 0,00 TL')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sil' }));
    expect(await screen.findByText('Sepet boş.')).toBeInTheDocument();
    await fillCart(2000);
    expect(await screen.findByText('Veresiye satışı tamamlamak için müşteri seçin.')).toBeInTheDocument();
  });
});
