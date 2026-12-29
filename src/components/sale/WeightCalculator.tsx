import type { Product } from '../../db';
import { formatGram, formatKurus, formatPrice10k } from '../../domain/money';
import { TouchNumpad } from '../TouchNumpad';

export type NumpadTarget = 'qty' | 'piece' | 'tare' | 'targetTl';

export function WeightCalculator(props: {
  selected: Product | null;
  isPieceSelected: boolean;
  qtyMode: 'g' | 'kg';
  qtyInput: string;
  tareInput: string;
  pieceInput: string;
  targetTlInput: string;
  targetInfo: string | null;
  tareOpen: boolean;
  reverseOpen: boolean;
  numpadOpen: boolean;
  activeNumpadTarget: NumpadTarget;
  quickWeights: number[];
  tarePresets: number[];
  parsedPieces: number | null;
  parsedGrossGramTenths: number | null;
  parsedTareGramTenths: number | null;
  tareError: string | null;
  netGramTenths: number | null;
  linePreviewKurus: number | null;
  singleTapEnabled: boolean;
  stockEnabled?: boolean;
  onQtyModeChange: (m: 'g' | 'kg') => void;
  onQtyInputChange: (v: string) => void;
  onTareInputChange: (v: string) => void;
  onPieceInputChange: (v: string) => void;
  onTargetTlInputChange: (v: string) => void;
  onFocusTarget: (t: NumpadTarget) => void;
  onQuickWeight: (grams: number) => void;
  onQuickPiece: (count: number) => void;
  onToggleTare: () => void;
  onToggleReverse: () => void;
  onToggleNumpad: () => void;
  onCalcTarget: (e?: React.FormEvent) => void;
  onAddToCart: (e?: React.FormEvent) => void;
  onScrollToCatalog: () => void;
}) {
  const {
    selected,
    isPieceSelected,
    qtyMode,
    qtyInput,
    tareInput,
    pieceInput,
    targetTlInput,
    targetInfo,
    tareOpen,
    reverseOpen,
    numpadOpen,
    activeNumpadTarget,
    quickWeights,
    tarePresets,
    parsedPieces,
    parsedGrossGramTenths,
    parsedTareGramTenths,
    tareError,
    netGramTenths,
    linePreviewKurus,
    singleTapEnabled,
    stockEnabled,
    onQtyModeChange,
    onQtyInputChange,
    onTareInputChange,
    onPieceInputChange,
    onTargetTlInputChange,
    onFocusTarget,
    onQuickWeight,
    onQuickPiece,
    onToggleTare,
    onToggleReverse,
    onToggleNumpad,
    onCalcTarget,
    onAddToCart,
    onScrollToCatalog,
  } = props;

  const effectiveTarget: NumpadTarget = isPieceSelected
    ? 'piece'
    : activeNumpadTarget === 'piece'
      ? 'qty'
      : activeNumpadTarget;

  const numpadValue =
    effectiveTarget === 'piece'
      ? pieceInput
      : effectiveTarget === 'tare'
        ? tareInput
        : effectiveTarget === 'targetTl'
          ? targetTlInput
          : qtyInput;

  const handleNumpadChange = (val: string) => {
    if (effectiveTarget === 'piece') onPieceInputChange(val);
    else if (effectiveTarget === 'tare') onTareInputChange(val);
    else if (effectiveTarget === 'targetTl') onTargetTlInputChange(val);
    else onQtyInputChange(val);
  };

  const numpadTargetLabel =
    effectiveTarget === 'piece'
      ? 'Adet'
      : effectiveTarget === 'tare'
        ? 'Dara (g)'
        : effectiveTarget === 'targetTl'
          ? 'Hedef Tutar (TL)'
          : `Miktar (${qtyMode === 'g' ? 'g' : 'kg'})`;

  const canAdd = isPieceSelected ? Boolean(parsedPieces) : Boolean(netGramTenths) && !tareError;

  return (
    <>
      <div className="panel-header">
        <h2>Hesapla</h2>
        <div className="banner-actions">
          {selected && (
            <span className="muted small">
              Seçili: <strong>{selected.name}</strong>
            </span>
          )}
          <button type="button" className="btn small mobile-only-inline" onClick={onScrollToCatalog}>
            ↑ Ürünlere Dön
          </button>
        </div>
      </div>

      {!selected && <div className="empty">Hesaplamak için ürün listesinden bir ürün seçin.</div>}

      {selected && (
        <form className="calc-box" onSubmit={onAddToCart}>
          <div className="selected-info">
            <div>
              <div className="selected-name">{selected.name}</div>
              {stockEnabled && selected.trackStock && (
                <div className="muted small">
                  Kalan stok: {selected.priceUnit === 'piece' ? `${selected.stockQty ?? 0} adet` : formatGram(selected.stockQty ?? 0)}
                </div>
              )}
            </div>
            <div className="selected-price">{formatPrice10k(selected.unitPrice10k, selected.priceUnit)}</div>
          </div>

          {isPieceSelected ? (
            <>
              <div className="quick-weights">
                {[1, 2, 5, 10].map(cnt => (
                  <button key={cnt} type="button" className="qw" onClick={() => onQuickPiece(cnt)}>
                    {cnt} adet
                  </button>
                ))}
              </div>
              <label className="field" style={{ marginBottom: 0 }}>
                <span className="label">Adet</span>
                <input
                  className="input input-lg"
                  inputMode={numpadOpen ? 'none' : 'numeric'}
                  placeholder="örn. 3"
                  value={pieceInput}
                  onFocus={() => onFocusTarget('piece')}
                  onChange={e => onPieceInputChange(e.target.value)}
                />
              </label>
              <div className="toggle-row">
                <button
                  type="button"
                  className="btn small"
                  aria-expanded={numpadOpen}
                  onClick={onToggleNumpad}
                >
                  {numpadOpen ? 'Tuşları Gizle' : 'Tuş Takımı'}
                </button>
              </div>
              {numpadOpen && (
                <TouchNumpad
                  value={numpadValue}
                  onChange={handleNumpadChange}
                  targetLabel={numpadTargetLabel}
                  confirmLabel="Ekle"
                  onConfirm={() => onAddToCart()}
                  confirmDisabled={!canAdd}
                  allowDecimal={false}
                />
              )}
            </>
          ) : (
            <>
              <div className="mode-row">
                <span className="label">Miktar birimi:</span>
                <div className="segmented">
                  <button
                    type="button"
                    className={qtyMode === 'g' ? 'seg active' : 'seg'}
                    aria-pressed={qtyMode === 'g'}
                    onClick={() => onQtyModeChange('g')}
                  >
                    Gram (g)
                  </button>
                  <button
                    type="button"
                    className={qtyMode === 'kg' ? 'seg active' : 'seg'}
                    aria-pressed={qtyMode === 'kg'}
                    onClick={() => onQtyModeChange('kg')}
                  >
                    Kilogram (kg)
                  </button>
                </div>
              </div>

              <div className="quick-weights">
                {quickWeights.map((g, idx) => (
                  <button key={`${g}-${idx}`} type="button" className="qw" onClick={() => onQuickWeight(g)}>
                    {g >= 1000 ? `${(g / 1000).toString().replace('.', ',')} kg` : `${g} g`}
                    {singleTapEnabled && !parsedTareGramTenths ? ' ⚡' : ''}
                  </button>
                ))}
              </div>

              <label className="field" style={{ marginBottom: 0 }}>
                <span className="label">Miktar ({qtyMode === 'g' ? 'gram' : 'kg'})</span>
                <input
                  className="input input-lg"
                  inputMode={numpadOpen ? 'none' : 'decimal'}
                  placeholder={qtyMode === 'g' ? 'örn. 250 veya 125,5' : 'örn. 1,25'}
                  value={qtyInput}
                  onFocus={() => onFocusTarget('qty')}
                  onChange={e => onQtyInputChange(e.target.value)}
                />
              </label>

              <div className="toggle-row">
                <button
                  type="button"
                  className="btn small"
                  aria-expanded={tareOpen}
                  onClick={onToggleTare}
                >
                  {tareOpen ? 'Darayı Kaldır' : '+ Dara (Kap)'}
                  {parsedTareGramTenths ? ` (${formatGram(parsedTareGramTenths)})` : ''}
                </button>
                <button
                  type="button"
                  className="btn small"
                  aria-expanded={reverseOpen}
                  onClick={onToggleReverse}
                >
                  {reverseOpen ? 'Ters Hesabı Gizle' : 'Tutara Göre Gramaj'}
                </button>
                <button
                  type="button"
                  className="btn small"
                  aria-expanded={numpadOpen}
                  onClick={onToggleNumpad}
                >
                  {numpadOpen ? 'Tuşları Gizle' : 'Tuş Takımı'}
                </button>
              </div>

              {tareOpen && (
                <div className="tare-panel">
                  <div className="tare-presets">
                    <button
                      type="button"
                      className={!tareInput || tareInput === '0' ? 'chip active' : 'chip'}
                      onClick={() => onTareInputChange('0')}
                    >
                      0 g
                    </button>
                    {tarePresets.map((tp, idx) => (
                      <button
                        key={`${tp}-${idx}`}
                        type="button"
                        className={tareInput === String(tp) ? 'chip active' : 'chip'}
                        onClick={() => onTareInputChange(String(tp))}
                      >
                        {tp} g
                      </button>
                    ))}
                  </div>
                  <label className="field" style={{ marginBottom: 0, marginTop: 8 }}>
                    <span className="label">Dara (g)</span>
                    <input
                      className="input"
                      inputMode={numpadOpen ? 'none' : 'decimal'}
                      placeholder="0"
                      value={tareInput}
                      onFocus={() => onFocusTarget('tare')}
                      onChange={e => onTareInputChange(e.target.value)}
                    />
                  </label>
                </div>
              )}

              {numpadOpen && (
                <TouchNumpad
                  value={numpadValue}
                  onChange={handleNumpadChange}
                  targetLabel={numpadTargetLabel}
                  confirmLabel={effectiveTarget === 'targetTl' ? 'Hesapla' : 'Ekle'}
                  onConfirm={() => {
                    if (effectiveTarget === 'targetTl') onCalcTarget();
                    else onAddToCart();
                  }}
                  confirmDisabled={effectiveTarget === 'targetTl' ? !targetTlInput.trim() : !canAdd}
                  allowDecimal
                />
              )}

              {tareError && (
                <div className="inline-err" role="alert">
                  {tareError}
                </div>
              )}

              {!tareError &&
                parsedTareGramTenths !== null &&
                parsedTareGramTenths > 0 &&
                parsedGrossGramTenths &&
                netGramTenths && (
                  <div className="tare-summary">
                    Brüt {formatGram(parsedGrossGramTenths)} − Dara {formatGram(parsedTareGramTenths)} ={' '}
                    <strong>Net {formatGram(netGramTenths)}</strong>
                  </div>
                )}
            </>
          )}

          {!isPieceSelected && reverseOpen && (
            <div className="reverse-box">
              <div className="reverse-title">Ters hesaplama (tutara göre gramaj)</div>
              <div className="reverse-row">
                <input
                  className="input"
                  inputMode={numpadOpen ? 'none' : 'decimal'}
                  aria-label="Hedef tutar TL"
                  placeholder="Hedef tutar (TL) örn. 100"
                  value={targetTlInput}
                  onFocus={() => onFocusTarget('targetTl')}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onCalcTarget();
                    }
                  }}
                  onChange={e => onTargetTlInputChange(e.target.value)}
                />
                <button type="button" className="btn" onClick={() => onCalcTarget()}>
                  Hesapla
                </button>
              </div>
              {targetInfo && <div className="target-info">{targetInfo}</div>}
            </div>
          )}

          {stockEnabled &&
            selected.trackStock &&
            ((isPieceSelected && parsedPieces !== null && parsedPieces > (selected.stockQty ?? 0)) ||
              (!isPieceSelected && netGramTenths !== null && netGramTenths > (selected.stockQty ?? 0))) && (
              <div className="inline-err" role="alert">
                Stok yetersiz: Mevcut{' '}
                {selected.priceUnit === 'piece'
                  ? `${selected.stockQty ?? 0} adet`
                  : formatGram(selected.stockQty ?? 0)}
              </div>
            )}

          <div className="preview" aria-live="polite">
            <span className="preview-label">Satır tutarı</span>
            <span className="preview-value">
              {linePreviewKurus !== null && !tareError ? formatKurus(linePreviewKurus) : '—'}
            </span>
          </div>

          <button type="submit" className="btn primary btn-lg" disabled={!canAdd}>
            Sepete Ekle
          </button>
        </form>
      )}
    </>
  );
}
