export type PriceUnit = 'kg' | 'g' | 'piece';
export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'credit' | 'split';
export type SplitSecondLegMethod = 'card' | 'transfer' | 'credit';
export type CashRoundingMode = 'none' | '0.50' | '1.00';
export type DiscountType = 'none' | 'tl' | 'percent';

export const PRICE_UNIT_LABEL: Record<PriceUnit, string> = {
  kg: 'TL/kg',
  g: 'TL/g',
  piece: 'TL/adet',
};

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Nakit',
  card: 'Kart (POS)',
  transfer: 'Havale / EFT',
  credit: 'Veresiye',
  split: 'Parçalı',
};

/** Exact integer half-up division using BigInt (eliminates IEEE-754 float drift). */
export function divHalfUpBigInt(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) throw new Error('Denominator must be positive');
  if (numerator >= 0n) {
    return Number((numerator * 2n + denominator) / (2n * denominator));
  }
  return -Number(((-numerator) * 2n + denominator) / (2n * denominator));
}

/** Round half-up for finite JS numbers (kept for simple non-currency helpers). */
export function roundHalfUp(value: number): number {
  if (value < 0) return -Math.floor(-value + 0.5);
  return Math.floor(value + 0.5);
}

/**
 * Normalize user-entered decimal string to canonical "1234.56" string without float conversion.
 * Rule:
 * - If both ',' and '.' exist, the last one is the decimal separator and the other is thousands.
 * - If only one separator exists, it is ALWAYS treated as the decimal separator (so "1.250" kg -> 1.25 kg).
 */
export function normalizeDecimalString(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s/g, '');
  if (!trimmed) return null;
  const hasComma = trimmed.includes(',');
  const hasDot = trimmed.includes('.');
  let normalized = trimmed;
  if (hasComma && hasDot) {
    const lastComma = trimmed.lastIndexOf(',');
    const lastDot = trimmed.lastIndexOf('.');
    if (lastComma > lastDot) {
      normalized = trimmed.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = trimmed.replace(/,/g, '');
    }
  } else if (hasComma) {
    normalized = trimmed.replace(',', '.');
  }
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  return normalized;
}

/**
 * Parse a decimal string into a scaled integer (value * 10^scale) using exact string/BigInt math.
 * Avoids IEEE-754 errors like `1.005 * 100 === 100.49999999999999`.
 */
export function parseScaledInt(raw: string, scale: number): number | null {
  const norm = normalizeDecimalString(raw);
  if (!norm) return null;
  const neg = norm.startsWith('-');
  const unsigned = neg ? norm.slice(1) : norm;
  const [intPart = '0', decPart = ''] = unsigned.split('.');

  if (intPart.length > 12) return null; // overflow guard
  const intBig = BigInt(intPart);
  const factor = 10n ** BigInt(scale);

  let scaled: bigint;
  if (decPart.length <= scale) {
    const padded = decPart.padEnd(scale, '0');
    scaled = intBig * factor + BigInt(padded || '0');
  } else {
    const keep = BigInt(decPart.slice(0, scale) || '0');
    const nextDigit = Number(decPart[scale] ?? '0');
    scaled = intBig * factor + keep + (nextDigit >= 5 ? 1n : 0n);
  }

  const signed = neg ? -scaled : scaled;
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) {
    return null;
  }
  return Number(signed);
}

/**
 * Read Turkish dot-grouped integers ("1.250", "12.500", "1.250.000") as thousands.
 * Used for TL and gram fields. NOT for kg fields, where scales show "1.250" meaning 1,25 kg.
 * A leading zero ("0.125") can never be a thousands group, so it stays decimal.
 */
function stripDotThousands(raw: string): string {
  const compact = raw.trim().replace(/\s/g, '');
  return /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(compact) ? compact.replace(/\./g, '') : raw;
}

/** Parse a TL amount into value * 10^scale; "1.250" means 1250 TL. */
export function parseTlScaled(raw: string, scale: number): number | null {
  return parseScaledInt(stripDotThousands(raw), scale);
}

/** Parse gram input (> 0). Accepts "125,5" or "125.5". Returns gramTenths integer or null. */
export function parseGramInput(raw: string): number | null {
  const tenths = parseScaledInt(stripDotThousands(raw), 1);
  if (tenths === null || tenths <= 0) return null;
  return tenths;
}

