import {
  createDefaultSettings,
  DEFAULT_QUICK_WEIGHTS,
  DEFAULT_TARE_PRESETS,
  type CartItem,
  type CashMovement,
  type Category,
  type CounterEntry,
  type CreditPayment,
  type Customer,
  type DayClosing,
  type DraftCart,
  type Product,
  type Purchase,
  type PurchaseItem,
  type Sale,
  type Settings,
  type StockMovement,
  type Supplier,
  type SupplierPayment,
} from '../db';
import { getBusinessDay } from './date';

export const CURRENT_SCHEMA_VERSION = 8;
export const WARN_BACKUP_BYTES = 25 * 1024 * 1024; // 25 MB warning threshold
// Several busy years must fit, otherwise the shop's own backup could not be restored
export const MAX_BACKUP_BYTES = 256 * 1024 * 1024;
export const MAX_NESTING_DEPTH = 16;

const MAX_CATEGORIES = 500;
const MAX_PRODUCTS = 20_000;
const MAX_CARTS = 500;
const MAX_SALES = 400_000;
const MAX_STOCK_MOVEMENTS = 2_000_000;
const MAX_COUNTERS = 10_000;
const MAX_CUSTOMERS = 20_000;
const MAX_CREDIT_PAYMENTS = 200_000;
const MAX_CASH_MOVEMENTS = 200_000;
const MAX_DAY_CLOSINGS = 20_000;
const MAX_SUPPLIERS = 20_000;
const MAX_PURCHASES = 200_000;
const MAX_SUPPLIER_PAYMENTS = 200_000;

export interface BackupData {
  categories: Category[];
  products: Product[];
  cart: DraftCart[];
  settings: Settings[];
  sales: Sale[];
  stockMovements: StockMovement[];
  counters: CounterEntry[];
  customers: Customer[];
  creditPayments: CreditPayment[];
  cashMovements: CashMovement[];
  dayClosings: DayClosing[];
  suppliers: Supplier[];
  purchases: Purchase[];
  supplierPayments: SupplierPayment[];
}

export interface BackupPayload {
  schemaVersion: number;
  app: 'esnaf-gramaj';
  exportedAt: number;
  data: BackupData;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function assertSafeJsonDepth(node: unknown, depth = 0): void {
  if (depth > MAX_NESTING_DEPTH) {
    throw new Error('Yedek dosyası izin verilen derinlik sınırını aşıyor.');
  }
  if (Array.isArray(node)) {
    for (const item of node) assertSafeJsonDepth(item, depth + 1);
  } else if (isRecord(node)) {
    for (const key of Object.keys(node)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error(`Yedek dosyasında güvensiz anahtar tespit edildi: ${key}`);
      }
      assertSafeJsonDepth(node[key], depth + 1);
    }
  }
}

function asNonEmptyString(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) {
    throw new Error(`Yedek dosyasında geçersiz metin alanı: ${field}`);
  }
  return v;
}

function asFiniteInt(v: unknown, fallback?: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (fallback !== undefined) return fallback;
  throw new Error('Yedek dosyasında geçersiz sayısal alan var.');
}

function asEnum<T extends string>(v: unknown, allowed: readonly T[], fallback?: T): T {
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) {
    return v as T;
  }
  if (fallback !== undefined) return fallback;
  throw new Error(`Yedek dosyasında geçersiz değer: ${String(v)}`);
}

