import { useMemo } from 'react';
import type { CartItem, Product, Settings } from '../db';
import {
  calcCashRoundingKurus,
  calcDiscountKurus,
  calcLineKurus,
  formatKurus,
  getMinCashSplitKurus,
  parseGramInput,
  parseKgInput,
  parseKurusInput,
  parsePieceInput,
  parseScaledInt,
  parseTareInput,
  type DiscountType,
  type PaymentMethod,
  type SplitSecondLegMethod,
} from '../domain/money';

export function useSaleCalculator(params: {
  selected: Product | null;
  qtyMode: 'g' | 'kg';
  qtyInput: string;
  tareInput: string;
  pieceInput: string;
  cartItems: CartItem[];
  discountType: DiscountType;
  discountInput: string;
  paymentMethod: PaymentMethod;
  splitOpen: boolean;
  splitCashInput: string;
  splitSecondLeg: SplitSecondLegMethod;
  cashGivenInput: string;
  settings?: Settings;
}) {
  const {
    selected,
    qtyMode,
    qtyInput,
    tareInput,
    pieceInput,
    cartItems,
    discountType,
    discountInput,
    paymentMethod,
    splitOpen,
    splitCashInput,
    cashGivenInput,
    settings,
  } = params;

  const isPieceSelected = selected?.priceUnit === 'piece';
  const roundingMode = settings?.cashRounding ?? 'none';

  const parsedPieces = useMemo(() => {
    if (!isPieceSelected) return null;
    return parsePieceInput(pieceInput);
  }, [isPieceSelected, pieceInput]);

  const parsedGrossGramTenths = useMemo(() => {
    if (isPieceSelected || !qtyInput.trim()) return null;
    return qtyMode === 'g' ? parseGramInput(qtyInput) : parseKgInput(qtyInput);
  }, [isPieceSelected, qtyInput, qtyMode]);

  const parsedTareGramTenths = useMemo(
    () => (isPieceSelected ? 0 : parseTareInput(tareInput)),
    [isPieceSelected, tareInput],
  );

  const tareError = useMemo(() => {
    if (isPieceSelected) return null;
    if (parsedTareGramTenths === null) return 'Geçersiz dara değeri.';
    if (parsedGrossGramTenths !== null && parsedTareGramTenths >= parsedGrossGramTenths) {
      return 'Dara ağırlığı brüt ağırlıktan küçük olmalıdır.';
    }
    return null;
  }, [isPieceSelected, parsedGrossGramTenths, parsedTareGramTenths]);

  const netGramTenths = useMemo(() => {
    if (isPieceSelected || !parsedGrossGramTenths || parsedTareGramTenths === null) return null;
    const net = parsedGrossGramTenths - parsedTareGramTenths;
    return net > 0 ? net : null;
  }, [isPieceSelected, parsedGrossGramTenths, parsedTareGramTenths]);

  const linePreviewKurus = useMemo(() => {
    if (!selected) return null;
    if (selected.priceUnit === 'piece') {
      if (!parsedPieces) return null;
      return calcLineKurus('piece', selected.unitPrice10k, 0, parsedPieces);
    }
    if (!netGramTenths) return null;
    return calcLineKurus(selected.priceUnit, selected.unitPrice10k, netGramTenths, 0);
  }, [selected, parsedPieces, netGramTenths]);

  const subtotalKurus = useMemo(() => cartItems.reduce((s, it) => s + it.lineTotalKurus, 0), [cartItems]);

  const discountKurus = useMemo(
    () => calcDiscountKurus(subtotalKurus, discountType, discountInput),
    [subtotalKurus, discountType, discountInput],
  );

  const afterDiscountKurus = Math.max(0, subtotalKurus - discountKurus);

  const splitEval = useMemo(() => {
    if (!splitOpen) {
      return { cashRawKurus: null as number | null, cashFinalKurus: null as number | null, secondFinalKurus: null as number | null, error: null as string | null };
    }
    if (!splitCashInput.trim()) {
      return { cashRawKurus: null, cashFinalKurus: null, secondFinalKurus: null, error: null };
    }
    const v = parseKurusInput(splitCashInput);
    if (!v) {
      return { cashRawKurus: null, cashFinalKurus: null, secondFinalKurus: null, error: 'Geçerli bir nakit tutarı girin.' };
    }
    if (v >= afterDiscountKurus) {
      return {
        cashRawKurus: null,
        cashFinalKurus: null,
        secondFinalKurus: null,
        error: `Nakit payı ${formatKurus(afterDiscountKurus)} toplamından küçük olmalıdır.`,
      };
    }
    const minCash = getMinCashSplitKurus(roundingMode);
    if (v < minCash) {
      return {
        cashRawKurus: null,
        cashFinalKurus: null,
        secondFinalKurus: null,
        error: `Yuvarlama açıkken nakit payı en az ${formatKurus(minCash)} olmalıdır.`,
      };
    }
    const cashRound = calcCashRoundingKurus(v, roundingMode, 'cash');
    const cashFinal = v + cashRound;
    const secondFinal = afterDiscountKurus - v;
    if (cashFinal <= 0 || secondFinal <= 0) {
      return {
        cashRawKurus: null,
        cashFinalKurus: null,
        secondFinalKurus: null,
        error: 'Parçalı ödeme tutarları 0\'dan büyük olmalıdır.',
      };
    }
    return { cashRawKurus: v, cashFinalKurus: cashFinal, secondFinalKurus: secondFinal, error: null };
  }, [splitOpen, splitCashInput, afterDiscountKurus, roundingMode]);

  const roundingKurus = useMemo(() => {
    if (splitOpen) {
      if (splitEval.cashRawKurus === null) return 0;
      return calcCashRoundingKurus(splitEval.cashRawKurus, roundingMode, 'cash');
    }
    return calcCashRoundingKurus(afterDiscountKurus, roundingMode, paymentMethod);
  }, [splitOpen, splitEval.cashRawKurus, roundingMode, afterDiscountKurus, paymentMethod]);

  const finalTotalKurus = afterDiscountKurus + roundingKurus;

  const cashChangeKurus = useMemo(() => {
    if (splitOpen || paymentMethod !== 'cash' || !cashGivenInput.trim()) return null;
    const given = parseScaledInt(cashGivenInput, 2);
    if (given === null || given < 0) return null;
    return given - finalTotalKurus;
  }, [splitOpen, paymentMethod, cashGivenInput, finalTotalKurus]);

  return {
    isPieceSelected,
    parsedPieces,
    parsedGrossGramTenths,
    parsedTareGramTenths,
    tareError,
    netGramTenths,
    linePreviewKurus,
    subtotalKurus,
    discountKurus,
    afterDiscountKurus,
    splitEval,
    roundingKurus,
    finalTotalKurus,
    cashChangeKurus,
  };
}
