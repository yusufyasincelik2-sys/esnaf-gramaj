import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  type CreditSettleMethod,
  type Purchase,
  type Settings,
  type Supplier,
  type SupplierPayment,
} from '../../db';
import { PAYMENT_LABELS, formatGram, formatKurus, parseKurusInput } from '../../domain/money';
import {
  addSupplierPayment,
  calcSupplierBalance,
  cancelPurchase,
  cancelSupplierPayment,
  deleteSupplier,
  setSupplierActive,
  updateSupplier,
} from '../../services/supplierService';
import { formatDateTimeTr } from '../../utils/date';
import type { ConfirmOptions } from '../ConfirmModal';
import { PayMethodPicker } from './PayMethodPicker';

const PAGE_SIZE = 30;

type Entry = { at: number } & (
  | { kind: 'purchase'; purchase: Purchase }
  | { kind: 'payment'; payment: SupplierPayment }
);

const toEditableTl = (kurus: number) => `${Math.trunc(kurus / 100)},${String(kurus % 100).padStart(2, '0')}`;

export function SupplierDetail(props: {
  supplier: Supplier;
  settings?: Settings;
  onBack: () => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { supplier, settings, onBack, onOk, onErr, askConfirm } = props;
  const records = useLiveQuery(
    async () => ({
      purchases: await db.purchases.where('supplierId').equals(supplier.id).toArray(),
      payments: await db.supplierPayments.where('supplierId').equals(supplier.id).toArray(),
    }),
    [supplier.id],
  );
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<CreditSettleMethod>('cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(supplier.name);
  const [phone, setPhone] = useState(supplier.phone ?? '');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const purchases = records?.purchases ?? [];
  const payments = records?.payments ?? [];
  const balance = calcSupplierBalance(purchases, payments);
  const entries: Entry[] = [
    ...payments.map(payment => ({ kind: 'payment' as const, at: payment.createdAt, payment })),
    ...purchases.map(purchase => ({ kind: 'purchase' as const, at: purchase.createdAt, purchase })),
  ].sort((a, b) => b.at - a.at);

  /** The action may return its own success text. */
  const run = async (action: () => Promise<string | void>, okText: string, fallback: string): Promise<boolean> => {
    if (saving) return false;
    setSaving(true);
    try {
      onOk((await action()) || okText);
      return true;
    } catch (err) {
      onErr(err instanceof Error ? err.message : fallback);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountKurus = parseKurusInput(amount);
    if (!amountKurus) return onErr('Geçerli bir ödeme tutarı girin.');
    const ok = await run(
      async () => {
        await addSupplierPayment({
          supplierId: supplier.id,
          amountKurus,
          method,
          note,
          dayStartHour: settings?.dayStartHour,
        });
      },
      `${supplier.name}: ${formatKurus(amountKurus)} ödendi (${PAYMENT_LABELS[method]}).`,
      'Ödeme kaydedilemedi.',
    );
    if (ok) {
      setAmount('');
      setNote('');
    }
  };

  const returnedText = (kurus: number) => (kurus > 0 ? ` ${formatKurus(kurus)} bugünkü kasaya geri yazıldı.` : '');

  const handleCancelPayment = (p: SupplierPayment) =>
    askConfirm(
      {
        title: 'Ödeme İptali',
        message: `${formatKurus(p.amountKurus)} ödeme iptal edilsin mi?\nTutar toptancıya borcunuza geri eklenir, kayıt iptal olarak kalır.${p.method === 'cash' ? ' Nakit tutar kasaya geri yazılır.' : ''}`,
        confirmLabel: 'Ödemeyi İptal Et',
        danger: true,
      },
      () =>
        void run(
          async () => `Ödeme iptal edildi.${returnedText(await cancelSupplierPayment(p.id, settings?.dayStartHour))}`,
          'Ödeme iptal edildi.',
          'Ödeme iptal edilemedi.',
        ),
    );

  const handleCancelPurchase = (p: Purchase) =>
    askConfirm(
      {
        title: 'Mal Alışı İptali',
        message: `${formatKurus(p.totalKurus)} tutarındaki alış iptal edilsin mi?\nEklenen stok düşülür, alış fiyatı sonradan değişmediyse eskisine döner ve bu alışla birlikte yapılan ödeme de iptal edilir. Sonradan yaptığınız ödemeler alacağınız olarak kalır.`,
        confirmLabel: 'Alışı İptal Et',
        danger: true,
      },
      () =>
        void run(
          async () => {
            const { cashReturnedKurus, stockNotReversed } = await cancelPurchase(p.id, settings?.dayStartHour);
            const stockText =
              stockNotReversed.length > 0
                ? ` Stok kaydı bulunamadığı için stoğu değişmeyenler: ${stockNotReversed.join(', ')}. Stoğu kontrol edin.`
                : '';
            return `Alış iptal edildi.${returnedText(cashReturnedKurus)}${stockText}`;
          },
          'Alış iptal edildi.',
          'Alış iptal edilemedi.',
        ),
    );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await run(
      () => updateSupplier(supplier.id, { name, phone }),
      'Toptancı güncellendi.',
      'Toptancı güncellenemedi.',
    );
    if (ok) setEditing(false);
  };

  const handleDelete = () =>
    askConfirm(
      { title: 'Toptancıyı Sil', message: `${supplier.name} silinsin mi?`, confirmLabel: 'Sil', danger: true },
      () => void run(() => deleteSupplier(supplier.id), 'Toptancı silindi.', 'Toptancı silinemedi.'),
    );

  return (
    <div className="two-col">
      <section className="panel">
        <div className="panel-header">
          <h2 style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{supplier.name}</h2>
          <button type="button" className="btn small" onClick={onBack}>
            ← Toptancılar
          </button>
        </div>
        <div className="stat-card stat-main">
          <div className="stat-label">{balance < 0 ? 'Toptancıdan Alacağınız' : 'Toptancıya Borcunuz'}</div>
          <div className="stat-value">{formatKurus(Math.abs(balance))}</div>
          {balance < 0 && <div className="stat-sub">Sonraki alışlarda borcunuzdan kendiliğinden düşer.</div>}
          {supplier.phone && <div className="stat-sub">{supplier.phone}</div>}
        </div>

        <h3 style={{ margin: '18px 0 10px' }}>Ödeme Yap</h3>
        {balance <= 0 ? (
          <div className="empty">Ödenecek borç yok.</div>
        ) : (
          <form onSubmit={e => void handlePayment(e)}>
            <div className="field">
              <label className="label" htmlFor="supplier-amount">
                Tutar (TL)
              </label>
              <div className="field-row">
                <input
                  id="supplier-amount"
                  className="input"
                  style={{ flex: 1, width: 'auto', minWidth: 120 }}
                  inputMode="decimal"
                  placeholder="örn. 500"
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                />
                <button type="button" className="btn" onClick={() => setAmount(toEditableTl(balance))}>
                  Tamamı
                </button>
              </div>
            </div>
            <PayMethodPicker value={method} onChange={setMethod} />
            <label className="field">
              <span className="label">Not (isteğe bağlı)</span>
              <input className="input" value={note} maxLength={60} onChange={e => setNote(e.target.value)} />
            </label>
            <button type="submit" className="btn primary btn-lg" style={{ width: '100%' }} disabled={saving}>
              Ödemeyi Kaydet
            </button>
          </form>
        )}

        <div className="divider" />
        {editing ? (
          <form onSubmit={e => void handleSave(e)}>
            <label className="field">
              <span className="label">Ad *</span>
              <input className="input" value={name} maxLength={60} onChange={e => setName(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Telefon</span>
              <input className="input" type="tel" value={phone} maxLength={30} onChange={e => setPhone(e.target.value)} />
            </label>
            <div className="form-actions">
              <button type="submit" className="btn primary" disabled={saving}>
                Kaydet
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setName(supplier.name);
                  setPhone(supplier.phone ?? '');
                  setEditing(false);
                }}
              >
                Vazgeç
              </button>
            </div>
          </form>
        ) : (
          <div className="form-actions">
            <button type="button" className="btn small" onClick={() => setEditing(true)}>
              Bilgileri Düzenle
            </button>
            {records &&
              (entries.length === 0 ? (
                <button type="button" className="btn small danger" disabled={saving} onClick={handleDelete}>
                  Sil
                </button>
              ) : (
                <button
                  type="button"
                  className="btn small"
                  disabled={saving}
                  onClick={() =>
                    void run(
                      () => setSupplierActive(supplier.id, !supplier.isActive),
                      supplier.isActive ? 'Toptancı pasife alındı.' : 'Toptancı yeniden aktif.',
                      'Toptancı güncellenemedi.',
                    )
                  }
                >
                  {supplier.isActive ? 'Pasife Al' : 'Aktif Et'}
                </button>
              ))}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Alışlar ve Ödemeler</h2>
        </div>
        {records && entries.length === 0 && <div className="empty">Henüz hareket yok.</div>}
        <div className="list">
          {entries.slice(0, visibleCount).map(e => {
            const record = e.kind === 'purchase' ? e.purchase : e.payment;
            const cancelled = Boolean(record.cancelledAt);
            return (
              <div key={record.id} className={`list-row ${cancelled ? 'sale-cancelled' : ''}`}>
                <div className="list-main">
                  <div className="list-title">
                    {e.kind === 'purchase' ? 'Mal alışı' : 'Ödeme'}
                    {e.kind === 'payment' && <span className="pill-pay">{PAYMENT_LABELS[e.payment.method]}</span>}
                    {cancelled && <span className="pill-cancel">İptal</span>}
                  </div>
                  <div className="list-sub">
                    <span>{formatDateTimeTr(record.createdAt)}</span>
                    {e.kind === 'payment' && e.payment.purchaseId && <span>Alışla birlikte</span>}
                    {record.note && <span>{record.note}</span>}
                    {e.kind === 'purchase' && (
                      <ul className="purchase-items">
                        {e.purchase.items.map(it => (
                          <li key={it.id}>
                            {it.productNameSnapshot}: {it.unit === 'piece' ? `${it.quantity} adet` : formatGram(it.quantity)} ·{' '}
                            {formatKurus(it.lineTotalKurus)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
                <div className="sale-row-right" style={{ flex: '0 0 auto', width: 'auto', textAlign: 'right' }}>
                  <div className={`sale-row-total ${cancelled ? 'strike' : ''}`}>
                    {e.kind === 'purchase'
                      ? `+${formatKurus(e.purchase.totalKurus)}`
                      : `−${formatKurus(e.payment.amountKurus)}`}
                  </div>
                  {!cancelled && (
                    <button
                      type="button"
                      className="btn small danger"
                      disabled={saving}
                      onClick={() => (e.kind === 'purchase' ? handleCancelPurchase(e.purchase) : handleCancelPayment(e.payment))}
                    >
                      İptal Et
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {entries.length > visibleCount && (
          <button type="button" className="btn" onClick={() => setVisibleCount(c => c + PAGE_SIZE)}>
            Daha Fazla Göster ({entries.length - visibleCount} kaldı)
          </button>
        )}
      </section>
    </div>
  );
}
