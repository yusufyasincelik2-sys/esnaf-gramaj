import Dexie, { type Table } from 'dexie';
import type { CashRoundingMode, DiscountType, PaymentMethod, PriceUnit, SplitSecondLegMethod } from './domain/money';
import { getBusinessDay } from './utils/date';

export interface Category {
  id: string;
  name: string;
  color?: string;
  sortOrder: number;
  isSystem: boolean;
  createdAt: number;
}

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  barcode?: string; // digits/letters as printed on the package, unique per product
  unitPrice10k: number; // 1/10000 TL
  costPrice10k?: number; // optional purchase price in 1/10000 TL
  priceUnit: PriceUnit; // 'kg' | 'g' | 'piece'
  isFavorite: boolean;
  isActive: boolean;
  sortOrder: number; // manual/stable grid order
  trackStock: boolean;
  stockQty?: number; // gramTenths (for kg/g) or integer pieces (for piece)
  minStockQty?: number; // gramTenths or pieces
  defaultTareTenths?: number; // optional default tare in 0.1g
  createdAt: number;
  updatedAt: number;
}

export interface CartItem {
  id: string;
  productId: string;
  productNameSnapshot: string;
  categoryNameSnapshot: string;
  priceUnitSnapshot: PriceUnit;
  unitPrice10kSnapshot: number;
  costPrice10kSnapshot?: number;
  quantityGramTenths: number; // net gram-tenths for kg/g
  grossWeightTenths?: number; // optional gross weight when tare is used
  tareWeightTenths?: number; // optional tare weight (0.1 g)
  quantityPieces: number; // for piece
  lineTotalKurus: number;
  lineCostKurus?: number;
  isCustom?: boolean;
}

export interface DraftCart {
  id: string; // 'active' or 'park-...'
  label?: string;
  items: CartItem[];
  discountType?: DiscountType;
  discountInput?: string;
  updatedAt: number;
}

export type SaleStatus = 'completed' | 'cancelled';
export type CostCoverage = 'full' | 'partial' | 'none';
export type CreditSettleMethod = 'cash' | 'card' | 'transfer';

export interface SplitPaymentLeg {
  method: 'cash' | SplitSecondLegMethod;
  amountKurus: number;
}

export interface Sale {
  id: string;
  saleNo: string;
  createdAt: number;
  businessDay: string; // YYYY-MM-DD according to settings.dayStartHour
  items: CartItem[];
  subtotalKurus: number;
  discountType?: DiscountType;
  discountValue?: number;
  discountKurus: number;
  roundingKurus: number;
  totalKurus: number;
  costTotalKurus?: number;
  profitKurus?: number;
  costCoverage?: CostCoverage;
  knownCostRevenueKurus?: number;
  knownCostTotalKurus?: number;
  paymentMethod: PaymentMethod;
  splitPayments?: SplitPaymentLeg[];
  /** Free text used before the customer ledger existed. */
  creditNote?: string;
  /** Set for credit sales that belong to a customer account. */
  customerId?: string;
  customerName?: string; // snapshot for receipts and exports
  creditSettledAt?: number;
  creditSettledMethod?: CreditSettleMethod;
  creditSettledBusinessDay?: string;
  status: SaleStatus;
  cancelledAt?: number;
}

export type StockMovementType = 'in' | 'sale' | 'cancel_return' | 'waste' | 'adjustment';

export interface StockMovement {
  id: string;
  productId: string;
  productNameSnapshot: string;
  type: StockMovementType;
  quantityDelta: number; // gramTenths or pieces (+ or -)
  unit: 'g' | 'piece';
  saleId?: string;
  purchaseId?: string;
  costKurusSnapshot?: number;
  note?: string;
  createdAt: number;
}

export interface CounterEntry {
  id: string; // e.g. 'saleSeq:2026-12-19'
  seq: number;
}

