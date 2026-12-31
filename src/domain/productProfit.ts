import type { CartItem, Product, Sale } from '../db';
import { divHalfUpBigInt, normalizeTr } from './money';

export interface AllocatedLine {
  item: CartItem;
  revenueKurus: number;
}

/**
 * Share the sale total (after discount and rounding) between its lines; shares always add up to it.
 * Lines with a known cost come first, so their sum is also the correctly rounded share of all of them.
 */
export function allocateSaleRevenue(sale: Pick<Sale, 'items' | 'totalKurus'>): AllocatedLine[] {
  const linesTotal = sale.items.reduce((sum, it) => sum + it.lineTotalKurus, 0);
  if (linesTotal === sale.totalKurus) {
    return sale.items.map(item => ({ item, revenueKurus: item.lineTotalKurus }));
  }

  const ordered = [
    ...sale.items.filter(it => it.lineCostKurus !== undefined),
    ...sale.items.filter(it => it.lineCostKurus === undefined),
  ];
  const total = BigInt(sale.totalKurus);
  let seen = 0;
  let given = 0;
  return ordered.map((item, i) => {
    seen += item.lineTotalKurus;
    const upTo =
      i === ordered.length - 1
        ? sale.totalKurus
        : linesTotal > 0
          ? divHalfUpBigInt(BigInt(seen) * total, BigInt(linesTotal))
          : 0;
    const revenueKurus = upTo - given;
    given = upTo;
    return { item, revenueKurus };
  });
}

export interface ProductSalesRow {
  key: string;
  /** Not set for items typed by hand on the sale screen. */
  productId?: string;
  name: string;
  unit: 'g' | 'piece';
  totalGramTenths: number;
  totalPieces: number;
  saleCount: number;
  revenueKurus: number;
  /** Part of the revenue whose cost is known; profit is computed on this part only. */
  knownRevenueKurus: number;
  knownCostKurus: number;
  /** Undefined when no sale of the product has a purchase price. */
  profitKurus?: number;
}

/** One row per product and unit, for completed sales whose business day is in the range. */
export function groupProductSales(sales: Sale[], range: { from: string; to: string }): ProductSalesRow[] {
  const rows = new Map<string, ProductSalesRow & { nameAt: number; lastSaleId: string }>();
  for (const s of sales) {
    if (s.status === 'cancelled' || s.businessDay < range.from || s.businessDay > range.to) continue;
    for (const { item, revenueKurus } of allocateSaleRevenue(s)) {
      const unit = item.priceUnitSnapshot === 'piece' ? 'piece' : 'g';
      // Very old backups can hold items without a product id; those are told apart by name as well
      const isNamed = item.isCustom || !item.productId;
      const key = isNamed
        ? `custom:${normalizeTr(item.productNameSnapshot)}:${unit}`
        : `product:${item.productId}:${unit}`;
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          ...(isNamed ? {} : { productId: item.productId }),
          name: item.productNameSnapshot,
          unit,
          totalGramTenths: 0,
          totalPieces: 0,
          saleCount: 0,
          revenueKurus: 0,
          knownRevenueKurus: 0,
          knownCostKurus: 0,
          nameAt: s.createdAt,
          lastSaleId: '',
        };
        rows.set(key, row);
      }
      if (s.createdAt > row.nameAt) {
        row.name = item.productNameSnapshot;
        row.nameAt = s.createdAt;
      }
      if (row.lastSaleId !== s.id) {
        row.saleCount++;
        row.lastSaleId = s.id;
      }
      row.totalGramTenths += item.quantityGramTenths;
      row.totalPieces += item.quantityPieces;
      row.revenueKurus += revenueKurus;
      if (item.lineCostKurus !== undefined) {
        row.knownRevenueKurus += revenueKurus;
        row.knownCostKurus += item.lineCostKurus;
        row.profitKurus = row.knownRevenueKurus - row.knownCostKurus;
      }
    }
  }
  return [...rows.values()].map(({ nameAt: _nameAt, lastSaleId: _lastSaleId, ...row }) => row);
}

export interface ProductProfitReport {
  rows: ProductSalesRow[];
  unsold: Product[];
  totals: { revenueKurus: number; knownRevenueKurus: number; knownCostKurus: number; profitKurus?: number };
}

export function buildProductProfit(
  sales: Sale[],
  products: Product[],
  range: { from: string; to: string },
): ProductProfitReport {
  const productsById = new Map(products.map(p => [p.id, p]));
  const soldIds = new Set<string>();
  const totals: ProductProfitReport['totals'] = { revenueKurus: 0, knownRevenueKurus: 0, knownCostKurus: 0 };

  const rows = groupProductSales(sales, range).map(row => {
    totals.revenueKurus += row.revenueKurus;
    totals.knownRevenueKurus += row.knownRevenueKurus;
    totals.knownCostKurus += row.knownCostKurus;
    if (row.profitKurus !== undefined) totals.profitKurus = (totals.profitKurus ?? 0) + row.profitKurus;
    if (!row.productId) return row;
    soldIds.add(row.productId);
    const current = productsById.get(row.productId);
    return current ? { ...row, name: current.name } : row;
  });

  const unsold = products
    .filter(p => p.isActive && !soldIds.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  return { rows, unsold, totals };
}

/** Profit as 0.1 percent of the revenue it was earned on; null when there is nothing to divide by. */
export function calcMarginTenths(profitKurus: number, revenueKurus: number): number | null {
  return revenueKurus > 0 ? divHalfUpBigInt(BigInt(profitKurus) * 1000n, BigInt(revenueKurus)) : null;
}

export type ProductSort = 'profit' | 'revenue' | 'count';

/** Products without a purchase price have no profit to rank, so they follow the others. */
export function sortProductRows(rows: ProductSalesRow[], sort: ProductSort): ProductSalesRow[] {
  return [...rows].sort((a, b) => {
    let diff = 0;
    if (sort === 'count') diff = b.saleCount - a.saleCount;
    if (sort === 'profit') {
      if (a.profitKurus === undefined || b.profitKurus === undefined) {
        diff = Number(a.profitKurus === undefined) - Number(b.profitKurus === undefined);
      } else {
        diff = b.profitKurus - a.profitKurus;
      }
    }
    return diff || b.revenueKurus - a.revenueKurus || a.name.localeCompare(b.name, 'tr');
  });
}
