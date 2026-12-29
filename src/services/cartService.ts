import { db, uid, type CartItem, type DraftCart } from '../db';
import { calcLineKurus, parseGramInput, parsePieceInput, parseTareInput, type DiscountType } from '../domain/money';

function createEmptyActiveCart(now: number): DraftCart {
  return { id: 'active', items: [], discountType: 'none', discountInput: '', updatedAt: now };
}

export interface AddCartResult {
  itemId: string;
  mergedDeltaGramTenths: number;
  mergedDeltaPieces: number;
  wasMerged: boolean;
}

export async function addCartItem(newItem: CartItem): Promise<AddCartResult> {
  const now = Date.now();
  let result: AddCartResult = {
    itemId: newItem.id,
    mergedDeltaGramTenths: newItem.quantityGramTenths,
    mergedDeltaPieces: newItem.quantityPieces,
    wasMerged: false,
  };

  await db.transaction('rw', db.cart, async () => {
    const current = (await db.cart.get('active')) ?? createEmptyActiveCart(now);
    const items = [...current.items];

    const canMergeNew = (newItem.tareWeightTenths ?? 0) === 0 && !newItem.isCustom;
    const matchIdx = canMergeNew
      ? items.findIndex(
          it =>
            !it.isCustom &&
            it.productId === newItem.productId &&
            it.priceUnitSnapshot === newItem.priceUnitSnapshot &&
            it.unitPrice10kSnapshot === newItem.unitPrice10kSnapshot &&
            it.costPrice10kSnapshot === newItem.costPrice10kSnapshot &&
            (it.tareWeightTenths ?? 0) === 0,
        )
      : -1;

    if (matchIdx >= 0) {
      const existing = items[matchIdx]!;
      const nextGram = existing.quantityGramTenths + newItem.quantityGramTenths;
      const nextPieces = existing.quantityPieces + newItem.quantityPieces;
      const nextTotal = calcLineKurus(
        existing.priceUnitSnapshot,
        existing.unitPrice10kSnapshot,
        nextGram,
        nextPieces,
      );
      const nextCost = existing.costPrice10kSnapshot !== undefined
        ? calcLineKurus(existing.priceUnitSnapshot, existing.costPrice10kSnapshot, nextGram, nextPieces)
        : undefined;
      items[matchIdx] = {
        ...existing,
        quantityGramTenths: nextGram,
        quantityPieces: nextPieces,
        lineTotalKurus: nextTotal,
        lineCostKurus: nextCost,
      };
      result = {
        itemId: existing.id,
        mergedDeltaGramTenths: newItem.quantityGramTenths,
        mergedDeltaPieces: newItem.quantityPieces,
        wasMerged: true,
      };
    } else {
      items.push(newItem);
    }

    await db.cart.put({ ...current, id: 'active', items, updatedAt: now });
  });

  return result;
}

/** Undo a just-added item (safe even if it was merged into an existing row). */
export async function undoAddCartItem(undo: AddCartResult): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.cart, async () => {
    const current = await db.cart.get('active');
    if (!current) return;
    if (!undo.wasMerged) {
      await db.cart.put({
        ...current,
        items: current.items.filter(i => i.id !== undo.itemId),
        updatedAt: now,
      });
      return;
    }
    const items = current.items
      .map(it => {
        if (it.id !== undo.itemId) return it;
        const nextGram = it.quantityGramTenths - undo.mergedDeltaGramTenths;
        const nextPieces = it.quantityPieces - undo.mergedDeltaPieces;
        if (nextGram <= 0 && nextPieces <= 0) return null;
        const nextTotal = calcLineKurus(it.priceUnitSnapshot, it.unitPrice10kSnapshot, nextGram, nextPieces);
        const nextCost = it.costPrice10kSnapshot !== undefined
          ? calcLineKurus(it.priceUnitSnapshot, it.costPrice10kSnapshot, nextGram, nextPieces)
          : undefined;
        return {
          ...it,
          quantityGramTenths: Math.max(0, nextGram),
          quantityPieces: Math.max(0, nextPieces),
          lineTotalKurus: nextTotal,
          lineCostKurus: nextCost,
        };
      })
      .filter((x): x is CartItem => x !== null);
    await db.cart.put({ ...current, items, updatedAt: now });
  });
}

export async function removeCartItem(itemId: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.cart, async () => {
    const current = await db.cart.get('active');
    if (!current) return;
    await db.cart.put({
      ...current,
      items: current.items.filter(i => i.id !== itemId),
      updatedAt: now,
    });
  });
}

