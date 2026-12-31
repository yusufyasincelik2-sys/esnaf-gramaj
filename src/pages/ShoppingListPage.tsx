import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { db, uid, type Product, type Settings } from '../db';
import { formatGram } from '../domain/money';
import { useToday } from '../hooks/useToday';
import {
  buildShoppingMessage,
  getSelectedTexts,
  getShoppingDraft,
  getShoppingLines,
  setShoppingDraft,
  type ShoppingDraft,
} from '../services/shoppingList';
import { formatDayTr } from '../utils/date';
import { copyTextSafely } from '../utils/download';
import { whatsAppPhone } from '../utils/phone';
import '../styles/shopping.css';

const WHATSAPP_URL_LIMIT = 1850;

function formatStock(p: Product): string {
  const qty = p.stockQty ?? 0;
  return p.priceUnit === 'piece' ? `${qty} adet` : formatGram(qty);
}

export function ShoppingListPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr } = props;
  const products = useLiveQuery(() => db.products.toArray(), []);
  const suppliers = useLiveQuery(() => db.suppliers.orderBy('name').toArray(), []);
  const today = useToday(settings?.dayStartHour ?? 0);
  const [draft, setDraft] = useState(getShoppingDraft);
  const [extraInput, setExtraInput] = useState('');

  const stockEnabled = Boolean(settings?.stockEnabled);
  const tracksAny = (products ?? []).some(p => p.isActive && p.trackStock);
  const lines = useMemo(() => (stockEnabled ? getShoppingLines(products ?? []) : []), [products, stockEnabled]);
  const recipients = (suppliers ?? []).filter(s => s.isActive && whatsAppPhone(s.phone));
  const recipient = recipients.find(s => s.id === draft.supplierId);
  const selectedTexts = getSelectedTexts(lines, draft);

  const update = (patch: Partial<ShoppingDraft>) => {
    const next = { ...draft, ...patch };
    setShoppingDraft(next);
    setDraft(next);
  };

  const toggleProduct = (id: string) => {
    update({
      uncheckedIds: draft.uncheckedIds.includes(id)
        ? draft.uncheckedIds.filter(x => x !== id)
        : [...draft.uncheckedIds, id],
    });
  };

  const handleAddExtra = (e: React.FormEvent) => {
    e.preventDefault();
    const text = extraInput.trim();
    if (!text) { onErr('Eklenecek ürünü yazın.'); return; }
    update({ extras: [...draft.extras, { id: uid('sx-'), text, checked: true }] });
    setExtraInput('');
  };

  const buildMessage = (): string | null => {
    if (selectedTexts.length === 0) {
      onErr('Listede işaretli ürün yok.');
      return null;
    }
    return buildShoppingMessage(selectedTexts, formatDayTr(today), settings?.businessName);
  };

  const handleCopy = async () => {
    const text = buildMessage();
    if (!text) return;
    if (await copyTextSafely(text)) onOk('Liste panoya kopyalandı.');
    else onErr('Panoya kopyalanamadı.');
  };

  const handleWhatsApp = async () => {
    const text = buildMessage();
    if (!text) return;
    const url = `https://wa.me/${whatsAppPhone(recipient?.phone)}?text=${encodeURIComponent(text)}`;
    if (url.length > WHATSAPP_URL_LIMIT) {
      if (await copyTextSafely(text)) onOk('Liste uzun olduğu için panoya kopyalandı; WhatsApp’ta yapıştırabilirsiniz.');
      else onErr('Liste WhatsApp için çok uzun. Bazı satırların işaretini kaldırın.');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  if (products === undefined) return <section className="panel">Yükleniyor...</section>;

  return (
    <section className="panel shopping">
      <div className="panel-header">
        <h2>Alınacaklar</h2>
        <span className="muted small">{selectedTexts.length} satır işaretli</span>
      </div>

      {!stockEnabled ? (
        <div className="empty">
          Biten ürünlerin burada görünmesi için Ayarlar’dan stok takibini açın, sonra ürünü düzenleyip “Bu üründe stok
          takip et” kutusunu işaretleyin.
        </div>
      ) : !tracksAny ? (
        <div className="empty">
          Stoğu takip edilen ürün yok. Ürünler sekmesinde ürünü düzenleyip “Bu üründe stok takip et” kutusunu işaretleyin.
        </div>
      ) : lines.length === 0 ? (
        <div className="empty">Biten veya azalan ürün yok.</div>
      ) : (
        <div className="list">
          {lines.map(({ product: p, isOut }) => (
            <div key={p.id} className="list-row shopping-row">
              <label className="shopping-check">
                <input
                  type="checkbox"
                  checked={!draft.uncheckedIds.includes(p.id)}
                  onChange={() => toggleProduct(p.id)}
                />
                <span className="shopping-text">
                  <span className="list-title">
                    {p.name}
                    <span className={isOut ? 'pill-cancel' : 'pill-warn'}>{isOut ? 'Bitti' : 'Azaldı'}</span>
                  </span>
                  <span className="muted small">Stok: {formatStock(p)}</span>
                </span>
              </label>
              <input
                className="input shopping-qty"
                aria-label={`${p.name} alınacak miktar`}
                placeholder="Miktar (örn. 5 kg)"
                maxLength={30}
                value={draft.quantities[p.id] ?? ''}
                onChange={e => update({ quantities: { ...draft.quantities, [p.id]: e.target.value } })}
              />
            </div>
          ))}
        </div>
      )}

      {draft.extras.length > 0 && (
        <div className="list">
          {draft.extras.map(x => (
            <div key={x.id} className="list-row shopping-row">
              <label className="shopping-check">
                <input
                  type="checkbox"
                  checked={x.checked}
                  onChange={() =>
                    update({ extras: draft.extras.map(y => (y.id === x.id ? { ...y, checked: !y.checked } : y)) })
                  }
                />
                <span className="shopping-text list-title">{x.text}</span>
              </label>
              <button
                type="button"
                className="btn danger"
                aria-label={`${x.text} satırını sil`}
                onClick={() => update({ extras: draft.extras.filter(y => y.id !== x.id) })}
              >
                Sil
              </button>
            </div>
          ))}
        </div>
      )}

      <form className="shopping-add" onSubmit={handleAddExtra}>
        <label className="field">
          <span className="label">Listeye başka bir şey ekle</span>
          <input
            className="input"
            value={extraInput}
            maxLength={80}
            placeholder="örn. Poşet, 2 paket"
            onChange={e => setExtraInput(e.target.value)}
          />
        </label>
        <button type="submit" className="btn">
          Ekle
        </button>
      </form>

      <div className="divider" />

      <label className="field">
        <span className="label">Kime gönderilecek</span>
        <select
          className="input"
          value={recipient?.id ?? ''}
          onChange={e => update({ supplierId: e.target.value })}
        >
          <option value="">Kişiyi WhatsApp’ta seçeceğim</option>
          {recipients.map(s => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <div className="form-actions">
        <button type="button" className="btn primary" onClick={() => void handleWhatsApp()}>
          WhatsApp ile Gönder
        </button>
        <button type="button" className="btn" onClick={() => void handleCopy()}>
          Kopyala
        </button>
      </div>
    </section>
  );
}
