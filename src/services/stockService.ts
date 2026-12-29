import { db, uid, type StockMovementType } from '../db';
import { calcLineKurus, parseGramInput, parsePieceInput, parseTareInput } from '../domain/money';

export type ManualMovementKind = Extract<StockMovementType, 'in' | 'waste' | 'adjustment'>;

export async function applyStockMovement(params: {
  productId: string;
  moveType: ManualMovementKind;
  rawQty: string;
  note?: string;
}): Promise<number> {
  const { productId, moveType, rawQty, note } = params;
  const now = Date.now();
  let nextQty = 0;

  await db.transaction('rw', [db.products, db.stockMovements], async () => {
    const fresh = await db.products.get(productId);
    if (!fresh) throw new Error('Ürün bulunamadı.');

    const isPiece = fresh.priceUnit === 'piece';
    let parsedQty: number | null = null;

    if (moveType === 'adjustment') {
      if (!rawQty.trim()) {
        throw new Error('Yeni stok miktarını girin (0 yazmak için açıkça 0 girin).');
      }
      if (isPiece) {
        const t = rawQty.trim();
        if (!/^\d+$/.test(t)) throw new Error('Geçerli bir tam sayı girin.');
        const n = Number(t);
        parsedQty = Number.isSafeInteger(n) && n >= 0 ? n : null;
      } else {
        parsedQty = parseTareInput(rawQty);
      }
    } else {
      parsedQty = isPiece ? parsePieceInput(rawQty) : parseGramInput(rawQty);
    }

    if (parsedQty === null) {
      throw new Error(
        moveType === 'adjustment'
          ? 'Geçerli bir yeni stok miktarı girin.'
          : 'Geçerli bir miktar girin (0\'dan büyük).',
      );
    }

    const currentQty = fresh.stockQty ?? 0;
    let delta = 0;
    if (moveType === 'in') {
      delta = parsedQty;
      nextQty = currentQty + parsedQty;
    } else if (moveType === 'waste') {
      delta = -parsedQty;
      nextQty = currentQty - parsedQty;
    } else {
      delta = parsedQty - currentQty;
      nextQty = parsedQty;
    }

    let costKurusSnapshot: number | undefined;
    if (moveType === 'waste' && fresh.costPrice10k !== undefined) {
      costKurusSnapshot = calcLineKurus(
        fresh.priceUnit,
        fresh.costPrice10k,
        isPiece ? 0 : parsedQty,
        isPiece ? parsedQty : 0,
      );
    }

    await db.products.update(fresh.id, {
      trackStock: true,
      stockQty: nextQty,
      updatedAt: now,
    });

    await db.stockMovements.add({
      id: uid('sm-'),
      productId: fresh.id,
      productNameSnapshot: fresh.name,
      type: moveType,
      quantityDelta: delta,
      unit: isPiece ? 'piece' : 'g',
      ...(costKurusSnapshot !== undefined ? { costKurusSnapshot } : {}),
      ...(note?.trim() ? { note: note.trim() } : {}),
      createdAt: now,
    });
  });

  return nextQty;
}
