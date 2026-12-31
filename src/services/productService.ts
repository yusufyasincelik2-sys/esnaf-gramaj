import { db, DEFAULT_QUICK_WEIGHTS, DEFAULT_TARE_PRESETS, uid, type Category, type Product } from '../db';
import { normalizeTr, type PriceUnit } from '../domain/money';

export interface SaveProductInput {
  editingId: string | null;
  name: string;
  categoryId: string;
  /** Empty text removes the barcode, undefined leaves it as it is. */
  barcode?: string;
  unitPrice10k: number;
  costPrice10k?: number;
  priceUnit: PriceUnit;
  isFavorite: boolean;
  isActive: boolean;
  trackStock: boolean;
  stockQty?: number;
  minStockQty?: number;
  defaultTareTenths?: number;
}

const BARCODE_PATTERN = /^[0-9A-Za-z-]{4,32}$/;

export async function findProductByBarcode(code: string): Promise<Product | undefined> {
  return db.products.filter(p => p.barcode === code).first();
}

/** Search match on the barcode; very short texts would match nearly every barcode. */
export function matchesBarcode(product: Product, normalizedQuery: string): boolean {
  return normalizedQuery.length >= 3 && normalizeTr(product.barcode ?? '').includes(normalizedQuery);
}

export async function saveProduct(input: SaveProductInput): Promise<{ priceChanged: boolean }> {
  const now = Date.now();
  let priceChanged = false;
  const barcode = input.barcode?.trim();
  if (barcode && !BARCODE_PATTERN.test(barcode)) {
    throw new Error('Barkod 4-32 karakter olmalı; yalnızca rakam, İngilizce harf ve tire kullanılabilir.');
  }

  await db.transaction('rw', [db.products, db.stockMovements], async () => {
    const existingList = await db.products.toArray();
    const dup = existingList.find(
      p => p.id !== input.editingId && p.categoryId === input.categoryId && normalizeTr(p.name) === normalizeTr(input.name),
    );
    if (dup) throw new Error(`"${input.name}" bu kategoride zaten var.`);

    const sameBarcode = barcode
      ? existingList.find(p => p.id !== input.editingId && p.barcode === barcode)
      : undefined;
    if (sameBarcode) {
      throw new Error(`Bu barkod "${sameBarcode.name}"${sameBarcode.isActive ? '' : ' (pasif)'} ürününde kayıtlı.`);
    }

    if (input.editingId) {
      const existing = await db.products.get(input.editingId);
      if (!existing) throw new Error('Ürün bulunamadı.');
      priceChanged = existing.unitPrice10k !== input.unitPrice10k || existing.priceUnit !== input.priceUnit;

      const prevStockType: 'g' | 'piece' = existing.priceUnit === 'piece' ? 'piece' : 'g';
      const nextStockType: 'g' | 'piece' = input.priceUnit === 'piece' ? 'piece' : 'g';
      const stockUnitChanged = prevStockType !== nextStockType;

      const prevStock = existing.stockQty ?? 0;
      const nextStock = input.trackStock
        ? (stockUnitChanged && input.stockQty === undefined ? 0 : (input.stockQty ?? prevStock))
        : existing.stockQty;

      if (input.trackStock && nextStock !== undefined && (nextStock !== prevStock || stockUnitChanged) && existing.trackStock) {
        await db.stockMovements.add({
          id: uid('sm-'),
          productId: existing.id,
          productNameSnapshot: input.name,
          type: 'adjustment',
          quantityDelta: stockUnitChanged ? nextStock : nextStock - prevStock,
          unit: nextStockType,
          note: stockUnitChanged ? 'Birim değişimi stok sıfırlama/güncelleme' : 'Ürün düzenlemeden stok güncellemesi',
          createdAt: now,
        });
      }

      const { barcode: savedBarcode, ...rest } = existing;
      const nextBarcode = barcode === undefined ? savedBarcode : barcode;
      await db.products.put({
        ...rest,
        ...(nextBarcode ? { barcode: nextBarcode } : {}),
        name: input.name,
        categoryId: input.categoryId,
        unitPrice10k: input.unitPrice10k,
        costPrice10k: input.costPrice10k,
        priceUnit: input.priceUnit,
        isFavorite: input.isFavorite,
        isActive: input.isActive,
        trackStock: input.trackStock,
        stockQty: input.trackStock ? nextStock : existing.stockQty,
        minStockQty: input.trackStock ? input.minStockQty : existing.minStockQty,
        defaultTareTenths: input.defaultTareTenths,
        updatedAt: now,
      });
    } else {
      const maxSort = existingList.reduce((m, p) => Math.max(m, p.sortOrder ?? 0), 0);
      const p: Product = {
        id: uid('p-'),
        categoryId: input.categoryId,
        name: input.name,
        ...(barcode ? { barcode } : {}),
        unitPrice10k: input.unitPrice10k,
        costPrice10k: input.costPrice10k,
        priceUnit: input.priceUnit,
        isFavorite: input.isFavorite,
        isActive: input.isActive,
        sortOrder: maxSort + 1,
        trackStock: input.trackStock,
        stockQty: input.stockQty,
        minStockQty: input.minStockQty,
        defaultTareTenths: input.defaultTareTenths,
        createdAt: now,
        updatedAt: now,
      };
      await db.products.add(p);
    }
  });

  return { priceChanged };
}

