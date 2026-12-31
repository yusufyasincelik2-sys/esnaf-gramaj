import {
  db,
  getNextSaleNoInTx,
  uid,
  type CartItem,
  type CostCoverage,
  type CreditPayment,
  type CreditSettleMethod,
  type Sale,
  type Settings,
  type SplitPaymentLeg,
} from '../db';
import {
  calcCashRoundingKurus,
  calcDiscountKurus,
  formatKurus,
  getMinCashSplitKurus,
  parseScaledInt,
  parseTlScaled,
  type DiscountType,
  type PaymentMethod,
  type SplitSecondLegMethod,
} from '../domain/money';
import { refundFromClosedDaysInTx } from './cashService';
import { getBusinessDay } from '../utils/date';

export class InsufficientStockError extends Error {
  productNames: string[];
  policy: 'warn' | 'block';
  constructor(productNames: string[], policy: 'warn' | 'block') {
    super(
      policy === 'block'
        ? `Stok yetersiz, satış engellendi: ${productNames.join(', ')}`
        : `Şu ürünlerde stok yetersiz: ${productNames.join(', ')}`,
    );
    this.productNames = productNames;
    this.policy = policy;
  }
}

export class CreditLimitError extends Error {
  customerName: string;
  limitKurus: number;
  balanceKurus: number;
  newBalanceKurus: number;
  constructor(customerName: string, limitKurus: number, balanceKurus: number, newBalanceKurus: number) {
    super(`${customerName} için veresiye limiti (${formatKurus(limitKurus)}) aşılıyor.`);
    this.customerName = customerName;
    this.limitKurus = limitKurus;
    this.balanceKurus = balanceKurus;
    this.newBalanceKurus = newBalanceKurus;
  }
}

export interface CompleteSaleParams {
  paymentMethod: PaymentMethod;
  discountType: DiscountType;
  discountInput: string;
  settings?: Settings;
  allowNegativeStockConfirmed?: boolean;
  creditLimitConfirmed?: boolean;
  splitCashKurus?: number;
  splitSecondLeg?: SplitSecondLegMethod;
  /** Required whenever any part of the sale is on credit. */
  customerId?: string;
}

function computeCostStats(items: CartItem[]): {
  costCoverage: CostCoverage;
  costTotalKurus?: number;
  knownCostRevenueKurus: number;
  knownCostTotalKurus: number;
} {
  let withCost = 0;
  let knownCostRevenueKurus = 0;
  let knownCostTotalKurus = 0;
  for (const it of items) {
    if (it.lineCostKurus !== undefined) {
      withCost++;
      knownCostRevenueKurus += it.lineTotalKurus;
      knownCostTotalKurus += it.lineCostKurus;
    }
  }
  if (withCost === 0) {
    return { costCoverage: 'none', knownCostRevenueKurus: 0, knownCostTotalKurus: 0 };
  }
  if (withCost === items.length) {
    return {
      costCoverage: 'full',
      costTotalKurus: knownCostTotalKurus,
      knownCostRevenueKurus,
      knownCostTotalKurus,
    };
  }
  return {
    costCoverage: 'partial',
    knownCostRevenueKurus,
    knownCostTotalKurus,
  };
}

