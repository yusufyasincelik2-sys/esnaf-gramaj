// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureDefaults, type CartItem, type Sale } from '../db';
import { SalesPage } from '../pages/SalesPage';
import { getBusinessDay } from '../utils/date';

const handlers = () => ({ onOk: vi.fn(), onErr: vi.fn(), askConfirm: vi.fn() });

function cashSale(seq: number, productName: string, totalKurus: number): Sale {
  const now = Date.now();
  const businessDay = getBusinessDay(now, 0);
  const item: CartItem = {
    id: `ci-${seq}`,
    productId: `p-${seq}`,
    productNameSnapshot: productName,
    categoryNameSnapshot: 'Şarküteri',
    priceUnitSnapshot: 'kg',
    unitPrice10kSnapshot: totalKurus * 100,
    quantityGramTenths: 10_000,
    quantityPieces: 0,
    lineTotalKurus: totalKurus,
  };
  return {
    id: `s-${seq}`,
    saleNo: `${businessDay.replace(/-/g, '')}-000${seq}`,
    createdAt: now,
    businessDay,
    items: [item],
    subtotalKurus: totalKurus,
    discountKurus: 0,
    roundingKurus: 0,
    totalKurus,
    paymentMethod: 'cash',
    status: 'completed',
  };
}

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
});

afterEach(() => {
  cleanup();
});

describe('SalesPage', () => {
  it('keeps period totals unchanged while the list is being searched', async () => {
    await db.sales.bulkAdd([cashSale(1, 'Beyaz Peynir', 14_000), cashSale(2, 'Dana Sucuk', 65_000)]);
    const { container } = render(<SalesPage {...handlers()} />);
    const totals = () => container.querySelector('.summary-grid')?.textContent ?? '';
    await waitFor(() => expect(totals()).toContain('790,00 TL'));

    fireEvent.change(screen.getByLabelText(/müşteri notu ara/), { target: { value: 'sucuk' } });
    await waitFor(() => expect(screen.getByText('1 kayıt')).toBeInTheDocument());
    expect(totals()).toContain('790,00 TL');
  });
});
