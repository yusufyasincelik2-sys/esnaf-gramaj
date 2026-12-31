import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { ReceiptModal } from '../components/ReceiptModal';
import { CartPanel } from '../components/sale/CartPanel';
import { ProductCatalog } from '../components/sale/ProductCatalog';
import { WeightCalculator, type NumpadTarget } from '../components/sale/WeightCalculator';
import {
  db,
  DEFAULT_QUICK_WEIGHTS,
  DEFAULT_TARE_PRESETS,
  uid,
  type CartItem,
  type Category,
  type DraftCart,
  type Product,
  type Sale,
  type Settings,
} from '../db';
import {
  PAYMENT_LABELS,
  calcLineKurus,
  formatGram,
  formatKurus,
  normalizeTr,
  parseGramInput,
  parseKgInput,
  parseKurusInput,
  targetKurusToGramTenths,
  toEditableGramInput,
  toEditableKgInput,
  type DiscountType,
  type PaymentMethod,
  type SplitSecondLegMethod,
} from '../domain/money';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { useSaleCalculator } from '../hooks/useSaleCalculator';
import {
  addCartItem,
  clearActiveCart,
  deleteParkedCart,
  parkActiveCart,
  recallParkedCart,
  removeCartItem,
  stepCartItemPiece,
  undoAddCartItem,
  updateCartDiscount,
  updateCartItemQty,
} from '../services/cartService';
import {
  applySectorTemplate,
  findProductByBarcode,
  matchesBarcode,
  SECTOR_TEMPLATES,
  type SectorTemplateKey,
} from '../services/productService';
import { completeSale, CreditLimitError, InsufficientStockError } from '../services/saleService';

type QtyMode = 'g' | 'kg';

function getScrollBehavior(): ScrollBehavior {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return 'auto';
  }
  return 'smooth';
}

