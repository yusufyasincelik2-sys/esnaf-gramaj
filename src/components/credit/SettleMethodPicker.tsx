import type { CreditSettleMethod } from '../../db';
import { PAYMENT_LABELS } from '../../domain/money';

const METHODS: CreditSettleMethod[] = ['cash', 'card', 'transfer'];

export function SettleMethodPicker(props: { value: CreditSettleMethod; onChange: (m: CreditSettleMethod) => void }) {
  return (
    <>
      <div className="label" style={{ marginBottom: 8 }}>Tahsilat Yöntemi</div>
      <div className="payment-row" style={{ marginBottom: 14 }}>
        {METHODS.map(m => (
          <button
            key={m}
            type="button"
            className={props.value === m ? 'pay-btn active' : 'pay-btn'}
            aria-pressed={props.value === m}
            onClick={() => props.onChange(m)}
          >
            {PAYMENT_LABELS[m]}
          </button>
        ))}
      </div>
    </>
  );
}