export interface Customer {
  id: string;
  name: string;
  phone?: string;
  /** Highest debt allowed before a credit sale asks for confirmation; undefined = no limit. */
  creditLimitKurus?: number;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Supplier {
  id: string;
  name: string;
  phone?: string;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PurchaseItem {
  id: string;
  productId: string;
  productNameSnapshot: string;
  unit: 'g' | 'piece';
  quantity: number; // gramTenths or pieces
  lineTotalKurus: number;
  /** Set only when the purchase changed the product's cost price; lets a cancellation undo it. */
  newCostPrice10k?: number;
  previousCostPrice10k?: number;
}

/** Goods bought from a supplier. Never deleted, only cancelled. */
export interface Purchase {
  id: string;
  supplierId: string;
  supplierName: string; // snapshot
  businessDay: string;
  items: PurchaseItem[];
  totalKurus: number;
  note?: string;
  createdAt: number;
  cancelledAt?: number;
}

/** Money paid to a supplier. Never deleted, only cancelled. */
export interface SupplierPayment {
  id: string;
  supplierId: string;
  /** Set when the payment was made together with a purchase. */
  purchaseId?: string;
  amountKurus: number;
  method: CreditSettleMethod;
  businessDay: string;
  note?: string;
  createdAt: number;
  cancelledAt?: number;
}

/** Money received against a customer's debt. Never deleted, only cancelled. */
export interface CreditPayment {
  id: string;
  customerId: string;
  amountKurus: number;
  method: CreditSettleMethod;
  businessDay: string;
  note?: string;
  createdAt: number;
  cancelledAt?: number;
}

export type CashMovementType = 'expense' | 'withdrawal' | 'deposit' | 'refund';

/** Cash put into or taken out of the drawer apart from sales. Never deleted, only cancelled. */
export interface CashMovement {
  id: string;
  type: CashMovementType;
  amountKurus: number;
  businessDay: string;
  note?: string;
  /** Closed day whose cancelled sale or payment was handed back. */
  refundForDay?: string;
  /** Expense written by a cash payment to a supplier; undone from the supplier page only. */
  supplierPaymentId?: string;
  createdAt: number;
  cancelledAt?: number;
}

/** Totals as they were when the day was closed; later changes never touch them. */
export interface DayClosing {
  id: string; // same as businessDay, so a day can only be closed once
  businessDay: string;
  openingKurus: number;
  cashSalesKurus: number;
  cashCollectedKurus: number;
  depositsKurus: number;
  expensesKurus: number;
  withdrawalsKurus: number;
  refundsKurus: number;
  expectedKurus: number;
  countedKurus: number;
  takenKurus: number;
  revenueKurus: number;
  cardKurus: number;
  transferKurus: number;
  creditGivenKurus: number;
  saleCount: number;
  note?: string;
  closedAt: number;
}

export interface Settings {
  id: 'main';
  businessName: string;
  businessPhone: string;
  quickWeights: number[]; // gram values, e.g. [100,250,500,1000]
  tarePresets?: number[]; // gram values, e.g. [10,15,25,45]
  dayStartHour: number;
  cashRounding: CashRoundingMode;
  stockEnabled: boolean;
  negativeStockPolicy: 'warn' | 'block';
  highContrast?: boolean;
  quickAddSingleTap?: boolean;
  estimatedVatPercent?: number; // optional informational VAT rate (0 = off)
  creditEnabled?: boolean;
  pinEnabled?: boolean;
  pinHash?: string;
  pinSalt?: string;
  recoveryHash?: string;
  recoverySalt?: string;
  autoLockMinutes?: number; // 0 = disabled
  failedPinAttempts?: number;
  pinLockedUntil?: number;
  creditRiskAccepted?: boolean;
  lastBackupAt?: number;
}

/** Lock settings of this device. Never written to backups and never replaced by a restore. */
export const PIN_SETTING_KEYS = [
  'pinEnabled',
  'pinHash',
  'pinSalt',
  'recoveryHash',
  'recoverySalt',
  'autoLockMinutes',
  'failedPinAttempts',
  'pinLockedUntil',
] as const satisfies ReadonlyArray<keyof Settings>;

export function pickPinSettings(settings: Settings | undefined): Partial<Settings> {
  if (!settings) return {};
  return Object.fromEntries(PIN_SETTING_KEYS.filter(k => settings[k] !== undefined).map(k => [k, settings[k]]));
}

export const DEFAULT_QUICK_WEIGHTS = [100, 250, 500, 1000];
export const DEFAULT_TARE_PRESETS = [10, 15, 25, 45];

export class EsnafDB extends Dexie {
  categories!: Table<Category, string>;
  products!: Table<Product, string>;
  cart!: Table<DraftCart, string>;
  settings!: Table<Settings, string>;
  sales!: Table<Sale, string>;
  stockMovements!: Table<StockMovement, string>;
  counters!: Table<CounterEntry, string>;
  customers!: Table<Customer, string>;
  creditPayments!: Table<CreditPayment, string>;
  cashMovements!: Table<CashMovement, string>;
  dayClosings!: Table<DayClosing, string>;
  suppliers!: Table<Supplier, string>;
  purchases!: Table<Purchase, string>;
  supplierPayments!: Table<SupplierPayment, string>;

  constructor() {
    super('esnaf-gramaj-db');
    this.version(1).stores({
      categories: 'id, name, sortOrder, isSystem',
      products: 'id, categoryId, name, isFavorite, isActive, updatedAt',
      cart: 'id',
      settings: 'id',
    });
    this.version(2).stores({
      categories: 'id, name, sortOrder, isSystem',
      products: 'id, categoryId, name, isFavorite, isActive, updatedAt',
      cart: 'id',
      settings: 'id',
      sales: 'id, saleNo, createdAt, businessDay, paymentMethod, status',
    });
    this.version(3).stores({
      categories: 'id, name, sortOrder, isSystem',
      products: 'id, categoryId, name, isFavorite, isActive, updatedAt',
      cart: 'id',
      settings: 'id',
      sales: 'id, saleNo, createdAt, businessDay, paymentMethod, status',
      stockMovements: 'id, productId, type, createdAt, saleId',
    });
    this.version(4).stores({
      categories: 'id, name, sortOrder, isSystem',
      products: 'id, categoryId, name, isFavorite, isActive, updatedAt',
      cart: 'id',
      settings: 'id',
      sales: 'id, &saleNo, createdAt, businessDay, paymentMethod, status',
      stockMovements: 'id, productId, type, createdAt, saleId, [productId+createdAt]',
    });
    this.version(5)
      .stores({
        categories: 'id, name, sortOrder, isSystem',
        products: 'id, categoryId, name, isFavorite, isActive, sortOrder, updatedAt',
        cart: 'id',
        settings: 'id',
        sales: 'id, &saleNo, createdAt, businessDay, paymentMethod, status, creditSettledBusinessDay',
        stockMovements: 'id, productId, type, createdAt, saleId, [productId+createdAt], [type+createdAt]',
        counters: 'id',
      })
      .upgrade(async tx => {
        let order = 1;
        await tx
          .table('products')
          .toCollection()
          .modify((p: Product) => {
            if (p.sortOrder === undefined) p.sortOrder = order++;
          });

        const settings = (await tx.table('settings').get('main')) as Settings | undefined;
        const dayStartHour = settings?.dayStartHour ?? 0;
        await tx
          .table('sales')
          .toCollection()
          .modify((s: Sale) => {
            if (s.creditSettledAt && !s.creditSettledBusinessDay) {
              s.creditSettledBusinessDay = getBusinessDay(s.creditSettledAt, dayStartHour);
              if (!s.creditSettledMethod) s.creditSettledMethod = 'cash';
            }
          });
      });

    this.version(6).stores({
      sales: 'id, &saleNo, createdAt, businessDay, paymentMethod, status, creditSettledBusinessDay, customerId',
      customers: 'id, name',
      creditPayments: 'id, customerId, businessDay, createdAt',
    });
    this.version(7).stores({
      cashMovements: 'id, businessDay',
      dayClosings: 'id',
    });
    this.version(8).stores({
      suppliers: 'id, name',
      purchases: 'id, supplierId, businessDay, createdAt',
      supplierPayments: 'id, supplierId, purchaseId, businessDay, createdAt',
    });

    this.on('versionchange', () => {
      this.close();
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    });
  }
}

export const db = new EsnafDB();

export function uid(prefix = ''): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}${crypto.randomUUID()}`;
  }
  return prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
}

export function createDefaultSettings(): Settings {
  return {
    id: 'main',
    businessName: '',
    businessPhone: '',
    quickWeights: [...DEFAULT_QUICK_WEIGHTS],
    tarePresets: [...DEFAULT_TARE_PRESETS],
    dayStartHour: 0,
    cashRounding: 'none',
    stockEnabled: false,
    negativeStockPolicy: 'warn',
    highContrast: false,
    quickAddSingleTap: false,
    estimatedVatPercent: 0,
    creditEnabled: false,
    creditRiskAccepted: false,
  };
}

export async function ensureDefaults(): Promise<void> {
  const existing = await db.settings.get('main');
  if (!existing) {
    await db.settings.put(createDefaultSettings());
  }

  const catCount = await db.categories.count();
  if (catCount === 0) {
    const now = Date.now();
    await db.categories.bulkAdd([
      { id: 'cat-diger', name: 'Diğer', sortOrder: 9999, isSystem: true, createdAt: now, color: '#7a7a7a' },
      { id: uid('cat-'), name: 'Meyve', sortOrder: 1, isSystem: false, createdAt: now, color: '#2f9e44' },
      { id: uid('cat-'), name: 'Peynir', sortOrder: 2, isSystem: false, createdAt: now, color: '#f59f00' },
      { id: uid('cat-'), name: 'Kuruyemiş', sortOrder: 3, isSystem: false, createdAt: now, color: '#d9480f' },
    ]);
  } else {
    const diger = await db.categories.get('cat-diger');
    if (!diger) {
      const anyDiger = await db.categories.filter(c => c.isSystem).first();
      if (!anyDiger) {
        await db.categories.put({
          id: 'cat-diger',
          name: 'Diğer',
          sortOrder: 9999,
          isSystem: true,
          createdAt: Date.now(),
          color: '#7a7a7a',
        });
      }
    }
  }

  const cart = await db.cart.get('active');
  if (!cart) {
    await db.cart.put({ id: 'active', items: [], discountType: 'none', discountInput: '', updatedAt: Date.now() });
  }
}

export async function getSystemCategory(): Promise<Category> {
  const c = await db.categories.filter(x => x.isSystem).first();
  if (c) return c;
  const fallback: Category = {
    id: 'cat-diger',
    name: 'Diğer',
    sortOrder: 9999,
    isSystem: true,
    createdAt: Date.now(),
    color: '#7a7a7a',
  };
  await db.categories.put(fallback);
  return fallback;
}

/** O(1) sale number generator using counters store inside a rw transaction. */
export async function getNextSaleNoInTx(businessDay: string): Promise<string> {
  const counterId = `saleSeq:${businessDay}`;
  const compactDay = businessDay.replace(/-/g, '');
  const entry = await db.counters.get(counterId);

  let nextSeq: number;
  if (entry) {
    nextSeq = entry.seq + 1;
  } else {
    const daySales = await db.sales.where('businessDay').equals(businessDay).toArray();
    let maxSeq = 0;
    for (const s of daySales) {
      const parts = s.saleNo.split('-');
      const seq = Number(parts[parts.length - 1]);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
    nextSeq = maxSeq + 1;
  }

  while (true) {
    const candidate = `${compactDay}-${nextSeq.toString().padStart(4, '0')}`;
    const existing = await db.sales.where('saleNo').equals(candidate).first();
    if (!existing) {
      await db.counters.put({ id: counterId, seq: nextSeq });
      return candidate;
    }
    nextSeq++;
  }
}
