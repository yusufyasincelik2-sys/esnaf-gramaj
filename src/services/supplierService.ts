import {
  db,
  uid,
  type CreditSettleMethod,
  type Product,
  type Purchase,
  type PurchaseItem,
  type Supplier,
  type SupplierPayment,
} from '../db';
import { divHalfUpBigInt, formatKurus, normalizeTr, type PriceUnit } from '../domain/money';
import { getBusinessDay } from '../utils/date';
import { isDayClosed } from './cashService';

export interface PurchaseItemInput {
  productId: string;
  quantity: number; // gramTenths, or pieces for piece products
  lineTotalKurus: number;
  updateCost: boolean;
}

export interface CancelPurchaseResult {
  /** Cash written back into today's drawer because the payment's own day was closed. */
  cashReturnedKurus: number;
  /** Products that track stock now but have no stock entry from this purchase (never added, or archived). */
  stockNotReversed: string[];
}

const isPositiveInt = (v: number) => Number.isSafeInteger(v) && v > 0;

/** Purchase price in 1/10000 TL per price unit, half-up. Null when it cannot be stored as a valid price. */
export function calcUnitCost10k(priceUnit: PriceUnit, quantity: number, lineTotalKurus: number): number | null {
  if (!isPositiveInt(quantity) || !isPositiveInt(lineTotalKurus)) return null;
  const perUnit = priceUnit === 'kg' ? 10_000n : priceUnit === 'g' ? 10n : 1n;
  const cost = divHalfUpBigInt(BigInt(lineTotalKurus) * 100n * perUnit, BigInt(quantity));
  return isPositiveInt(cost) ? cost : null;
}

/** Our debt = purchases - payments; negative when the supplier owes us. Never stored. */
export function calcSupplierBalance(purchases: Purchase[], payments: SupplierPayment[]): number {
  const bought = purchases.filter(p => !p.cancelledAt).reduce((sum, p) => sum + p.totalKurus, 0);
  const paid = payments.filter(p => !p.cancelledAt).reduce((sum, p) => sum + p.amountKurus, 0);
  return bought - paid;
}

/** Works inside or outside a transaction that covers purchases and supplierPayments. */
export async function getSupplierBalance(supplierId: string): Promise<number> {
  const purchases = await db.purchases.where('supplierId').equals(supplierId).toArray();
  const payments = await db.supplierPayments.where('supplierId').equals(supplierId).toArray();
  return calcSupplierBalance(purchases, payments);
}

export async function getAllSupplierBalances(): Promise<Map<string, number>> {
  const balances = new Map<string, number>();
  const add = (id: string, delta: number) => balances.set(id, (balances.get(id) ?? 0) + delta);
  await db.purchases.each(p => {
    if (!p.cancelledAt) add(p.supplierId, p.totalKurus);
  });
  await db.supplierPayments.each(p => {
    if (!p.cancelledAt) add(p.supplierId, -p.amountKurus);
  });
  return balances;
}

async function assertNameAvailable(name: string, exceptId?: string): Promise<void> {
  const key = normalizeTr(name);
  const duplicate = await db.suppliers.filter(s => s.id !== exceptId && normalizeTr(s.name) === key).first();
  if (duplicate) {
    throw new Error(
      `"${duplicate.name}" zaten kayıtlı${duplicate.isActive ? '' : ' (pasif)'}. Farklı biriyse ayırt edici bir ad yazın, örn. "${name} (Hal)".`,
    );
  }
}

function cleanName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2) throw new Error('Toptancı adı en az 2 karakter olmalı.');
  return trimmed;
}

export async function createSupplier(input: { name: string; phone?: string }): Promise<Supplier> {
  const name = cleanName(input.name);
  const phone = input.phone?.trim();
  const now = Date.now();
  const supplier: Supplier = {
    id: uid('sup-'),
    name,
    ...(phone ? { phone } : {}),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.suppliers, async () => {
    await assertNameAvailable(name);
    await db.suppliers.add(supplier);
  });
  return supplier;
}

export async function updateSupplier(id: string, input: { name: string; phone?: string }): Promise<void> {
  const name = cleanName(input.name);
  await db.transaction('rw', db.suppliers, async () => {
    if (!(await db.suppliers.get(id))) throw new Error('Toptancı bulunamadı.');
    await assertNameAvailable(name, id);
    await db.suppliers.update(id, { name, phone: input.phone?.trim() || undefined, updatedAt: Date.now() });
  });
}