export async function completeSale(params: CompleteSaleParams): Promise<Sale> {
  const { paymentMethod, discountType, discountInput, settings, allowNegativeStockConfirmed } = params;
  const now = Date.now();
  const businessDay = getBusinessDay(now, settings?.dayStartHour ?? 0);

  let createdSale: Sale | null = null;

  const tables = [db.sales, db.cart, db.products, db.stockMovements, db.counters, db.customers, db.creditPayments];
  await db.transaction('rw', tables, async () => {
    const activeCart = await db.cart.get('active');
    const items = activeCart?.items ?? [];
    if (items.length === 0) {
      throw new Error('Sepet boş, satış tamamlanamadı.');
    }

    const stockNeededByProduct = new Map<string, { qty: number; unit: 'g' | 'piece' }>();
    if (settings?.stockEnabled) {
      for (const it of items) {
        if (it.isCustom) continue;
        const prod = await db.products.get(it.productId);
        if (!prod || !prod.trackStock) continue;
        const prodUnit: 'g' | 'piece' = prod.priceUnit === 'piece' ? 'piece' : 'g';
        const itemUnit: 'g' | 'piece' = it.priceUnitSnapshot === 'piece' ? 'piece' : 'g';
        if (prodUnit !== itemUnit) continue;
        const qty = itemUnit === 'piece' ? it.quantityPieces : it.quantityGramTenths;
        const prev = stockNeededByProduct.get(prod.id);
        stockNeededByProduct.set(prod.id, { qty: (prev?.qty ?? 0) + qty, unit: prodUnit });
      }

      const insufficientNames: string[] = [];
      for (const [pid, need] of stockNeededByProduct.entries()) {
        const prod = await db.products.get(pid);
        if (!prod) continue;
        if ((prod.stockQty ?? 0) < need.qty) insufficientNames.push(prod.name);
      }

      if (insufficientNames.length > 0) {
        const policy = settings.negativeStockPolicy ?? 'warn';
        if (policy === 'block') {
          throw new InsufficientStockError(insufficientNames, 'block');
        }
        if (!allowNegativeStockConfirmed) {
          throw new InsufficientStockError(insufficientNames, 'warn');
        }
      }
    }

    const subtotalKurus = items.reduce((s, it) => s + it.lineTotalKurus, 0);
    const discountKurus = calcDiscountKurus(subtotalKurus, discountType, discountInput);
    const afterDiscountKurus = Math.max(0, subtotalKurus - discountKurus);

    let roundingKurus = 0;
    let totalKurus = afterDiscountKurus;
    let splitPayments: SplitPaymentLeg[] | undefined;
    const roundingMode = settings?.cashRounding ?? 'none';

    if (params.splitCashKurus !== undefined) {
      if (!Number.isInteger(params.splitCashKurus) || params.splitCashKurus <= 0 || params.splitCashKurus >= afterDiscountKurus) {
        throw new Error('Parçalı ödeme nakit payı 0 ile toplam tutar arasında olmalıdır.');
      }
      const minCash = getMinCashSplitKurus(roundingMode);
      if (params.splitCashKurus < minCash) {
        throw new Error(`Yuvarlama açıkken parçalı nakit tutarı en az ${formatKurus(minCash)} olmalıdır.`);
      }
      const cashRaw = params.splitCashKurus;
      const cashRound = calcCashRoundingKurus(cashRaw, roundingMode, 'cash');
      const cashFinal = cashRaw + cashRound;
      const secondFinal = afterDiscountKurus - cashRaw;
      if (cashFinal <= 0 || secondFinal <= 0) {
        throw new Error('Parçalı ödeme tutarları 0\'dan büyük olmalıdır.');
      }
      const secondLeg: SplitSecondLegMethod = params.splitSecondLeg ?? 'card';
      roundingKurus = cashRound;
      totalKurus = cashFinal + secondFinal;
      splitPayments = [
        { method: 'cash', amountKurus: cashFinal },
        { method: secondLeg, amountKurus: secondFinal },
      ];
    } else {
      roundingKurus = calcCashRoundingKurus(afterDiscountKurus, roundingMode, paymentMethod);
      totalKurus = afterDiscountKurus + roundingKurus;
    }

    const hasCredit = splitPayments ? splitPayments.some(sp => sp.method === 'credit') : paymentMethod === 'credit';
    const customer = hasCredit && params.customerId ? await db.customers.get(params.customerId) : undefined;
    if (hasCredit && !customer) throw new Error('Veresiye satış için müşteri seçin.');
    if (customer && !customer.isActive) {
      throw new Error(`${customer.name} pasif durumda. Veresiye yazmak için Veresiye ekranında adını aratıp açın, “Aktif Et” düğmesine basın.`);
    }
    if (customer?.creditLimitKurus !== undefined && !params.creditLimitConfirmed) {
      const creditKurus = splitPayments
        ? splitPayments.filter(sp => sp.method === 'credit').reduce((s, sp) => s + sp.amountKurus, 0)
        : totalKurus;
      const balanceKurus = await getCustomerBalance(customer.id);
      const newBalanceKurus = balanceKurus + creditKurus;
      if (creditKurus > 0 && newBalanceKurus > customer.creditLimitKurus) {
        throw new CreditLimitError(customer.name, customer.creditLimitKurus, balanceKurus, newBalanceKurus);
      }
    }

    const costStats = computeCostStats(items);
    const profitKurus =
      costStats.costCoverage === 'full' && costStats.costTotalKurus !== undefined
        ? totalKurus - costStats.costTotalKurus
        : undefined;

    const parseDiscount = discountType === 'tl' ? parseTlScaled : parseScaledInt;
    const discountValue = discountType === 'none' ? 0 : (parseDiscount(discountInput, 2) ?? 0) / 100;
    const saleNo = await getNextSaleNoInTx(businessDay);

    const sale: Sale = {
      id: uid('sale-'),
      saleNo,
      createdAt: now,
      businessDay,
      items,
      subtotalKurus,
      discountType,
      discountValue,
      discountKurus,
      roundingKurus,
      totalKurus,
      ...(costStats.costTotalKurus !== undefined ? { costTotalKurus: costStats.costTotalKurus } : {}),
      ...(profitKurus !== undefined ? { profitKurus } : {}),
      costCoverage: costStats.costCoverage,
      knownCostRevenueKurus: costStats.knownCostRevenueKurus,
      knownCostTotalKurus: costStats.knownCostTotalKurus,
      paymentMethod: splitPayments ? 'split' : paymentMethod,
      ...(splitPayments ? { splitPayments } : {}),
      ...(customer ? { customerId: customer.id, customerName: customer.name } : {}),
      status: 'completed',
    };

    await db.sales.add(sale);

    if (settings?.stockEnabled && stockNeededByProduct.size > 0) {
      for (const [pid, need] of stockNeededByProduct.entries()) {
        const prod = await db.products.get(pid);
        if (!prod || !prod.trackStock) continue;
        await db.products.update(pid, {
          stockQty: (prod.stockQty ?? 0) - need.qty,
          updatedAt: now,
        });
        await db.stockMovements.add({
          id: uid('sm-'),
          productId: pid,
          productNameSnapshot: prod.name,
          type: 'sale',
          quantityDelta: -need.qty,
          unit: need.unit,
          saleId: sale.id,
          createdAt: now,
        });
      }
    }

    await db.cart.put({
      id: 'active',
      items: [],
      discountType: 'none',
      discountInput: '',
      updatedAt: now,
    });

    createdSale = sale;
  });

  if (!createdSale) throw new Error('Satış kaydedilemedi.');
  return createdSale;
}