function normalizeCartItem(raw: unknown): CartItem {
  if (!isRecord(raw)) throw new Error('Sepet/satış kalemi bozuk.');
  const priceUnitSnapshot = asEnum(raw.priceUnitSnapshot, ['kg', 'g', 'piece'] as const);
  return {
    id: asNonEmptyString(raw.id, 'item.id'),
    productId: typeof raw.productId === 'string' ? raw.productId : '',
    productNameSnapshot: asNonEmptyString(raw.productNameSnapshot, 'item.productNameSnapshot'),
    categoryNameSnapshot: typeof raw.categoryNameSnapshot === 'string' && raw.categoryNameSnapshot.trim()
      ? raw.categoryNameSnapshot
      : 'Diğer',
    priceUnitSnapshot,
    unitPrice10kSnapshot: asFiniteInt(raw.unitPrice10kSnapshot),
    ...(typeof raw.costPrice10kSnapshot === 'number' && Number.isFinite(raw.costPrice10kSnapshot)
      ? { costPrice10kSnapshot: Math.trunc(raw.costPrice10kSnapshot) }
      : {}),
    quantityGramTenths: asFiniteInt(raw.quantityGramTenths, 0),
    ...(typeof raw.grossWeightTenths === 'number' && Number.isFinite(raw.grossWeightTenths)
      ? { grossWeightTenths: Math.trunc(raw.grossWeightTenths) }
      : {}),
    ...(typeof raw.tareWeightTenths === 'number' && Number.isFinite(raw.tareWeightTenths)
      ? { tareWeightTenths: Math.trunc(raw.tareWeightTenths) }
      : {}),
    quantityPieces: asFiniteInt(raw.quantityPieces, 0),
    lineTotalKurus: asFiniteInt(raw.lineTotalKurus, 0),
    ...(typeof raw.lineCostKurus === 'number' && Number.isFinite(raw.lineCostKurus)
      ? { lineCostKurus: Math.trunc(raw.lineCostKurus) }
      : {}),
    ...(raw.isCustom ? { isCustom: true } : {}),
  };
}

function normalizeCategory(raw: unknown): Category {
  if (!isRecord(raw)) throw new Error('Kategori kaydı bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'category.id'),
    name: asNonEmptyString(raw.name, 'category.name'),
    ...(typeof raw.color === 'string' ? { color: raw.color } : {}),
    sortOrder: asFiniteInt(raw.sortOrder, 1),
    isSystem: Boolean(raw.isSystem),
    createdAt: asFiniteInt(raw.createdAt, Date.now()),
  };
}

function normalizeProduct(raw: unknown, idx: number): Product {
  if (!isRecord(raw)) throw new Error('Ürün kaydı bozuk.');
  const now = Date.now();
  return {
    id: asNonEmptyString(raw.id, 'product.id'),
    categoryId: asNonEmptyString(raw.categoryId, 'product.categoryId'),
    name: asNonEmptyString(raw.name, 'product.name'),
    ...(typeof raw.barcode === 'string' && raw.barcode.trim() ? { barcode: raw.barcode.trim() } : {}),
    unitPrice10k: asFiniteInt(raw.unitPrice10k),
    ...(typeof raw.costPrice10k === 'number' && Number.isFinite(raw.costPrice10k)
      ? { costPrice10k: Math.trunc(raw.costPrice10k) }
      : {}),
    priceUnit: asEnum(raw.priceUnit, ['kg', 'g', 'piece'] as const),
    isFavorite: Boolean(raw.isFavorite),
    isActive: raw.isActive === undefined ? true : Boolean(raw.isActive),
    sortOrder: asFiniteInt(raw.sortOrder, idx + 1),
    trackStock: Boolean(raw.trackStock),
    ...(typeof raw.stockQty === 'number' && Number.isFinite(raw.stockQty)
      ? { stockQty: Math.trunc(raw.stockQty) }
      : {}),
    ...(typeof raw.minStockQty === 'number' && Number.isFinite(raw.minStockQty)
      ? { minStockQty: Math.trunc(raw.minStockQty) }
      : {}),
    ...(typeof raw.defaultTareTenths === 'number' && Number.isFinite(raw.defaultTareTenths)
      ? { defaultTareTenths: Math.trunc(raw.defaultTareTenths) }
      : {}),
    createdAt: asFiniteInt(raw.createdAt, now),
    updatedAt: asFiniteInt(raw.updatedAt, now),
  };
}

function normalizeCart(raw: unknown): DraftCart {
  if (!isRecord(raw)) throw new Error('Sepet kaydı bozuk.');
  if (!Array.isArray(raw.items)) throw new Error('Sepet kalem listesi bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'cart.id'),
    ...(typeof raw.label === 'string' ? { label: raw.label } : {}),
    items: raw.items.map(normalizeCartItem),
    discountType: asEnum(raw.discountType, ['none', 'tl', 'percent'] as const, 'none'),
    discountInput: typeof raw.discountInput === 'string' ? raw.discountInput : '',
    updatedAt: asFiniteInt(raw.updatedAt, Date.now()),
  };
}