export async function setSupplierActive(id: string, isActive: boolean): Promise<void> {
  await db.transaction('rw', [db.suppliers, db.purchases, db.supplierPayments], async () => {
    if (!isActive && (await getSupplierBalance(id)) !== 0) {
      throw new Error('Hesabı sıfır olmayan toptancı pasife alınamaz.');
    }
    await db.suppliers.update(id, { isActive, updatedAt: Date.now() });
  });
}

export async function deleteSupplier(id: string): Promise<void> {
  await db.transaction('rw', [db.suppliers, db.purchases, db.supplierPayments], async () => {
    const used =
      (await db.purchases.where('supplierId').equals(id).count()) +
      (await db.supplierPayments.where('supplierId').equals(id).count());
    if (used > 0) throw new Error('Hareketi olan toptancı silinemez, pasife alabilirsiniz.');
    await db.suppliers.delete(id);
  });
}

/** Must run inside a transaction covering supplierPayments, cashMovements and dayClosings. */
async function writePaymentInTx(payment: SupplierPayment, supplierName: string): Promise<void> {
  await db.supplierPayments.add(payment);
  if (payment.method !== 'cash') return;
  if (await isDayClosed(payment.businessDay)) {
    throw new Error('Bugünün kasası kapatılmış, nakit ödeme yazılamaz. Rapor > Kasa ve Gün Sonu bölümünden günü yeniden açın.');
  }
  await db.cashMovements.add({
    id: uid('cash-'),
    type: 'expense',
    amountKurus: payment.amountKurus,
    businessDay: payment.businessDay,
    note: `Toptancı: ${supplierName}`,
    supplierPaymentId: payment.id,
    createdAt: payment.createdAt,
  });
}

/** Same transaction needs as writePaymentInTx. Returns the cash written back into today's drawer. */
async function cancelPaymentInTx(
  payment: SupplierPayment,
  supplierName: string,
  now: number,
  dayStartHour: number,
): Promise<number> {
  await db.supplierPayments.update(payment.id, { cancelledAt: now });
  if (payment.method !== 'cash') return 0;

  if (!(await isDayClosed(payment.businessDay))) {
    const expense = await db.cashMovements
      .where('businessDay')
      .equals(payment.businessDay)
      .filter(m => m.supplierPaymentId === payment.id && m.type === 'expense' && !m.cancelledAt)
      .first();
    if (expense) await db.cashMovements.update(expense.id, { cancelledAt: now });
    return 0;
  }

  const today = getBusinessDay(now, dayStartHour);
  if (await isDayClosed(today)) {
    throw new Error(
      'Nakit ödemenin günü kapatılmış, bugünün kasası da kapalı. İptal için önce Rapor > Kasa ve Gün Sonu bölümünden bugünü yeniden açın.',
    );
  }
  // Linked to the payment, so it cannot be cancelled alone and leave drawer and ledger apart
  await db.cashMovements.add({
    id: uid('cash-'),
    type: 'deposit',
    amountKurus: payment.amountKurus,
    businessDay: today,
    note: `İptal edilen toptancı ödemesi (${supplierName})`,
    supplierPaymentId: payment.id,
    createdAt: now,
  });
  return payment.amountKurus;
}

