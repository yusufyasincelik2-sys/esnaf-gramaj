import type { Category, Product } from '../../db';
import { toEditablePriceInput } from '../../domain/money';

export function MorningPriceList(props: {
  visible: Product[];
  categoryMap: Map<string, Category>;
  filter: string;
  priceDrafts: Record<string, string>;
  onFilterChange: (v: string) => void;
  onDraftChange: (productId: string, originalVal: string, nextVal: string) => void;
  onSaveAll: () => void;
}) {
  const { visible, categoryMap, filter, priceDrafts, onFilterChange, onDraftChange, onSaveAll } = props;
  const dirtyCount = Object.keys(priceDrafts).length;

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Sabah Fiyat Listesi (Hızlı Güncelleme)</h2>
          <div className="muted small">Fiyatları satır içinde değiştirip tek seferde kaydedin.</div>
        </div>
        <button type="button" className="btn primary" disabled={dirtyCount === 0} onClick={onSaveAll}>
          Değişiklikleri Kaydet ({dirtyCount})
        </button>
      </div>

      <div className="search-row">
        <input
          className="input"
          aria-label="Fiyat listesinde ürün ara"
          placeholder="Ürün veya kategori ara..."
          value={filter}
          onChange={e => onFilterChange(e.target.value)}
        />
      </div>

      {visible.length === 0 && <div className="empty">Ürün bulunamadı.</div>}

      <div className="morning-grid">
        {visible.map(p => {
          const cat = categoryMap.get(p.categoryId);
          const originalVal = toEditablePriceInput(p.unitPrice10k);
          const val = priceDrafts[p.id] ?? originalVal;
          const dirty = priceDrafts[p.id] !== undefined;
          return (
            <div key={p.id} className={`morning-row ${dirty ? 'dirty' : ''}`}>
              <div className="morning-info">
                <div className="list-title">
                  {p.isFavorite && <span className="star">★ </span>}
                  {p.name}
                </div>
                <div className="muted small">{cat?.name ?? 'Diğer'}</div>
              </div>
              <div className="morning-input-wrap">
                <input
                  className="input"
                  inputMode="decimal"
                  aria-label={`${p.name} fiyatı`}
                  value={val}
                  onChange={e => onDraftChange(p.id, originalVal, e.target.value)}
                />
                <span className="muted small" style={{ minWidth: 58 }}>
                  {p.priceUnit === 'kg' ? 'TL/kg' : p.priceUnit === 'g' ? 'TL/g' : 'TL/adet'}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {dirtyCount > 0 && (
        <div className="sticky-save-bar">
          <span>
            <strong>{dirtyCount}</strong> üründe kaydedilmemiş fiyat var
          </span>
          <button type="button" className="btn primary" onClick={onSaveAll}>
            Değişiklikleri Kaydet ({dirtyCount})
          </button>
        </div>
      )}
    </section>
  );
}
