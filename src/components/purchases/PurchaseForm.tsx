import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type CreditSettleMethod, type Product, type Settings, type Supplier } from '../../db';
import {
  formatGram,
  formatKurus,
  formatPrice10k,
  normalizeTr,
  parseGramInput,
  parseKgInput,
  parseKurusInput,
  parsePieceInput,
} from '../../domain/money';
import { EMPTY_PURCHASE_DRAFT, formDrafts, type PurchaseDraft, type PurchaseLineDraft as Line } from '../../services/formDrafts';
import { addPurchase, calcUnitCost10k, type PurchaseItemInput } from '../../services/supplierService';
import { PayMethodPicker } from './PayMethodPicker';
import { SupplierPicker } from './SupplierPicker';

const MAX_VISIBLE = 8;

type PayChoice = NonNullable<PurchaseDraft['payChoice']>;
const PAY_CHOICES: Array<{ id: PayChoice; label: string }> = [
  { id: 'full', label: 'Tamamı' },
  { id: 'partial', label: 'Bir kısmı' },
  { id: 'later', label: 'Sonra ödeyeceğim' },
];

function parseQuantity(line: Line, product: Product): number | null {
  if (product.priceUnit === 'piece') return parsePieceInput(line.qty);
  return line.weightUnit === 'kg' ? parseKgInput(line.qty) : parseGramInput(line.qty);
}

export function PurchaseForm(props: {
  suppliers: Supplier[];
  balances: Map<string, number>;
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
}) {
  const { suppliers, balances, settings, onOk, onErr } = props;
  const products = useLiveQuery(() => db.products.toArray(), [], [] as Product[]);
  const [supplierId, setSupplierId] = useState(formDrafts.purchase.supplierId);
  const [lines, setLines] = useState(formDrafts.purchase.lines);
  const [search, setSearch] = useState('');
  const [payChoice, setPayChoice] = useState(formDrafts.purchase.payChoice);
  const [paid, setPaid] = useState(formDrafts.purchase.paid);
  const [method, setMethod] = useState<CreditSettleMethod>(formDrafts.purchase.method);
  const [note, setNote] = useState(formDrafts.purchase.note);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    formDrafts.purchase = { supplierId, lines, payChoice, paid, method, note };
  }, [supplierId, lines, payChoice, paid, method, note]);

  const query = normalizeTr(search);
  const matches = query
    ? products
        .filter(p => p.isActive && !lines.some(l => l.productId === p.id))
        .filter(p => normalizeTr(p.name).includes(query) || p.barcode === search.trim())
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
        .slice(0, MAX_VISIBLE)
    : [];

  const totalKurus = lines.reduce((sum, l) => sum + (parseKurusInput(l.total) ?? 0), 0);
  const paidKurus = payChoice === 'full' ? totalKurus : payChoice === 'partial' ? (parseKurusInput(paid) ?? 0) : 0;

  const addLine = (p: Product) => {
    setLines(prev => [
      ...prev,
      { productId: p.id, qty: '', weightUnit: p.priceUnit === 'g' ? 'g' : 'kg', total: '', updateCost: true },
    ]);
    setSearch('');
  };
  const patchLine = (productId: string, patch: Partial<Line>) =>
    setLines(prev => prev.map(l => (l.productId === productId ? { ...l, ...patch } : l)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!supplierId) return onErr('Önce toptancıyı seçin.');
    if (lines.length === 0) return onErr('En az bir ürün ekleyin.');
    const items: PurchaseItemInput[] = [];
    for (const line of lines) {
      const product = products.find(p => p.id === line.productId);
      if (!product) return onErr('Ürünlerden biri silinmiş. Satırı çıkarıp tekrar deneyin.');
      const quantity = parseQuantity(line, product);
      if (!quantity) return onErr(`${product.name}: geçerli bir miktar girin.`);
      const lineTotalKurus = parseKurusInput(line.total);
      if (!lineTotalKurus) return onErr(`${product.name}: geçerli bir tutar girin.`);
      items.push({ productId: product.id, quantity, lineTotalKurus, updateCost: line.updateCost });
    }
    if (!payChoice) return onErr('Şimdi ne kadar ödediğinizi seçin.');
    if (payChoice === 'partial' && paidKurus <= 0) return onErr('Ödediğiniz tutarı girin.');

    setSaving(true);
    try {
      const purchase = await addPurchase({
        supplierId,
        items,
        paidKurus,
        method,
        note,
        dayStartHour: settings?.dayStartHour,
      });
      const left = purchase.totalKurus - paidKurus;
      onOk(
        `${purchase.supplierName}: ${formatKurus(purchase.totalKurus)} alış kaydedildi.${left > 0 ? ` Borca yazılan: ${formatKurus(left)}.` : ''}`,
      );
      // Also when the screen was locked or left while saving
      formDrafts.purchase = EMPTY_PURCHASE_DRAFT;
      setSupplierId(null);
      setLines([]);
      setSearch('');
      setPayChoice(null);
      setPaid('');
      setMethod('cash');
      setNote('');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Alış kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="panel purchase-form-panel">
      <div className="panel-header">
        <h2>Yeni Mal Alışı</h2>
      </div>
      <form onSubmit={e => void handleSubmit(e)}>
        <SupplierPicker
          suppliers={suppliers}
          balances={balances}
          selectedId={supplierId}
          onSelect={setSupplierId}
          onErr={onErr}
        />

        {lines.map(line => (
          <PurchaseLine
            key={line.productId}
            line={line}
            product={products.find(p => p.id === line.productId)}
            onChange={patch => patchLine(line.productId, patch)}
            onRemove={() => setLines(prev => prev.filter(l => l.productId !== line.productId))}
          />
        ))}

        <div className="customer-picker purchase-picker">
          <label className="label" htmlFor="purchase-product">
            {lines.length === 0 ? 'Ne aldınız? *' : 'Başka ürün ekle'}
          </label>
          <input
            id="purchase-product"
            className="input"
            placeholder="Ürün adı yazın..."
            value={search}
            autoComplete="off"
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (matches.length === 1) addLine(matches[0]!);
            }}
          />
          <div className="customer-options">
            {matches.map(p => (
              <button key={p.id} type="button" className="btn small" onClick={() => addLine(p)}>
                + {p.name}
              </button>
            ))}
            {query && matches.length === 0 && (
              <span className="muted small">
                Eklenecek ürün bulunamadı. Listede zaten olabilir veya pasif olabilir. Yeni ürünse önce Ürünler bölümünden
                kaydedin; bu form kaybolmaz.
              </span>
            )}
          </div>
        </div>
        <p className="muted small">Stok yalnızca stok takibi açık ürünlerde artar.</p>

        {lines.length > 0 && (
          <>
            <div className="cart-total" style={{ marginBottom: 14 }}>
              <span>Toplam</span>
              <span>{formatKurus(totalKurus)}</span>
            </div>
            <div className="field" role="group" aria-label="Şimdi ne kadar ödediniz?">
              <span className="label">Şimdi ne kadar ödediniz? *</span>
              <div className="chip-row">
                {PAY_CHOICES.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    className={payChoice === c.id ? 'chip active' : 'chip'}
                    aria-pressed={payChoice === c.id}
                    onClick={() => setPayChoice(c.id)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
            {payChoice === 'partial' && (
              <label className="field">
                <span className="label">Ödenen tutar (TL)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  placeholder="örn. 500"
                  value={paid}
                  onChange={e => setPaid(e.target.value)}
                />
              </label>
            )}
            {payChoice && payChoice !== 'later' && <PayMethodPicker value={method} onChange={setMethod} />}
            {payChoice && payChoice !== 'full' && totalKurus >= paidKurus && (
              <p className="muted small">
                Borca yazılacak: <strong>{formatKurus(totalKurus - paidKurus)}</strong>
              </p>
            )}
            <label className="field">
              <span className="label">Not (isteğe bağlı)</span>
              <input
                className="input"
                value={note}
                maxLength={60}
                placeholder="örn. Fatura no"
                onChange={e => setNote(e.target.value)}
              />
            </label>
            <button type="submit" className="btn primary btn-lg" style={{ width: '100%' }} disabled={saving}>
              {saving ? 'Kaydediliyor...' : 'Alışı Kaydet'}
            </button>
          </>
        )}
      </form>
    </section>
  );
}

