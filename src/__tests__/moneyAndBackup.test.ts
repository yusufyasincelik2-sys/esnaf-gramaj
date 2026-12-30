import { describe, expect, it } from 'vitest';
import {
  calcCashRoundingKurus,
  calcDiscountKurus,
  calcLineKurus,
  calcAllocatedKnownRevenueKurus,
  formatItemQty,
  formatKurus,
  getMinCashSplitKurus,
  parseGramInput,
  parseKgInput,
  parseKurusInput,
  parsePieceInput,
  parsePriceInput,
  parseTareInput,
  targetKurusToGramTenths,
  toEditableGramInput,
  toEditableKgInput,
  toEditablePriceInput,
} from '../domain/money';
import { parseAndMigrateBackupStrict } from '../utils/backupValidator';
import { getBusinessDay } from '../utils/date';
import { csvEscape } from '../utils/download';

describe('Domain Money & Input Serialization (BUG-01, BUG-02, BigInt)', () => {
  it('fixes BUG-01: editable gram/kg/price never include thousands dots', () => {
    expect(toEditableGramInput(10000)).toBe('1000');
    expect(parseGramInput(toEditableGramInput(10000))).toBe(10000);
    expect(toEditableGramInput(1255)).toBe('125,5');
    expect(parseGramInput(toEditableGramInput(1255))).toBe(1255);
    expect(toEditableKgInput(12500)).toBe('1,25');
    expect(parseKgInput(toEditableKgInput(12500))).toBe(12500);
    expect(toEditablePriceInput(12500000)).toBe('1250');
    expect(parsePriceInput(toEditablePriceInput(12500000))).toBe(12500000);
  });

  it('treats single dot in kg input as decimal, never thousands (1.250 kg = 1.25 kg)', () => {
    expect(parseKgInput('1.250')).toBe(12500);
    expect(parseKgInput('0.500')).toBe(5000);
    expect(parseKgInput('1.250,5')).toBe(12505000);
  });

  it('treats dot-grouped TL and gram input as thousands (1.250 TL = 1250 TL)', () => {
    expect(parsePriceInput('1.250')).toBe(12_500_000);
    expect(parsePriceInput('1.250,50')).toBe(12_505_000);
    expect(parsePriceInput('45.50')).toBe(455_000);
    expect(parsePriceInput('0.125')).toBe(1250);
    expect(parsePriceInput('1,25')).toBe(12_500);
    expect(parseKurusInput('12.500')).toBe(1_250_000);
    expect(parseKurusInput('1.250.000')).toBe(125_000_000);
    expect(calcDiscountKurus(500_000, 'tl', '1.250')).toBe(125_000);
    expect(calcDiscountKurus(100_000, 'percent', '12.500')).toBe(12_500);
    expect(parseGramInput('1.000')).toBe(10_000);
    expect(parseGramInput('125.5')).toBe(1255);
    expect(parseTareInput('5.000')).toBe(50_000);
  });

  it('avoids IEEE-754 float errors via BigInt string parsing and division', () => {
    // 1.005 * 100 in float is 100.49999999999999 -> must round half-up to 101
    expect(parseKurusInput('1,005')).toBe(101);
    expect(parseKurusInput('2,305')).toBe(231);
    expect(calcLineKurus('kg', 4000000, 2500, 0)).toBe(10000);
    expect(calcLineKurus('g', 3500, 1255, 0)).toBe(4393);
    expect(calcLineKurus('kg', 899000, 3330, 0)).toBe(2994);
    expect(calcLineKurus('piece', 125000, 0, 3)).toBe(3750);
    expect(targetKurusToGramTenths('kg', 3500000, 10000)).toBe(2857);
  });

  it('fixes BUG-02: cash rounding applies ONLY to cash payments', () => {
    expect(calcCashRoundingKurus(1023, '0.50', 'cash')).toBe(-23);
    expect(calcCashRoundingKurus(1025, '0.50', 'cash')).toBe(25);
    expect(calcCashRoundingKurus(1023, '0.50', 'card')).toBe(0);
    expect(calcCashRoundingKurus(1023, '0.50', 'transfer')).toBe(0);
    expect(calcCashRoundingKurus(1050, '1.00', 'cash')).toBe(50);
    expect(calcCashRoundingKurus(1050, '1.00', 'card')).toBe(0);
  });

  it('calculates discounts accurately and guards formatKurus against NaN', () => {
    expect(calcDiscountKurus(10000, 'percent', '10')).toBe(1000);
    expect(calcDiscountKurus(10000, 'percent', '150')).toBe(10000);
    expect(calcDiscountKurus(10000, 'tl', '150')).toBe(10000);
    expect(formatKurus(Number.NaN)).toBe('0,00 TL');
    expect(parseTareInput('')).toBe(0);
    expect(parseTareInput('-5')).toBeNull();
    expect(parsePieceInput('3')).toBe(3);
    expect(parsePieceInput('3.5')).toBeNull();
    expect(getMinCashSplitKurus('none')).toBe(1);
    expect(getMinCashSplitKurus('0.50')).toBe(25);
    expect(getMinCashSplitKurus('1.00')).toBe(50);
    expect(calcAllocatedKnownRevenueKurus(10000, 9000, 10000)).toBe(9000);
    expect(calcAllocatedKnownRevenueKurus(5000, 10000, 0)).toBe(0);
    expect(
      formatItemQty({
        priceUnitSnapshot: 'piece',
        quantityGramTenths: 0,
        quantityPieces: 3,
        isCustom: true,
      }),
    ).toBe('3 adet (Serbest)');
  });

  it('computes business day respecting dayStartHour', () => {
    const tEarly = new Date(2026, 11, 12, 2, 30, 0).getTime();
    const tAfter = new Date(2026, 11, 12, 4, 30, 0).getTime();
    expect(getBusinessDay(tEarly, 4)).toBe('2026-12-11');
    expect(getBusinessDay(tAfter, 4)).toBe('2026-12-12');
  });
});

