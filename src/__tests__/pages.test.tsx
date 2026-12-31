// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, db, ensureDefaults, type CartItem, type Product, type Sale } from '../db';
import { CashPage } from '../pages/CashPage';
import { CreditPage } from '../pages/CreditPage';
import { ProductsPage } from '../pages/ProductsPage';
import { SalesPage } from '../pages/SalesPage';
import { SettingsPage } from '../pages/SettingsPage';
import { getBusinessDay } from '../utils/date';
import { whatsAppPhone } from '../utils/phone';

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

window.scrollTo = () => {}; // not in jsdom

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

describe('ProductsPage', () => {
  const product: Product = {
    id: 'p-neg',
    categoryId: 'cat-diger',
    name: 'Beyaz Peynir',
    unitPrice10k: 2_800_000,
    priceUnit: 'kg',
    isFavorite: false,
    isActive: true,
    sortOrder: 1,
    trackStock: true,
    stockQty: -5055,
    createdAt: 1,
    updatedAt: 1,
  };

  async function openEditor() {
    await db.products.put(product);
    const h = handlers();
    render(<ProductsPage {...h} settings={{ ...createDefaultSettings(), stockEnabled: true }} />);
    fireEvent.click(await screen.findByRole('button', { name: /Düzenle/ }));
    return h;
  }

  it('updates the price of a product whose stock is negative, leaving stock as it is', async () => {
    const h = await openEditor();
    expect(screen.getByLabelText(/Mevcut stok/)).toHaveValue('-505,5');
    // A sale made while the form is open must not be overwritten either.
    await db.products.update('p-neg', { stockQty: -6000 });
    fireEvent.change(screen.getByLabelText(/Satış fiyatı/), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(h.onOk).toHaveBeenCalled());
    expect(h.onErr).not.toHaveBeenCalled();
    expect(await db.products.get('p-neg')).toMatchObject({ unitPrice10k: 3_000_000, stockQty: -6000 });
    expect(await db.stockMovements.count()).toBe(0);
  });

  it('does not undo prices changed elsewhere while the form was open', async () => {
    const h = await openEditor();
    await db.products.update('p-neg', { unitPrice10k: 3_100_000, costPrice10k: 2_000_000 });
    await screen.findByText(/310,00/);
    fireEvent.change(screen.getByLabelText(/Ürün adı/), { target: { value: 'Ezine Peyniri' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(h.onOk).toHaveBeenCalled());
    expect(await db.products.get('p-neg')).toMatchObject({
      name: 'Ezine Peyniri',
      unitPrice10k: 3_100_000,
      costPrice10k: 2_000_000,
    });
  });

  it('still rejects a negative stock value typed by hand', async () => {
    const h = await openEditor();
    fireEvent.change(screen.getByLabelText(/Mevcut stok/), { target: { value: '-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(h.onErr).toHaveBeenCalledWith('Stok gramajı geçersiz.'));
  });
});

describe('SettingsPage', () => {
  it('saves the stock switch at once without dropping unsaved input', async () => {
    const h = handlers();
    const settings = createDefaultSettings();
    const stats = { categories: 1, products: 0, sales: 0 };
    const { rerender } = render(<SettingsPage {...h} stats={stats} settings={settings} />);
    fireEvent.change(screen.getByLabelText(/İşletme adı/), { target: { value: 'Yeni Ad' } });
    fireEvent.click(screen.getByLabelText(/Stok takibi aktif/));
    await waitFor(() => expect(h.onOk).toHaveBeenCalledWith('Stok takibi açıldı.'));
    const saved = await db.settings.get('main');
    expect(saved?.stockEnabled).toBe(true);
    rerender(<SettingsPage {...h} stats={stats} settings={{ ...settings, stockEnabled: true }} />);
    expect(screen.getByLabelText(/İşletme adı/)).toHaveValue('Yeni Ad');
    expect(screen.getByLabelText(/Stok takibi aktif/)).toBeChecked();
  });

  it('keeps unsaved input when only the backup date changes', () => {
    const stats = { categories: 0, products: 0, sales: 0 };
    const settings = createDefaultSettings();
    const h = handlers();
    const { rerender } = render(<SettingsPage {...h} stats={stats} settings={settings} />);
    fireEvent.change(screen.getByLabelText(/İşletme adı/), { target: { value: 'Test Dükkan' } });

    rerender(<SettingsPage {...h} stats={stats} settings={{ ...settings, lastBackupAt: 123 }} />);
    expect(screen.getByLabelText(/İşletme adı/)).toHaveValue('Test Dükkan');

    rerender(<SettingsPage {...h} stats={stats} settings={{ ...settings, businessName: 'Yedekten Gelen' }} />);
    expect(screen.getByLabelText(/İşletme adı/)).toHaveValue('Yedekten Gelen');
  });
});

describe('CreditPage', () => {
  it('assigns an older credit to a new customer and takes a partial payment', async () => {
    await db.sales.add({ ...cashSale(1, 'Kaşar', 50_000), paymentMethod: 'credit', creditNote: 'Ahmet' });
    const h = handlers();
    render(<CreditPage {...h} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Müşteriye Bağla' }));
    fireEvent.click(await screen.findByRole('button', { name: '+ Yeni müşteri: Ahmet' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ahmet' }));
    await waitFor(() => expect(screen.queryByText('Müşterisi Seçilmemiş Veresiyeler')).not.toBeInTheDocument());

    fireEvent.change(await screen.findByLabelText('Tutar (TL)'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tahsilatı Kaydet' }));
    expect(await screen.findByText('300,00 TL')).toBeInTheDocument();
    expect(h.onErr).not.toHaveBeenCalled();
    expect(await db.creditPayments.toArray()).toMatchObject([{ amountKurus: 20_000, method: 'cash' }]);
  });

  it('formats Turkish mobile numbers for WhatsApp and ignores anything else', () => {
    expect(whatsAppPhone('0555 123 45 67')).toBe('905551234567');
    expect(whatsAppPhone('+90 555 123 45 67')).toBe('905551234567');
    expect(whatsAppPhone('0212 123 45 67')).toBe('');
    expect(whatsAppPhone(undefined)).toBe('');
  });
});

describe('CashPage', () => {
  it('records an expense, shows the shortage and closes the day', async () => {
    await db.sales.add(cashSale(1, 'Kaşar', 100_000));
    const h = handlers();
    render(<CashPage {...h} askConfirm={(_, confirm) => confirm()} />);

    fireEvent.change(await screen.findByLabelText('Tutar (TL, nakit)'), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toptancı' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(h.onOk).toHaveBeenCalledWith('Gider: 250,00 TL kaydedildi.'));

    fireEvent.change(screen.getByLabelText(/Gün başında/), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText(/Şimdi saydığınız/), { target: { value: '1.240' } });
    expect(await screen.findByText('10,00 TL eksik')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Günü Kapat' }));

    expect(await screen.findByText('Yeniden Aç')).toBeInTheDocument();
    expect(screen.getByText('Bu kapanışın yedeği henüz alınmadı.')).toBeInTheDocument();
    expect(await db.dayClosings.toArray()).toMatchObject([{ expectedKurus: 125_000, countedKurus: 124_000 }]);
    expect(h.onErr).not.toHaveBeenCalled();
  });
});
