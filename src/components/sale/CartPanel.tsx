import type { CartItem, DraftCart, Product, Sale, Settings } from '../../db';
import {
  PAYMENT_LABELS,
  formatGram,
  formatItemQty,
  formatKurus,
  formatPrice10k,
  type DiscountType,
  type PaymentMethod,
  type SplitSecondLegMethod,
} from '../../domain/money';
import { formatDateTimeTr } from '../../utils/date';

export function CartPanel(props: {
  cartItems: CartItem[];
  parkedCarts: DraftCart[];
  productMap: Map<string, Product>;
  settings?: Settings;
  lastReceiptSale: Sale | null;
  editingCartItemId: string | null;
  editingCartQty: string;
  editingCartTare: string;
  discountOpen: boolean;
  discountType: DiscountType;
  discountInput: string;
  subtotalKurus: number;
  discountKurus: number;
  afterDiscountKurus: number;
  roundingKurus: number;
  finalTotalKurus: number;
  paymentMethod: PaymentMethod;
  splitOpen: boolean;
  splitCashInput: string;
  splitSecondLeg: SplitSecondLegMethod;
  splitEval: {
    cashRawKurus: number | null;
    cashFinalKurus: number | null;
    secondFinalKurus: number | null;
    error: string | null;
  };
  creditNote: string;
  cashGivenInput: string;
  cashChangeKurus: number | null;
  completing: boolean;
  onOpenReceipt: () => void;
  onParkCart: () => void;
  onClearCart: () => void;
  onRecallParked: (p: DraftCart) => void;
  onDeleteParked: (p: DraftCart) => void;
  onStartEditItem: (it: CartItem) => void;
  onEditingQtyChange: (v: string) => void;
  onEditingTareChange: (v: string) => void;
  onSaveEditItem: (e: React.FormEvent, it: CartItem) => void;
  onCancelEditItem: () => void;
  onRemoveItem: (id: string) => void;
  onStepPiece: (id: string, delta: 1 | -1) => void;
  onOpenDiscount: () => void;
  onDiscountChange: (t: DiscountType, v: string) => void;
  onToggleSplit: () => void;
  onSplitCashChange: (v: string) => void;
  onSplitSecondLegChange: (m: SplitSecondLegMethod) => void;
  onPaymentMethodChange: (m: PaymentMethod) => void;
  onCreditNoteChange: (v: string) => void;
  onCashGivenChange: (v: string) => void;
  onCompleteSale: () => void;
}) {
  const {
    cartItems,
    parkedCarts,
    productMap,
    settings,
    lastReceiptSale,
    editingCartItemId,
    editingCartQty,
    editingCartTare,
    discountOpen,
    discountType,
    discountInput,
    subtotalKurus,
    discountKurus,
    roundingKurus,
    finalTotalKurus,
    paymentMethod,
    splitOpen,
    splitCashInput,
    splitSecondLeg,
    splitEval,
    creditNote,
    cashGivenInput,
    cashChangeKurus,
    completing,
    onOpenReceipt,
    onParkCart,
    onClearCart,
    onRecallParked,
    onDeleteParked,
    onStartEditItem,
    onEditingQtyChange,
    onEditingTareChange,
    onSaveEditItem,
    onCancelEditItem,
    onRemoveItem,
    onStepPiece,
    onOpenDiscount,
    onDiscountChange,
    onToggleSplit,
    onSplitCashChange,
    onSplitSecondLegChange,
    onPaymentMethodChange,
    onCreditNoteChange,
    onCashGivenChange,
    onCompleteSale,
  } = props;

  const needsCreditNote =
    (!splitOpen && paymentMethod === 'credit') || (splitOpen && splitSecondLeg === 'credit');
  const creditNoteMissing = needsCreditNote && !creditNote.trim();

  const completeDisabled =
    completing ||
    creditNoteMissing ||
    (splitOpen && (splitEval.cashFinalKurus === null || Boolean(splitEval.error)));

  return (
    <>
      {parkedCarts.length > 0 && (
        <div className="parked-box">
          <div className="parked-title">Bekleyen Sepetler ({parkedCarts.length})</div>
          <div className="parked-list">
            {parkedCarts.map(pc => {
              const pcTotal = pc.items.reduce((s, it) => s + it.lineTotalKurus, 0);
              const timeStr = formatDateTimeTr(pc.updatedAt).slice(11);
              const labelText = pc.label || 'Bekleyen';
              const showTime = !labelText.includes(timeStr);
              return (
                <div key={pc.id} className="parked-row">
                  <button type="button" className="parked-recall" onClick={() => onRecallParked(pc)}>
                    <span className="parked-name">{labelText}</span>
                    <span className="muted small">
                      {pc.items.length} kalem · {formatKurus(pcTotal)}{showTime ? ` · ${timeStr}` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => onDeleteParked(pc)}
                    aria-label={`${pc.label || 'Bekleyen sepet'} sil`}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="cart">
        <div className="cart-header">
          <h3>Sepet</h3>
          <div className="cart-header-actions">
            <span className="muted small">{cartItems.length} kalem</span>
            {lastReceiptSale && (
              <button type="button" className="btn small" onClick={onOpenReceipt}>
                Son İşlem (#{lastReceiptSale.saleNo})
              </button>
            )}
            {cartItems.length > 0 && (
              <>
                <button type="button" className="btn small" onClick={onParkCart}>
                  Beklet
                </button>
                <button type="button" className="btn small danger ghost" onClick={onClearCart}>
                  Temizle
                </button>
              </>
            )}
          </div>
        </div>

        {cartItems.length === 0 && <div className="empty">Sepet boş.</div>}

        {cartItems.length > 0 && (
          <ul className="cart-list">
            {cartItems.map(item => {
              const liveProd = productMap.get(item.productId);
              const priceStale =
                liveProd &&
                !item.isCustom &&
                (liveProd.unitPrice10k !== item.unitPrice10kSnapshot || liveProd.priceUnit !== item.priceUnitSnapshot);
              const isPiece = item.priceUnitSnapshot === 'piece';
              return (
                <li key={item.id} className="cart-item">
                  <div className="cart-item-main">
                    <div className="cart-item-name">
                      {item.productNameSnapshot} {priceStale && <span className="pill-warn">Eski fiyat</span>}
                    </div>
                    <div className="cart-item-meta">
                      {formatItemQty(item)} × {formatPrice10k(item.unitPrice10kSnapshot, item.priceUnitSnapshot)}
                    </div>
                    {(item.tareWeightTenths ?? 0) > 0 && item.grossWeightTenths && (
                      <div className="cart-item-tare">
                        Brüt {formatGram(item.grossWeightTenths)} − Dara {formatGram(item.tareWeightTenths!)}
                      </div>
                    )}
                    {editingCartItemId === item.id && (
                      <form className="inline-edit-row" onSubmit={e => onSaveEditItem(e, item)}>
                        <label className="inline-edit-field">
                          <span className="muted small">{isPiece ? 'Adet' : 'Brüt/Gram (g)'}</span>
                          <input
                            className="input"
                            aria-label={isPiece ? 'Yeni adet' : 'Yeni brüt veya gramaj'}
                            inputMode={isPiece ? 'numeric' : 'decimal'}
                            value={editingCartQty}
                            onChange={e => onEditingQtyChange(e.target.value)}
                            placeholder={isPiece ? 'Adet' : 'Brüt/Gram (g)'}
                          />
                        </label>
                        {!isPiece && (
                          <label className="inline-edit-field">
                            <span className="muted small">Dara (g)</span>
                            <input
                              className="input"
                              aria-label="Dara gram"
                              inputMode="decimal"
                              value={editingCartTare}
                              onChange={e => onEditingTareChange(e.target.value)}
                              placeholder="Dara (g)"
                            />
                          </label>
                        )}
                        <button type="submit" className="btn small primary">
                          Kaydet
                        </button>
                        <button type="button" className="btn small" onClick={onCancelEditItem}>
                          İptal
                        </button>
                      </form>
                    )}
                  </div>
                  <div className="cart-item-right">
                    <div className="cart-item-total">{formatKurus(item.lineTotalKurus)}</div>
                    <div className="cart-item-actions">
                      {isPiece && (
                        <>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => onStepPiece(item.id, -1)}
                            aria-label={`${item.productNameSnapshot} bir adet azalt`}
                          >
                            −1
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => onStepPiece(item.id, 1)}
                            aria-label={`${item.productNameSnapshot} bir adet artır`}
                          >
                            +1
                          </button>
                        </>
                      )}
                      {editingCartItemId !== item.id && (
                        <button type="button" className="btn small" onClick={() => onStartEditItem(item)}>
                          Düzenle
                        </button>
                      )}
                      <button type="button" className="btn small danger" onClick={() => onRemoveItem(item.id)}>
                        Sil
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {cartItems.length > 0 && (
          <div className="discount-box">
            {!discountOpen && discountType === 'none' ? (
              <button type="button" className="btn small" onClick={onOpenDiscount}>
                + İndirim Uygula
              </button>
            ) : (
              <div className="discount-row">
                <span className="label" style={{ marginBottom: 0 }}>
                  İndirim:
                </span>
                <div className="segmented">
                  <button
                    type="button"
                    className={discountType === 'none' ? 'seg active' : 'seg'}
                    aria-pressed={discountType === 'none'}
                    onClick={() => onDiscountChange('none', '')}
                  >
                    Yok
                  </button>
                  <button
                    type="button"
                    className={discountType === 'tl' ? 'seg active' : 'seg'}
                    aria-pressed={discountType === 'tl'}
                    onClick={() => onDiscountChange('tl', discountInput)}
                  >
                    TL
                  </button>
                  <button
                    type="button"
                    className={discountType === 'percent' ? 'seg active' : 'seg'}
                    aria-pressed={discountType === 'percent'}
                    onClick={() => onDiscountChange('percent', discountInput)}
                  >
                    %
                  </button>
                </div>
                {discountType !== 'none' && (
                  <input
                    className="input"
                    aria-label={discountType === 'tl' ? 'İndirim tutarı TL' : 'İndirim yüzdesi'}
                    style={{ width: 110, minHeight: 42 }}
                    inputMode="decimal"
                    placeholder={discountType === 'tl' ? 'TL' : '%'}
                    value={discountInput}
                    onChange={e => onDiscountChange(discountType, e.target.value)}
                  />
                )}
              </div>
            )}
            {(discountKurus > 0 || roundingKurus !== 0) && (
              <div className="subtotal-breakdown">
                <div>
                  Ara Toplam: <strong>{formatKurus(subtotalKurus)}</strong>
                </div>
                {discountKurus > 0 && (
                  <div>
                    İndirim: <strong style={{ color: 'var(--danger)' }}>−{formatKurus(discountKurus)}</strong>
                  </div>
                )}
                {roundingKurus !== 0 && (
                  <div>
                    Kasa Yuvarlama (Nakit):{' '}
                    <strong>
                      {roundingKurus > 0 ? '+' : ''}
                      {formatKurus(roundingKurus)}
                    </strong>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="cart-total">
          <span>Genel Toplam</span>
          <span className="cart-total-value">{formatKurus(finalTotalKurus)}</span>
        </div>

        {cartItems.length > 0 && (
          <div className="checkout-box">
            <div className="panel-header" style={{ marginBottom: 8 }}>
              <div className="label" style={{ marginBottom: 0 }}>
                Ödeme Yöntemi
              </div>
              <button type="button" className="btn small" aria-expanded={splitOpen} onClick={onToggleSplit}>
                {splitOpen ? 'Tek Ödemeye Dön' : '+ Böl (Parçalı)'}
              </button>
            </div>

            {splitOpen ? (
              <div className="split-box">
                <div className="field-row">
                  <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                    <span className="label">Nakit Payı (TL)</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      placeholder="örn. 100"
                      value={splitCashInput}
                      onChange={e => onSplitCashChange(e.target.value)}
                    />
                    {splitEval.cashFinalKurus !== null && roundingKurus !== 0 && (
                      <span className="muted small" style={{ display: 'block', marginTop: 4 }}>
                        Yuvarlanmış Nakit: <strong>{formatKurus(splitEval.cashFinalKurus)}</strong>
                      </span>
                    )}
                  </label>
                  <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                    <span className="label">2. Ödeme Bacağı</span>
                    <select
                      className="input"
                      aria-label="2. ödeme yöntemi"
                      value={splitSecondLeg}
                      onChange={e => onSplitSecondLegChange(e.target.value as SplitSecondLegMethod)}
                    >
                      <option value="card">Kart (POS)</option>
                      <option value="transfer">Havale / EFT</option>
                      {settings?.creditEnabled && <option value="credit">Veresiye (Deftere)</option>}
                    </select>
                    <span className="muted small" style={{ display: 'block', marginTop: 4 }}>
                      Kalan:{' '}
                      <strong>
                        {splitEval.secondFinalKurus !== null ? formatKurus(splitEval.secondFinalKurus) : '—'}
                      </strong>
                    </span>
                  </div>
                </div>
                {splitEval.error && (
                  <div className="inline-err" role="alert" style={{ marginTop: 8 }}>
                    {splitEval.error}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="payment-row">
                  {(
                    [
                      'cash',
                      'card',
                      'transfer',
                      ...(settings?.creditEnabled ? (['credit'] as const) : []),
                    ] as PaymentMethod[]
                  ).map(pm => (
                    <button
                      key={pm}
                      type="button"
                      className={paymentMethod === pm ? 'pay-btn active' : 'pay-btn'}
                      aria-pressed={paymentMethod === pm}
                      onClick={() => onPaymentMethodChange(pm)}
                    >
                      {PAYMENT_LABELS[pm]}
                    </button>
                  ))}
                </div>

                {paymentMethod === 'cash' && (
                  <div className="change-box">
                    <div className="change-chips">
                      <span className="muted small" style={{ fontWeight: 700 }}>
                        Verilen Nakit:
                      </span>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => onCashGivenChange((finalTotalKurus / 100).toFixed(2).replace('.', ','))}
                      >
                        Tam
                      </button>
                      {[50, 100, 200, 500].map(amt => (
                        <button
                          key={amt}
                          type="button"
                          className="btn small"
                          onClick={() => onCashGivenChange(String(amt))}
                        >
                          {amt} TL
                        </button>
                      ))}
                      <input
                        className="input"
                        aria-label="Alınan nakit tutar"
                        style={{ width: 105, minHeight: 38, padding: '4px 10px' }}
                        inputMode="decimal"
                        placeholder="Tutar"
                        value={cashGivenInput}
                        onChange={e => onCashGivenChange(e.target.value)}
                      />
                    </div>
                    {cashChangeKurus !== null && (
                      <div className="change-result" aria-live="polite">
                        {cashChangeKurus >= 0 ? (
                          <span>
                            Para Üstü: <strong style={{ color: 'var(--green)' }}>{formatKurus(cashChangeKurus)}</strong>
                          </span>
                        ) : (
                          <span style={{ color: 'var(--danger)' }}>
                            Eksik: <strong>{formatKurus(Math.abs(cashChangeKurus))}</strong>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {needsCreditNote && (
              <label className="field" style={{ marginBottom: 10 }}>
                <span className="label">Müşteri Adı / Not (Veresiye) *</span>
                <input
                  className="input"
                  placeholder="örn. Ahmet Bey (defter)"
                  value={creditNote}
                  onChange={e => onCreditNoteChange(e.target.value)}
                  maxLength={60}
                  required
                />
                {creditNoteMissing && (
                  <div className="inline-err" role="alert" style={{ marginTop: 6 }}>
                    Veresiye satışı tamamlamak için müşteri adı veya not girmelisiniz.
                  </div>
                )}
              </label>
            )}

            <button
              type="button"
              className="btn primary btn-lg complete-btn"
              onClick={onCompleteSale}
              disabled={completeDisabled}
            >
              {completing ? 'Kaydediliyor...' : `Satışı Tamamla (${formatKurus(finalTotalKurus)})`}
            </button>
          </div>
        )}

        <p className="muted small note">Sepet ve indirim bu cihazda saklanır; sayfa yenilense bile korunur.</p>
      </div>
    </>
  );
}
