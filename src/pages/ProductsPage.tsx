import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { MorningPriceList } from '../components/products/MorningPriceList';
import { StockMovementModal } from '../components/products/StockMovementModal';
import { db, DEFAULT_TARE_PRESETS, type Category, type Product, type Settings } from '../db';
import {
  formatGram,
  formatPrice10k,
  normalizeTr,
  parsePriceInput,
  parseTareInput,
  toEditableGramInput,
  toEditablePriceInput,
  type PriceUnit,
} from '../domain/money';
import { formDrafts } from '../services/formDrafts';
import {
  bulkUpdateProductPrices,
  deleteProduct,
  matchesBarcode,
  moveProductOrder,
  saveProduct,
  toggleProductActive,
  toggleProductFavorite,
} from '../services/productService';
import { CategoriesPage } from './CategoriesPage';
import { LabelsPage } from './LabelsPage';
import { PurchasesPage } from './PurchasesPage';
import { ShoppingListPage } from './ShoppingListPage';

type ProductsSubTab = 'list' | 'morning_prices' | 'purchases' | 'shopping' | 'labels' | 'categories';
const SUB_TABS: ProductsSubTab[] = ['list', 'morning_prices', 'purchases', 'shopping', 'labels', 'categories'];
const SUB_TAB_LABELS: Record<ProductsSubTab, string> = {
  list: 'Ürünler',
  morning_prices: 'Sabah Fiyat Listesi',
  purchases: 'Mal Alışı ve Toptancı',
  shopping: 'Alınacaklar',
  labels: 'Etiket Yazdır',
  categories: 'Kategoriler',
};