/** Parse optional non-negative gram input (empty -> 0, >= 0 -> tenths, invalid/negative -> null). */
export function parseTareInput(raw: string): number | null {
  if (!raw.trim()) return 0;
  const tenths = parseScaledInt(stripDotThousands(raw), 1);
  if (tenths === null || tenths < 0) return null;
  return tenths;
}

/** Parse kg input (> 0) and return gramTenths (1 kg = 10,000 gramTenths). */
export function parseKgInput(raw: string): number | null {
  const tenths = parseScaledInt(raw, 4);
  if (tenths === null || tenths <= 0) return null;
  return tenths;
}

/** Parse integer piece input (> 0). */
export function parsePieceInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n <= 0 || n > 1_000_000) return null;
  return n;
}

/** Parse TL price input (> 0) and return 1/10000 TL integer units. */
export function parsePriceInput(raw: string): number | null {
  const v = parseTlScaled(raw, 4);
  if (v === null || v <= 0) return null;
  return v;
}

/** Parse TL target input (> 0) and return kuruş integer. */
export function parseKurusInput(raw: string): number | null {
  const v = parseTlScaled(raw, 2);
  if (v === null || v <= 0) return null;
  return v;
}

/** Format kuruş integer as Turkish lira string, e.g. 4393 -> "43,93 TL". Guards against NaN. */
export function formatKurus(kurus: number): string {
  const safe = Number.isFinite(kurus) ? Math.trunc(kurus) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const tl = Math.floor(abs / 100);
  const k = abs % 100;
  const tlStr = tl.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${tlStr},${k.toString().padStart(2, '0')} TL`;
}

/** Format 1/10000 TL price for display, trimming trailing zeros but keeping at least 2 decimals. */
export function formatPrice10k(price10k: number, unit: PriceUnit): string {
  const safe = Number.isFinite(price10k) ? Math.trunc(price10k) : 0;
  const intPart = Math.floor(safe / 10000);
  const decRaw = Math.abs(safe % 10000).toString().padStart(4, '0');
  let dec = decRaw.replace(/0+$/, '');
  if (dec.length < 2) dec = dec.padEnd(2, '0');
  const intFormatted = intPart.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${intFormatted},${dec} ${PRICE_UNIT_LABEL[unit]}`;
}

/** Editable price string WITHOUT thousands separators (for <input> values). */
export function toEditablePriceInput(price10k: number): string {
  const safe = Math.trunc(price10k);
  const intPart = Math.floor(safe / 10000);
  const decRaw = Math.abs(safe % 10000).toString().padStart(4, '0').replace(/0+$/, '');
  return decRaw ? `${intPart},${decRaw}` : `${intPart}`;
}

/** Editable gram string WITHOUT thousands separators (fixes BUG-01: 1000g -> "1000", never "1.000"). */
export function toEditableGramInput(gramTenths: number): string {
  const safe = Math.trunc(gramTenths);
  if (safe % 10 === 0) return String(safe / 10);
  const intPart = Math.floor(safe / 10);
  const dec = Math.abs(safe % 10);
  return `${intPart},${dec}`;
}

/** Editable kg string WITHOUT thousands separators (for <input> values). */
export function toEditableKgInput(gramTenths: number): string {
  const safe = Math.trunc(gramTenths);
  const intPart = Math.floor(safe / 10000);
  const decRaw = Math.abs(safe % 10000).toString().padStart(4, '0').replace(/0+$/, '');
  return decRaw ? `${intPart},${decRaw}` : `${intPart}`;
}

/** Display-only gram string WITH Turkish thousands separator (never put into <input>). */
export function gramTenthsToGramString(gramTenths: number): string {
  const safe = Number.isFinite(gramTenths) ? Math.trunc(gramTenths) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const intPart = Math.floor(abs / 10).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (abs % 10 === 0) return `${sign}${intPart}`;
  return `${sign}${intPart},${abs % 10}`;
}

export function formatGram(gramTenths: number): string {
  return `${gramTenthsToGramString(gramTenths)} g`;
}

export function formatItemQty(item: {
  priceUnitSnapshot: PriceUnit;
  quantityGramTenths: number;
  quantityPieces: number;
  isCustom?: boolean;
}): string {
  if (item.isCustom) {
    return item.quantityPieces >= 1 ? `${item.quantityPieces} adet (Serbest)` : 'Serbest';
  }
  if (item.priceUnitSnapshot === 'piece') {
    return `${item.quantityPieces} adet`;
  }
  return formatGram(item.quantityGramTenths);
}