export async function deleteProduct(productId: string): Promise<void> {
  await db.products.delete(productId);
}

export async function toggleProductFavorite(productId: string, isFavorite: boolean): Promise<void> {
  await db.products.update(productId, { isFavorite, updatedAt: Date.now() });
}

export async function toggleProductActive(productId: string, isActive: boolean): Promise<void> {
  await db.products.update(productId, { isActive, updatedAt: Date.now() });
}

export async function moveProductOrder(productId: string, dir: -1 | 1): Promise<void> {
  await db.transaction('rw', db.products, async () => {
    const all = await db.products.toArray();
    const sorted = [...all].sort((a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999) || a.createdAt - b.createdAt);
    const idx = sorted.findIndex(p => p.id === productId);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return;
    const item = sorted[idx]!;
    sorted[idx] = sorted[swapIdx]!;
    sorted[swapIdx] = item;
    const now = Date.now();
    let order = 1;
    for (const p of sorted) {
      if ((p.sortOrder ?? 0) !== order) {
        await db.products.update(p.id, { sortOrder: order, updatedAt: now });
      }
      order++;
    }
  });
}

export async function bulkUpdateProductPrices(updates: Array<{ id: string; unitPrice10k: number }>): Promise<number> {
  if (updates.length === 0) return 0;
  const now = Date.now();
  let count = 0;
  await db.transaction('rw', db.products, async () => {
    for (const u of updates) {
      const prod = await db.products.get(u.id);
      if (!prod) continue;
      if (prod.unitPrice10k !== u.unitPrice10k) {
        await db.products.update(u.id, { unitPrice10k: u.unitPrice10k, updatedAt: now });
        count++;
      }
    }
  });
  return count;
}

export type SectorTemplateKey = 'manav' | 'sarkuteri' | 'kuruyemis' | 'kasap_aktar';

interface SectorPreset {
  label: string;
  quickWeights: number[];
  tarePresets: number[];
  categories: Array<{ name: string; color: string; items: Array<{ name: string; tl: number; unit: PriceUnit; fav?: boolean }> }>;
}

