import { db, uid, type CreditPayment, type CreditSettleMethod, type Customer, type Sale } from '../db';
import { formatKurus, normalizeTr } from '../domain/money';
import { getBusinessDay } from '../utils/date';
import { refundFromClosedDaysInTx } from './cashService';
import { calcCustomerBalance, getCustomerBalance, getSaleCreditKurus, isOpenUnassignedCredit } from './saleService';

export { calcCustomerBalance, getCustomerBalance };

export const OVERDUE_DAYS = 30;
export const LONG_OVERDUE_DAYS = 60;

export interface CustomerCredit {
  balanceKurus: number;
  /** Business day of the oldest credit sale that is not fully paid. */
  oldestUnpaidDay?: string;
  lastPaymentDay?: string;
}

/** Payments settle the oldest sales first. Computed from records on every read, never stored. */
export function calcCustomerCredit(sales: Sale[], payments: CreditPayment[]): CustomerCredit {
  const credit: CustomerCredit = { balanceKurus: calcCustomerBalance(sales, payments) };
  let paidLeft = 0;
  for (const p of payments) {
    if (p.cancelledAt) continue;
    paidLeft += p.amountKurus;
    if (!credit.lastPaymentDay || p.businessDay > credit.lastPaymentDay) credit.lastPaymentDay = p.businessDay;
  }
  if (credit.balanceKurus <= 0) return credit;

  const open = sales.filter(s => s.status !== 'cancelled' && getSaleCreditKurus(s) > 0);
  open.sort((a, b) => a.businessDay.localeCompare(b.businessDay) || a.createdAt - b.createdAt);
  for (const sale of open) {
    paidLeft -= getSaleCreditKurus(sale);
    if (paidLeft < 0) {
      credit.oldestUnpaidDay = sale.businessDay;
      break;
    }
  }
  return credit;
}

/** Reads each table once, however many customers there are. */
export async function getAllCustomerCredits(): Promise<Map<string, CustomerCredit>> {
  const [sales, payments] = await db.transaction('r', [db.sales, db.creditPayments], () =>
    // The customerId index only contains sales that have a customer
    Promise.all([db.sales.orderBy('customerId').toArray(), db.creditPayments.toArray()]),
  );
  const records = new Map<string, { sales: Sale[]; payments: CreditPayment[] }>();
  const recordsOf = (id: string) => {
    let entry = records.get(id);
    if (!entry) records.set(id, (entry = { sales: [], payments: [] }));
    return entry;
  };
  for (const s of sales) if (s.customerId && s.status !== 'cancelled') recordsOf(s.customerId).sales.push(s);
  for (const p of payments) if (!p.cancelledAt) recordsOf(p.customerId).payments.push(p);
  return new Map([...records].map(([id, r]) => [id, calcCustomerCredit(r.sales, r.payments)]));
}

export async function getAllBalances(): Promise<Map<string, number>> {
  return new Map([...(await getAllCustomerCredits())].map(([id, c]) => [id, c.balanceKurus]));
}

/** Business days the oldest debt has been waiting; undefined when nothing is owed. */
export function getUnpaidAge(credit: CustomerCredit | undefined, today: string): number | undefined {
  if (!credit?.oldestUnpaidDay) return undefined;
  const days = (Date.parse(today) - Date.parse(credit.oldestUnpaidDay)) / 86_400_000;
  return Math.max(0, Math.round(days));
}

export function isLimitExceeded(customer: Customer, balanceKurus: number): boolean {
  return customer.creditLimitKurus !== undefined && balanceKurus > customer.creditLimitKurus;
}

function assertValidLimit(limitKurus: number | null | undefined): void {
  if (limitKurus != null && (!Number.isSafeInteger(limitKurus) || limitKurus < 0)) {
    throw new Error('Geçerli bir veresiye limiti girin.');
  }
}

async function assertNameAvailable(name: string, exceptId?: string): Promise<void> {
  const key = normalizeTr(name);
  const duplicate = await db.customers.filter(c => c.id !== exceptId && normalizeTr(c.name) === key).first();
  if (duplicate) {
    throw new Error(
      `"${duplicate.name}" zaten kayıtlı${duplicate.isActive ? '' : ' (pasif)'}. Farklı biriyse ayırt edici bir ad yazın, örn. "${name} (Kasap)".`,
    );
  }
}

function cleanName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2) throw new Error('Müşteri adı en az 2 karakter olmalı.');
  return trimmed;
}

export async function createCustomer(input: {
  name: string;
  phone?: string;
  creditLimitKurus?: number | null;
}): Promise<Customer> {
  const name = cleanName(input.name);
  assertValidLimit(input.creditLimitKurus);
  const phone = input.phone?.trim();
  const now = Date.now();
  const customer: Customer = {
    id: uid('cus-'),
    name,
    ...(phone ? { phone } : {}),
    ...(input.creditLimitKurus != null ? { creditLimitKurus: input.creditLimitKurus } : {}),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.customers, async () => {
    await assertNameAvailable(name);
    await db.customers.add(customer);
  });
  return customer;
}

