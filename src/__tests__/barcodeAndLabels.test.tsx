// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, db, ensureDefaults, type Product, type Settings } from '../db';
import { LabelsPage } from '../pages/LabelsPage';
import { ProductsPage } from '../pages/ProductsPage';
import { SalePage } from '../pages/SalePage';
import { ShoppingListPage } from '../pages/ShoppingListPage';
import { saveProduct, type SaveProductInput } from '../services/productService';
import {
  buildShoppingMessage,
  getSelectedTexts,
  getShoppingLines,
  resetShoppingDraft,
} from '../services/shoppingList';

const handlers = () => ({ onOk: vi.fn(), onErr: vi.fn(), askConfirm: vi.fn() });

function product(id: string, name: string, patch: Partial<Product> = {}): Product {
  return {
    id,
    categoryId: 'cat-diger',
    name,
    unitPrice10k: 250_000,
    priceUnit: 'piece',
    isFavorite: false,
    isActive: true,
    sortOrder: 1,
    trackStock: false,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function input(patch: Partial<SaveProductInput> = {}): SaveProductInput {
  return {
    editingId: null,
    name: 'Ayran',
    categoryId: 'cat-diger',
    unitPrice10k: 250_000,
    priceUnit: 'piece',
    isFavorite: false,
    isActive: true,
    trackStock: false,
    ...patch,
  };
}

// jsdom has no layout, so it lacks this; the page scrolls shortly after a product is chosen
Element.prototype.scrollIntoView = () => {};

let clock = 10_000;
/** Presses the keys with the given gap on the focused element; returns the Enter event. */
function typeKeys(text: string, gapMs: number, target: Element = document.activeElement ?? document.body) {
  let last: Event | null = null;
  clock += 1000;
  for (const key of [...text, 'Enter']) {
    const event = createEvent.keyDown(target, { key });
    Object.defineProperty(event, 'timeStamp', { value: clock });
    fireEvent(target, event);
    clock += gapMs;
    last = event;
  }
  return last!;
}

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
  resetShoppingDraft();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('product barcode', () => {
  it('is trimmed, unique across products and can be cleared', async () => {
    await saveProduct(input({ barcode: ' 8690001 ' }));
    const ayran = (await db.products.toArray())[0]!;
    expect(ayran.barcode).toBe('8690001');

    await expect(saveProduct(input({ name: 'Süt', barcode: '8690001' }))).rejects.toThrow('"Ayran"');
    expect(await db.products.count()).toBe(1);

    await saveProduct(input({ editingId: ayran.id, barcode: '8690001' }));
    await saveProduct(input({ editingId: ayran.id }));
    expect((await db.products.get(ayran.id))?.barcode).toBe('8690001');
    await saveProduct(input({ editingId: ayran.id, barcode: '' }));
    expect(await db.products.get(ayran.id)).not.toHaveProperty('barcode');
    await saveProduct(input({ name: 'Süt', barcode: '8690001' }));
  });

  it('rejects wrong lengths and characters', async () => {
    for (const barcode of ['123', '1'.repeat(33), '12 34', 'şeker']) {
      await expect(saveProduct(input({ barcode }))).rejects.toThrow('Barkod 4-32 karakter');
    }
  });

  it('is saved from the form, and Enter in the field does not submit', async () => {
    const h = handlers();
    render(<ProductsPage {...h} settings={createDefaultSettings()} />);
    const field = await screen.findByLabelText(/Barkod \(opsiyonel\)/);
    fireEvent.change(screen.getByLabelText(/Ürün adı/), { target: { value: 'Ayran' } });
    fireEvent.change(screen.getByLabelText(/Satış fiyatı/), { target: { value: '25' } });
    fireEvent.change(field, { target: { value: '8690001' } });
    // fireEvent returns false when the default action (form submit) was prevented
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);

    await waitFor(() => expect(screen.getByLabelText(/Kategori \*/)).not.toHaveValue(''));
    fireEvent.click(screen.getByRole('button', { name: 'Ürün Ekle' }));
    await waitFor(() => expect(h.onOk).toHaveBeenCalledWith('Ürün eklendi.'));
    expect((await db.products.toArray())[0]?.barcode).toBe('8690001');

    fireEvent.change(screen.getByLabelText('Ürün, kategori veya barkod ara'), { target: { value: '90001' } });
    expect(await screen.findByText(/Barkod: 8690001/)).toBeInTheDocument();
  });
});

describe('barcode on the sale screen', () => {
  async function openSale(settings: Settings = createDefaultSettings()) {
    await db.products.bulkPut([
      product('p-ayran', 'Ayran', { barcode: '8690001' }),
      product('p-kasar', 'Kaşar', { barcode: 'KASAR-1', priceUnit: 'kg' }),
      product('p-eski', 'Eski Ürün', { barcode: '8690003', isActive: false }),
    ]);
    const h = handlers();
    render(<SalePage {...h} settings={settings} onGoProducts={vi.fn()} />);
    await screen.findByRole('button', { name: /Ayran/ });
    return h;
  }
  const cartItems = async () => (await db.cart.get('active'))?.items ?? [];

  it('counts every quick scan of a piece product and offers undo', async () => {
    const h = await openSale();
    act(() => {
      typeKeys('8690001', 5);
      typeKeys('8690001', 5);
      typeKeys('8690001', 5);
    });
    await waitFor(() => expect(h.onOk).toHaveBeenCalledTimes(3));
    expect(await cartItems()).toMatchObject([{ productId: 'p-ayran', quantityPieces: 3, lineTotalKurus: 7500 }]);

    h.onOk.mock.calls[2]![1]();
    await waitFor(async () => expect((await cartItems())[0]?.quantityPieces).toBe(2));
  });

  it('selects a weight product without adding it', async () => {
    const h = await openSale();
    typeKeys('KASAR-1', 5);
    await waitFor(() => expect(h.onOk).toHaveBeenCalledWith('Kaşar seçildi. Miktarı girin.'));
    expect(screen.getByRole('button', { name: /Kaşar/ })).toHaveAttribute('aria-pressed', 'true');
    expect(await cartItems()).toEqual([]);
  });

  it('reports unknown and passive barcodes', async () => {
    const h = await openSale();
    typeKeys('99999999', 5);
    await waitFor(() => expect(h.onErr).toHaveBeenCalledWith('Barkod bulunamadı: 99999999'));
    typeKeys('8690003', 5);
    await waitFor(() => expect(h.onErr).toHaveBeenCalledWith(expect.stringContaining('Eski Ürün pasif')));
    expect(await cartItems()).toEqual([]);
  });

  it('ignores slow typing and held keys, and leaves Enter to the focused button', async () => {
    const h = await openSale();
    const button = screen.getByRole('button', { name: /Ayran/ });
    button.focus();
    expect(typeKeys('8690001', 150).defaultPrevented).toBe(false);
    for (let i = 0; i < 6; i++) fireEvent.keyDown(button, { key: '1', repeat: true });
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);

    expect(typeKeys('8690001', 5).defaultPrevented).toBe(true);
    await waitFor(() => expect(h.onOk).toHaveBeenCalledTimes(1));
    expect(h.onErr).not.toHaveBeenCalled();
  });

  it('does nothing in another input or while a dialog is open, but keeps Enter off the dialog button', async () => {
    const h = await openSale();
    fireEvent.click(screen.getByRole('button', { name: '+ Serbest Tutar' }));
    typeKeys('8690001', 5, screen.getByLabelText('Tutar TL'));

    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    expect(typeKeys('8690001', 5, dialog).defaultPrevented).toBe(true);
    dialog.remove();

    await new Promise(r => setTimeout(r, 50));
    expect(h.onOk).not.toHaveBeenCalled();
    expect(await cartItems()).toEqual([]);
  });

  it('acts on Enter in the search box and leaves a normal search alone', async () => {
    const h = await openSale();
    const search = screen.getByLabelText('Ürün ara');
    fireEvent.change(search, { target: { value: '8690001' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(search).toHaveValue('');
    await waitFor(() => expect(h.onOk).toHaveBeenCalledTimes(1));
    expect(await cartItems()).toMatchObject([{ productId: 'p-ayran', quantityPieces: 1 }]);

    fireEvent.change(search, { target: { value: 'kaş' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(search).toHaveValue('kaş');
    expect(screen.getByRole('button', { name: /Kaşar/ })).toBeInTheDocument();
    expect(h.onErr).not.toHaveBeenCalled();

    fireEvent.change(search, { target: { value: '8699999999999' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(h.onErr).toHaveBeenCalledWith('Barkod bulunamadı: 8699999999999'));
    expect(search).toHaveValue('');
  });
});

describe('shopping list', () => {
  const stocked = [
    product('a', 'Zeytin', { trackStock: true, priceUnit: 'kg', stockQty: -100, minStockQty: 10_000 }),
    product('b', 'Ayran', { trackStock: true, stockQty: 5, minStockQty: 5 }),
    product('c', 'Süt', { trackStock: true, stockQty: 6, minStockQty: 5 }),
    product('d', 'Bal', { trackStock: true, stockQty: 1 }),
    product('e', 'Çay', { trackStock: true, isActive: false, stockQty: 0 }),
    product('f', 'Tuz', { stockQty: 0 }),
    product('g', 'Un', { trackStock: true }),
  ];

  it('lists finished products first, then low ones', () => {
    const lines = getShoppingLines(stocked);
    expect(lines.map(l => [l.product.name, l.isOut])).toEqual([['Un', true], ['Zeytin', true], ['Ayran', false]]);
    const texts = getSelectedTexts(lines, {
      uncheckedIds: ['g'],
      quantities: { a: ' 5 kg ', b: '' },
      extras: [{ id: 'x', text: 'Poşet', checked: true }, { id: 'y', text: 'Bant', checked: false }],
      supplierId: '',
    });
    expect(buildShoppingMessage(texts, '31.12.2026', 'Yıldız Market')).toBe(
      'Yıldız Market\nAlınacaklar (31.12.2026)\n- Zeytin: 5 kg\n- Ayran\n- Poşet',
    );
  });

  it('sends the ticked lines to the chosen supplier and survives leaving the tab', async () => {
    await db.products.bulkPut(stocked);
    await db.suppliers.bulkPut([
      { id: 's1', name: 'Toptancı Ali', phone: '0532 111 22 33', isActive: true, createdAt: 1, updatedAt: 1 },
      { id: 's2', name: 'Telefonsuz', isActive: true, createdAt: 1, updatedAt: 1 },
    ]);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const settings = { ...createDefaultSettings(), stockEnabled: true };
    const first = render(<ShoppingListPage {...handlers()} settings={settings} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Un/ }));
    fireEvent.change(screen.getByLabelText('Zeytin alınacak miktar'), { target: { value: '5 kg' } });
    fireEvent.change(screen.getByLabelText('Listeye başka bir şey ekle'), { target: { value: 'Poşet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ekle' }));
    first.unmount();

    render(<ShoppingListPage {...handlers()} settings={settings} />);
    expect(await screen.findByRole('checkbox', { name: /Un/ })).not.toBeChecked();
    await screen.findByRole('option', { name: 'Toptancı Ali' });
    expect(screen.queryByRole('option', { name: 'Telefonsuz' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'WhatsApp ile Gönder' }));
    expect(open.mock.calls[0]![0]).toContain('https://wa.me/?text=');

    fireEvent.change(screen.getByLabelText('Kime gönderilecek'), { target: { value: 's1' } });
    fireEvent.click(screen.getByRole('button', { name: 'WhatsApp ile Gönder' }));
    const [url, , features] = open.mock.calls[1]!;
    expect(url).toContain('https://wa.me/905321112233?text=');
    expect(features).toContain('noopener');
    expect(decodeURIComponent(String(url))).toMatch(/- Zeytin: 5 kg\n- Ayran\n- Poşet$/);
  });

  it('explains how to turn stock tracking on', async () => {
    render(<ShoppingListPage {...handlers()} settings={{ ...createDefaultSettings(), stockEnabled: false }} />);
    expect(await screen.findByText(/Ayarlar’dan stok takibini açın/)).toBeInTheDocument();
  });
});

describe('price labels', () => {
  it('prints only the selected products and cleans up afterwards', async () => {
    await db.products.bulkPut([
      product('p1', 'Kaşar', { priceUnit: 'kg', unitPrice10k: 3_505_500 }),
      product('p2', 'Ayran'),
      product('p3', 'Ayva', { priceUnit: 'kg' }),
      product('p4', 'Ayçekirdeği', { isActive: false }),
    ]);
    const print = vi.fn(() => expect(document.body).toHaveClass('printing-labels'));
    vi.stubGlobal('print', print);
    const h = handlers();
    const { unmount } = render(
      <LabelsPage {...h} settings={{ ...createDefaultSettings(), businessName: 'Yıldız Market' }} />,
    );
    await screen.findByRole('checkbox', { name: /Kaşar/ });
    const sheet = () => within(screen.getByTestId('label-sheet'));
    fireEvent.click(screen.getByRole('button', { name: 'Yazdır' }));
    expect(h.onErr).toHaveBeenCalled();
    expect(print).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: /Kaşar/ }));
    expect(sheet().getByText('350,55')).toBeInTheDocument();
    expect(sheet().getByText('100 g: 35,06 TL')).toBeInTheDocument();
    expect(sheet().getByText('Yıldız Market')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /İşletme adını yaz/ }));
    expect(sheet().queryByText('Yıldız Market')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Etiket için ürün ara'), { target: { value: 'ay' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görünenleri Seç' }));
    expect(screen.getByText('3 seçili')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Yazdır (3 etiket)' }));
    expect(print).toHaveBeenCalledTimes(1);
    fireEvent(window, new Event('afterprint'));
    expect(document.body).not.toHaveClass('printing-labels');

    fireEvent.click(screen.getByRole('button', { name: 'Yazdır (3 etiket)' }));
    unmount();
    expect(document.body).not.toHaveClass('printing-labels');
    vi.unstubAllGlobals();
  });
});