function normalizeSale(raw: unknown): Sale {
  if (!isRecord(raw)) throw new Error('Satış kaydı bozuk.');
  if (!Array.isArray(raw.items)) throw new Error('Satış kalem listesi bozuk.');
  const items = raw.items.map(normalizeCartItem);
  const subtotalKurus = asFiniteInt(raw.subtotalKurus, items.reduce((s, it) => s + it.lineTotalKurus, 0));
  const discountKurus = asFiniteInt(raw.discountKurus, 0);
  const roundingKurus = asFiniteInt(raw.roundingKurus, 0);
  const totalKurus = asFiniteInt(raw.totalKurus, Math.max(0, subtotalKurus - discountKurus + roundingKurus));
  return {
    id: asNonEmptyString(raw.id, 'sale.id'),
    saleNo: asNonEmptyString(raw.saleNo, 'sale.saleNo'),
    createdAt: asFiniteInt(raw.createdAt),
    businessDay: asNonEmptyString(raw.businessDay, 'sale.businessDay'),
    items,
    subtotalKurus,
    discountType: asEnum(raw.discountType, ['none', 'tl', 'percent'] as const, 'none'),
    ...(typeof raw.discountValue === 'number' && Number.isFinite(raw.discountValue)
      ? { discountValue: raw.discountValue }
      : {}),
    discountKurus,
    roundingKurus,
    totalKurus,
    ...(typeof raw.costTotalKurus === 'number' && Number.isFinite(raw.costTotalKurus)
      ? { costTotalKurus: Math.trunc(raw.costTotalKurus) }
      : {}),
    ...(typeof raw.profitKurus === 'number' && Number.isFinite(raw.profitKurus)
      ? { profitKurus: Math.trunc(raw.profitKurus) }
      : {}),
    ...(raw.costCoverage !== undefined
      ? { costCoverage: asEnum(raw.costCoverage, ['full', 'partial', 'none'] as const, 'none') }
      : {}),
    ...(typeof raw.knownCostRevenueKurus === 'number' && Number.isFinite(raw.knownCostRevenueKurus)
      ? { knownCostRevenueKurus: Math.trunc(raw.knownCostRevenueKurus) }
      : {}),
    ...(typeof raw.knownCostTotalKurus === 'number' && Number.isFinite(raw.knownCostTotalKurus)
      ? { knownCostTotalKurus: Math.trunc(raw.knownCostTotalKurus) }
      : {}),
    paymentMethod: asEnum(raw.paymentMethod, ['cash', 'card', 'transfer', 'credit', 'split'] as const),
    ...(Array.isArray(raw.splitPayments)
      ? {
          splitPayments: raw.splitPayments
            .filter(isRecord)
            .map(sp => ({
              method: asEnum(sp.method, ['cash', 'card', 'transfer', 'credit'] as const),
              amountKurus: asFiniteInt(sp.amountKurus, 0),
            })),
        }
      : {}),
    ...(typeof raw.creditNote === 'string' && raw.creditNote.trim() ? { creditNote: raw.creditNote.trim() } : {}),
    ...(typeof raw.customerId === 'string' && raw.customerId ? { customerId: raw.customerId } : {}),
    ...(typeof raw.customerName === 'string' && raw.customerName ? { customerName: raw.customerName } : {}),
    ...(typeof raw.creditSettledAt === 'number' && Number.isFinite(raw.creditSettledAt)
      ? { creditSettledAt: Math.trunc(raw.creditSettledAt) }
      : {}),
    ...(raw.creditSettledMethod !== undefined
      ? { creditSettledMethod: asEnum(raw.creditSettledMethod, ['cash', 'card', 'transfer'] as const, 'cash') }
      : {}),
    ...(typeof raw.creditSettledBusinessDay === 'string' && raw.creditSettledBusinessDay.trim()
      ? { creditSettledBusinessDay: raw.creditSettledBusinessDay.trim() }
      : {}),
    status: asEnum(raw.status, ['completed', 'cancelled'] as const, 'completed'),
    ...(typeof raw.cancelledAt === 'number' && Number.isFinite(raw.cancelledAt)
      ? { cancelledAt: Math.trunc(raw.cancelledAt) }
      : {}),
  };
}

