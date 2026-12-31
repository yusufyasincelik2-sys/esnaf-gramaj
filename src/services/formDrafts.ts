import type { CreditSettleMethod } from '../db';

// Unsaved work that must survive the lock screen and a look at another screen.
// Kept only while the app is open.

export interface PurchaseLineDraft {
  productId: string;
  qty: string;
  weightUnit: 'kg' | 'g';
  total: string;
  updateCost: boolean;
}

export interface PurchaseDraft {
  supplierId: string | null;
  lines: PurchaseLineDraft[];
  payChoice: 'full' | 'partial' | 'later' | null;
  paid: string;
  method: CreditSettleMethod;
  note: string;
}

export const EMPTY_PURCHASE_DRAFT: PurchaseDraft = {
  supplierId: null,
  lines: [],
  payChoice: null,
  paid: '',
  method: 'cash',
  note: '',
};

export const formDrafts: { purchase: PurchaseDraft; prices: Record<string, string> } = {
  purchase: EMPTY_PURCHASE_DRAFT,
  prices: {},
};