export const SECTOR_TEMPLATES: Record<SectorTemplateKey, SectorPreset> = {
  manav: {
    label: 'Manav',
    quickWeights: [250, 500, 1000, 2000],
    tarePresets: [10, 20, 35, 50],
    categories: [
      {
        name: 'Meyve',
        color: '#2f9e44',
        items: [
          { name: 'Elma', tl: 55, unit: 'kg', fav: true },
          { name: 'Muz', tl: 85, unit: 'kg', fav: true },
          { name: 'Portakal', tl: 45, unit: 'kg', fav: true },
          { name: 'Mandalin', tl: 50, unit: 'kg' },
          { name: 'Armut', tl: 75, unit: 'kg' },
        ],
      },
      {
        name: 'Sebze',
        color: '#0ca678',
        items: [
          { name: 'Domates', tl: 45, unit: 'kg', fav: true },
          { name: 'Salatalık', tl: 40, unit: 'kg', fav: true },
          { name: 'Patates', tl: 25, unit: 'kg', fav: true },
          { name: 'Kuru Soğan', tl: 22, unit: 'kg' },
          { name: 'Biber', tl: 60, unit: 'kg' },
          { name: 'Maydanoz', tl: 15, unit: 'piece' },
        ],
      },
    ],
  },
  sarkuteri: {
    label: 'Şarküteri & Peynirci',
    quickWeights: [100, 250, 500, 1000],
    tarePresets: [15, 25, 35, 50],
    categories: [
      {
        name: 'Peynir',
        color: '#f59f00',
        items: [
          { name: 'Beyaz Peynir', tl: 280, unit: 'kg', fav: true },
          { name: 'Taze Kaşar', tl: 350, unit: 'kg', fav: true },
          { name: 'Eski Kaşar', tl: 490, unit: 'kg' },
          { name: 'Tulum Peyniri', tl: 390, unit: 'kg' },
        ],
      },
      {
        name: 'Şarküteri',
        color: '#d9480f',
        items: [
          { name: 'Siyah Zeytin', tl: 240, unit: 'kg', fav: true },
          { name: 'Yeşil Zeytin', tl: 220, unit: 'kg' },
          { name: 'Dana Sucuk', tl: 650, unit: 'kg', fav: true },
          { name: 'Pastırma', tl: 1150, unit: 'kg' },
          { name: 'Tereyağı', tl: 420, unit: 'kg' },
        ],
      },
    ],
  },
  kuruyemis: {
    label: 'Kuruyemişçi',
    quickWeights: [100, 200, 250, 500],
    tarePresets: [10, 15, 25, 40],
    categories: [
      {
        name: 'Kuruyemiş',
        color: '#d9480f',
        items: [
          { name: 'Ayçekirdeği', tl: 140, unit: 'kg', fav: true },
          { name: 'Kavrulmuş Fındık', tl: 460, unit: 'kg', fav: true },
          { name: 'Antep Fıstığı', tl: 680, unit: 'kg', fav: true },
          { name: 'Badem İçi', tl: 490, unit: 'kg' },
          { name: 'Kaju', tl: 520, unit: 'kg' },
          { name: 'Karışık Lüks', tl: 480, unit: 'kg', fav: true },
        ],
      },
      {
        name: 'Kuru Meyve',
        color: '#ae3ec9',
        items: [
          { name: 'Kuru Kayısı', tl: 320, unit: 'kg' },
          { name: 'Sarı Leblebi', tl: 160, unit: 'kg' },
        ],
      },
    ],
  },
  kasap_aktar: {
    label: 'Aktar & Baharat',
    quickWeights: [25, 50, 100, 250],
    tarePresets: [5, 10, 15, 25],
    categories: [
      {
        name: 'Baharat',
        color: '#c92a2a',
        items: [
          { name: 'Pul Biber', tl: 320, unit: 'kg', fav: true },
          { name: 'Karabiber', tl: 0.65, unit: 'g', fav: true },
          { name: 'Kimyon', tl: 0.45, unit: 'g' },
          { name: 'Kekik', tl: 0.4, unit: 'g' },
        ],
      },
      {
        name: 'Bitki Çayı',
        color: '#2b8a3e',
        items: [
          { name: 'Ihlamur', tl: 1.4, unit: 'g', fav: true },
          { name: 'Adaçayı', tl: 0.55, unit: 'g' },
          { name: 'Zerdeçal', tl: 0.5, unit: 'g' },
        ],
      },
    ],
  },
};

export async function applySectorTemplate(key: SectorTemplateKey): Promise<{ addedProducts: number }> {
  const tpl = SECTOR_TEMPLATES[key];
  const now = Date.now();
  let addedProducts = 0;

  await db.transaction('rw', [db.categories, db.products, db.settings], async () => {
    const existingCats = await db.categories.toArray();
    const existingProds = await db.products.toArray();
    let nextSort = existingCats.filter(c => !c.isSystem).reduce((m, c) => Math.max(m, c.sortOrder), 0);

    for (const catDef of tpl.categories) {
      let cat: Category | undefined = existingCats.find(c => normalizeTr(c.name) === normalizeTr(catDef.name));
      if (!cat) {
        nextSort += 1;
        cat = {
          id: uid('cat-'),
          name: catDef.name,
          color: catDef.color,
          sortOrder: Math.min(nextSort, 9998),
          isSystem: false,
          createdAt: now,
        };
        await db.categories.add(cat);
        existingCats.push(cat);
      }

      for (const item of catDef.items) {
        const dup = existingProds.find(
          p => p.categoryId === cat!.id && normalizeTr(p.name) === normalizeTr(item.name),
        );
        if (dup) continue;
        const prod: Product = {
          id: uid('p-'),
          categoryId: cat.id,
          name: item.name,
          unitPrice10k: Math.round(item.tl * 10000),
          priceUnit: item.unit,
          isFavorite: Boolean(item.fav),
          isActive: true,
          sortOrder: existingProds.length + 1,
          trackStock: false,
          createdAt: now,
          updatedAt: now,
        };
        await db.products.add(prod);
        existingProds.push(prod);
        addedProducts++;
      }
    }

    await db.settings.update('main', {
      quickWeights: tpl.quickWeights ?? DEFAULT_QUICK_WEIGHTS,
      tarePresets: tpl.tarePresets ?? DEFAULT_TARE_PRESETS,
    });
  });

  return { addedProducts };
}