function normalizeCustomer(raw: unknown): Customer {
  if (!isRecord(raw)) throw new Error('Müşteri kaydı bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'customer.id'),
    name: asNonEmptyString(raw.name, 'customer.name'),
    ...(typeof raw.phone === 'string' && raw.phone ? { phone: raw.phone } : {}),
    ...(typeof raw.creditLimitKurus === 'number' && Number.isSafeInteger(raw.creditLimitKurus) && raw.creditLimitKurus >= 0
      ? { creditLimitKurus: raw.creditLimitKurus }
      : {}),
    isActive: raw.isActive === undefined ? true : Boolean(raw.isActive),
    createdAt: asFiniteInt(raw.createdAt, Date.now()),
    updatedAt: asFiniteInt(raw.updatedAt, Date.now()),
  };
}

function normalizeCreditPayment(raw: unknown): CreditPayment {
  if (!isRecord(raw)) throw new Error('Tahsilat kaydı bozuk.');
  const amountKurus = asFiniteInt(raw.amountKurus);
  if (amountKurus <= 0) throw new Error('Yedek dosyasında geçersiz tahsilat tutarı var.');
  return {
    id: asNonEmptyString(raw.id, 'creditPayment.id'),
    customerId: asNonEmptyString(raw.customerId, 'creditPayment.customerId'),
    amountKurus,
    method: asEnum(raw.method, ['cash', 'card', 'transfer'] as const),
    businessDay: asNonEmptyString(raw.businessDay, 'creditPayment.businessDay'),
    ...(typeof raw.note === 'string' && raw.note ? { note: raw.note } : {}),
    createdAt: asFiniteInt(raw.createdAt),
    ...(typeof raw.cancelledAt === 'number' && Number.isFinite(raw.cancelledAt)
      ? { cancelledAt: Math.trunc(raw.cancelledAt) }
      : {}),
  };
}