export function SalePage(props: {
  settings?: Settings;
  onGoProducts: () => void;
  onOk: (t: string, undoAction?: () => void) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onGoProducts, onOk, onErr, askConfirm } = props;

  // Page-level LiveQueries (isolated from App root)
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray(), [], [] as Category[]);
  const products = useLiveQuery(() => db.products.toArray(), [], [] as Product[]);
  const allCarts = useLiveQuery(() => db.cart.toArray(), [], [] as DraftCart[]);

  const activeCart = useMemo(() => allCarts.find(c => c.id === 'active'), [allCarts]);
  const parkedCarts = useMemo(
    () => allCarts.filter(c => c.id !== 'active' && c.items.length > 0).sort((a, b) => b.updatedAt - a.updatedAt),
    [allCarts],
  );
  const categoryMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories]);

  const cartItems = useMemo(() => activeCart?.items ?? [], [activeCart?.items]);
  const discountType: DiscountType = activeCart?.discountType ?? 'none';
  const discountInput: string = activeCart?.discountInput ?? '';

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeCat, setActiveCat] = useState<string>('__all__');
  const [qtyMode, setQtyMode] = useState<QtyMode>('g');
  const [qtyInput, setQtyInput] = useState('');
  const [tareInput, setTareInput] = useState('');
  const [tareOpen, setTareOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [pieceInput, setPieceInput] = useState('1');
  const [targetTlInput, setTargetTlInput] = useState('');
  const [targetInfo, setTargetInfo] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [cashGivenInput, setCashGivenInput] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitCashInput, setSplitCashInput] = useState('');
  const [splitSecondLeg, setSplitSecondLeg] = useState<SplitSecondLegMethod>('card');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customTlInput, setCustomTlInput] = useState('');
  const [numpadOpen, setNumpadOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 900 : false,
  );
  const [activeNumpadTarget, setActiveNumpadTarget] = useState<NumpadTarget>('qty');
  const [completing, setCompleting] = useState(false);
  const [editingCartItemId, setEditingCartItemId] = useState<string | null>(null);
  const [editingCartQty, setEditingCartQty] = useState('');
  const [editingCartTare, setEditingCartTare] = useState('');
  const [lastReceiptSale, setLastReceiptSale] = useState<Sale | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [cartInView, setCartInView] = useState(false);

  const catalogSectionRef = useRef<HTMLDivElement | null>(null);
  const calcSectionRef = useRef<HTMLElement | null>(null);
  const cartSectionRef = useRef<HTMLDivElement | null>(null);
  const lastQuickTapRef = useRef<number>(0);

  useEffect(() => {
    const el = cartSectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      entries => {
        setCartInView(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.15 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [cartItems.length]);

  const quickWeights = settings?.quickWeights?.length ? settings.quickWeights : DEFAULT_QUICK_WEIGHTS;
  const tarePresets = settings?.tarePresets?.length ? settings.tarePresets : DEFAULT_TARE_PRESETS;
  const activeProducts = useMemo(() => products.filter(p => p.isActive), [products]);
  const selected = useMemo(() => activeProducts.find(p => p.id === selectedId) ?? null, [activeProducts, selectedId]);
  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  const sortByOrderThenName = (a: Product, b: Product) => {
    const ao = a.sortOrder ?? 999999;
    const bo = b.sortOrder ?? 999999;
    if (ao !== bo) return ao - bo;
    return a.name.localeCompare(b.name, 'tr');
  };

  const filtered = useMemo(() => {
    const q = normalizeTr(search);
    return activeProducts
      .filter(p => (activeCat === '__fav__' ? p.isFavorite : activeCat === '__all__' ? true : p.categoryId === activeCat))
      .filter(
        p =>
          !q ||
          normalizeTr(p.name).includes(q) ||
          normalizeTr(categoryMap.get(p.categoryId)?.name ?? '').includes(q) ||
          matchesBarcode(p, q),
      )
      .sort((a, b) => {
        if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
        return sortByOrderThenName(a, b);
      });
  }, [activeProducts, activeCat, search, categoryMap]);

  const favorites = useMemo(
    () => activeProducts.filter(p => p.isFavorite).sort(sortByOrderThenName),
    [activeProducts],
  );

  const calc = useSaleCalculator({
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
    splitSecondLeg,
    cashGivenInput,
    settings,
  });

  const resetTransientPaymentState = () => {
    setCashGivenInput('');
    setSplitOpen(false);
    setSplitCashInput('');
    setSplitSecondLeg('card');
    setCustomerId(null);
  };

  const handleQtyModeChange = (nextMode: QtyMode) => {
    if (nextMode === qtyMode) return;
    const raw = qtyInput.trim();
    if (raw) {
      if (qtyMode === 'g' && nextMode === 'kg') {
        const tenths = parseGramInput(raw);
        if (tenths !== null) setQtyInput(toEditableKgInput(tenths));
      } else if (qtyMode === 'kg' && nextMode === 'g') {
        const tenths = parseKgInput(raw);
        if (tenths !== null) setQtyInput(toEditableGramInput(tenths));
      }
    }
    setQtyMode(nextMode);
  };

  const scrollToEl = (el: HTMLElement | null) => {
    if (!el) return;
    el.scrollIntoView({ behavior: getScrollBehavior(), block: 'start' });
  };

  const selectProduct = (p: Product) => {
    setSelectedId(p.id);
    setQtyInput('');
    setPieceInput('1');
    setTargetTlInput('');
    setTargetInfo(null);
    if (p.priceUnit !== 'piece' && p.defaultTareTenths && p.defaultTareTenths > 0) {
      setTareInput(toEditableGramInput(p.defaultTareTenths));
      setTareOpen(true);
    } else {
      setTareInput('');
      setTareOpen(false);
    }
    setActiveNumpadTarget(p.priceUnit === 'piece' ? 'piece' : 'qty');
    if (typeof window !== 'undefined' && window.innerWidth <= 1120) {
      setTimeout(() => scrollToEl(calcSectionRef.current), 40);
    }
  };

  const buildCartItemForProduct = (
    prod: Product,
    netTenths: number,
    pieces: number,
    grossTenths?: number,
    tareTenths?: number,
  ): CartItem => {
    const catName = categoryMap.get(prod.categoryId)?.name ?? 'Diğer';
    if (prod.priceUnit === 'piece') {
      const lineTotalKurus = calcLineKurus('piece', prod.unitPrice10k, 0, pieces);
      const lineCostKurus = prod.costPrice10k !== undefined
        ? calcLineKurus('piece', prod.costPrice10k, 0, pieces)
        : undefined;
      return {
        id: uid('ci-'),
        productId: prod.id,
        productNameSnapshot: prod.name,
        categoryNameSnapshot: catName,
        priceUnitSnapshot: 'piece',
        unitPrice10kSnapshot: prod.unitPrice10k,
        ...(prod.costPrice10k !== undefined ? { costPrice10kSnapshot: prod.costPrice10k } : {}),
        quantityGramTenths: 0,
        quantityPieces: pieces,
        lineTotalKurus,
        ...(lineCostKurus !== undefined ? { lineCostKurus } : {}),
      };
    }
    const lineTotalKurus = calcLineKurus(prod.priceUnit, prod.unitPrice10k, netTenths, 0);
    const lineCostKurus = prod.costPrice10k !== undefined
      ? calcLineKurus(prod.priceUnit, prod.costPrice10k, netTenths, 0)
      : undefined;
    const hasTare = tareTenths !== undefined && tareTenths > 0;
    return {
      id: uid('ci-'),
      productId: prod.id,
      productNameSnapshot: prod.name,
      categoryNameSnapshot: catName,
      priceUnitSnapshot: prod.priceUnit,
      unitPrice10kSnapshot: prod.unitPrice10k,
      ...(prod.costPrice10k !== undefined ? { costPrice10kSnapshot: prod.costPrice10k } : {}),
      quantityGramTenths: netTenths,
      ...(hasTare && grossTenths !== undefined ? { grossWeightTenths: grossTenths, tareWeightTenths: tareTenths } : {}),
      quantityPieces: 0,
      lineTotalKurus,
      ...(lineCostKurus !== undefined ? { lineCostKurus } : {}),
    };
  };

  const commitItemAndFeedback = async (item: CartItem, prod: Product, returnToCatalogOnMobile = false) => {
    try {
      const undoInfo = await addCartItem(item);
      setQtyInput('');
      const hasDefaultTare = prod.priceUnit !== 'piece' && Boolean(prod.defaultTareTenths && prod.defaultTareTenths > 0);
      setTareInput(hasDefaultTare ? toEditableGramInput(prod.defaultTareTenths!) : '');
      if (!hasDefaultTare) setTareOpen(false);
      setPieceInput('1');
      setTargetInfo(null);
      onOk(`${prod.name} sepete eklendi.`, () => {
        void undoAddCartItem(undoInfo);
      });
      if (returnToCatalogOnMobile && typeof window !== 'undefined' && window.innerWidth <= 1120) {
        setTimeout(() => scrollToEl(catalogSectionRef.current), 40);
      }
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Sepete eklenemedi.');
    }
  };

  // Leaves the calculator as it is: another product may be on the scale while this one is scanned.
  const handleBarcode = async (code: string) => {
    try {
      const prod = await findProductByBarcode(code);
      if (!prod) { onErr(`Barkod bulunamadı: ${code.slice(0, 32)}`); return; }
      if (!prod.isActive) { onErr(`${prod.name} pasif. Satmak için Ürünler ekranından aktifleştirin.`); return; }
      if (prod.priceUnit !== 'piece') {
        selectProduct(prod);
        onOk(`${prod.name} seçildi. Miktarı girin.`);
        return;
      }
      const undoInfo = await addCartItem(buildCartItemForProduct(prod, 0, 1));
      onOk(`${prod.name} sepete eklendi.`, () => {
        void undoAddCartItem(undoInfo);
      });
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Barkod okunamadı.');
    }
  };
  useBarcodeScanner(code => void handleBarcode(code));

  const handleSearchEnter = (raw: string) => {
    const code = raw.trim();
    // A long run of digits is a scan even when no product has it; anything else stays a normal search
    if (!/^\d{8,}$/.test(code) && !products.some(p => p.barcode === code)) return;
    setSearch('');
    void handleBarcode(code);
  };

  const handleQuickWeight = (grams: number) => {
    if (!selected) return;
    setTargetInfo(null);
    // Single-tap direct add ONLY when setting enabled AND tare === 0 (with 350ms double-tap guard)
    if (settings?.quickAddSingleTap && (calc.parsedTareGramTenths ?? 0) === 0) {
      const now = Date.now();
      if (now - lastQuickTapRef.current < 350) return;
      lastQuickTapRef.current = now;
      const item = buildCartItemForProduct(selected, grams * 10, 0);
      void commitItemAndFeedback(item, selected, true);
      return;
    }
    if (qtyMode === 'kg') {
      setQtyInput(toEditableKgInput(grams * 10));
    } else {
      setQtyInput(String(grams));
    }
  };

  const handleQuickPiece = (count: number) => {
    if (!selected || selected.priceUnit !== 'piece') return;
    if (settings?.quickAddSingleTap) {
      const now = Date.now();
      if (now - lastQuickTapRef.current < 350) return;
      lastQuickTapRef.current = now;
      const item = buildCartItemForProduct(selected, 0, count);
      void commitItemAndFeedback(item, selected, true);
      return;
    }
    setPieceInput(String(count));
  };

  const handleCalcTarget = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selected) { onErr('Önce bir ürün seçin.'); return; }
    if (selected.priceUnit === 'piece') { onErr('Ters hesaplama gram/kg ürünlerde kullanılabilir.'); return; }
    const targetKurus = parseKurusInput(targetTlInput);
    if (!targetKurus) { onErr('Geçerli bir hedef tutar girin (örn. 100).'); return; }
    const targetNetTenths = targetKurusToGramTenths(selected.priceUnit, selected.unitPrice10k, targetKurus);
    if (targetNetTenths <= 0) { onErr('Hedef gramaj hesaplanamadı.'); return; }

    const tareTenths = calc.parsedTareGramTenths ?? 0;
    const grossTargetTenths = targetNetTenths + tareTenths;
    setTargetInfo(
      tareTenths > 0
        ? `Hedef net: ${formatGram(targetNetTenths)} (+ ${formatGram(tareTenths)} dara = ${formatGram(grossTargetTenths)} brüt). Tarttıktan sonra gerçek brütü girin.`
        : `Hedef net gramaj: ${formatGram(targetNetTenths)}. Tarttıktan sonra gerçek gramajı girip sepete ekleyin.`,
    );
    if (qtyMode === 'g') setQtyInput(toEditableGramInput(grossTargetTenths));
    else setQtyInput(toEditableKgInput(grossTargetTenths));
  };

  const handleAddToCart = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selected) { onErr('Önce bir ürün seçin.'); return; }
    if (selected.priceUnit === 'piece') {
      if (!calc.parsedPieces) { onErr('Geçerli bir adet girin (tam sayı, 0\'dan büyük).'); return; }
      const item = buildCartItemForProduct(selected, 0, calc.parsedPieces);
      await commitItemAndFeedback(item, selected, numpadOpen);
      return;
    }
    if (calc.tareError) { onErr(calc.tareError); return; }
    if (!calc.parsedGrossGramTenths || !calc.netGramTenths) {
      onErr('Geçerli bir miktar girin. (0\'dan büyük olmalı)');
      return;
    }
    const net = calc.netGramTenths;
    const gross = calc.parsedGrossGramTenths;
    const tare = calc.parsedTareGramTenths ?? 0;
    if (net > 500_000) {
      askConfirm(
        {
          title: 'Yüksek Miktar Onayı',
          message: `${formatGram(net)} (50 kg üzeri) eklemek üzeresiniz. Emin misiniz?`,
          confirmLabel: 'Sepete Ekle',
        },
        () => {
          const item = buildCartItemForProduct(selected, net, 0, gross, tare);
          void commitItemAndFeedback(item, selected, numpadOpen);
        },
      );
      return;
    }
    const item = buildCartItemForProduct(selected, net, 0, gross, tare);
    await commitItemAndFeedback(item, selected, numpadOpen);
  };

  const handleStartEditItem = (item: CartItem) => {
    setEditingCartItemId(item.id);
    if (item.priceUnitSnapshot === 'piece') {
      setEditingCartQty(String(item.quantityPieces));
      setEditingCartTare('');
      return;
    }
    const hasTare = (item.tareWeightTenths ?? 0) > 0;
    const currentGross = hasTare
      ? (item.grossWeightTenths ?? item.quantityGramTenths + (item.tareWeightTenths ?? 0))
      : item.quantityGramTenths;
    setEditingCartQty(toEditableGramInput(currentGross));
    setEditingCartTare(hasTare ? toEditableGramInput(item.tareWeightTenths!) : '');
  };

  const handleSaveEditItem = async (e: React.FormEvent, item: CartItem) => {
    e.preventDefault();
    const runSave = async () => {
      try {
        await updateCartItemQty(
          item.id,
          editingCartQty,
          item.priceUnitSnapshot === 'piece' ? undefined : editingCartTare,
        );
        setEditingCartItemId(null);
        setEditingCartQty('');
        setEditingCartTare('');
      } catch (err) {
        onErr(err instanceof Error ? err.message : 'Miktar güncellenemedi.');
      }
    };

    if (item.priceUnitSnapshot !== 'piece') {
      const gt = parseGramInput(editingCartQty);
      const tare = editingCartTare.trim() ? (parseGramInput(editingCartTare) ?? 0) : 0;
      if (gt && gt - tare > 500_000) {
        askConfirm(
          {
            title: 'Yüksek Miktar Onayı',
            message: `${formatGram(gt - tare)} (50 kg üzeri) olarak güncellemek üzeresiniz. Emin misiniz?`,
            confirmLabel: 'Güncelle',
          },
          () => void runSave(),
        );
        return;
      }
    }
    await runSave();
  };

  const handleClearCart = () => {
    if (cartItems.length === 0) return;
    askConfirm(
      {
        title: 'Sepeti Temizle',
        message: 'Sepetteki tüm kalemler silinsin mi? Bu işlem geri alınamaz.',
        confirmLabel: 'Temizle',
        danger: true,
      },
      async () => {
        try {
          await clearActiveCart();
          setEditingCartItemId(null);
          resetTransientPaymentState();
          onOk('Sepet temizlendi.');
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Sepet temizlenemedi.');
        }
      },
    );
  };

  const handleParkActiveCart = async () => {
    if (cartItems.length === 0) return;
    try {
      const label = await parkActiveCart();
      setEditingCartItemId(null);
      resetTransientPaymentState();
      onOk(`Sepet beklemeye alındı: ${label}`);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Sepet bekletilemedi.');
    }
  };

  const handleRecallParked = async (parked: DraftCart) => {
    try {
      const label = await recallParkedCart(parked.id);
      setEditingCartItemId(null);
      resetTransientPaymentState();
      onOk(`"${label}" geri çağrıldı.`);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Bekleyen sepet geri çağrılamadı.');
    }
  };

  const handleDeleteParked = (parked: DraftCart) => {
    askConfirm(
      {
        title: 'Bekleyen Sepeti Sil',
        message: `"${parked.label || 'Bekleyen sepet'}" kalıcı olarak silinsin mi?`,
        confirmLabel: 'Sil',
        danger: true,
      },
      async () => {
        try {
          await deleteParkedCart(parked.id);
          onOk('Bekleyen sepet silindi.');
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Bekleyen sepet silinemedi.');
        }
      },
    );
  };

  const handleDiscountChange = async (nextType: DiscountType, nextInput: string) => {
    if (nextType === 'none') setDiscountOpen(false);
    try {
      await updateCartDiscount(nextType, nextInput);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'İndirim güncellenemedi.');
    }
  };

  const executeCompleteSale = async (confirmed: { stock?: boolean; creditLimit?: boolean } = {}) => {
    if (cartItems.length === 0 || completing) return;
    if (splitOpen) {
      if (calc.splitEval.error || calc.splitEval.cashRawKurus === null) {
        onErr(calc.splitEval.error || `Parçalı ödeme için geçerli Nakit payı girin.`);
        return;
      }
    }
    setCompleting(true);
    try {
      const sale = await completeSale({
        paymentMethod: splitOpen ? 'split' : paymentMethod,
        discountType,
        discountInput,
        settings,
        allowNegativeStockConfirmed: confirmed.stock,
        creditLimitConfirmed: confirmed.creditLimit,
        ...(splitOpen && calc.splitEval.cashRawKurus !== null
          ? { splitCashKurus: calc.splitEval.cashRawKurus, splitSecondLeg }
          : {}),
        ...(customerId ? { customerId } : {}),
      });
      setLastReceiptSale(sale);
      resetTransientPaymentState();
      setDiscountOpen(false);
      setPaymentMethod('cash');
      onOk(`Satış tamamlandı (#${sale.saleNo} · ${formatKurus(sale.totalKurus)} · ${PAYMENT_LABELS[sale.paymentMethod]}).`);
    } catch (err) {
      if (err instanceof InsufficientStockError && err.policy === 'warn') {
        askConfirm(
          {
            title: 'Yetersiz Stok Uyarısı',
            message: `Şu ürünlerde stok yetersiz: ${err.productNames.join(', ')}. Stok eksiye düşerek satış tamamlansın mı?`,
            confirmLabel: 'Yine de Tamamla',
          },
          () => void executeCompleteSale({ ...confirmed, stock: true }),
        );
      } else if (err instanceof CreditLimitError) {
        askConfirm(
          {
            title: 'Veresiye Limiti Aşılıyor',
            message: `${err.customerName} için limit: ${formatKurus(err.limitKurus)}\nŞu anki borç: ${formatKurus(err.balanceKurus)}\nBu satıştan sonra: ${formatKurus(err.newBalanceKurus)}\n\nYine de veresiye yazılsın mı?`,
            confirmLabel: 'Yine de Tamamla',
          },
          () => void executeCompleteSale({ ...confirmed, creditLimit: true }),
        );
      } else {
        onErr(err instanceof Error ? err.message : 'Satış kaydedilemedi.');
      }
    } finally {
      setCompleting(false);
    }
  };

  const handleAddCustomItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = customName.trim() || 'Serbest Kalem';
    const kurus = parseKurusInput(customTlInput);
    if (!kurus) {
      onErr('Geçerli bir tutar girin (0\'dan büyük).');
      return;
    }
    try {
      const undoInfo = await addCartItem({
        id: uid('ci-'),
        productId: `custom-${uid()}`,
        productNameSnapshot: label,
        categoryNameSnapshot: 'Serbest',
        priceUnitSnapshot: 'piece',
        unitPrice10kSnapshot: kurus * 100,
        quantityGramTenths: 0,
        quantityPieces: 1,
        lineTotalKurus: kurus,
        isCustom: true,
      });
      setCustomName('');
      setCustomTlInput('');
      setCustomOpen(false);
      onOk(`${label} (${formatKurus(kurus)}) sepete eklendi.`, () => void undoAddCartItem(undoInfo));
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Serbest kalem eklenemedi.');
    }
  };

  const handleLoadSector = async (key: SectorTemplateKey) => {
    try {
      const { addedProducts } = await applySectorTemplate(key);
      onOk(`${SECTOR_TEMPLATES[key].label} paketi yüklendi (${addedProducts} ürün eklendi).`);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Şablon yüklenemedi.');
    }
  };

  return (
    <div ref={catalogSectionRef} className="sale-layout">
      <ProductCatalog
        categories={categories}
        products={products}
        activeProducts={activeProducts}
        filtered={filtered}
        favorites={favorites}
        categoryMap={categoryMap}
        selectedId={selectedId}
        search={search}
        activeCat={activeCat}
        settings={settings}
        customOpen={customOpen}
        customName={customName}
        customTlInput={customTlInput}
        onSearchChange={setSearch}
        onSearchEnter={handleSearchEnter}
        onCatChange={setActiveCat}
        onSelectProduct={selectProduct}
        onToggleCustom={() => setCustomOpen(v => !v)}
        onCustomNameChange={setCustomName}
        onCustomTlChange={setCustomTlInput}
        onAddCustom={e => void handleAddCustomItem(e)}
        onLoadSector={key => void handleLoadSector(key)}
        onGoProducts={onGoProducts}
      />

      <section ref={calcSectionRef} className="panel calc-panel">
        <WeightCalculator
          selected={selected}
          isPieceSelected={calc.isPieceSelected}
          qtyMode={qtyMode}
          qtyInput={qtyInput}
          tareInput={tareInput}
          pieceInput={pieceInput}
          targetTlInput={targetTlInput}
          targetInfo={targetInfo}
          tareOpen={tareOpen}
          reverseOpen={reverseOpen}
          numpadOpen={numpadOpen}
          activeNumpadTarget={activeNumpadTarget}
          quickWeights={quickWeights}
          tarePresets={tarePresets}
          parsedPieces={calc.parsedPieces}
          parsedGrossGramTenths={calc.parsedGrossGramTenths}
          parsedTareGramTenths={calc.parsedTareGramTenths}
          tareError={calc.tareError}
          netGramTenths={calc.netGramTenths}
          linePreviewKurus={calc.linePreviewKurus}
          singleTapEnabled={Boolean(settings?.quickAddSingleTap)}
          stockEnabled={settings?.stockEnabled}
          onQtyModeChange={handleQtyModeChange}
          onQtyInputChange={setQtyInput}
          onTareInputChange={setTareInput}
          onPieceInputChange={setPieceInput}
          onTargetTlInputChange={setTargetTlInput}
          onFocusTarget={setActiveNumpadTarget}
          onQuickWeight={handleQuickWeight}
          onQuickPiece={handleQuickPiece}
          onToggleTare={() => {
            setTargetInfo(null);
            if (tareOpen) {
              setTareOpen(false);
              setTareInput('');
              if (activeNumpadTarget === 'tare') setActiveNumpadTarget('qty');
            } else {
              setTareOpen(true);
            }
          }}
          onToggleReverse={() => {
            if (reverseOpen && activeNumpadTarget !== 'tare') setActiveNumpadTarget('qty');
            setReverseOpen(!reverseOpen);
          }}
          onToggleNumpad={() => setNumpadOpen(v => !v)}
          onCalcTarget={handleCalcTarget}
          onAddToCart={e => void handleAddToCart(e)}
          onScrollToCatalog={() => scrollToEl(catalogSectionRef.current)}
        />

        <div className="divider" />

        <div ref={cartSectionRef}>
          <CartPanel
            cartItems={cartItems}
            parkedCarts={parkedCarts}
            productMap={productMap}
            settings={settings}
            lastReceiptSale={lastReceiptSale}
            editingCartItemId={editingCartItemId}
            editingCartQty={editingCartQty}
            editingCartTare={editingCartTare}
            discountOpen={discountOpen}
            discountType={discountType}
            discountInput={discountInput}
            subtotalKurus={calc.subtotalKurus}
            discountKurus={calc.discountKurus}
            afterDiscountKurus={calc.afterDiscountKurus}
            roundingKurus={calc.roundingKurus}
            finalTotalKurus={calc.finalTotalKurus}
            paymentMethod={paymentMethod}
            splitOpen={splitOpen}
            splitCashInput={splitCashInput}
            splitSecondLeg={splitSecondLeg}
            splitEval={calc.splitEval}
            customerId={customerId}
            cashGivenInput={cashGivenInput}
            cashChangeKurus={calc.cashChangeKurus}
            completing={completing}
            onOpenReceipt={() => setReceiptOpen(true)}
            onParkCart={() => void handleParkActiveCart()}
            onClearCart={handleClearCart}
            onRecallParked={p => void handleRecallParked(p)}
            onDeleteParked={handleDeleteParked}
            onStartEditItem={handleStartEditItem}
            onEditingQtyChange={setEditingCartQty}
            onEditingTareChange={setEditingCartTare}
            onSaveEditItem={(e, it) => void handleSaveEditItem(e, it)}
            onCancelEditItem={() => setEditingCartItemId(null)}
            onRemoveItem={id => void removeCartItem(id).then(() => { if (cartItems.length === 1) resetTransientPaymentState(); }).catch(err => onErr(err instanceof Error ? err.message : 'Silinemedi.'))}
            onStepPiece={(id, d) => void stepCartItemPiece(id, d).catch(err => onErr(err instanceof Error ? err.message : 'Güncellenemedi.'))}
            onOpenDiscount={() => setDiscountOpen(true)}
            onDiscountChange={(t, v) => void handleDiscountChange(t, v)}
            onToggleSplit={() => {
              setSplitOpen(v => !v);
              setSplitCashInput('');
              setSplitSecondLeg('card');
            }}
            onSplitCashChange={setSplitCashInput}
            onSplitSecondLegChange={setSplitSecondLeg}
            onPaymentMethodChange={pm => {
              setPaymentMethod(pm);
              if (pm !== 'cash') setCashGivenInput('');
            }}
            onCustomerChange={setCustomerId}
            onErr={onErr}
            onCashGivenChange={setCashGivenInput}
            onCompleteSale={() => void executeCompleteSale()}
          />
        </div>
      </section>

      {cartItems.length > 0 && !cartInView && (
        <div className="sticky-cart-bar">
          <div>
            <strong>{cartItems.length} kalem</strong> · {formatKurus(calc.finalTotalKurus)}
          </div>
          <button type="button" className="btn small primary" onClick={() => scrollToEl(cartSectionRef.current)}>
            Sepete Git ↓
          </button>
        </div>
      )}

      {receiptOpen && lastReceiptSale && (
        <ReceiptModal
          sale={lastReceiptSale}
          businessName={settings?.businessName}
          businessPhone={settings?.businessPhone}
          onClose={() => setReceiptOpen(false)}
          onOk={onOk}
          onErr={onErr}
        />
      )}
    </div>
  );
}
