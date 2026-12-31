// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RevenueChart } from '../components/reports/RevenueChart';
import { db, ensureDefaults, type CartItem, type Product, type Sale } from '../db';
import { allocateSaleRevenue, buildProductProfit, sortProductRows } from '../domain/productProfit';
import {
  buildRevenueSeries,
  calcChange,
  countDays,
  formatPercentTenths,
  getComparison,
  getPeriodRange,
} from '../domain/reportPeriods';
import { summarizeSales } from '../domain/summarizeSales';
import { ProductProfitPage } from '../pages/ProductProfitPage';
import { SalesPage } from '../pages/SalesPage';
import { getBusinessDay, shiftDay } from '../utils/date';
import { downloadBlob } from '../utils/download';

vi.mock('../utils/download', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/download')>()),
  downloadBlob: vi.fn(),
}));

afterEach(cleanup);

let seq = 0;

function item(productId: string, lineTotalKurus: number, extra: Partial<CartItem> = {}): CartItem {
  return {
    id: `ci-${++seq}`,
    productId,
    productNameSnapshot: productId,
    categoryNameSnapshot: 'Diğer',
    priceUnitSnapshot: 'kg',
    unitPrice10kSnapshot: 1_000_000,
    quantityGramTenths: 1000,
    quantityPieces: 0,
    lineTotalKurus,
    ...extra,
  };
}

function sale(businessDay: string, items: CartItem[], extra: Partial<Sale> = {}): Sale {
  const subtotalKurus = items.reduce((s, it) => s + it.lineTotalKurus, 0);
  const n = ++seq;
  return {
    id: `s-${n}`,
    saleNo: `${businessDay.replace(/-/g, '')}-${n}`,
    createdAt: Date.parse(`${businessDay}T12:00:00`) + n,
    businessDay,
    items,
    subtotalKurus,
    discountKurus: 0,
    roundingKurus: 0,
    totalKurus: subtotalKurus,
    paymentMethod: 'cash',
    status: 'completed',
    ...extra,
  };
}

