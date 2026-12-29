import type { CreditPayment, Sale } from '../db';
import { getSaleCreditKurus, isSaleCreditSale } from '../services/saleService';
import { calcAllocatedKnownRevenueKurus, divHalfUpBigInt } from './money';

export interface TopProductStat {
  key: string;
  name: string;
  unit: 'g' | 'piece';
  totalKurus: number;
  totalGramTenths: number;
  totalPieces: number;
}

export interface SalesSummaryResult {
  completedTotal: number;
  totalDiscount: number;
  totalRounding: number;
  completedCount: number;
  cancelledCount: number;
  cashTotal: number;
  cardTotal: number;
  transferTotal: number;
  /** Credit given in the period, whether or not it was paid later. */
  creditGivenTotal: number;
  creditSettledTotal: number;
  creditSettledCash: number;
  creditSettledCard: number;
  creditSettledTransfer: number;
  fullCostSalesCount: number;
  partialCostSalesCount: number;
  knownProfitTotal: number;
  missingCostItemCount: number;
  estimatedVatKurus: number;
  topProducts: TopProductStat[];
}

export function summarizeSales(
  sales: Sale[],
  range: { from: string; to: string },
  estimatedVatPercent = 0,
  payments: CreditPayment[] = [],
): SalesSummaryResult {
  let completedTotal = 0;
  let totalDiscount = 0;
  let totalRounding = 0;
  let completedCount = 0;
  let cancelledCount = 0;

  let cashTotal = 0;
  let cardTotal = 0;
  let transferTotal = 0;
  let creditGivenTotal = 0;
  let creditSettledTotal = 0;
  let creditSettledCash = 0;
  let creditSettledCard = 0;
  let creditSettledTransfer = 0;

  let fullCostSalesCount = 0;
  let partialCostSalesCount = 0;
  let knownCostRevenueTotal = 0;
  let knownCostTotal = 0;
  let missingCostItemCount = 0;

  const productStats = new Map<string, TopProductStat>();

  // Collected credit enters the register of the day it was received, never that day's revenue
  const addCollectedCredit = (method: CreditPayment['method'], amountKurus: number) => {
    creditSettledTotal += amountKurus;
    if (method === 'cash') {
      cashTotal += amountKurus;
      creditSettledCash += amountKurus;
    } else if (method === 'card') {
      cardTotal += amountKurus;
      creditSettledCard += amountKurus;
    } else {
      transferTotal += amountKurus;
      creditSettledTransfer += amountKurus;
    }
  };

  for (const p of payments) {
    if (!p.cancelledAt && p.businessDay >= range.from && p.businessDay <= range.to) {
      addCollectedCredit(p.method, p.amountKurus);
    }
  }

  for (const s of sales) {
    const inSalePeriod = s.businessDay >= range.from && s.businessDay <= range.to;
    const settledDay = s.creditSettledBusinessDay;
    const inSettledPeriod = Boolean(
      settledDay && settledDay >= range.from && settledDay <= range.to,
    );

    if (s.status === 'cancelled') {
      if (inSalePeriod) cancelledCount++;
      continue;
    }

    if (inSalePeriod) {
      completedCount++;
      completedTotal += s.totalKurus;
      totalDiscount += s.discountKurus ?? 0;
      totalRounding += s.roundingKurus ?? 0;

      if (s.splitPayments && s.splitPayments.length > 0) {
        for (const sp of s.splitPayments) {
          if (sp.method === 'cash') cashTotal += sp.amountKurus;
          else if (sp.method === 'card') cardTotal += sp.amountKurus;
          else if (sp.method === 'transfer') transferTotal += sp.amountKurus;
          else if (sp.method === 'credit') creditGivenTotal += sp.amountKurus;
        }
      } else if (s.paymentMethod === 'cash') {
        cashTotal += s.totalKurus;
      } else if (s.paymentMethod === 'card') {
        cardTotal += s.totalKurus;
      } else if (s.paymentMethod === 'transfer') {
        transferTotal += s.totalKurus;
      } else if (s.paymentMethod === 'credit') {
        creditGivenTotal += s.totalKurus;
      }

      // Cost & profit calculation (proportional allocation for partial cost sales)
      const itemsWithCost = s.items.filter(it => it.lineCostKurus !== undefined);
      missingCostItemCount += s.items.length - itemsWithCost.length;

      if (itemsWithCost.length === s.items.length && s.items.length > 0) {
        fullCostSalesCount++;
        knownCostRevenueTotal += s.totalKurus;
        knownCostTotal += itemsWithCost.reduce((acc, it) => acc + (it.lineCostKurus ?? 0), 0);
      } else if (itemsWithCost.length > 0) {
        partialCostSalesCount++;
        const rawKnownRev = itemsWithCost.reduce((acc, it) => acc + it.lineTotalKurus, 0);
        const allocatedRev = calcAllocatedKnownRevenueKurus(rawKnownRev, s.totalKurus, s.subtotalKurus);
        knownCostRevenueTotal += allocatedRev;
        knownCostTotal += itemsWithCost.reduce((acc, it) => acc + (it.lineCostKurus ?? 0), 0);
      }

      for (const it of s.items) {
        const unit: 'g' | 'piece' = it.priceUnitSnapshot === 'piece' ? 'piece' : 'g';
        const key = `${it.productNameSnapshot}__${unit}`;
        const prev = productStats.get(key) ?? {
          key,
          name: it.productNameSnapshot,
          unit,
          totalKurus: 0,
          totalGramTenths: 0,
          totalPieces: 0,
        };
        prev.totalKurus += it.lineTotalKurus;
        prev.totalGramTenths += it.quantityGramTenths;
        prev.totalPieces += it.quantityPieces;
        productStats.set(key, prev);
      }
    }

    // Credit settlement goes to the cash/card/transfer register of the day it was SETTLED
    if (inSettledPeriod && s.creditSettledAt && isSaleCreditSale(s)) {
      const creditAmount = getSaleCreditKurus(s);
      if (creditAmount > 0) addCollectedCredit(s.creditSettledMethod ?? 'cash', creditAmount);
    }
  }

  const topProducts = [...productStats.values()].sort((a, b) => b.totalKurus - a.totalKurus).slice(0, 5);
  const knownProfitTotal = knownCostRevenueTotal - knownCostTotal;

  let estimatedVatKurus = 0;
  if (estimatedVatPercent > 0 && completedTotal > 0) {
    const vatScaled = BigInt(Math.round(estimatedVatPercent * 100));
    estimatedVatKurus = divHalfUpBigInt(BigInt(completedTotal) * vatScaled, 10_000n + vatScaled);
  }

  return {
    completedTotal,
    totalDiscount,
    totalRounding,
    completedCount,
    cancelledCount,
    cashTotal,
    cardTotal,
    transferTotal,
    creditGivenTotal,
    creditSettledTotal,
    creditSettledCash,
    creditSettledCard,
    creditSettledTransfer,
    fullCostSalesCount,
    partialCostSalesCount,
    knownProfitTotal,
    missingCostItemCount,
    estimatedVatKurus,
    topProducts,
  };
}