export async function addPurchase(input: {
  supplierId: string;
  items: PurchaseItemInput[];
  paidKurus: number;
  method: CreditSettleMethod;
  note?: string;
  dayStartHour?: number;
}): Promise<Purchase> {
  const { supplierId, items, paidKurus, method } = input;
  if (items.length === 0) throw new Error('En az bir ürün ekleyin.');
  if (new Set(items.map(it => it.productId)).size !== items.length) {
    throw new Error('Aynı ürün iki kez eklenmiş. Tek satırda toplayın.');
  }
  for (const it of items) {
    if (!isPositiveInt(it.quantity)) throw new Error('Geçerli bir miktar girin.');
    if (!isPositiveInt(it.lineTotalKurus)) throw new Error('Geçerli bir tutar girin.');
  }
  const totalKurus = items.reduce((sum, it) => sum + it.lineTotalKurus, 0);
  if (!isPositiveInt(totalKurus)) throw new Error('Alış toplamı geçersiz.');
  if (!Number.isSafeInteger(paidKurus) || paidKurus < 0) throw new Error('Geçerli bir ödeme tutarı girin.');
  if (paidKurus > totalKurus) throw new Error(`Ödeme alış toplamından (${formatKurus(totalKurus)}) fazla olamaz.`);

  const now = Date.now();
  const businessDay = getBusinessDay(now, input.dayStartHour ?? 0);
  const note = input.note?.trim();

  return db.transaction(
    'rw',
    [db.suppliers, db.products, db.purchases, db.supplierPayments, db.stockMovements, db.cashMovements, db.dayClosings],
    async () => {
      const supplier = await db.suppliers.get(supplierId);
      if (!supplier) throw new Error('Toptancı bulunamadı.');
      if (!supplier.isActive) throw new Error('Bu toptancı pasif. Önce yeniden aktif edin.');

      const purchase: Purchase = {
        id: uid('pur-'),
        supplierId,
        supplierName: supplier.name,
        businessDay,
        items: [],
        totalKurus,
        ...(note ? { note } : {}),
        createdAt: now,
      };

      for (const it of items) {
        const product = await db.products.get(it.productId);
        if (!product) throw new Error('Ürünlerden biri bulunamadı, silinmiş olabilir.');
        const unit = product.priceUnit === 'piece' ? 'piece' : 'g';
        const item: PurchaseItem = {
          id: uid('pi-'),
          productId: product.id,
          productNameSnapshot: product.name,
          unit,
          quantity: it.quantity,
          lineTotalKurus: it.lineTotalKurus,
        };
        const changes: Partial<Product> = {};

        if (it.updateCost) {
          const cost = calcUnitCost10k(product.priceUnit, it.quantity, it.lineTotalKurus);
          if (cost === null) throw new Error(`${product.name}: birim alış fiyatı hesaplanamadı, miktarı ve tutarı kontrol edin.`);
          item.newCostPrice10k = cost;
          if (product.costPrice10k !== undefined) item.previousCostPrice10k = product.costPrice10k;
          changes.costPrice10k = cost;
        }

        if (product.trackStock) {
          const nextQty = (product.stockQty ?? 0) + it.quantity;
          if (!Number.isSafeInteger(nextQty)) throw new Error(`${product.name}: miktar çok büyük.`);
          changes.stockQty = nextQty;
          await db.stockMovements.add({
            id: uid('sm-'),
            productId: product.id,
            productNameSnapshot: product.name,
            type: 'in',
            quantityDelta: it.quantity,
            unit,
            purchaseId: purchase.id,
            note: `Mal alışı: ${supplier.name}`,
            createdAt: now,
          });
        }

        if (Object.keys(changes).length > 0) await db.products.update(product.id, { ...changes, updatedAt: now });
        purchase.items.push(item);
      }

      await db.purchases.add(purchase);
      if (paidKurus > 0) {
        await writePaymentInTx(
          { id: uid('spay-'), supplierId, purchaseId: purchase.id, amountKurus: paidKurus, method, businessDay, createdAt: now },
          supplier.name,
        );
      }
      return purchase;
    },
  );
}

export async function addSupplierPayment(input: {
  supplierId: string;
  amountKurus: number;
  method: CreditSettleMethod;
  note?: string;
  dayStartHour?: number;
}): Promise<SupplierPayment> {
  const { supplierId, amountKurus, method } = input;
  if (!isPositiveInt(amountKurus)) throw new Error('Geçerli bir ödeme tutarı girin.');
  const now = Date.now();
  const note = input.note?.trim();
  const payment: SupplierPayment = {
    id: uid('spay-'),
    supplierId,
    amountKurus,
    method,
    businessDay: getBusinessDay(now, input.dayStartHour ?? 0),
    ...(note ? { note } : {}),
    createdAt: now,
  };
  await db.transaction(
    'rw',
    [db.suppliers, db.purchases, db.supplierPayments, db.cashMovements, db.dayClosings],
    async () => {
      const supplier = await db.suppliers.get(supplierId);
      if (!supplier) throw new Error('Toptancı bulunamadı.');
      const balance = await getSupplierBalance(supplierId);
      if (amountKurus > balance) {
        throw new Error(
          balance > 0 ? `Ödeme borçtan fazla olamaz. Kalan borç: ${formatKurus(balance)}.` : 'Bu toptancıya borcunuz yok.',
        );
      }
      await writePaymentInTx(payment, supplier.name);
    },
  );
  return payment;
}

