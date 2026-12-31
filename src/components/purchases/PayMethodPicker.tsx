import type { CreditSettleMethod } from '../../db';
import { PAYMENT_LABELS } from '../../domain/money';

const METHODS: CreditSettleMethod[] = ['cash', 'card', 'transfer'];

export function PayMethodPicker(props: { value: CreditSettleMethod; onChange: (m: CreditSettleMethod) => void }) {
  return (
    <div className="field" role="group" aria-label="Ödeme yöntemi">
      <span className="label">Nasıl ödediniz?</span>
      <div className="chip-row" style={{ marginBottom: 6 }}>
        {METHODS.map(m => (
          <button
            key={m}
            type="button"
            className={props.value === m ? 'chip active' : 'chip'}
            aria-pressed={props.value === m}
            onClick={() => props.onChange(m)}
          >
            {PAYMENT_LABELS[m]}
          </button>
        ))}
      </div>
      {props.value === 'cash' && <div className="muted small">Nakit ödeme bugünkü kasadan gider olarak düşülür.</div>}
    </div>
  );
}