function PurchaseLine(props: {
  line: Line;
  product?: Product;
  onChange: (patch: Partial<Line>) => void;
  onRemove: () => void;
}) {
  const { line, product, onChange, onRemove } = props;
  const removeButton = (
    <button type="button" className="btn small danger" aria-label={`${product?.name ?? 'Ürünü'} çıkar`} onClick={onRemove}>
      Çıkar
    </button>
  );
  if (!product) {
    return (
      <div className="purchase-line purchase-line-head">
        <strong>Bu ürün silinmiş</strong>
        {removeButton}
      </div>
    );
  }

  const isPiece = product.priceUnit === 'piece';
  const quantity = parseQuantity(line, product);
  const lineTotalKurus = parseKurusInput(line.total);
  const cost = quantity && lineTotalKurus ? calcUnitCost10k(product.priceUnit, quantity, lineTotalKurus) : null;

  return (
    <div className="purchase-line" role="group" aria-label={product.name}>
      <div className="purchase-line-head">
        <strong>{product.name}</strong>
        {removeButton}
      </div>
      {!isPiece && (
        <div className="chip-row" role="group" aria-label="Miktar birimi">
          {(['kg', 'g'] as const).map(u => (
            <button
              key={u}
              type="button"
              className={line.weightUnit === u ? 'chip active' : 'chip'}
              aria-pressed={line.weightUnit === u}
              onClick={() => onChange({ weightUnit: u })}
            >
              {u === 'kg' ? 'Kilo' : 'Gram'}
            </button>
          ))}
        </div>
      )}
      <div className="field-row">
        <label className="field">
          <span className="label">Miktar ({isPiece ? 'adet' : line.weightUnit === 'kg' ? 'kg' : 'gram'})</span>
          <input
            className="input"
            inputMode={isPiece ? 'numeric' : 'decimal'}
            placeholder={isPiece ? 'örn. 24' : line.weightUnit === 'kg' ? 'örn. 12,5' : 'örn. 500'}
            value={line.qty}
            onChange={e => onChange({ qty: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="label">Toplam tutar (TL)</span>
          <input
            className="input"
            inputMode="decimal"
            placeholder="örn. 1.500"
            value={line.total}
            onChange={e => onChange({ total: e.target.value })}
          />
        </label>
      </div>
      {cost !== null && quantity && (
        <div className="small">
          {isPiece ? `${quantity} adet` : formatGram(quantity)} · Birim alış:{' '}
          <strong>{formatPrice10k(cost, product.priceUnit)}</strong>
        </div>
      )}
      {cost !== null && cost > product.unitPrice10k && (
        <p className="purchase-warn" role="status">
          Alış fiyatı satış fiyatından ({formatPrice10k(product.unitPrice10k, product.priceUnit)}) yüksek. Miktarı ve tutarı
          kontrol edin.
        </p>
      )}
      <label className="purchase-check">
        <input type="checkbox" checked={line.updateCost} onChange={e => onChange({ updateCost: e.target.checked })} />
        <span>Alış fiyatını güncelle</span>
      </label>
    </div>
  );
}