function product(id: string, name: string, extra: Partial<Product> = {}): Product {
  return {
    id,
    categoryId: 'cat-diger',
    name,
    unitPrice10k: 1_000_000,
    priceUnit: 'kg',
    isFavorite: false,
    isActive: true,
    sortOrder: 1,
    trackStock: false,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

const ALL = { from: '0000-01-01', to: '9999-12-31' };

describe('report periods', () => {
  it('builds this month and last month across January and leap years', () => {
    expect(getPeriodRange('thisMonth', '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(getPeriodRange('thisMonth', '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-01' });
    expect(getPeriodRange('lastMonth', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(getPeriodRange('lastMonth', '2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(getPeriodRange('lastMonth', '2027-03-31')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('uses the other date when a custom date is cleared and accepts swapped dates', () => {
    expect(getPeriodRange('custom', '2026-12-31', '', '2026-12-10')).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(getPeriodRange('custom', '2026-12-31', '', '')).toEqual({ from: '2026-12-31', to: '2026-12-31' });
    expect(getPeriodRange('custom', '2026-12-31', '2026-12-09', '2026-12-02')).toEqual({
      from: '2026-12-02',
      to: '2026-12-09',
    });
  });

  it('picks the preceding period for each preset', () => {
    const compare = (preset: Parameters<typeof getPeriodRange>[0], today: string, from?: string, to?: string) =>
      getComparison(preset, getPeriodRange(preset, today, from, to), today);

    expect(compare('today', '2027-01-01')).toEqual({
      range: { from: '2026-12-31', to: '2026-12-31' },
      label: 'Dünün tamamına göre',
    });
    expect(compare('last7', '2026-12-14')?.range).toEqual({ from: '2026-12-01', to: '2026-12-07' });
    expect(compare('thisMonth', '2027-01-15')?.range).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    expect(compare('lastMonth', '2027-01-15')?.range).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(compare('custom', '2026-12-31', '2026-12-11', '2026-12-20')?.range).toEqual({
      from: '2026-12-01',
      to: '2026-12-10',
    });
    expect(compare('all', '2026-12-31')).toBeNull();
  });

  it('caps a shorter last month and says so', () => {
    const range = getPeriodRange('thisMonth', '2026-03-31');
    const comparison = getComparison('thisMonth', range, '2026-03-31');
    expect(comparison?.range).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(comparison?.label).toContain('geçen ay daha kısa');
  });

  it('does not count days that have not come yet', () => {
    const comparison = getComparison('custom', { from: '2026-12-11', to: '2026-12-31' }, '2026-12-15');
    expect(comparison?.range).toEqual({ from: '2026-12-06', to: '2026-12-10' });
    expect(getComparison('custom', { from: '2027-01-01', to: '2027-01-05' }, '2026-12-15')).toBeNull();
  });

  it('computes changes without dividing by zero', () => {
    expect(calcChange(150, 120)).toEqual({ diff: 30, direction: 'up', percentTenths: 250 });
    expect(calcChange(2, 3)).toEqual({ diff: -1, direction: 'down', percentTenths: 333 });
    expect(calcChange(5, 0).percentTenths).toBeNull();
    expect(calcChange(5, -10).percentTenths).toBeNull();
    expect(formatPercentTenths(125)).toBe('%12,5');
    expect(formatPercentTenths(-50)).toBe('-%5');
  });
});

describe('buildRevenueSeries', () => {
  it('shows empty days, ignores cancelled sales and finds the best day', () => {
    const sales = [
      sale('2026-12-02', [item('a', 1000)]),
      sale('2026-12-02', [item('a', 500)]),
      sale('2026-12-04', [item('a', 1200)]),
      sale('2026-12-04', [item('a', 9000)], { status: 'cancelled' }),
      // Only its debt was collected in the range, so it is not revenue
      sale('2026-11-20', [item('a', 7000)], { creditSettledBusinessDay: '2026-12-03', paymentMethod: 'credit' }),
    ];
    const series = buildRevenueSeries(sales, { from: '2026-12-01', to: '2026-12-31' }, '2026-12-05');
    expect(series?.size).toBe('day');
    expect(series?.buckets.map(b => b.totalKurus)).toEqual([0, 1500, 0, 1200, 0]);
    expect(series?.bestDay).toEqual({ day: '2026-12-02', totalKurus: 1500 });
  });

  it('is not drawn for a single day', () => {
    expect(buildRevenueSeries([], { from: '2026-12-01', to: '2026-12-01' }, '2026-12-05')).toBeNull();
    expect(buildRevenueSeries([], { from: '2026-12-05', to: '2026-12-31' }, '2026-12-05')).toBeNull();
  });

  it('switches to weeks and months without losing revenue or days', () => {
    const today = '2026-12-31';
    const cases = [
      { from: '2026-10-31', size: 'day' },
      { from: '2026-10-30', size: 'week' },
      { from: '2026-01-15', size: 'month' },
    ];
    for (const { from, size } of cases) {
      const range = { from, to: today };
      const sales = [sale(from, [item('a', 100)]), sale('2026-12-15', [item('a', 200)]), sale(today, [item('a', 300)])];
      const series = buildRevenueSeries(sales, range, today)!;
      expect(series.size).toBe(size);
      expect(series.buckets.reduce((s, b) => s + b.totalKurus, 0)).toBe(600);
      expect(series.buckets.reduce((s, b) => s + countDays(b), 0)).toBe(countDays(range));
    }
  });

  it('stays small when the year is mistyped', () => {
    const range = { from: '0002-01-01', to: '2026-12-31' };
    expect(buildRevenueSeries([], range, '2026-12-31')).toBeNull();
    expect(buildRevenueSeries([sale('2026-12-01', [item('a', 100)])], range, '2026-12-31')?.buckets).toHaveLength(31);
  });
});

describe('product profit', () => {
  it('shares the sale total exactly, whatever the discount and rounding', () => {
    for (let totalKurus = 0; totalKurus <= 1100; totalKurus += 7) {
      const items = [
        item('a', 333),
        item('b', 333, { lineCostKurus: 100 }),
        item('c', 1),
        item('d', 334, { lineCostKurus: 50 }),
      ];
      const s = sale('2026-12-01', items, { totalKurus });
      const lines = allocateSaleRevenue(s);
      expect(lines.reduce((sum, l) => sum + l.revenueKurus, 0)).toBe(totalKurus);
      expect(lines.every(l => l.revenueKurus >= 0)).toBe(true);

      const { totals } = buildProductProfit([s], [], ALL);
      const summary = summarizeSales([s], ALL);
      expect(totals.revenueKurus).toBe(summary.completedTotal);
      expect(totals.profitKurus).toBe(summary.knownProfitTotal);
    }
  });

  it('groups by product and unit, custom items by name, and keeps cancelled sales out', () => {
    const sales = [
      sale('2026-12-01', [item('p1', 1000, { productNameSnapshot: 'Eski Ad', lineCostKurus: 600 })]),
      sale('2026-12-02', [item('p1', 2000, { productNameSnapshot: 'Eski Ad' })]),
      sale('2026-12-02', [
        item('p1', 500, { priceUnitSnapshot: 'piece', quantityPieces: 2, quantityGramTenths: 0 }),
        item('custom-1', 300, { isCustom: true, productNameSnapshot: 'Poşet', priceUnitSnapshot: 'piece' }),
        item('custom-2', 400, { isCustom: true, productNameSnapshot: 'poşet ', priceUnitSnapshot: 'piece' }),
      ]),
      sale('2026-12-02', [item('p2', 9000)], { status: 'cancelled' }),
      sale('2026-12-02', [item('gone', 100, { productNameSnapshot: 'Silinen' })]),
    ];
    const products = [
      product('p1', 'Yeni Ad'),
      product('p2', 'Hiç Satılmayan'),
      product('p3', 'Pasif', { isActive: false }),
    ];
    const { rows, unsold } = buildProductProfit(sales, products, { from: '2026-12-01', to: '2026-12-02' });
    expect(rows).toHaveLength(4);
    expect(rows.find(r => r.key === 'product:p1:g')).toMatchObject({
      name: 'Yeni Ad',
      totalGramTenths: 2000,
      saleCount: 2,
      revenueKurus: 3000,
      knownRevenueKurus: 1000,
      profitKurus: 400,
    });
    expect(rows.find(r => r.key === 'product:p1:piece')).toMatchObject({ totalPieces: 2, revenueKurus: 500 });
    expect(rows.find(r => !r.productId)).toMatchObject({ revenueKurus: 700, saleCount: 1 });
    expect(rows.find(r => r.productId === 'gone')).toMatchObject({ name: 'Silinen' });
    expect(rows.find(r => r.productId === 'gone')?.profitKurus).toBeUndefined();
    expect(unsold.map(p => p.id)).toEqual(['p2']);
    expect(sortProductRows(rows, 'profit')[0]?.key).toBe('product:p1:g');
  });

  it('takes the discount off the best sellers of the summary too', () => {
    const s = sale('2026-12-01', [item('a', 1000), item('b', 1000)], { discountKurus: 1000, totalKurus: 1000 });
    expect(summarizeSales([s], ALL).topProducts.map(p => p.totalKurus)).toEqual([500, 500]);
  });

  it('keeps products with the same name apart in the summary and joins renamed ones', () => {
    const summary = summarizeSales(
      [
        sale('2026-12-01', [item('a', 100, { productNameSnapshot: 'Peynir' })]),
        sale('2026-12-02', [item('a', 100, { productNameSnapshot: 'Ezine Peyniri' })]),
        sale('2026-12-02', [item('b', 50, { productNameSnapshot: 'Peynir' })]),
      ],
      ALL,
    );
    expect(summary.topProducts.map(p => [p.name, p.totalKurus])).toEqual([
      ['Ezine Peyniri', 200],
      ['Peynir', 50],
    ]);
  });
});

describe('RevenueChart', () => {
  it('gives every value by keyboard, buttons and as a list', () => {
    const sales = [sale('2026-12-02', [item('a', 123_400)])];
    const series = buildRevenueSeries(sales, { from: '2026-12-01', to: '2026-12-03' }, '2026-12-31')!;
    render(<RevenueChart series={series} />);
    const plot = screen.getByRole('slider');
    expect(plot).toHaveAttribute('aria-valuetext', '03.12.2026 Perşembe: satış yok');
    fireEvent.keyDown(plot, { key: 'ArrowLeft' });
    expect(plot).toHaveAttribute('aria-valuetext', '02.12.2026 Çarşamba: 1.234,00 TL · 1 satış');
    fireEvent.click(screen.getByRole('button', { name: 'Önceki gün' }));
    expect(plot).toHaveAttribute('aria-valuenow', '1');
    expect(screen.getByRole('button', { name: 'Önceki gün' })).toBeDisabled();
    expect(screen.getByText(/En iyi gün/)).toHaveTextContent('02.12.2026 Çarşamba, 1.234,00 TL');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
  });
});

describe('report pages', () => {
  const today = getBusinessDay(Date.now(), 0);
  const handlers = () => ({ onOk: vi.fn(), onErr: vi.fn(), askConfirm: vi.fn() });

  beforeEach(async () => {
    vi.mocked(downloadBlob).mockClear();
    await Promise.all(db.tables.map(t => t.clear()));
    await ensureDefaults();
  });

  it('compares today with the whole of yesterday', async () => {
    await db.sales.bulkAdd([
      sale(today, [item('a', 15_000, { lineCostKurus: 10_000 })]),
      sale(shiftDay(today, -1), [item('a', 20_000, { lineCostKurus: 10_000 })]),
    ]);
    render(<SalesPage {...handlers()} />);
    const box = await screen.findByRole('region', { name: 'Önceki dönemle karşılaştırma' });
    expect(box).toHaveTextContent('Dünün tamamına göre');
    expect(box).toHaveTextContent('50,00 TL (%25) az');
    expect(box).toHaveTextContent('50,00 TL (%50) az');
    expect(box).toHaveTextContent('Aynı');
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Son 7 Gün' }));
    expect(await screen.findByRole('slider')).toHaveAttribute('aria-valuemax', '7');
    expect(await screen.findByText(/önceki dönemde satış yok/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Son 1000' }));
    await waitFor(() => expect(screen.getByText('2 kayıt')).toBeInTheDocument());
    expect(screen.queryByText(/önceki dönemde satış yok/)).not.toBeInTheDocument();
  });

  it('does not compare profit when one side has no cost', async () => {
    await db.sales.bulkAdd([
      sale(today, [item('a', 15_000, { lineCostKurus: 10_000 })]),
      sale(shiftDay(today, -1), [item('a', 20_000)]),
    ]);
    render(<SalesPage {...handlers()} />);
    expect(await screen.findByText(/iki dönemde de alış fiyatı/)).toBeInTheDocument();
  });

  it('counts waste only for the days covered by the last sales', async () => {
    const waste = (id: string, createdAt: number, costKurusSnapshot: number) => ({
      id,
      productId: 'a',
      productNameSnapshot: 'a',
      type: 'waste' as const,
      quantityDelta: -10,
      unit: 'g' as const,
      costKurusSnapshot,
      createdAt,
    });
    await db.sales.add(sale(today, [item('a', 15_000)]));
    await db.stockMovements.bulkAdd([waste('w1', Date.now(), 300), waste('w2', Date.now() - 40 * 86_400_000, 5000)]);
    render(<SalesPage {...handlers()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Son 1000' }));
    await waitFor(() => expect(screen.getByText(/Fire\/Zayiat/)).toHaveTextContent('3,00 TL'));
  });

  it('does not show all history when a custom date is cleared', async () => {
    await db.sales.bulkAdd([sale(today, [item('a', 15_000)]), sale('2020-01-01', [item('a', 99_000)])]);
    render(<SalesPage {...handlers()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tarih Seç' }));
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByText('1 kayıt')).toBeInTheDocument());
  });

  it('lists product profit, missing costs and unsold products, and exports them', async () => {
    await db.products.bulkAdd([product('p1', 'Kaşar'), product('p2', 'Zeytin'), product('p3', 'Bal')]);
    await db.sales.add(
      sale(today, [item('p1', 10_000, { lineCostKurus: 6000 }), item('p2', 10_000)], {
        discountKurus: 2000,
        totalKurus: 18_000,
      }),
    );
    const h = handlers();
    render(<ProductProfitPage {...h} />);
    expect(await screen.findByText('alış fiyatı yok')).toBeInTheDocument();
    const row = screen.getByText('Kaşar').closest('.list-row')!;
    expect(row).toHaveTextContent('90,00 TL');
    expect(row).toHaveTextContent('30,00 TL');
    expect(row).toHaveTextContent('%33,3');
    expect(screen.getByText('Bal')).toBeInTheDocument();
    expect(screen.getByText('Bu dönemde satılmayanlar')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'CSV İndir' }));
    const csv = await vi.mocked(downloadBlob).mock.calls[0]![0].text();
    expect(csv).toContain('Kaşar;100,0;g;1;90,00;90,00;60,00;30,00;33,3;');
    expect(csv).toContain('Zeytin;100,0;g;1;90,00;0,00;;;;alış fiyatı yok');

    fireEvent.change(screen.getByLabelText('Ürün ara'), { target: { value: 'zey' } });
    await waitFor(() => expect(screen.queryByText('Kaşar')).not.toBeInTheDocument());
    expect(screen.getByText('Zeytin')).toBeInTheDocument();
  });
});
