import { db, uid, type CashMovement, type DayClosing } from '../db';
import { formatKurus } from '../domain/money';
import { summarizeSales } from '../domain/summarizeSales';
import { formatDayTr, getBusinessDay } from '../utils/date';

export interface CashDayTotals {
  cashSalesKurus: number;
  cashCollectedKurus: number;
  depositsKurus: number;
  expensesKurus: number;
  withdrawalsKurus: number;
  refundsKurus: number;
  revenueKurus: number;
  cardKurus: number;
  transferKurus: number;
  creditGivenKurus: number;
  saleCount: number;
}

export interface CashDay {
  businessDay: string;
  totals: CashDayTotals;
  /** Change in the drawer during the day, without the opening cash. */
  netCashKurus: number;
  movements: CashMovement[];
  closing?: DayClosing;
  /** Closing this day, or a later one, locks it. */
  locked: boolean;
  /** Cash left by the previous closing; undefined when it is not known for sure. */
  suggestedOpeningKurus?: number;
  /** Days with cash activity between the previous closing and this day that were never closed. */
  unclosedDays: string[];
}

export function closingDifference(c: DayClosing): number {
  return c.countedKurus - c.expectedKurus;
}

export function closingLeftInDrawer(c: DayClosing): number {
  return c.countedKurus - c.takenKurus;
}

async function getLastClosing(): Promise<DayClosing | undefined> {
  return db.dayClosings.orderBy('id').last();
}

export async function getCashDay(businessDay: string): Promise<CashDay> {
  const [sales, settledSales, payments, movements, closing, lastClosing, previous] = await Promise.all([
    db.sales.where('businessDay').equals(businessDay).toArray(),
    db.sales.where('creditSettledBusinessDay').equals(businessDay).toArray(),
    db.creditPayments.where('businessDay').equals(businessDay).toArray(),
    db.cashMovements.where('businessDay').equals(businessDay).toArray(),
    db.dayClosings.get(businessDay),
    getLastClosing(),
    db.dayClosings.where('id').below(businessDay).last(),
  ]);
  const uniqueSales = [...new Map([...sales, ...settledSales].map(s => [s.id, s])).values()];
  const summary = summarizeSales(uniqueSales, { from: businessDay, to: businessDay }, 0, payments);
  const sumOf = (type: CashMovement['type']) =>
    movements.filter(m => m.type === type && !m.cancelledAt).reduce((sum, m) => sum + m.amountKurus, 0);

  const totals: CashDayTotals = {
    cashSalesKurus: summary.cashTotal - summary.creditSettledCash,
    cashCollectedKurus: summary.creditSettledCash,
    depositsKurus: sumOf('deposit'),
    expensesKurus: sumOf('expense'),
    withdrawalsKurus: sumOf('withdrawal'),
    refundsKurus: sumOf('refund'),
    revenueKurus: summary.completedTotal,
    cardKurus: summary.cardTotal,
    transferKurus: summary.transferTotal,
    creditGivenKurus: summary.creditGivenTotal,
    saleCount: summary.completedCount,
  };

  const unclosedDays = previous ? await getActiveDaysBetween(previous.businessDay, businessDay) : [];
  return {
    businessDay,
    totals,
    netCashKurus:
      summary.cashTotal +
      totals.depositsKurus -
      totals.expensesKurus -
      totals.withdrawalsKurus -
      totals.refundsKurus,
    movements: movements.sort((a, b) => b.createdAt - a.createdAt),
    ...(closing ? { closing } : {}),
    locked: lastClosing !== undefined && businessDay <= lastClosing.businessDay,
    ...(previous && unclosedDays.length === 0 ? { suggestedOpeningKurus: closingLeftInDrawer(previous) } : {}),
    unclosedDays,
  };
}

/** Both ends excluded. */
async function getActiveDaysBetween(after: string, before: string): Promise<string[]> {
  const keys = await Promise.all([
    db.sales.where('businessDay').between(after, before, false, false).uniqueKeys(),
    db.creditPayments.where('businessDay').between(after, before, false, false).uniqueKeys(),
    db.cashMovements.where('businessDay').between(after, before, false, false).uniqueKeys(),
  ]);
  return [...new Set(keys.flat().map(String))].sort();
}

/** Closing a day also locks every day before it. */
export async function isDayClosed(businessDay: string): Promise<boolean> {
  const last = await getLastClosing();
  return last !== undefined && businessDay <= last.businessDay;
}

async function assertDayOpen(businessDay: string): Promise<void> {
  if (await isDayClosed(businessDay)) {
    throw new Error(`${formatDayTr(businessDay)} günü kapatılmış. Değiştirmek için önce günü yeniden açın.`);
  }
}