/** creditLimitKurus: null removes the limit, leaving it out keeps the current one. */
export async function updateCustomer(
  id: string,
  input: { name: string; phone?: string; creditLimitKurus?: number | null },
): Promise<void> {
  const name = cleanName(input.name);
  assertValidLimit(input.creditLimitKurus);
  await db.transaction('rw', db.customers, async () => {
    await assertNameAvailable(name, id);
    await db.customers.update(id, {
      name,
      phone: input.phone?.trim() || undefined,
      ...(input.creditLimitKurus !== undefined ? { creditLimitKurus: input.creditLimitKurus ?? undefined } : {}),
      updatedAt: Date.now(),
    });
  });
}

export async function setCustomerActive(id: string, isActive: boolean): Promise<void> {
  await db.transaction('rw', [db.customers, db.sales, db.creditPayments], async () => {
    if (!isActive && (await getCustomerBalance(id)) !== 0) {
      throw new Error('Bakiyesi sıfır olmayan müşteri pasife alınamaz.');
    }
    await db.customers.update(id, { isActive, updatedAt: Date.now() });
  });
}

export async function deleteCustomer(id: string): Promise<void> {
  await db.transaction('rw', [db.customers, db.sales, db.creditPayments], async () => {
    const used =
      (await db.sales.where('customerId').equals(id).count()) +
      (await db.creditPayments.where('customerId').equals(id).count());
    if (used > 0) throw new Error('Hareketi olan müşteri silinemez, pasife alabilirsiniz.');
    await db.customers.delete(id);
  });
}

export async function addCreditPayment(input: {
  customerId: string;
  amountKurus: number;
  method: CreditSettleMethod;
  note?: string;
  dayStartHour?: number;
}): Promise<CreditPayment> {
  const { customerId, amountKurus, method } = input;
  if (!Number.isSafeInteger(amountKurus) || amountKurus <= 0) throw new Error('Geçerli bir tahsilat tutarı girin.');
  const now = Date.now();
  const note = input.note?.trim();
  const payment: CreditPayment = {
    id: uid('pay-'),
    customerId,
    amountKurus,
    method,
    businessDay: getBusinessDay(now, input.dayStartHour ?? 0),
    ...(note ? { note } : {}),
    createdAt: now,
  };
  await db.transaction('rw', [db.customers, db.sales, db.creditPayments], async () => {
    if (!(await db.customers.get(customerId))) throw new Error('Müşteri bulunamadı.');
    const balance = await getCustomerBalance(customerId);
    if (amountKurus > balance) {
      throw new Error(
        balance > 0 ? `Tahsilat borçtan fazla olamaz. Kalan borç: ${formatKurus(balance)}.` : 'Bu müşterinin borcu yok.',
      );
    }
    await db.creditPayments.add(payment);
  });
  return payment;
}

/** Returns the cash taken from today's drawer when the payment's day was already closed. */
export async function cancelCreditPayment(paymentId: string, dayStartHour = 0): Promise<number> {
  return db.transaction('rw', [db.customers, db.creditPayments, db.cashMovements, db.dayClosings], async () => {
    const payment = await db.creditPayments.get(paymentId);
    if (!payment) throw new Error('Tahsilat bulunamadı.');
    if (payment.cancelledAt) throw new Error('Bu tahsilat zaten iptal edilmiş.');
    await db.creditPayments.update(paymentId, { cancelledAt: Date.now() });
    if (payment.method !== 'cash') return 0;
    const customer = await db.customers.get(payment.customerId);
    return refundFromClosedDaysInTx(
      [{ businessDay: payment.businessDay, cashKurus: payment.amountKurus }],
      `İptal edilen tahsilat (${customer?.name ?? 'Müşteri'})`,
      dayStartHour,
    );
  });
}

/** Attach open credit sales from before the ledger to a customer. All or nothing. */
export async function assignOpenCredits(saleIds: string[], customerId: string): Promise<void> {
  await db.transaction('rw', [db.customers, db.sales], async () => {
    const customer = await db.customers.get(customerId);
    if (!customer) throw new Error('Müşteri bulunamadı.');
    for (const id of saleIds) {
      const sale = await db.sales.get(id);
      if (!sale || !isOpenUnassignedCredit(sale)) throw new Error('Kayıtlardan biri artık açık veresiye değil.');
      await db.sales.update(id, { customerId, customerName: customer.name });
    }
  });
}

/** Correct a credit sale that was written to the wrong customer. */
export async function moveCreditSale(saleId: string, toCustomerId: string): Promise<void> {
  await db.transaction('rw', [db.customers, db.sales, db.creditPayments], async () => {
    const sale = await db.sales.get(saleId);
    const target = await db.customers.get(toCustomerId);
    if (!sale?.customerId || !target) throw new Error('Satış veya müşteri bulunamadı.');
    if (sale.status === 'cancelled') throw new Error('İptal edilmiş satış taşınamaz.');
    if (sale.customerId === toCustomerId) return;
    if ((await getCustomerBalance(sale.customerId)) < getSaleCreditKurus(sale)) {
      throw new Error('Bu borcun bir kısmı tahsil edilmiş. Önce ilgili tahsilatı iptal edin.');
    }
    await db.sales.update(saleId, { customerId: toCustomerId, customerName: target.name });
  });
}
