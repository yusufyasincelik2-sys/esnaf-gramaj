import type { CSSProperties } from 'react';
import type { Category, Product, Settings } from '../../db';
import { formatGram, formatPrice10k } from '../../domain/money';
import type { SectorTemplateKey } from '../../services/productService';
import { OnboardingCard } from '../OnboardingCard';

export function ProductCatalog(props: {
  categories: Category[];
  products: Product[];
  activeProducts: Product[];
  filtered: Product[];
  favorites: Product[];
  categoryMap: Map<string, Category>;
  selectedId: string | null;
  search: string;
  activeCat: string;
  settings?: Settings;
  customOpen: boolean;
  customName: string;
  customTlInput: string;
  onSearchChange: (v: string) => void;
  onSearchEnter: (v: string) => void;
  onCatChange: (v: string) => void;
  onSelectProduct: (p: Product) => void;
  onToggleCustom: () => void;
  onCustomNameChange: (v: string) => void;
  onCustomTlChange: (v: string) => void;
  onAddCustom: (e: React.FormEvent) => void;
  onLoadSector: (key: SectorTemplateKey) => void;
  onGoProducts: () => void;
}) {
  const {
    categories,
    products,
    activeProducts,
    filtered,
    favorites,
    categoryMap,
    selectedId,
    search,
    activeCat,
    settings,
    customOpen,
    customName,
    customTlInput,
    onSearchChange,
    onSearchEnter,
    onCatChange,
    onSelectProduct,
    onToggleCustom,
    onCustomNameChange,
    onCustomTlChange,
    onAddCustom,
    onLoadSector,
    onGoProducts,
  } = props;

  const activeCategoryIds = new Set(activeProducts.map(p => p.categoryId));

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Ürün Seç</h2>
        <div className="banner-actions">
          <span className="muted small">{activeProducts.length} aktif ürün</span>
          {products.length > 0 && (
            <button type="button" className="btn small" aria-expanded={customOpen} onClick={onToggleCustom}>
              {customOpen ? 'Kapat' : '+ Serbest Tutar'}
            </button>
          )}
        </div>
      </div>

      {customOpen && (
        <form className="custom-item-box" onSubmit={onAddCustom}>
          <div className="reverse-title">Katalog Dışı Serbest Kalem</div>
          <div className="field-row">
            <input
              className="input"
              aria-label="Kalem açıklaması"
              placeholder="Açıklama (örn. Poşet, Özel)"
              value={customName}
              onChange={e => onCustomNameChange(e.target.value)}
              maxLength={40}
              style={{ flex: 2 }}
            />
            <input
              className="input"
              aria-label="Tutar TL"
              inputMode="decimal"
              placeholder="Tutar (TL)"
              value={customTlInput}
              onChange={e => onCustomTlChange(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn primary">
              Ekle
            </button>
          </div>
        </form>
      )}

      {products.length === 0 ? (
        <OnboardingCard onLoadSector={onLoadSector} onGoProducts={onGoProducts} />
      ) : (
        <>
          <div className="search-row">
            <input
              className="input"
              aria-label="Ürün ara"
              placeholder="Ürün ara veya barkod okutun..."
              value={search}
              onChange={e => onSearchChange(e.target.value)}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                onSearchEnter(e.currentTarget.value);
              }}
            />
          </div>

          <div className="chip-row">
            <button
              type="button"
              className={activeCat === '__fav__' ? 'chip active' : 'chip'}
              aria-pressed={activeCat === '__fav__'}
              onClick={() => onCatChange('__fav__')}
            >
              ★ Favoriler
            </button>
            <button
              type="button"
              className={activeCat === '__all__' ? 'chip active' : 'chip'}
              aria-pressed={activeCat === '__all__'}
              onClick={() => onCatChange('__all__')}
            >
              Tümü
            </button>
            {categories
              .filter(c => !c.isSystem && activeCategoryIds.has(c.id))
              .map(c => (
                <button
                  key={c.id}
                  type="button"
                  className={activeCat === c.id ? 'chip active' : 'chip'}
                  aria-pressed={activeCat === c.id}
                  onClick={() => onCatChange(c.id)}
                >
                  <span className="dot" style={{ background: c.color || '#888' }} />
                  {c.name}
                </button>
              ))}
            {categories
              .filter(c => c.isSystem && activeCategoryIds.has(c.id))
              .map(c => (
                <button
                  key={c.id}
                  type="button"
                  className={activeCat === c.id ? 'chip active' : 'chip'}
                  aria-pressed={activeCat === c.id}
                  onClick={() => onCatChange(c.id)}
                >
                  {c.name}
                </button>
              ))}
          </div>

          {favorites.length > 0 && activeCat !== '__fav__' && !search && (
            <div className="fav-strip">
              <div className="fav-strip-label">Hızlı erişim</div>
              <div className="fav-strip-items">
                {favorites.slice(0, 16).map(p => (
                  <button
                    key={p.id}
                    type="button"
                    className={`fav-pill ${selectedId === p.id ? 'selected' : ''}`}
                    aria-pressed={selectedId === p.id}
                    onClick={() => onSelectProduct(p)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="product-grid">
            {filtered.length === 0 && (
              <div className="empty">
                {search.trim() ? 'Aramanıza uygun aktif ürün bulunamadı.' : 'Bu kategoride aktif ürün yok.'}
              </div>
            )}
            {filtered.map(p => {
              const cat = categoryMap.get(p.categoryId);
              const qty = p.stockQty ?? 0;
              const isOut = settings?.stockEnabled && p.trackStock && qty <= 0;
              const isLow =
                settings?.stockEnabled &&
                p.trackStock &&
                !isOut &&
                p.minStockQty !== undefined &&
                qty <= p.minStockQty;
              const cardStyle = { '--cat-color': cat?.color || '#7a8a7e' } as CSSProperties;
              return (
                <button
                  key={p.id}
                  type="button"
                  style={cardStyle}
                  className={`product-card ${selectedId === p.id ? 'selected' : ''}`}
                  aria-pressed={selectedId === p.id}
                  onClick={() => onSelectProduct(p)}
                >
                  <div className="product-card-top">
                    <span className="product-name">{p.name}</span>
                    {p.isFavorite && (
                      <span className="star" title="Favori">
                        ★
                      </span>
                    )}
                  </div>
                  <div className="product-meta">
                    <span className="cat-badge">
                      <span className="dot" style={{ background: cat?.color || '#7a8a7e' }} />
                      {cat?.name ?? 'Diğer'}
                    </span>
                    {selectedId === p.id && <span className="pill-selected">✓ Seçili</span>}
                    {isOut && (
                      <span className="pill-cancel" style={{ marginLeft: 4 }}>
                        Tükendi
                      </span>
                    )}
                    {isLow && (
                      <span className="pill-warn" style={{ marginLeft: 4 }}>
                        Az ({p.priceUnit === 'piece' ? `${qty} ad` : formatGram(qty)})
                      </span>
                    )}
                    {settings?.stockEnabled && p.trackStock && !isOut && !isLow && (
                      <span className="muted small" style={{ marginLeft: 6 }}>
                        Stok: {p.priceUnit === 'piece' ? `${qty} ad` : formatGram(qty)}
                      </span>
                    )}
                  </div>
                  <div className="product-price">{formatPrice10k(p.unitPrice10k, p.priceUnit)}</div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