export async function addCashMovement(input: {
  type: Exclude<CashMovement['type'], 'refund'>;
  amountKurus: number;
  note?: string;
  businessDay: string;
}): Promise<CashMovement> {
  const { type, amountKurus, businessDay } = input;
  if (!Number.isSafeInteger(amountKurus) || amountKurus <= 0) throw new Error('Geçerli bir tutar girin.');
  const note = input.note?.trim();
  if (type === 'expense' && !note) throw new Error('Giderin ne için olduğunu yazın.');
  const movement: CashMovement = {
    id: uid('cash-'),
    type,
    amountKurus,
    businessDay,
    ...(note ? { note } : {}),
    createdAt: Date.now(),
  };
  await db.transaction('rw', [db.cashMovements, db.dayClosings], async () => {
    await assertDayOpen(businessDay);
    await db.cashMovements.add(movement);
  });
  return movement;
}

export async function cancelCashMovement(id: string): Promise<void> {
  await db.transaction('rw', [db.cashMovements, db.dayClosings], async () => {
    const movement = await db.cashMovements.get(id);
    if (!movement) throw new Error('Kasa kaydı bulunamadı.');
    if (movement.cancelledAt) throw new Error('Bu kayıt zaten iptal edilmiş.');
    if (movement.supplierPaymentId) {
      throw new Error(
        movement.type === 'expense'
          ? 'Bu gider toptancı ödemesinden geldi, toptancı sayfasından iptal edin.'
          : 'Bu kayıt iptal edilen bir toptancı ödemesinden geldi, kasadan iptal edilemez.',
      );
    }
    await assertDayOpen(movement.businessDay);
    await db.cashMovements.update(id, { cancelledAt: Date.now() });
  });
}

/**
 * Cash from an already closed day is handed back out of today's drawer, so the closed day stays as counted.
 * Must run inside a transaction covering cashMovements and dayClosings. Returns the refunded amount.
 */
export async function refundFromClosedDaysInTx(
  parts: Array<{ businessDay: string; cashKurus: number }>,
  note: string,
  dayStartHour: number,
): Promise<number> {
  const now = Date.now();
  const today = getBusinessDay(now, dayStartHour);
  const last = await getLastClosing();
  if (!last) return 0;
  let refunded = 0;
  for (const { businessDay, cashKurus } of parts) {
    if (cashKurus <= 0 || businessDay >= today || businessDay > last.businessDay) continue;
    await db.cashMovements.add({
      id: uid('cash-'),
      type: 'refund',
      amountKurus: cashKurus,
      businessDay: today,
      note,
      refundForDay: businessDay,
      createdAt: now,
    });
    refunded += cashKurus;
  }
  return refunded;
}

export async function closeDay(input: {
  businessDay: string;
  openingKurus: number;
  countedKurus: number;
  /** Taken out of the drawer after counting; the rest is the next opening. */
  takenKurus: number;
  note?: string;
  dayStartHour?: number;
}): Promise<DayClosing> {
  const { businessDay, openingKurus, countedKurus, takenKurus } = input;
  for (const v of [openingKurus, countedKurus, takenKurus]) {
    if (!Number.isSafeInteger(v) || v < 0) throw new Error('Kasa tutarları geçersiz.');
  }
  if (takenKurus > countedKurus) {
    throw new Error(`Kasada sayılan ${formatKurus(countedKurus)}; bundan fazlası alınamaz.`);
  }
  if (businessDay > getBusinessDay(Date.now(), input.dayStartHour ?? 0)) throw new Error('İleri tarihli gün kapatılamaz.');
  const note = input.note?.trim();
  return db.transaction('rw', [db.sales, db.creditPayments, db.cashMovements, db.dayClosings], async () => {
    await assertDayOpen(businessDay);
    const { totals, netCashKurus } = await getCashDay(businessDay);
    const closing: DayClosing = {
      id: businessDay,
      businessDay,
      openingKurus,
      ...totals,
      expectedKurus: openingKurus + netCashKurus,
      countedKurus,
      takenKurus,
      ...(note ? { note } : {}),
      closedAt: Date.now(),
    };
    await db.dayClosings.add(closing);
    return closing;
  });
}

/** Only the last closing can be undone: later openings are built on the earlier ones. */
export async function reopenDay(businessDay: string): Promise<void> {
  await db.transaction('rw', [db.cashMovements, db.dayClosings], async () => {
    const last = await getLastClosing();
    if (!last || last.businessDay !== businessDay) throw new Error('Yalnızca son kapatılan gün yeniden açılabilir.');
    const previous = await db.dayClosings.where('id').below(businessDay).last();
    const refund = await db.cashMovements
      .filter(m => m.type === 'refund' && !m.cancelledAt && (m.refundForDay ?? '') > (previous?.businessDay ?? ''))
      .first();
    if (refund) {
      throw new Error(
        `Bu günün bir satışı veya tahsilatı sonradan iptal edilip ${formatDayTr(refund.businessDay)} kasasından iade edilmiş. Gün yeniden açılamaz.`,
      );
    }
    await db.dayClosings.delete(businessDay);
  });
}