/** Calculate line total in kuruş (exact BigInt integer half-up). */
export function calcLineKurus(
  priceUnit: PriceUnit,
  unitPrice10k: number,
  quantityGramTenths: number,
  quantityPieces: number,
): number {
  const p = BigInt(Math.trunc(unitPrice10k));
  if (priceUnit === 'kg') {
    return divHalfUpBigInt(BigInt(Math.trunc(quantityGramTenths)) * p, 1_000_000n);
  }
  if (priceUnit === 'g') {
    return divHalfUpBigInt(BigInt(Math.trunc(quantityGramTenths)) * p, 1_000n);
  }
  return divHalfUpBigInt(BigInt(Math.trunc(quantityPieces)) * p, 100n);
}

/** Reverse calc: target kuruş -> gram tenths (exact BigInt half-up). */
export function targetKurusToGramTenths(
  priceUnit: PriceUnit,
  unitPrice10k: number,
  targetKurus: number,
): number {
  if (unitPrice10k <= 0 || targetKurus <= 0) return 0;
  const p = BigInt(Math.trunc(unitPrice10k));
  const t = BigInt(Math.trunc(targetKurus));
  if (priceUnit === 'kg') {
    return divHalfUpBigInt(t * 1_000_000n, p);
  }
  if (priceUnit === 'g') {
    return divHalfUpBigInt(t * 1_000n, p);
  }
  return divHalfUpBigInt(t * 100n, p);
}

/** Minimum cash split amount (in kuruş) when cash rounding is active, so cashFinal > 0. */
export function getMinCashSplitKurus(mode: CashRoundingMode): number {
  if (mode === '0.50') return 25;
  if (mode === '1.00') return 50;
  return 1;
}

/**
 * Allocate sale-level discount/rounding proportionally to items with known cost
 * using exact BigInt half-up math (prevents inflated partial profit).
 */
export function calcAllocatedKnownRevenueKurus(
  knownCostRevenueKurus: number,
  saleTotalKurus: number,
  saleSubtotalKurus: number,
): number {
  if (saleSubtotalKurus <= 0 || knownCostRevenueKurus <= 0 || saleTotalKurus <= 0) return 0;
  return divHalfUpBigInt(BigInt(Math.trunc(knownCostRevenueKurus)) * BigInt(Math.trunc(saleTotalKurus)), BigInt(Math.trunc(saleSubtotalKurus)));
}

/** Calculate cash rounding adjustment (in kuruş). Only applies when paymentMethod === 'cash'. */
export function calcCashRoundingKurus(
  amountKurus: number,
  mode: CashRoundingMode,
  paymentMethod: PaymentMethod = 'cash',
): number {
  if (paymentMethod !== 'cash' || mode === 'none' || amountKurus <= 0) return 0;
  const step = mode === '0.50' ? 50n : 100n;
  const rounded = BigInt(divHalfUpBigInt(BigInt(Math.trunc(amountKurus)), step)) * step;
  return Number(rounded) - Math.trunc(amountKurus);
}

/** Calculate discount in kuruş from raw string input, clamped to [0, subtotalKurus]. */
export function calcDiscountKurus(
  subtotalKurus: number,
  type: DiscountType,
  rawInput: string,
): number {
  if (type === 'none' || subtotalKurus <= 0) return 0;
  if (type === 'tl') {
    const kurus = parseTlScaled(rawInput, 2);
    if (kurus === null || kurus <= 0) return 0;
    return Math.min(subtotalKurus, kurus);
  }
  // percent (support up to 2 decimals, e.g. 12,5%)
  const pctScaled = parseScaledInt(rawInput, 2); // 100% -> 10000
  if (pctScaled === null || pctScaled <= 0) return 0;
  const clampedPct = Math.min(10_000, pctScaled);
  const disc = divHalfUpBigInt(BigInt(Math.trunc(subtotalKurus)) * BigInt(clampedPct), 10_000n);
  return Math.min(subtotalKurus, disc);
}

/** Turkish-aware case-insensitive normalization for search/duplicate checks. */
export function normalizeTr(s: string): string {
  return s
    .trim()
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr')
    .replace(/\s+/g, ' ');
}