/** refundKurus: cash taken from today's drawer because the sale's day was already closed. */
export async function cancelSale(saleId: string, dayStartHour = 0): Promise<{ sale: Sale; refundKurus: number }> {
  const now = Date.now();
  let updatedSale: Sale | null = null;
  let refundKurus = 0;

  await db.transaction('rw', [db.sales, db.products, db.stockMovements, db.cashMovements, db.dayClosings], async () => {
    const fresh = await db.sales.get(saleId);
    if (!fresh) throw new Error('Satış kaydı bulunamadı.');
    if (fresh.status === 'cancelled') {
      throw new Error('Bu satış zaten iptal edilmiş.');
    }

    await db.sales.update(saleId, { status: 'cancelled', cancelledAt: now });
    refundKurus = await refundFromClosedDaysInTx(
      [
        { businessDay: fresh.businessDay, cashKurus: getSaleCashKurus(fresh) },
        ...(fresh.creditSettledBusinessDay && (fresh.creditSettledMethod ?? 'cash') === 'cash'
          ? [{ businessDay: fresh.creditSettledBusinessDay, cashKurus: getSaleCreditKurus(fresh) }]
          : []),
      ],
      `İptal edilen satış #${fresh.saleNo}`,
      dayStartHour,
    );

    const originalMoves = await db.stockMovements
      .where('saleId')
      .equals(saleId)
      .filter(m => m.type === 'sale')
      .toArray();

    for (const mv of originalMoves) {
      const prod = await db.products.get(mv.productId);
      if (!prod) continue;
      const prodUnit: 'g' | 'piece' = prod.priceUnit === 'piece' ? 'piece' : 'g';
      if (prodUnit !== mv.unit) {
        continue;
      }
      const restoreQty = Math.abs(mv.quantityDelta);
      if (restoreQty <= 0) continue;

      await db.products.update(prod.id, {
        stockQty: (prod.stockQty ?? 0) + restoreQty,
        updatedAt: now,
      });
      await db.stockMovements.add({
        id: uid('sm-'),
        productId: prod.id,
        productNameSnapshot: prod.name,
        type: 'cancel_return',
        quantityDelta: restoreQty,
        unit: mv.unit,
        saleId,
        note: `İptal #${fresh.saleNo}`,
        createdAt: now,
      });
    }

    updatedSale = { ...fresh, status: 'cancelled', cancelledAt: now };
  });

  if (!updatedSale) throw new Error('Satış iptal edilemedi.');
  return { sale: updatedSale, refundKurus };
}

