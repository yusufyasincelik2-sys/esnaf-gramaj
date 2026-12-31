import { useState } from 'react';
import type { CashMovement, CashMovementType } from '../../db';
import { formatKurus, parseKurusInput } from '../../domain/money';
import { addCashMovement, cancelCashMovement, type CashDay } from '../../services/cashService';
import { formatDateTimeTr } from '../../utils/date';
import type { ConfirmOptions } from '../ConfirmModal';

const LABELS: Record<CashMovementType, string> = {
  expense: 'Gider',
  withdrawal: 'Kasadan Al',
  deposit: 'Kasaya Koy',
  refund: 'İade',
};
const TYPES = ['expense', 'withdrawal', 'deposit'] as const;
const EXPENSE_PRESETS = ['Toptancı', 'Fatura', 'Yemek', 'Nakliye', 'Poşet'];

export function CashMovements(props: {
  cash: CashDay;
  monthExpensesKurus: number;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { cash, monthExpensesKurus, onOk, onErr, askConfirm } = props;
  const [type, setType] = useState<(typeof TYPES)[number]>('expense');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const amountKurus = parseKurusInput(amount);
    if (!amountKurus) return onErr('Geçerli bir tutar girin.');
    setSaving(true);
    try {
      await addCashMovement({ type, amountKurus, note, businessDay: cash.businessDay });
      setAmount('');
      setNote('');
      onOk(`${LABELS[type]}: ${formatKurus(amountKurus)} kaydedildi.`);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Kayıt eklenemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = (m: CashMovement) =>
    askConfirm(
      {
        title: 'Kasa Kaydını İptal Et',
        message:
          m.type === 'refund'
            ? `${formatKurus(m.amountKurus)} iade kaydı iptal edilsin mi?\nMüşteriye parayı geri vermediyseniz iptal edin.`
            : `${LABELS[m.type]} ${formatKurus(m.amountKurus)} iptal edilsin mi?\nKayıt listede iptal olarak kalır.`,
        confirmLabel: 'Kaydı İptal Et',
        danger: true,
      },
      async () => {
        try {
          await cancelCashMovement(m.id);
          onOk('Kasa kaydı iptal edildi.');
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Kayıt iptal edilemedi.');
        }
      },
    );

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Gider ve Kasa Hareketi</h2>
      </div>
      {cash.locked ? (
        <div className="empty">Bu gün kapatıldığı için yeni kayıt eklenemez.</div>
      ) : (
        <form onSubmit={e => void handleSubmit(e)}>
          <div className="chip-row">
            {TYPES.map(t => (
              <button
                key={t}
                type="button"
                className={type === t ? 'chip active' : 'chip'}
                aria-pressed={type === t}
                onClick={() => setType(t)}
              >
                {LABELS[t]}
              </button>
            ))}
          </div>
          <label className="field">
            <span className="label">Tutar (TL, nakit)</span>
            <input
              className="input"
              inputMode="decimal"
              placeholder="örn. 350"
              value={amount}
              onChange={e => setAmount(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="label">{type === 'expense' ? 'Ne için? *' : 'Not (isteğe bağlı)'}</span>
            <input className="input" maxLength={60} value={note} onChange={e => setNote(e.target.value)} />
          </label>
          {type === 'expense' && (
            <div className="chip-row">
              {EXPENSE_PRESETS.map(p => (
                <button key={p} type="button" className="btn small" onClick={() => setNote(p)}>
                  {p}
                </button>
              ))}
            </div>
          )}
          <button type="submit" className="btn primary" disabled={saving}>
            Kaydet
          </button>
        </form>
      )}

      <p className="muted small note">
        Bu ayın gideri: <strong>{formatKurus(monthExpensesKurus)}</strong>. Yalnızca kasadan nakit çıkan giderler yazılır;
        tahmini kârdan düşülmez.
      </p>
      <div className="list">
        {cash.movements.map(m => (
          <div key={m.id} className={`list-row ${m.cancelledAt ? 'sale-cancelled' : ''}`}>
            <div className="list-main">
              <div className="list-title">
                {LABELS[m.type]}
                {m.cancelledAt && <span className="pill-cancel">İptal</span>}
              </div>
              <div className="list-sub">
                <span>{formatDateTimeTr(m.createdAt)}</span>
                {m.note && <span>{m.note}</span>}
                {m.supplierPaymentId && m.type === 'expense' && !m.cancelledAt && !cash.locked && (
                  <span>İptal için: Ürünler → Mal Alışı ve Toptancı</span>
                )}
              </div>
            </div>
            <div className="sale-row-right">
              <div className={`sale-row-total ${m.cancelledAt ? 'strike' : ''}`}>
                {m.type === 'deposit' ? '+' : '−'}
                {formatKurus(m.amountKurus)}
              </div>
              {!m.cancelledAt && !cash.locked && !m.supplierPaymentId && (
                <button type="button" className="btn small danger" onClick={() => handleCancel(m)}>
                  İptal Et
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
