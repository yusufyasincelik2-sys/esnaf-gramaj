import type { Product } from '../db';

export interface ShoppingLine {
  product: Product;
  isOut: boolean;
}

export interface ExtraLine {
  id: string;
  text: string;
  checked: boolean;
}

export interface ShoppingDraft {
  /** Products are on the list unless the shopkeeper takes them off. */
  uncheckedIds: string[];
  quantities: Record<string, string>;
  extras: ExtraLine[];
  supplierId: string;
}

const EMPTY_DRAFT: ShoppingDraft = { uncheckedIds: [], quantities: {}, extras: [], supplierId: '' };

// Kept only while the app is open, so switching tabs does not lose the list
let currentDraft = EMPTY_DRAFT;

export function getShoppingDraft(): ShoppingDraft {
  return currentDraft;
}

export function setShoppingDraft(draft: ShoppingDraft): void {
  currentDraft = draft;
}

export function resetShoppingDraft(): void {
  currentDraft = EMPTY_DRAFT;
}

/** Active, stock-tracked products that are finished or at/below their minimum, finished ones first. */
export function getShoppingLines(products: Product[]): ShoppingLine[] {
  return products
    .filter(p => {
      if (!p.isActive || !p.trackStock) return false;
      const qty = p.stockQty ?? 0;
      return qty <= 0 || (p.minStockQty !== undefined && qty <= p.minStockQty);
    })
    .map(product => ({ product, isOut: (product.stockQty ?? 0) <= 0 }))
    .sort((a, b) => {
      if (a.isOut !== b.isOut) return a.isOut ? -1 : 1;
      return a.product.name.localeCompare(b.product.name, 'tr');
    });
}

/** Names (with quantities) of everything that is ticked, in list order. */
export function getSelectedTexts(lines: ShoppingLine[], draft: ShoppingDraft): string[] {
  const fromProducts = lines
    .filter(l => !draft.uncheckedIds.includes(l.product.id))
    .map(({ product }) => {
      const qty = draft.quantities[product.id]?.trim();
      return qty ? `${product.name}: ${qty}` : product.name;
    });
  const fromExtras = draft.extras.filter(x => x.checked).map(x => x.text);
  return [...fromProducts, ...fromExtras];
}

export function buildShoppingMessage(texts: string[], dateText: string, businessName?: string): string {
  const name = businessName?.trim();
  return [...(name ? [name] : []), `Alınacaklar (${dateText})`, ...texts.map(t => `- ${t}`)].join('\n');
}
