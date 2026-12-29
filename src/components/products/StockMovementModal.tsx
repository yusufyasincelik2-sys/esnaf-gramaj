import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Product, type StockMovement } from '../../db';
import { formatGram } from '../../domain/money';
import { applyStockMovement, type ManualMovementKind } from '../../services/stockService';
import { formatDateTimeTr } from '../../utils/date';
import { Modal } from '../Modal';

const MOVEMENT_LABEL: Record<StockMovement['type'], string> = {
  in: 'Mal Girişi',
  sale: 'Satış',
  cancel_return: 'İptal İadesi',
  waste: 'Fire / Zayiat',
  adjustment: 'Sayım Düzeltme',
};

export function StockMovementModal(props: {
  product: Product | null;
  onUpdateProduct: (next: Product) => void;
  onClose: () => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
}) {
  const { product, onUpdateProduct, onClose, onOk, onErr } = props;
  const [moveType, setMoveType] = useState<ManualMovementKind>('in');
  const [moveQtyInput, setMoveQtyInput] = useState('');
  const [moveNote, setMoveNote] = useState('');

  const modalMovements = useLiveQuery(
    async () => {
      if (!product) return [] as StockMovement[];
      const rows = await db.stockMovements
        .where('[productId+createdAt]')
        .between([product.id, 0], [product.id, Number.MAX_SAFE_INTEGER], true, true)
        .reverse()
        .limit(20)
        .toArray();
      return rows;
    },
    [product?.id],
    [] as StockMovement[],
  );

  const formatStockValue = (p: Product, val?: number) => {
    const qty = val ?? 0;
    return p.priceUnit === 'piece' ? `${qty} adet` : formatGram(qty);
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;
    try {
      const nextQty = await applyStockMovement({
        productId: product.id,
        moveType,
        rawQty: moveQtyInput,
        note: moveNote,
      });
      onUpdateProduct({ ...product, trackStock: true, stockQty: nextQty });
      setMoveQtyInput('');
      setMoveNote('');
      onOk('Stok güncellendi.');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Stok güncellenemedi.');
    }
  };

  return (
    <Modal open={!!product} onClose={onClose} ariaLabel="Stok Hareketi">
      {product && (
        <>
          <div className="modal-head">
            <h3>Stok: {product.name}</h3>
            <button type="button" className="btn small" onClick={onClose}>
              Vazgeç
            </button>
          </div>

          <div className="backup-stats" style={{ marginBottom: 14 }}>
            <div>
              Mevcut stok: <strong>{formatStockValue(product, product.stockQty)}</strong>
            </div>
          </div>

          <div className="chip-row">
            <button
              type="button"
              className={moveType === 'in' ? 'chip active' : 'chip'}
              aria-pressed={moveType === 'in'}
              onClick={() => setMoveType('in')}
            >
              + Mal Girişi
            </button>
            <button
              type="button"
              className={moveType === 'waste' ? 'chip active' : 'chip'}
              aria-pressed={moveType === 'waste'}
              onClick={() => setMoveType('waste')}
            >
              − Fire / Zayiat
            </button>
            <button
              type="button"
              className={moveType === 'adjustment' ? 'chip active' : 'chip'}
              aria-pressed={moveType === 'adjustment'}
              onClick={() => setMoveType('adjustment')}
            >
              Sayım Düzeltme
            </button>
          </div>

          <form onSubmit={e => void handleApply(e)}>
            <div className="field-row">
              <label className="field" style={{ flex: 1 }}>
                <span className="label">
                  {moveType === 'adjustment' ? 'Yeni stok miktarı' : 'Miktar'} (
                  {product.priceUnit === 'piece' ? 'adet' : 'gram'})
                </span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={moveQtyInput}
                  onChange={e => setMoveQtyInput(e.target.value)}
                  placeholder={product.priceUnit === 'piece' ? 'örn. 10' : 'örn. 1000'}
                />
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span className="label">Not (isteğe bağlı)</span>
                <input
                  className="input"
                  value={moveNote}
                  onChange={e => setMoveNote(e.target.value)}
                  placeholder="örn. Sabah malı"
                  maxLength={50}
                />
              </label>
            </div>
            <button type="submit" className="btn primary">
              Hareketi Kaydet
            </button>
          </form>

          <div className="divider" />
          <div className="fav-strip-label">Son Stok Hareketleri (Arşivlenmemiş)</div>
          {modalMovements.length === 0 && <div className="muted small">Henüz hareket kaydı yok.</div>}
          <div className="list" style={{ marginTop: 6 }}>
            {modalMovements.map(m => {
              const sign = m.quantityDelta > 0 ? '+' : '';
              const qtyText =
                m.unit === 'piece' ? `${sign}${m.quantityDelta} adet` : `${sign}${formatGram(m.quantityDelta)}`;
              return (
                <div key={m.id} className="sale-detail-item">
                  <div>
                    <strong>{MOVEMENT_LABEL[m.type]}</strong>
                    <div className="muted small">
                      {formatDateTimeTr(m.createdAt)}
                      {m.note ? ` · ${m.note}` : ''}
                    </div>
                  </div>
                  <strong style={{ color: m.quantityDelta >= 0 ? 'var(--green)' : 'var(--danger)' }}>{qtyText}</strong>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Modal>
  );
}
