export function CreditLimitField(props: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <label>
        <span className="label">Veresiye limiti (TL)</span>
        <input
          className="input"
          inputMode="decimal"
          value={props.value}
          maxLength={16}
          placeholder="örn. 1.250"
          onChange={e => props.onChange(e.target.value)}
        />
      </label>
      <div className="muted small credit-limit-hint">Boş bırakırsanız limit olmaz. 0 yazarsanız her veresiyede sorulur.</div>
    </div>
  );
}