describe('Security & Backup Validation (BUG-05, BUG-06)', () => {
  it('escapes CSV formula injection prefixes in text cells', () => {
    expect(csvEscape('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(csvEscape('+500g Karışık')).toBe("'+500g Karışık");
    expect(csvEscape('-İndirim')).toBe("'-İndirim");
    expect(csvEscape('@cmd')).toBe("'@cmd");
    expect(csvEscape('-12,50', true)).toBe('-12,50');
  });

  it('rejects corrupted backup payloads and normalizes v1/v2 sales without NaN', () => {
    expect(() => parseAndMigrateBackupStrict('{not json')).toThrow();
    expect(() => parseAndMigrateBackupStrict(JSON.stringify({ app: 'other', schemaVersion: 1, data: {} }))).toThrow();
    expect(() =>
      parseAndMigrateBackupStrict(
        JSON.stringify({
          app: 'esnaf-gramaj',
          schemaVersion: 2,
          data: { categories: [], products: [], sales: null },
        }),
      ),
    ).toThrow();

    const v2Json = JSON.stringify({
      app: 'esnaf-gramaj',
      schemaVersion: 2,
      exportedAt: 1700000000000,
      data: {
        categories: [{ id: 'c1', name: 'Meyve', sortOrder: 1, isSystem: false, createdAt: 1 }],
        products: [{ id: 'p1', categoryId: 'c1', name: 'Elma', unitPrice10k: 800000, priceUnit: 'kg' }],
        sales: [
          {
            id: 's1',
            saleNo: '20261212-001',
            createdAt: 1700000000000,
            businessDay: '2026-12-12',
            items: [
              {
                id: 'i1',
                productId: 'p1',
                productNameSnapshot: 'Elma',
                categoryNameSnapshot: 'Meyve',
                priceUnitSnapshot: 'kg',
                unitPrice10kSnapshot: 800000,
                quantityGramTenths: 5000,
                lineTotalKurus: 4000,
              },
            ],
            paymentMethod: 'cash',
          },
        ],
      },
    });
    const migrated = parseAndMigrateBackupStrict(v2Json);
    expect(migrated.schemaVersion).toBe(7);
    expect(migrated.data.sales[0]?.roundingKurus).toBe(0);
    expect(migrated.data.sales[0]?.discountKurus).toBe(0);
    expect(migrated.data.sales[0]?.totalKurus).toBe(4000);

    const protoJson = '{"app":"esnaf-gramaj","schemaVersion":5,"data":{"__proto__":{"polluted":true}}}';
    expect(() => parseAndMigrateBackupStrict(protoJson)).toThrow();
  });
});