function asDay(v: unknown, field: string): string {
  const day = asNonEmptyString(v, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Yedek dosyasında geçersiz tarih: ${field}`);
  return day;
}

function normalizeCashMovement(raw: unknown): CashMovement {
  if (!isRecord(raw)) throw new Error('Kasa hareketi kaydı bozuk.');
  const amountKurus = asFiniteInt(raw.amountKurus);
  if (amountKurus <= 0) throw new Error('Yedek dosyasında geçersiz kasa hareketi tutarı var.');
  return {
    id: asNonEmptyString(raw.id, 'cashMovement.id'),
    type: asEnum(raw.type, ['expense', 'withdrawal', 'deposit', 'refund'] as const),
    amountKurus,
    businessDay: asDay(raw.businessDay, 'cashMovement.businessDay'),
    ...(typeof raw.note === 'string' && raw.note ? { note: raw.note } : {}),
    ...(raw.refundForDay !== undefined ? { refundForDay: asDay(raw.refundForDay, 'cashMovement.refundForDay') } : {}),
    ...(typeof raw.supplierPaymentId === 'string' && raw.supplierPaymentId ? { supplierPaymentId: raw.supplierPaymentId } : {}),
    createdAt: asFiniteInt(raw.createdAt),
    ...(typeof raw.cancelledAt === 'number' && Number.isFinite(raw.cancelledAt)
      ? { cancelledAt: Math.trunc(raw.cancelledAt) }
      : {}),
  };
}

function normalizeDayClosing(raw: unknown): DayClosing {
  if (!isRecord(raw)) throw new Error('Gün sonu kaydı bozuk.');
  const businessDay = asDay(raw.businessDay, 'dayClosing.businessDay');
  return {
    id: businessDay,
    businessDay,
    openingKurus: asFiniteInt(raw.openingKurus),
    cashSalesKurus: asFiniteInt(raw.cashSalesKurus),
    cashCollectedKurus: asFiniteInt(raw.cashCollectedKurus),
    depositsKurus: asFiniteInt(raw.depositsKurus),
    expensesKurus: asFiniteInt(raw.expensesKurus),
    withdrawalsKurus: asFiniteInt(raw.withdrawalsKurus),
    refundsKurus: asFiniteInt(raw.refundsKurus),
    expectedKurus: asFiniteInt(raw.expectedKurus),
    countedKurus: asFiniteInt(raw.countedKurus),
    takenKurus: asFiniteInt(raw.takenKurus),
    revenueKurus: asFiniteInt(raw.revenueKurus),
    cardKurus: asFiniteInt(raw.cardKurus),
    transferKurus: asFiniteInt(raw.transferKurus),
    creditGivenKurus: asFiniteInt(raw.creditGivenKurus),
    saleCount: asFiniteInt(raw.saleCount),
    ...(typeof raw.note === 'string' && raw.note ? { note: raw.note } : {}),
    closedAt: asFiniteInt(raw.closedAt),
  };
}

function asPositiveInt(v: unknown, label: string): number {
  const n = asFiniteInt(v);
  if (n <= 0 || !Number.isSafeInteger(n)) throw new Error(`Yedek dosyasında geçersiz ${label} var.`);
  return n;
}

function normalizeSupplier(raw: unknown): Supplier {
  if (!isRecord(raw)) throw new Error('Toptancı kaydı bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'supplier.id'),
    name: asNonEmptyString(raw.name, 'supplier.name'),
    ...(typeof raw.phone === 'string' && raw.phone ? { phone: raw.phone } : {}),
    isActive: raw.isActive === undefined ? true : Boolean(raw.isActive),
    createdAt: asFiniteInt(raw.createdAt, Date.now()),
    updatedAt: asFiniteInt(raw.updatedAt, Date.now()),
  };
}

function normalizePurchaseItem(raw: unknown): PurchaseItem {
  if (!isRecord(raw)) throw new Error('Mal alışı kalemi bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'purchaseItem.id'),
    productId: asNonEmptyString(raw.productId, 'purchaseItem.productId'),
    productNameSnapshot: asNonEmptyString(raw.productNameSnapshot, 'purchaseItem.productNameSnapshot'),
    unit: asEnum(raw.unit, ['g', 'piece'] as const),
    quantity: asPositiveInt(raw.quantity, 'alış miktarı'),
    lineTotalKurus: asPositiveInt(raw.lineTotalKurus, 'alış tutarı'),
    ...(raw.newCostPrice10k !== undefined ? { newCostPrice10k: asFiniteInt(raw.newCostPrice10k) } : {}),
    ...(raw.previousCostPrice10k !== undefined ? { previousCostPrice10k: asFiniteInt(raw.previousCostPrice10k) } : {}),
  };
}

function normalizePurchase(raw: unknown): Purchase {
  if (!isRecord(raw) || !Array.isArray(raw.items)) throw new Error('Mal alışı kaydı bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'purchase.id'),
    supplierId: asNonEmptyString(raw.supplierId, 'purchase.supplierId'),
    supplierName: asNonEmptyString(raw.supplierName, 'purchase.supplierName'),
    businessDay: asDay(raw.businessDay, 'purchase.businessDay'),
    items: raw.items.map(normalizePurchaseItem),
    totalKurus: asPositiveInt(raw.totalKurus, 'alış tutarı'),
    ...(typeof raw.note === 'string' && raw.note ? { note: raw.note } : {}),
    createdAt: asFiniteInt(raw.createdAt),
    ...(raw.cancelledAt !== undefined ? { cancelledAt: asFiniteInt(raw.cancelledAt) } : {}),
  };
}

function normalizeSupplierPayment(raw: unknown): SupplierPayment {
  if (!isRecord(raw)) throw new Error('Toptancı ödemesi kaydı bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'supplierPayment.id'),
    supplierId: asNonEmptyString(raw.supplierId, 'supplierPayment.supplierId'),
    ...(typeof raw.purchaseId === 'string' && raw.purchaseId ? { purchaseId: raw.purchaseId } : {}),
    amountKurus: asPositiveInt(raw.amountKurus, 'toptancı ödemesi'),
    method: asEnum(raw.method, ['cash', 'card', 'transfer'] as const),
    businessDay: asDay(raw.businessDay, 'supplierPayment.businessDay'),
    ...(typeof raw.note === 'string' && raw.note ? { note: raw.note } : {}),
    createdAt: asFiniteInt(raw.createdAt),
    ...(raw.cancelledAt !== undefined ? { cancelledAt: asFiniteInt(raw.cancelledAt) } : {}),
  };
}

/** Optional table: missing in older backups, but never silently dropped when malformed. */
function readTable<T>(value: unknown, label: string, max: number, normalize: (raw: unknown) => T): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`Yedek dosyasındaki ${label} listesi bozuk.`);
  if (value.length > max) throw new Error(`${label} sayısı üst sınırını aşıyor.`);
  return value.map(normalize);
}

function normalizeSettings(raw: unknown): Settings {
  const def = createDefaultSettings();
  if (!isRecord(raw)) throw new Error('Ayarlar kaydı bozuk.');
  const quickWeights = Array.isArray(raw.quickWeights)
    ? raw.quickWeights.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0).slice(0, 12)
    : DEFAULT_QUICK_WEIGHTS;
  const tarePresets = Array.isArray(raw.tarePresets)
    ? raw.tarePresets.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0).slice(0, 12)
    : DEFAULT_TARE_PRESETS;
  return {
    id: 'main',
    businessName: typeof raw.businessName === 'string' ? raw.businessName : def.businessName,
    businessPhone: typeof raw.businessPhone === 'string' ? raw.businessPhone : def.businessPhone,
    quickWeights: quickWeights.length > 0 ? quickWeights : [...DEFAULT_QUICK_WEIGHTS],
    tarePresets: tarePresets.length > 0 ? tarePresets : [...DEFAULT_TARE_PRESETS],
    dayStartHour: typeof raw.dayStartHour === 'number' && Number.isInteger(raw.dayStartHour) && raw.dayStartHour >= 0 && raw.dayStartHour <= 23
      ? raw.dayStartHour
      : 0,
    cashRounding: asEnum(raw.cashRounding, ['none', '0.50', '1.00'] as const, 'none'),
    stockEnabled: Boolean(raw.stockEnabled),
    negativeStockPolicy: asEnum(raw.negativeStockPolicy, ['warn', 'block'] as const, 'warn'),
    highContrast: Boolean(raw.highContrast),
    quickAddSingleTap: Boolean(raw.quickAddSingleTap),
    estimatedVatPercent: typeof raw.estimatedVatPercent === 'number' && Number.isFinite(raw.estimatedVatPercent) && raw.estimatedVatPercent >= 0 && raw.estimatedVatPercent <= 100
      ? raw.estimatedVatPercent
      : 0,
    creditEnabled: Boolean(raw.creditEnabled),
    creditRiskAccepted: Boolean(raw.creditRiskAccepted),
    ...(typeof raw.lastBackupAt === 'number' && Number.isFinite(raw.lastBackupAt)
      ? { lastBackupAt: Math.trunc(raw.lastBackupAt) }
      : {}),
  };
}

function normalizeStockMovement(raw: unknown): StockMovement {
  if (!isRecord(raw)) throw new Error('Stok hareketi kaydı bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'stockMovement.id'),
    productId: asNonEmptyString(raw.productId, 'stockMovement.productId'),
    productNameSnapshot: typeof raw.productNameSnapshot === 'string' ? raw.productNameSnapshot : '',
    type: asEnum(raw.type, ['in', 'sale', 'cancel_return', 'waste', 'adjustment'] as const),
    quantityDelta: asFiniteInt(raw.quantityDelta, 0),
    unit: asEnum(raw.unit, ['g', 'piece'] as const),
    ...(typeof raw.saleId === 'string' ? { saleId: raw.saleId } : {}),
    ...(typeof raw.purchaseId === 'string' ? { purchaseId: raw.purchaseId } : {}),
    ...(typeof raw.costKurusSnapshot === 'number' && Number.isFinite(raw.costKurusSnapshot)
      ? { costKurusSnapshot: Math.trunc(raw.costKurusSnapshot) }
      : {}),
    ...(typeof raw.note === 'string' ? { note: raw.note } : {}),
    createdAt: asFiniteInt(raw.createdAt, Date.now()),
  };
}

function normalizeCounter(raw: unknown): CounterEntry {
  if (!isRecord(raw)) throw new Error('Sayaç kaydı bozuk.');
  return {
    id: asNonEmptyString(raw.id, 'counter.id'),
    seq: Math.max(0, asFiniteInt(raw.seq, 0)),
  };
}

export const ARCHIVE_APP_ID = 'esnaf-gramaj-archive';

function parseSafeJson(rawText: string): unknown {
  if (rawText.length > MAX_BACKUP_BYTES) {
    throw new Error('Yedek dosyası çok büyük (256 MB sınırı aşıldı).');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText, (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error(`Yedek dosyasında güvensiz anahtar: ${key}`);
      }
      return value;
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('güvensiz anahtar')) throw err;
    throw new Error('Dosya geçerli bir JSON formatında değil.');
  }

  assertSafeJsonDepth(parsed);
  return parsed;
}

export interface ArchivePayload {
  sales: Sale[];
  stockMovements: StockMovement[];
  /** Records exactly as written in the file, for comparing with the stored ones. */
  rawSales: Array<{ id: string }>;
  rawStockMovements: Array<{ id: string }>;
}

export function parseArchiveStrict(rawText: string): ArchivePayload {
  const parsed = parseSafeJson(rawText);
  if (!isRecord(parsed) || parsed.app !== ARCHIVE_APP_ID) {
    throw new Error('Bu dosya Esnaf Gramaj arşivi değil.');
  }
  const { sales, stockMovements } = parsed;
  if (!Array.isArray(sales) || !Array.isArray(stockMovements)) {
    throw new Error('Arşiv dosyası eksik veya bozuk.');
  }
  if (sales.length !== parsed.salesCount || stockMovements.length !== parsed.movementsCount) {
    throw new Error('Arşiv dosyasındaki kayıt sayısı tutmuyor, dosya eksik olabilir.');
  }
  return {
    sales: sales.map(normalizeSale),
    stockMovements: stockMovements.map(normalizeStockMovement),
    rawSales: sales,
    rawStockMovements: stockMovements,
  };
}

export function parseAndMigrateBackupStrict(rawText: string): BackupPayload {
  const parsed = parseSafeJson(rawText);

  if (!isRecord(parsed)) {
    throw new Error('Yedek dosyası geçersiz.');
  }
  if (parsed.app === ARCHIVE_APP_ID) {
    throw new Error('Bu bir arşiv dosyası. "Arşivi Geri Yükle" düğmesini kullanın.');
  }
  if (parsed.app !== 'esnaf-gramaj') {
    throw new Error('Bu dosya Esnaf Gramaj yedeği değil.');
  }
  const version = Number(parsed.schemaVersion);
  if (!Number.isInteger(version) || version < 1 || version > CURRENT_SCHEMA_VERSION) {
    throw new Error(`Desteklenmeyen yedek sürümü: ${String(parsed.schemaVersion)}`);
  }

  if (!isRecord(parsed.data)) {
    throw new Error('Yedek dosyasında veri bölümü bulunamadı.');
  }

  const rawData = parsed.data;
  if (!Array.isArray(rawData.categories) || !Array.isArray(rawData.products)) {
    throw new Error('Yedek dosyasındaki kategori veya ürün listesi eksik/bozuk.');
  }
  if (rawData.sales !== undefined && !Array.isArray(rawData.sales)) {
    throw new Error('Yedek dosyasındaki satış listesi bozuk.');
  }
  if (rawData.cart !== undefined && !Array.isArray(rawData.cart)) {
    throw new Error('Yedek dosyasındaki sepet listesi bozuk.');
  }
  if (rawData.settings !== undefined && !Array.isArray(rawData.settings)) {
    throw new Error('Yedek dosyasındaki ayarlar listesi bozuk.');
  }
  if (rawData.stockMovements !== undefined && !Array.isArray(rawData.stockMovements)) {
    throw new Error('Yedek dosyasındaki stok hareketleri listesi bozuk.');
  }
  if (rawData.counters !== undefined && !Array.isArray(rawData.counters)) {
    throw new Error('Yedek dosyasındaki sayaç listesi bozuk.');
  }

  if (rawData.categories.length > MAX_CATEGORIES) throw new Error('Kategori sayısı üst sınırını aşıyor.');
  if (rawData.products.length > MAX_PRODUCTS) throw new Error('Ürün sayısı üst sınırını aşıyor.');
  if (Array.isArray(rawData.cart) && rawData.cart.length > MAX_CARTS) throw new Error('Sepet sayısı üst sınırını aşıyor.');
  if (Array.isArray(rawData.sales) && rawData.sales.length > MAX_SALES) throw new Error('Satış sayısı üst sınırını aşıyor.');
  if (Array.isArray(rawData.stockMovements) && rawData.stockMovements.length > MAX_STOCK_MOVEMENTS) {
    throw new Error('Stok hareketi sayısı üst sınırını aşıyor.');
  }
  if (Array.isArray(rawData.counters) && rawData.counters.length > MAX_COUNTERS) {
    throw new Error('Sayaç sayısı üst sınırını aşıyor.');
  }

  const sales = Array.isArray(rawData.sales) ? rawData.sales.map(normalizeSale) : [];
  const customers = readTable(rawData.customers, 'müşteri', MAX_CUSTOMERS, normalizeCustomer);
  const creditPayments = readTable(rawData.creditPayments, 'tahsilat', MAX_CREDIT_PAYMENTS, normalizeCreditPayment);
  const customerIds = new Set(customers.map(c => c.id));
  if (
    sales.some(s => s.status !== 'cancelled' && s.customerId !== undefined && !customerIds.has(s.customerId)) ||
    creditPayments.some(p => !customerIds.has(p.customerId))
  ) {
    throw new Error('Yedek dosyasında müşterisi bulunmayan veresiye kaydı var.');
  }

  const suppliers = readTable(rawData.suppliers, 'toptancı', MAX_SUPPLIERS, normalizeSupplier);
  const purchases = readTable(rawData.purchases, 'mal alışı', MAX_PURCHASES, normalizePurchase);
  const supplierPayments = readTable(
    rawData.supplierPayments,
    'toptancı ödemesi',
    MAX_SUPPLIER_PAYMENTS,
    normalizeSupplierPayment,
  );
  const supplierIds = new Set(suppliers.map(x => x.id));
  if ([...purchases, ...supplierPayments].some(x => !supplierIds.has(x.supplierId))) {
    throw new Error('Yedek dosyasında toptancısı bulunmayan alış veya ödeme kaydı var.');
  }

  const rawSettings = Array.isArray(rawData.settings) ? rawData.settings : [];
  const normalizedSettings = rawSettings.length > 0 ? [normalizeSettings(rawSettings[0])] : [];

  // Backups older than version 5 do not say on which business day a credit sale was collected
  for (const s of sales) {
    if (!s.creditSettledAt || s.creditSettledBusinessDay) continue;
    s.creditSettledBusinessDay = getBusinessDay(s.creditSettledAt, normalizedSettings[0]?.dayStartHour ?? 0);
    s.creditSettledMethod ??= 'cash';
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    app: 'esnaf-gramaj',
    exportedAt: typeof parsed.exportedAt === 'number' && Number.isFinite(parsed.exportedAt)
      ? Math.trunc(parsed.exportedAt)
      : Date.now(),
    data: {
      categories: rawData.categories.map(normalizeCategory),
      products: rawData.products.map((p, idx) => normalizeProduct(p, idx)),
      cart: Array.isArray(rawData.cart) ? rawData.cart.map(normalizeCart) : [],
      settings: normalizedSettings,
      sales,
      customers,
      creditPayments,
      cashMovements: readTable(rawData.cashMovements, 'kasa hareketi', MAX_CASH_MOVEMENTS, normalizeCashMovement),
      dayClosings: readTable(rawData.dayClosings, 'gün sonu', MAX_DAY_CLOSINGS, normalizeDayClosing),
      suppliers,
      purchases,
      supplierPayments,
      stockMovements: Array.isArray(rawData.stockMovements) ? rawData.stockMovements.map(normalizeStockMovement) : [],
      counters: Array.isArray(rawData.counters) ? rawData.counters.map(normalizeCounter) : [],
    },
  };
}
