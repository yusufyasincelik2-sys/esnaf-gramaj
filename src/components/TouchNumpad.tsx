export function TouchNumpad(props: {
  value: string;
  onChange: (next: string) => void;
  targetLabel: string;
  confirmLabel: string;
  onConfirm: () => void;
  confirmDisabled?: boolean;
  allowDecimal?: boolean;
}) {
  const { value, onChange, targetLabel, confirmLabel, onConfirm, confirmDisabled = false, allowDecimal = true } = props;

  const pressKey = (key: string) => {
    if (key === 'clear') {
      onChange('');
      return;
    }
    if (key === 'back') {
      onChange(value.slice(0, -1));
      return;
    }
    if (key === ',') {
      if (!allowDecimal) return;
      if (value.includes(',') || value.includes('.')) return;
      onChange(value ? `${value},` : '0,');
      return;
    }
    onChange(`${value}${key}`);
  };

  const keepFocus = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div className="numpad-wrap" role="group" aria-label="Sayısal tuş takımı">
      <div className="numpad-target-bar">
        <span>
          Yazılan alan: <strong>{targetLabel}</strong>
        </span>
        <span className="muted small">{value || '0'}</span>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {targetLabel}: {value || 'boş'}
      </div>

      <div className="numpad">
        {digits.map(k => (
          <button
            key={k}
            type="button"
            className="numpad-key"
            onMouseDown={keepFocus}
            onClick={() => pressKey(k)}
          >
            {k}
          </button>
        ))}
        <button
          type="button"
          className="numpad-key fn"
          aria-label="Temizle"
          onMouseDown={keepFocus}
          onClick={() => pressKey('clear')}
        >
          C
        </button>
        <button
          type="button"
          className="numpad-key"
          onMouseDown={keepFocus}
          onClick={() => pressKey('0')}
        >
          0
        </button>
        <button
          type="button"
          className="numpad-key fn"
          aria-label="Virgül"
          disabled={!allowDecimal}
          onMouseDown={keepFocus}
          onClick={() => pressKey(',')}
        >
          ,
        </button>
      </div>

      <div className="numpad-actions">
        <button
          type="button"
          className="numpad-key fn"
          aria-label="Sil"
          onMouseDown={keepFocus}
          onClick={() => pressKey('back')}
        >
          ⌫ Sil
        </button>
        <button
          type="button"
          className="numpad-key confirm"
          disabled={confirmDisabled}
          onMouseDown={keepFocus}
          onClick={onConfirm}
        >
          ✓ {confirmLabel}
        </button>
      </div>
    </div>
  );
}