export function isSaleCreditSale(sale: Sale): boolean {
  return sale.paymentMethod === 'credit' || Boolean(sale.splitPayments?.some(sp => sp.method === 'credit'));
}

/** Open credit from before the customer ledger, or one never matched to a customer. */
export function isOpenUnassignedCredit(sale: Sale): boolean {
  return sale.status !== 'cancelled' && isSaleCreditSale(sale) && !sale.creditSettledAt && !sale.customerId;
}

/** Cash received at the time of the sale. */
export function getSaleCashKurus(sale: Sale): number {
  if (sale.splitPayments && sale.splitPayments.length > 0) {
    return sale.splitPayments.filter(sp => sp.method === 'cash').reduce((s, sp) => s + sp.amountKurus, 0);
  }
  return sale.paymentMethod === 'cash' ? sale.totalKurus : 0;
}

export function getSaleCreditKurus(sale: Sale): number {
  if (sale.splitPayments && sale.splitPayments.length > 0) {
    return sale.splitPayments
      .filter(sp => sp.method === 'credit')
      .reduce((s, sp) => s + sp.amountKurus, 0);
  }
  return sale.paymentMethod === 'credit' ? sale.totalKurus : 0;
}

/** Debt = credit sales - payments. Computed from records on every read, never stored. */
export function calcCustomerBalance(sales: Sale[], payments: CreditPayment[]): number {
  const owed = sales.filter(s => s.status !== 'cancelled').reduce((sum, s) => sum + getSaleCreditKurus(s), 0);
  const paid = payments.filter(p => !p.cancelledAt).reduce((sum, p) => sum + p.amountKurus, 0);
  return owed - paid;
}

/** Works inside or outside a transaction that covers sales and creditPayments. */
export async function getCustomerBalance(customerId: string): Promise<number> {
  const sales = await db.sales.where('customerId').equals(customerId).toArray();
  const payments = await db.creditPayments.where('customerId').equals(customerId).toArray();
  return calcCustomerBalance(sales, payments);
}

/** Settles a credit sale that has no customer. Customer debts are paid with addCreditPayment. */
export async function settleCreditSale(
  saleId: string,
  method: CreditSettleMethod = 'cash',
  dayStartHour = 0,
): Promise<void> {
  const now = Date.now();
  const settledDay = getBusinessDay(now, dayStartHour);
  await db.transaction('rw', db.sales, async () => {
    const fresh = await db.sales.get(saleId);
    if (!fresh) throw new Error('Satış bulunamadı.');
    if (fresh.status === 'cancelled') throw new Error('İptal edilmiş satış tahsil edilemez.');
    if (!isSaleCreditSale(fresh)) throw new Error('Bu satışta veresiye bulunmuyor.');
    if (fresh.customerId) throw new Error('Bu veresiye müşteri hesabında. Tahsilatı müşteri sayfasından alın.');
    if (fresh.creditSettledAt) throw new Error('Bu veresiye zaten tahsil edilmiş.');
    await db.sales.update(saleId, {
      creditSettledAt: now,
      creditSettledMethod: method,
      creditSettledBusinessDay: settledDay,
    });
  });
}
