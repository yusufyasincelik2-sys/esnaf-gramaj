import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { db, type Product, type Settings } from '../db';
import { calcLineKurus, formatKurus, formatPrice10k, normalizeTr } from '../domain/money';
import { useToday } from '../hooks/useToday';
import { matchesBarcode } from '../services/productService';
import { formatDayTr } from '../utils/date';
import '../styles/labels.css';

type LabelSize = 'small' | 'large';

const LABELS_PER_ROW: Record<LabelSize, number> = { small: 3, large: 2 };
const PREVIEW_LIMIT = 12;
const PRINTING_CLASS = 'printing-labels';

function PriceLabel(props: { product: Product; businessName: string; dateText: string }) {
  const { product: p, businessName, dateText } = props;
  const [amount, unit] = formatPrice10k(p.unitPrice10k, p.priceUnit).split(' TL/');
  return (
    <div className="price-label">
      {businessName && <div className="price-label-business">{businessName}</div>}
      <div className="price-label-name">{p.name}</div>
      <div className="price-label-price">
        <strong>{amount}</strong> <span>TL / {unit}</span>
      </div>
      <div className="price-label-foot">
        <span>{p.priceUnit !== 'piece' && `100 g: ${formatKurus(calcLineKurus(p.priceUnit, p.unitPrice10k, 1000, 0))}`}</span>
        <span>{dateText}</span>
      </div>
    </div>
  );
}

export function LabelsPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onErr } = props;
  const products = useLiveQuery(() => db.products.toArray(), [], [] as Product[]);
  const today = useToday(settings?.dayStartHour ?? 0);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [size, setSize] = useState<LabelSize>('large');
  const [showBusiness, setShowBusiness] = useState(true);

  const active = useMemo(
    () => products.filter(p => p.isActive).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    [products],
  );
  const shown = useMemo(() => {
    const q = normalizeTr(search);
    return active.filter(p => !q || normalizeTr(p.name).includes(q) || matchesBarcode(p, q));
  }, [active, search]);
  const selected = active.filter(p => selectedIds.has(p.id));

  const savedBusinessName = settings?.businessName?.trim() ?? '';
  const labelProps = { businessName: showBusiness ? savedBusinessName : '', dateText: formatDayTr(today) };

  const rows: Product[][] = [];
  for (let i = 0; i < selected.length; i += LABELS_PER_ROW[size]) {
    rows.push(selected.slice(i, i + LABELS_PER_ROW[size]));
  }

  useEffect(() => {
    const stop = () => document.body.classList.remove(PRINTING_CLASS);
    window.addEventListener('afterprint', stop);
    return () => {
      window.removeEventListener('afterprint', stop);
      stop();
    };
  }, []);

  const toggle = (id: string) => {
    const next = new Set(selectedIds);
    if (!next.delete(id)) next.add(id);
    setSelectedIds(next);
  };

  const handlePrint = () => {
    if (selected.length === 0) { onErr('Önce etiketi basılacak ürünleri seçin.'); return; }
    document.body.classList.add(PRINTING_CLASS);
    window.print();
  };

  return (
    <>
      <div className="two-col">
        <section className="panel">
          <div className="panel-header">
            <h2>Ürün Seç</h2>
            <span className="muted small">{selected.length} seçili</span>
          </div>
          <input
            className="input"
            aria-label="Etiket için ürün ara"
            placeholder="Ürün veya barkod ara..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <div className="form-actions">
            <button
              type="button"
              className="btn"
              disabled={shown.length === 0}
              onClick={() => setSelectedIds(new Set([...selectedIds, ...shown.map(p => p.id)]))}
            >
              Görünenleri Seç
            </button>
            <button type="button" className="btn" disabled={selected.length === 0} onClick={() => setSelectedIds(new Set())}>
              Temizle
            </button>
          </div>
          <div className="label-picker">
            {shown.length === 0 && (
              <div className="empty">{active.length === 0 ? 'Henüz aktif ürün yok.' : 'Aramanıza uygun ürün yok.'}</div>
            )}
            {shown.map(p => (
              <label key={p.id} className="label-pick">
                <input type="checkbox" checked={selectedIds.has(p.id)} onChange={() => toggle(p.id)} />
                <span className="label-pick-name">{p.name}</span>
                <span className="muted small">{formatPrice10k(p.unitPrice10k, p.priceUnit)}</span>
              </label>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2>Etiketler</h2>
            <div className="segmented" role="group" aria-label="Etiket boyutu">
              {(['small', 'large'] as const).map(s => (
                <button
                  key={s}
                  type="button"
                  className={size === s ? 'seg active' : 'seg'}
                  aria-pressed={size === s}
                  onClick={() => setSize(s)}
                >
                  {s === 'small' ? 'Küçük' : 'Büyük'}
                </button>
              ))}
            </div>
          </div>

          {savedBusinessName && (
            <label className="check label-business-check">
              <input type="checkbox" checked={showBusiness} onChange={e => setShowBusiness(e.target.checked)} />
              <span>İşletme adını yaz ({savedBusinessName})</span>
            </label>
          )}

          {selected.length === 0 ? (
            <div className="empty">Ürün seçince etiketler burada görünür.</div>
          ) : (
            <div className={`label-preview labels-${size}`} data-testid="label-preview">
              {selected.slice(0, PREVIEW_LIMIT).map(p => (
                <PriceLabel key={p.id} product={p} {...labelProps} />
              ))}
            </div>
          )}
          {selected.length > PREVIEW_LIMIT && (
            <p className="muted small">İlk {PREVIEW_LIMIT} etiket gösteriliyor; hepsi yazdırılır.</p>
          )}

          <div className="form-actions">
            <button type="button" className="btn primary" onClick={handlePrint}>
              Yazdır{selected.length > 0 ? ` (${selected.length} etiket)` : ''}
            </button>
          </div>
          <p className="muted small note">A4 kağıda basılır. Etiketleri kesik çizgilerden kesebilirsiniz.</p>
        </section>
      </div>

      {/* Outside .app, which the receipt print rules hide */}
      {createPortal(
        <div className={`label-sheet labels-${size}`} aria-hidden="true" data-testid="label-sheet">
          {rows.map(row => (
            <div key={row[0]!.id} className="label-sheet-row">
              {row.map(p => (
                <PriceLabel key={p.id} product={p} {...labelProps} />
              ))}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