export function ProductsPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { settings, onOk, onErr, askConfirm, onDirtyChange } = props;

  // Page-level LiveQueries
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray(), [], [] as Category[]);
  const products = useLiveQuery(() => db.products.toArray(), [], [] as Product[]);
  const categoryMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories]);

  const [subTab, setSubTab] = useState<ProductsSubTab>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [costPriceInput, setCostPriceInput] = useState('');
  const [priceUnit, setPriceUnit] = useState<PriceUnit>('kg');
  const [defaultTareInput, setDefaultTareInput] = useState('');
  const [isFavorite, setIsFavorite] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [trackStock, setTrackStock] = useState(false);
  const [stockQtyInput, setStockQtyInput] = useState('');
  const [loadedStock, setLoadedStock] = useState<{ input: string; isPiece: boolean } | null>(null);
  const [minStockQtyInput, setMinStockQtyInput] = useState('');
  const [loadedPrices, setLoadedPrices] = useState<{ price: string; cost: string } | null>(null);
  const [filter, setFilter] = useState('');
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>(formDrafts.prices);
  const [stockModalProduct, setStockModalProduct] = useState<Product | null>(null);

  const tabRefs = useRef<Record<ProductsSubTab, HTMLButtonElement | null>>({
    list: null,
    morning_prices: null,
    purchases: null,
    shopping: null,
    labels: null,
    categories: null,
  });

  useEffect(() => {
    formDrafts.prices = priceDrafts;
    onDirtyChange?.(Object.keys(priceDrafts).length > 0);
  }, [priceDrafts, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  const defaultCatId = (categories.find(c => !c.isSystem) ?? categories[0])?.id ?? '';
  const effectiveCategoryId = categoryId || defaultCatId;
  const stockEnabled = Boolean(settings?.stockEnabled);
  const tarePresets = settings?.tarePresets?.length ? settings.tarePresets : DEFAULT_TARE_PRESETS;

  const runQuick = (action: Promise<unknown>) => {
    action.catch(err => onErr(err instanceof Error ? err.message : 'Değişiklik kaydedilemedi.'));
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setBarcodeInput('');
    setPriceInput('');
    setCostPriceInput('');
    setPriceUnit('kg');
    setDefaultTareInput('');
    setIsFavorite(false);
    setIsActive(true);
    setTrackStock(false);
    setStockQtyInput('');
    setLoadedStock(null);
    setMinStockQtyInput('');
    const firstNonSystem = categories.find(c => !c.isSystem) ?? categories[0];
    setCategoryId(firstNonSystem?.id ?? '');
  };

  const startEdit = (p: Product) => {
    // On a phone the form is above the list, out of sight
    window.scrollTo(0, 0);
    setSubTab('list');
    setEditingId(p.id);
    setName(p.name);
    setBarcodeInput(p.barcode ?? '');
    setCategoryId(p.categoryId);
    const priceText = toEditablePriceInput(p.unitPrice10k);
    const costText = p.costPrice10k !== undefined ? toEditablePriceInput(p.costPrice10k) : '';
    setPriceInput(priceText);
    setCostPriceInput(costText);
    setLoadedPrices({ price: priceText, cost: costText });
    setPriceUnit(p.priceUnit);
    setDefaultTareInput(p.defaultTareTenths ? toEditableGramInput(p.defaultTareTenths) : '');
    setIsFavorite(p.isFavorite);
    setIsActive(p.isActive);
    setTrackStock(p.trackStock);
    const isPiece = p.priceUnit === 'piece';
    const stockText =
      p.stockQty === undefined ? '' : isPiece ? String(p.stockQty) : toEditableGramInput(p.stockQty);
    setStockQtyInput(stockText);
    setLoadedStock({ input: stockText, isPiece });
    if (isPiece) {
      setMinStockQtyInput(p.minStockQty !== undefined ? String(p.minStockQty) : '');
    } else {
      setMinStockQtyInput(p.minStockQty !== undefined ? toEditableGramInput(p.minStockQty) : '');
    }
  };

  const handlePriceUnitChange = (nextUnit: PriceUnit) => {
    const prevIsPiece = priceUnit === 'piece';
    const nextIsPiece = nextUnit === 'piece';
    if (prevIsPiece !== nextIsPiece && editingId && trackStock) {
      setStockQtyInput('0');
      setMinStockQtyInput('');
      onOk('Birim tipi (gram ↔ adet) değiştiği için yeni stok miktarını girin.');
    }
    setPriceUnit(nextUnit);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) { onErr('Ürün adı boş olamaz.'); return; }
    if (trimmed.length < 2) { onErr('Ürün adı en az 2 karakter olmalı.'); return; }
    if (!effectiveCategoryId) { onErr('Kategori seçin.'); return; }
    // An untouched price stays as saved: the morning list or a purchase may have changed it since loading
    const saved = products.find(p => p.id === editingId && p.priceUnit === priceUnit);
    const price10k =
      saved && loadedPrices?.price === priceInput ? saved.unitPrice10k : parsePriceInput(priceInput);
    if (!price10k) { onErr('Birim fiyat 0\'dan büyük olmalı.'); return; }
    if (price10k > 100_000_000) { onErr('Birim fiyat çok yüksek görünüyor. Lütfen kontrol edin.'); return; }

    let costPrice10k: number | undefined;
    if (saved && loadedPrices?.cost === costPriceInput) {
      costPrice10k = saved.costPrice10k;
    } else if (costPriceInput.trim()) {
      const parsedCost = parsePriceInput(costPriceInput);
      if (parsedCost === null) { onErr('Alış fiyatı geçersiz.'); return; }
      if (parsedCost > 100_000_000) { onErr('Alış fiyatı çok yüksek görünüyor.'); return; }
      costPrice10k = parsedCost;
    }

    let defaultTareTenths: number | undefined;
    if (priceUnit !== 'piece' && defaultTareInput.trim()) {
      const dt = parseTareInput(defaultTareInput);
      if (dt === null) { onErr('Varsayılan dara geçersiz.'); return; }
      if (dt > 0) defaultTareTenths = dt;
    }

    let stockQty: number | undefined;
    let minStockQty: number | undefined;
    if (trackStock) {
      // An untouched stock field is not sent: the saved quantity may be negative or have changed since loading.
      const stockUntouched =
        editingId !== null &&
        loadedStock !== null &&
        loadedStock.isPiece === (priceUnit === 'piece') &&
        loadedStock.input === stockQtyInput;
      if (priceUnit === 'piece') {
        if (!stockUntouched) {
          const sq = stockQtyInput.trim() ? Number(stockQtyInput.trim()) : 0;
          if (!Number.isInteger(sq) || sq < 0) { onErr('Stok adedi 0 veya pozitif tam sayı olmalıdır.'); return; }
          stockQty = sq;
        }
        if (minStockQtyInput.trim()) {
          const mq = Number(minStockQtyInput.trim());
          if (!Number.isInteger(mq) || mq < 0) { onErr('Kritik stok adedi 0 veya pozitif tam sayı olmalıdır.'); return; }
          minStockQty = mq;
        }
      } else {
        if (!stockUntouched) {
          const sq = parseTareInput(stockQtyInput);
          if (sq === null) { onErr('Stok gramajı geçersiz.'); return; }
          stockQty = sq;
        }
        if (minStockQtyInput.trim()) {
          const mq = parseTareInput(minStockQtyInput);
          if (mq === null) { onErr('Kritik stok gramajı geçersiz.'); return; }
          minStockQty = mq;
        }
      }
    }

    const doPersist = async () => {
      try {
        const { priceChanged } = await saveProduct({
          editingId,
          name: trimmed,
          barcode: barcodeInput,
          categoryId: effectiveCategoryId,
          unitPrice10k: price10k,
          costPrice10k,
          priceUnit,
          isFavorite,
          isActive,
          trackStock,
          stockQty,
          minStockQty,
          defaultTareTenths,
        });
        if (editingId) {
          onOk(priceChanged ? 'Ürün güncellendi. Sepetteki mevcut satırlar eski fiyatla kalır.' : 'Ürün güncellendi.');
        } else {
          onOk('Ürün eklendi.');
        }
        resetForm();
      } catch (err) {
        onErr(err instanceof Error ? err.message : 'Ürün kaydedilemedi.');
      }
    };

    if (costPrice10k !== undefined && costPrice10k > price10k) {
      askConfirm(
        {
          title: 'Zararına Satış Uyarısı',
          message: `Satış fiyatı (${formatPrice10k(price10k, priceUnit)}), alış fiyatından (${formatPrice10k(costPrice10k, priceUnit)}) düşük. Yine de kaydedilsin mi?`,
          confirmLabel: 'Yine de Kaydet',
        },
        doPersist,
      );
      return;
    }

    await doPersist();
  };

  const handleRemove = async (p: Product) => {
    const cart = await db.cart.get('active');
    const inCart = cart?.items.some(i => i.productId === p.id);
    askConfirm(
      {
        title: 'Ürünü Sil',
        message: inCart
          ? `"${p.name}" sepette de var. Silmek yerine pasife almanız önerilir. Yine de silinsin mi?`
          : `"${p.name}" silinsin mi? Geçmiş satış kayıtları korunur.`,
        confirmLabel: 'Sil',
        danger: true,
      },
      async () => {
        try {
          await deleteProduct(p.id);
          if (editingId === p.id) resetForm();
          onOk('Ürün silindi.');
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Ürün silinemedi.');
        }
      },
    );
  };

  const handleSaveMorningPrices = async () => {
    const entries = Object.entries(priceDrafts);
    if (entries.length === 0) {
      onOk('Değişiklik yapılmadı.');
      return;
    }

    const updates: Array<{ id: string; unitPrice10k: number }> = [];
    const warnings: string[] = [];

    for (const [id, rawVal] of entries) {
      const prod = products.find(p => p.id === id);
      if (!prod) continue;
      const parsed = parsePriceInput(rawVal);
      if (!parsed || parsed > 100_000_000) {
        onErr(`"${prod.name}" için geçersiz fiyat: "${rawVal}"`);
        return;
      }
      if (parsed !== prod.unitPrice10k) {
        updates.push({ id, unitPrice10k: parsed });
        if (prod.costPrice10k !== undefined && parsed < prod.costPrice10k) {
          warnings.push(`${prod.name}: satış alışın altında`);
        } else if (parsed < prod.unitPrice10k * 0.5 || parsed > prod.unitPrice10k * 1.5) {
          warnings.push(`${prod.name}: %50+ fiyat değişimi`);
        }
      }
    }

    if (updates.length === 0) {
      setPriceDrafts({});
      onOk('Fiyatlarda değişiklik yok.');
      return;
    }

    const commit = async () => {
      try {
        const count = await bulkUpdateProductPrices(updates);
        setPriceDrafts({});
        onOk(`${count} ürünün fiyatı güncellendi.`);
      } catch (err) {
        onErr(err instanceof Error ? err.message : 'Fiyatlar güncellenemedi.');
      }
    };

    if (warnings.length > 0) {
      askConfirm(
        {
          title: 'Fiyat Değişikliği Uyarısı',
          message: `Dikkat: ${warnings.slice(0, 4).join(', ')}${warnings.length > 4 ? ` (+${warnings.length - 4} diğer)` : ''}. Devam edilsin mi?`,
          confirmLabel: 'Fiyatları Güncelle',
        },
        commit,
      );
      return;
    }

    await commit();
  };

  const handleDraftChange = (productId: string, originalVal: string, nextVal: string) => {
    setPriceDrafts(prev => {
      if (nextVal.trim() === originalVal.trim()) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      return { ...prev, [productId]: nextVal };
    });
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, currentIdx: number) => {
    let nextIdx = currentIdx;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % SUB_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + SUB_TABS.length) % SUB_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = SUB_TABS.length - 1;
    else return;

    e.preventDefault();
    const target = SUB_TABS[nextIdx]!;
    setSubTab(target);
    tabRefs.current[target]?.focus();
  };

  const formatStockValue = (p: Product, val?: number) => {
    const qty = val ?? 0;
    return p.priceUnit === 'piece' ? `${qty} adet` : formatGram(qty);
  };

  const visible = useMemo(() => {
    const q = normalizeTr(filter);
    return products
      .filter(
        p =>
          !q ||
          normalizeTr(p.name).includes(q) ||
          normalizeTr(categoryMap.get(p.categoryId)?.name ?? '').includes(q) ||
          matchesBarcode(p, q),
      )
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
        const ao = a.sortOrder ?? 999999;
        const bo = b.sortOrder ?? 999999;
        if (ao !== bo) return ao - bo;
        return a.name.localeCompare(b.name, 'tr');
      });
  }, [products, filter, categoryMap]);

  return (
    <div>
      <div className="subtabs" role="tablist" aria-label="Ürün yönetimi görünümleri">
        {SUB_TABS.map((t, idx) => {
          const label =
            t === 'list'
              ? `${SUB_TAB_LABELS.list} (${products.length})`
              : t === 'categories'
                ? `${SUB_TAB_LABELS.categories} (${categories.length})`
                : SUB_TAB_LABELS[t];
          const active = subTab === t;
          return (
            <button
              key={t}
              ref={el => { tabRefs.current[t] = el; }}
              id={`ptab-${t}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`ppanel-${t}`}
              tabIndex={active ? 0 : -1}
              className={active ? 'chip active' : 'chip'}
              onClick={() => setSubTab(t)}
              onKeyDown={e => handleTabKeyDown(e, idx)}
            >
              {label}
            </button>
          );
        })}
      </div>

      {subTab === 'categories' && (
        <div id="ppanel-categories" role="tabpanel" aria-labelledby="ptab-categories" tabIndex={0}>
          <CategoriesPage
            categories={categories}
            products={products}
            onOk={onOk}
            onErr={onErr}
            askConfirm={askConfirm}
          />
        </div>
      )}

      {subTab === 'morning_prices' && (
        <div id="ppanel-morning_prices" role="tabpanel" aria-labelledby="ptab-morning_prices" tabIndex={0}>
          <MorningPriceList
            visible={visible}
            categoryMap={categoryMap}
            filter={filter}
            priceDrafts={priceDrafts}
            onFilterChange={setFilter}
            onDraftChange={handleDraftChange}
            onSaveAll={() => void handleSaveMorningPrices()}
          />
        </div>
      )}

      {subTab === 'purchases' && (
        <div id="ppanel-purchases" role="tabpanel" aria-labelledby="ptab-purchases" tabIndex={0}>
          <PurchasesPage settings={settings} onOk={onOk} onErr={onErr} askConfirm={askConfirm} />
        </div>
      )}

      {subTab === 'shopping' && (
        <div id="ppanel-shopping" role="tabpanel" aria-labelledby="ptab-shopping" tabIndex={0}>
          <ShoppingListPage settings={settings} onOk={onOk} onErr={onErr} askConfirm={askConfirm} />
        </div>
      )}

      {subTab === 'labels' && (
        <div id="ppanel-labels" role="tabpanel" aria-labelledby="ptab-labels" tabIndex={0}>
          <LabelsPage settings={settings} onOk={onOk} onErr={onErr} askConfirm={askConfirm} />
        </div>
      )}

      {subTab === 'list' && (
        <div id="ppanel-list" role="tabpanel" aria-labelledby="ptab-list" tabIndex={0} className="two-col">
          <section className="panel">
            <div className="panel-header">
              <h2>{editingId ? 'Ürünü Düzenle' : 'Yeni Ürün Ekle'}</h2>
            </div>

            <form onSubmit={handleSaveProduct}>
              <label className="field">
                <span className="label">Ürün adı *</span>
                <input
                  className="input"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="örn. Kaşar Peyniri"
                  maxLength={60}
                />
              </label>

              <label className="field">
                <span className="label">Kategori *</span>
                <select className="input" value={effectiveCategoryId} onChange={e => setCategoryId(e.target.value)}>
                  {categories.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.isSystem ? ' (sistem)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="label">Barkod (opsiyonel)</span>
                <input
                  className="input"
                  value={barcodeInput}
                  onChange={e => setBarcodeInput(e.target.value)}
                  onKeyDown={e => {
                    // Scanners end with Enter; the rest of the form may not be filled in yet
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder="Okutun veya yazın"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                />
              </label>

              <div className="field-row">
                <label className="field" style={{ flex: 2 }}>
                  <span className="label">Satış fiyatı *</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={priceInput}
                    onChange={e => setPriceInput(e.target.value)}
                    placeholder="örn. 350"
                  />
                </label>
                <label className="field" style={{ flex: 1 }}>
                  <span className="label">Birim</span>
                  <select
                    className="input"
                    value={priceUnit}
                    onChange={e => handlePriceUnitChange(e.target.value as PriceUnit)}
                  >
                    <option value="kg">TL/kg</option>
                    <option value="g">TL/g</option>
                    <option value="piece">TL/adet</option>
                  </select>
                </label>
              </div>

              <div className="field-row">
                <label className="field" style={{ flex: 1 }}>
                  <span className="label">Alış fiyatı (opsiyonel)</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={costPriceInput}
                    onChange={e => setCostPriceInput(e.target.value)}
                    placeholder="KDV dahil bazda"
                  />
                </label>
                {priceUnit !== 'piece' && (
                  <div className="field" style={{ flex: 1 }}>
                    <span className="label">Varsayılan dara (g)</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      aria-label="Varsayılan dara gram"
                      value={defaultTareInput}
                      onChange={e => setDefaultTareInput(e.target.value)}
                      placeholder="örn. 25"
                    />
                    <div className="tare-presets" style={{ marginTop: 6 }}>
                      {tarePresets.map((tp, idx) => (
                        <button
                          key={`${tp}-${idx}`}
                          type="button"
                          className="btn small"
                          onClick={() => setDefaultTareInput(String(tp))}
                        >
                          {tp}g
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <p className="muted small" style={{ marginTop: -6 }}>
                İpucu: Kâr raporunun doğru çıkması için satış ve alış fiyatlarını aynı bazda (KDV dahil) girin.
              </p>

              <label className="check">
                <input type="checkbox" checked={isFavorite} onChange={e => setIsFavorite(e.target.checked)} />
                <span>Favori (satış ekranında üstte görünsün)</span>
              </label>
              <label className="check">
                <input type="checkbox" checked={isActive} onChange={e => setIsActive(e.target.checked)} />
                <span>Aktif (satış listesinde görünsün)</span>
              </label>

              {stockEnabled && (
                <>
                  <label className="check">
                    <input type="checkbox" checked={trackStock} onChange={e => setTrackStock(e.target.checked)} />
                    <span>Bu üründe stok takip et</span>
                  </label>

                  {trackStock && (
                    <div className="stock-fields-box">
                      <div className="field-row">
                        <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                          <span className="label">Mevcut stok ({priceUnit === 'piece' ? 'adet' : 'gram'})</span>
                          <input
                            className="input"
                            inputMode="decimal"
                            value={stockQtyInput}
                            onChange={e => setStockQtyInput(e.target.value)}
                            placeholder={priceUnit === 'piece' ? 'örn. 25' : 'örn. 5000'}
                          />
                        </label>
                        <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                          <span className="label">Kritik eşik ({priceUnit === 'piece' ? 'adet' : 'gram'})</span>
                          <input
                            className="input"
                            inputMode="decimal"
                            value={minStockQtyInput}
                            onChange={e => setMinStockQtyInput(e.target.value)}
                            placeholder={priceUnit === 'piece' ? 'örn. 5' : 'örn. 1000'}
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="form-actions">
                <button type="submit" className="btn primary">
                  {editingId ? 'Kaydet' : 'Ürün Ekle'}
                </button>
                {editingId && (
                  <button type="button" className="btn" onClick={resetForm}>
                    İptal
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>Ürün Listesi</h2>
              <span className="muted small">{products.length} ürün</span>
            </div>
            <input
              className="input"
              aria-label="Ürün, kategori veya barkod ara"
              placeholder="Ürün, kategori veya barkod ara..."
              value={filter}
              onChange={e => setFilter(e.target.value)}
            />
            <div className="list">
              {visible.length === 0 && <div className="empty">{filter ? 'Aramanıza uygun ürün yok.' : 'Henüz ürün yok.'}</div>}
              {visible.map((p, idx) => {
                const cat = categoryMap.get(p.categoryId);
                const qty = p.stockQty ?? 0;
                const isOut = stockEnabled && p.trackStock && qty <= 0;
                const isLow =
                  stockEnabled && p.trackStock && !isOut && p.minStockQty !== undefined && qty <= p.minStockQty;
                return (
                  <div key={p.id} className={`list-row ${!p.isActive ? 'muted-row' : ''}`}>
                    <div className="list-main">
                      <div className="list-title">
                        {p.isFavorite && <span className="star">★ </span>}
                        {p.name}
                        {!p.isActive && <span className="pill-muted">Pasif</span>}
                        {isOut && <span className="pill-cancel">Tükendi</span>}
                        {isLow && <span className="pill-warn">Kritik Stok</span>}
                      </div>
                      <div className="list-sub">
                        <span className="cat-badge">
                          <span className="dot" style={{ background: cat?.color || '#7a8a7e' }} />
                          {cat?.name ?? 'Diğer'}
                        </span>
                        <span>{formatPrice10k(p.unitPrice10k, p.priceUnit)}</span>
                        {p.costPrice10k !== undefined && (
                          <span className="muted small">(Alış: {formatPrice10k(p.costPrice10k, p.priceUnit)})</span>
                        )}
                        {p.barcode && <span className="muted small">· Barkod: {p.barcode}</span>}
                        {stockEnabled && p.trackStock && (
                          <span className="muted small">· Stok: {formatStockValue(p, p.stockQty)}</span>
                        )}
                      </div>
                    </div>
                    <div className="list-actions">
                      {!filter && (
                        <>
                          <button
                            type="button"
                            className="btn small"
                            disabled={idx === 0}
                            aria-label={`${p.name} yukarı taşı`}
                            onClick={() => runQuick(moveProductOrder(p.id, -1))}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            disabled={idx === visible.length - 1}
                            aria-label={`${p.name} aşağı taşı`}
                            onClick={() => runQuick(moveProductOrder(p.id, 1))}
                          >
                            ↓
                          </button>
                        </>
                      )}
                      {stockEnabled && p.trackStock && (
                        <button type="button" className="btn small" onClick={() => setStockModalProduct(p)}>
                          Stok
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => runQuick(toggleProductFavorite(p.id, !p.isFavorite))}
                        aria-label={p.isFavorite ? `${p.name} favoriden çıkar` : `${p.name} favoriye ekle`}
                      >
                        {p.isFavorite ? '★' : '☆'}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => runQuick(toggleProductActive(p.id, !p.isActive))}
                      >
                        {p.isActive ? 'Pasife al' : 'Aktifleştir'}
                      </button>
                      <button type="button" className="btn small" onClick={() => startEdit(p)}>
                        Düzenle
                      </button>
                      <button type="button" className="btn small danger" onClick={() => void handleRemove(p)}>
                        Sil
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      <StockMovementModal
        product={stockModalProduct}
        onUpdateProduct={setStockModalProduct}
        onClose={() => setStockModalProduct(null)}
        onOk={onOk}
        onErr={onErr}
      />
    </div>
  );
}