export async function updateCartItemQty(itemId: string, rawQty: string, rawTare?: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.cart, async () => {
    const current = await db.cart.get('active');
    if (!current) throw new Error('Sepet bulunamadı.');
    const item = current.items.find(i => i.id === itemId);
    if (!item) throw new Error('Sepet satırı bulunamadı.');

    let updated: CartItem;
    if (item.priceUnitSnapshot === 'piece') {
      const pieces = parsePieceInput(rawQty);
      if (!pieces) throw new Error('Geçersiz adet (tam sayı ve 0\'dan büyük olmalı).');
      const newTotal = calcLineKurus('piece', item.unitPrice10kSnapshot, 0, pieces);
      const newCost = item.costPrice10kSnapshot !== undefined
        ? calcLineKurus('piece', item.costPrice10kSnapshot, 0, pieces)
        : undefined;
      updated = { ...item, quantityPieces: pieces, lineTotalKurus: newTotal, lineCostKurus: newCost };
    } else {
      const gt = parseGramInput(rawQty);
      if (!gt) throw new Error('Geçersiz gramaj.');
      let tare = item.tareWeightTenths ?? 0;
      if (rawTare !== undefined) {
        const parsedTare = parseTareInput(rawTare);
        if (parsedTare === null) throw new Error('Geçersiz dara değeri.');
        tare = parsedTare;
      }
      if (tare >= gt) throw new Error('Brüt ağırlık daradan büyük olmalıdır.');
      const net = gt - tare;
      const newTotal = calcLineKurus(item.priceUnitSnapshot, item.unitPrice10kSnapshot, net, 0);
      const newCost = item.costPrice10kSnapshot !== undefined
        ? calcLineKurus(item.priceUnitSnapshot, item.costPrice10kSnapshot, net, 0)
        : undefined;
      updated = {
        ...item,
        quantityGramTenths: net,
        grossWeightTenths: tare > 0 ? gt : undefined,
        tareWeightTenths: tare > 0 ? tare : undefined,
        lineTotalKurus: newTotal,
        lineCostKurus: newCost,
      };
    }

    await db.cart.put({
      ...current,
      items: current.items.map(i => (i.id === itemId ? updated : i)),
      updatedAt: now,
    });
  });
}

export async function stepCartItemPiece(itemId: string, delta: 1 | -1): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.cart, async () => {
    const current = await db.cart.get('active');
    if (!current) return;
    const item = current.items.find(i => i.id === itemId);
    if (!item || item.priceUnitSnapshot !== 'piece') return;
    const nextPieces = item.quantityPieces + delta;
    if (nextPieces <= 0) {
      await db.cart.put({ ...current, items: current.items.filter(i => i.id !== itemId), updatedAt: now });
      return;
    }
    const newTotal = calcLineKurus('piece', item.unitPrice10kSnapshot, 0, nextPieces);
    const newCost = item.costPrice10kSnapshot !== undefined
      ? calcLineKurus('piece', item.costPrice10kSnapshot, 0, nextPieces)
      : undefined;
    await db.cart.put({
      ...current,
      items: current.items.map(i =>
        i.id === itemId ? { ...i, quantityPieces: nextPieces, lineTotalKurus: newTotal, lineCostKurus: newCost } : i,
      ),
      updatedAt: now,
    });
  });
}

export async function updateCartDiscount(discountType: DiscountType, discountInput: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.cart, async () => {
    const current = (await db.cart.get('active')) ?? createEmptyActiveCart(now);
    await db.cart.put({ ...current, id: 'active', discountType, discountInput, updatedAt: now });
  });
}

export async function clearActiveCart(): Promise<void> {
  const now = Date.now();
  await db.cart.put(createEmptyActiveCart(now));
}

export async function parkActiveCart(customLabel?: string): Promise<string> {
  const now = Date.now();
  const d = new Date(now);
  const timeLabel = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
  const label = customLabel?.trim() || `Müşteri (${timeLabel})`;

  await db.transaction('rw', db.cart, async () => {
    const current = await db.cart.get('active');
    if (!current || current.items.length === 0) throw new Error('Sepet boş.');
    await db.cart.put({
      id: uid('park-'),
      label,
      items: current.items,
      discountType: current.discountType ?? 'none',
      discountInput: current.discountInput ?? '',
      updatedAt: now,
    });
    await db.cart.put(createEmptyActiveCart(now));
  });
  return label;
}

export async function recallParkedCart(parkedId: string): Promise<string> {
  const now = Date.now();
  let label = 'Bekleyen sepet';
  await db.transaction('rw', db.cart, async () => {
    const parked = await db.cart.get(parkedId);
    if (!parked) throw new Error('Bekleyen sepet bulunamadı.');
    label = parked.label || label;

    const current = await db.cart.get('active');
    if (current && current.items.length > 0) {
      const d = new Date(now);
      const timeLabel = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
      await db.cart.put({
        id: uid('park-'),
        label: `Önceki (${timeLabel})`,
        items: current.items,
        discountType: current.discountType ?? 'none',
        discountInput: current.discountInput ?? '',
        updatedAt: now,
      });
    }
    await db.cart.put({
      id: 'active',
      items: parked.items,
      discountType: parked.discountType ?? 'none',
      discountInput: parked.discountInput ?? '',
      updatedAt: now,
    });
    await db.cart.delete(parkedId);
  });
  return label;
}

export async function deleteParkedCart(parkedId: string): Promise<void> {
  await db.cart.delete(parkedId);
}