/** Returns the cash written back into today's drawer when the payment's day was already closed. */
export async function cancelSupplierPayment(paymentId: string, dayStartHour = 0): Promise<number> {
  return db.transaction('rw', [db.suppliers, db.supplierPayments, db.cashMovements, db.dayClosings], async () => {
    const payment = await db.supplierPayments.get(paymentId);
    if (!payment) throw new Error('Ödeme bulunamadı.');
    if (payment.cancelledAt) throw new Error('Bu ödeme zaten iptal edilmiş.');
    const supplier = await db.suppliers.get(payment.supplierId);
    return cancelPaymentInTx(payment, supplier?.name ?? 'Toptancı', Date.now(), dayStartHour);
  });
}

/** The first purchase after the given one that set the product's cost and still counts. */
async function findNextCostPurchase(
  productId: string,
  after: Purchase,
): Promise<{ purchase: Purchase; item: PurchaseItem } | null> {
  const later = await db.purchases
    .filter(p => !p.cancelledAt && p.id !== after.id && p.createdAt > after.createdAt)
    .toArray();
  later.sort((a, b) => a.createdAt - b.createdAt);
  for (const purchase of later) {
    const item = purchase.items.find(it => it.productId === productId && it.newCostPrice10k !== undefined);
    if (item) return { purchase, item };
  }
  return null;
}

export async function cancelPurchase(purchaseId: string, dayStartHour = 0): Promise<CancelPurchaseResult> {
  return db.transaction(
    'rw',
    [db.suppliers, db.products, db.purchases, db.supplierPayments, db.stockMovements, db.cashMovements, db.dayClosings],
    async () => {
      const purchase = await db.purchases.get(purchaseId);
      if (!purchase) throw new Error('Alış kaydı bulunamadı.');
      if (purchase.cancelledAt) throw new Error('Bu alış zaten iptal edilmiş.');
      const now = Date.now();
      const supplier = await db.suppliers.get(purchase.supplierId);
      const supplierName = supplier?.name ?? purchase.supplierName;
      const stockNotReversed: string[] = [];
      await db.purchases.update(purchaseId, { cancelledAt: now });

      for (const item of purchase.items) {
        const product = await db.products.get(item.productId);
        if (!product) continue;
        const changes: Partial<Product> = {};
        const unit = product.priceUnit === 'piece' ? 'piece' : 'g';

        if (product.trackStock) {
          // Without this movement we cannot know that the goods were added, so the stock is left alone
          const added =
            unit === item.unit
              ? await db.stockMovements
                  .where('[productId+createdAt]')
                  .equals([product.id, purchase.createdAt])
                  .filter(m => m.purchaseId === purchaseId && m.type === 'in')
                  .first()
              : undefined;
          if (added) {
            changes.stockQty = (product.stockQty ?? 0) - added.quantityDelta;
            await db.stockMovements.add({
              id: uid('sm-'),
              productId: product.id,
              productNameSnapshot: product.name,
              type: 'adjustment',
              quantityDelta: -added.quantityDelta,
              unit,
              purchaseId,
              note: `İptal edilen mal alışı: ${supplierName}`,
              createdAt: now,
            });
          } else {
            stockNotReversed.push(product.name);
          }
        }

        // The recalculation fails when the price unit changed since, and then the old cost no longer fits
        if (
          item.newCostPrice10k !== undefined &&
          unit === item.unit &&
          calcUnitCost10k(product.priceUnit, item.quantity, item.lineTotalKurus) === item.newCostPrice10k
        ) {
          const next = await findNextCostPurchase(product.id, purchase);
          if (!next) {
            if (product.costPrice10k === item.newCostPrice10k) changes.costPrice10k = item.previousCostPrice10k;
          } else if (next.item.previousCostPrice10k === item.newCostPrice10k) {
            // The later purchase decides the cost; cancelling it must not bring back this cancelled one
            next.item.previousCostPrice10k = item.previousCostPrice10k;
            await db.purchases.put(next.purchase);
          }
        }

        if (Object.keys(changes).length > 0) await db.products.update(product.id, { ...changes, updatedAt: now });
      }

      let cashReturnedKurus = 0;
      const payments = await db.supplierPayments.where('purchaseId').equals(purchaseId).toArray();
      for (const payment of payments) {
        if (!payment.cancelledAt) cashReturnedKurus += await cancelPaymentInTx(payment, supplierName, now, dayStartHour);
      }
      return { cashReturnedKurus, stockNotReversed };
    },
  );
}
