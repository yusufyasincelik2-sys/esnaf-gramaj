import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type CreditPayment, type CreditSettleMethod, type Customer, type Sale, type Settings } from '../../db';
import { PAYMENT_LABELS, formatKurus, parseKurusInput } from '../../domain/money';
import {
  addCreditPayment,
  calcCustomerCredit,
  cancelCreditPayment,
  deleteCustomer,
  moveCreditSale,
  setCustomerActive,
  updateCustomer,
} from '../../services/creditService';
import { useToday } from '../../hooks/useToday';
import { getSaleCreditKurus } from '../../services/saleService';
import { formatDateTimeTr } from '../../utils/date';
import { copyTextSafely } from '../../utils/download';
import { whatsAppPhone } from '../../utils/phone';
import type { ConfirmOptions } from '../ConfirmModal';
import { Modal } from '../Modal';
import { CreditLimitField } from './CreditLimitField';
import { CreditFacts } from './CreditFacts';
import { formatLimitInput, parseLimitInput } from './creditLimitInput';
import { CustomerPicker } from './CustomerPicker';
import { SettleMethodPicker } from './SettleMethodPicker';

const PAGE_SIZE = 30;

type Entry = { at: number } & ({ kind: 'sale'; sale: Sale } | { kind: 'payment'; payment: CreditPayment });

export function CustomerDetail(props: {
  customer: Customer;
  settings?: Settings;
  onBack: () => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { customer, settings, onBack, onOk, onErr, askConfirm } = props;
  const sales = useLiveQuery(() => db.sales.where('customerId').equals(customer.id).toArray(), [customer.id], [] as Sale[]);
  const payments = useLiveQuery(
    () => db.creditPayments.where('customerId').equals(customer.id).toArray(),
    [customer.id],
    [] as CreditPayment[],
  );
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<CreditSettleMethod>('cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [limit, setLimit] = useState('');
  const [movingSale, setMovingSale] = useState<Sale | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const today = useToday(settings?.dayStartHour ?? 0);
  const credit = calcCustomerCredit(sales, payments);
  const balance = credit.balanceKurus;
  const entries: Entry[] = [
    ...sales.map(sale => ({ kind: 'sale' as const, at: sale.createdAt, sale })),
    ...payments.map(payment => ({ kind: 'payment' as const, at: payment.createdAt, payment })),
  ].sort((a, b) => b.at - a.at);

  const run = async (action: () => Promise<unknown>, okText: string, fallback: string): Promise<boolean> => {
    try {
      await action();
      onOk(okText);
      return true;
    } catch (err) {
      onErr(err instanceof Error ? err.message : fallback);
      return false;
    }
  };

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const amountKurus = parseKurusInput(amount);
    if (!amountKurus) {
      onErr('Geçerli bir tahsilat tutarı girin.');
      return;
    }
    setSaving(true);
    const ok = await run(
      () => addCreditPayment({ customerId: customer.id, amountKurus, method, note, dayStartHour: settings?.dayStartHour }),
      `${customer.name}: ${formatKurus(amountKurus)} tahsil edildi (${PAYMENT_LABELS[method]}).`,
      'Tahsilat kaydedilemedi.',
    );
    setSaving(false);
    if (ok) {
      setAmount('');
      setNote('');
    }
  };

  const handleCancelPayment = (p: CreditPayment) =>
    askConfirm(
      {
        title: 'Tahsilat İptali',
        message: `${formatKurus(p.amountKurus)} tahsilat iptal edilsin mi?\nTutar müşterinin borcuna geri eklenir, kayıt dökümde iptal olarak kalır. Nakit alındığı gün kapatıldıysa iade bugünkü kasadan düşülür.`,
        confirmLabel: 'Tahsilatı İptal Et',
        danger: true,
      },
      () => void run(() => cancelCreditPayment(p.id, settings?.dayStartHour), 'Tahsilat iptal edildi.', 'Tahsilat iptal edilemedi.'),
    );

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const save = async () => updateCustomer(customer.id, { name, phone, creditLimitKurus: parseLimitInput(limit) });
    if (await run(save, 'Müşteri güncellendi.', 'Müşteri güncellenemedi.')) setEditing(false);
  };

  const startEditing = () => {
    setName(customer.name);
    setPhone(customer.phone ?? '');
    setLimit(formatLimitInput(customer.creditLimitKurus));
    setEditing(true);
  };

  const handleDelete = () =>
    askConfirm(
      { title: 'Müşteriyi Sil', message: `${customer.name} silinsin mi?`, confirmLabel: 'Sil', danger: true },
      () => void run(() => deleteCustomer(customer.id), 'Müşteri silindi.', 'Müşteri silinemedi.'),
    );

  const summaryText = () => {
    const shop = settings?.businessName?.trim();
    return [
      `Merhaba ${customer.name},`,
      `${shop ? `${shop} ` : ''}veresiye hesabınızda kalan borç: ${formatKurus(balance)}.`,
      `Tarih: ${formatDateTimeTr(Date.now())}`,
    ].join('\n');
  };

  const handleWhatsApp = () => {
    const target = whatsAppPhone(customer.phone);
    window.open(`https://wa.me/${target}?text=${encodeURIComponent(summaryText())}`, '_blank', 'noopener,noreferrer');
  };

  const handleCopy = async () => {
    if (await copyTextSafely(summaryText())) onOk('Borç özeti panoya kopyalandı.');
    else onErr('Panoya kopyalanamadı.');
  };

  return (
    <>
      <div className="two-col">
        <section className="panel">
          <div className="panel-header">
            <h2>{customer.name}</h2>
            <button type="button" className="btn small" onClick={onBack}>
              ← Müşteriler
            </button>
          </div>
          <div className="stat-card stat-main">
            <div className="stat-label">{balance < 0 ? 'Müşteri Alacaklı' : 'Kalan Borç'}</div>
            <div className="stat-value">{formatKurus(Math.abs(balance))}</div>
            {customer.phone && <div className="stat-sub">{customer.phone}</div>}
          </div>
          <div className="credit-detail-facts">
            <CreditFacts customer={customer} credit={credit} today={today} showLimit />
          </div>

          <h3 style={{ margin: '18px 0 10px' }}>Tahsilat Al</h3>
          {balance <= 0 ? (
            <div className="empty">Tahsil edilecek borç yok.</div>
          ) : (
            <form onSubmit={e => void handlePayment(e)}>
              <div className="field">
                <label className="label" htmlFor="credit-amount">
                  Tutar (TL)
                </label>
                <div className="field-row">
                  <input
                    id="credit-amount"
                    className="input"
                    style={{ flex: 1, width: 'auto', minWidth: 120 }}
                    inputMode="decimal"
                    placeholder="örn. 200"
                    value={amount}
                    onChange={e => setAmount(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setAmount((balance / 100).toFixed(2).replace('.', ','))}
                  >
                    Tamamı
                  </button>
                </div>
              </div>
              <SettleMethodPicker value={method} onChange={setMethod} />
              <label className="field">
                <span className="label">Not (isteğe bağlı)</span>
                <input className="input" value={note} maxLength={60} onChange={e => setNote(e.target.value)} />
              </label>
              <button type="submit" className="btn primary btn-lg" style={{ width: '100%' }} disabled={saving}>
                Tahsilatı Kaydet
              </button>
            </form>
          )}

          <div className="divider" />
          {balance > 0 && (
            <div className="banner-actions" style={{ marginBottom: 14 }}>
              <button type="button" className="btn" onClick={handleWhatsApp}>
                WhatsApp ile Borç Bildir
              </button>
              <button type="button" className="btn" onClick={() => void handleCopy()}>
                Kopyala
              </button>
            </div>
          )}

          {editing ? (
            <form onSubmit={e => void handleSaveCustomer(e)}>
              <label className="field">
                <span className="label">Ad *</span>
                <input className="input" value={name} maxLength={60} onChange={e => setName(e.target.value)} />
              </label>
              <label className="field">
                <span className="label">Telefon</span>
                <input className="input" type="tel" value={phone} maxLength={30} onChange={e => setPhone(e.target.value)} />
              </label>
              <CreditLimitField value={limit} onChange={setLimit} />
              <div className="form-actions">
                <button type="submit" className="btn primary">
                  Kaydet
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setEditing(false)}
                >
                  Vazgeç
                </button>
              </div>
            </form>
          ) : (
            <div className="banner-actions">
              <button type="button" className="btn small" onClick={startEditing}>
                Bilgileri Düzenle
              </button>
              {entries.length === 0 ? (
                <button type="button" className="btn small danger" onClick={handleDelete}>
                  Sil
                </button>
              ) : (
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    void run(
                      () => setCustomerActive(customer.id, !customer.isActive),
                      customer.isActive ? 'Müşteri pasife alındı.' : 'Müşteri yeniden aktif.',
                      'Müşteri güncellenemedi.',
                    )
                  }
                >
                  {customer.isActive ? 'Pasife Al' : 'Aktif Et'}
                </button>
              )}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2>Hesap Dökümü</h2>
          </div>
          {entries.length === 0 && <div className="empty">Henüz hareket yok.</div>}
          <div className="list">
            {entries.slice(0, visibleCount).map(e =>
              e.kind === 'sale' ? (
                <div key={e.sale.id} className={`list-row ${e.sale.status === 'cancelled' ? 'sale-cancelled' : ''}`}>
                  <div className="list-main">
                    <div className="list-title">
                      Satış #{e.sale.saleNo}
                      {e.sale.status === 'cancelled' && <span className="pill-cancel">İptal</span>}
                    </div>
                    <div className="list-sub">
                      <span>{formatDateTimeTr(e.sale.createdAt)}</span>
                      <span>{e.sale.items.map(it => it.productNameSnapshot).join(', ')}</span>
                    </div>
                  </div>
                  <div className="sale-row-right">
                    <div className={`sale-row-total ${e.sale.status === 'cancelled' ? 'strike' : ''}`}>
                      +{formatKurus(getSaleCreditKurus(e.sale))}
                    </div>
                    {e.sale.status !== 'cancelled' && (
                      <button type="button" className="btn small" onClick={() => setMovingSale(e.sale)}>
                        Müşteriyi Değiştir
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div key={e.payment.id} className={`list-row ${e.payment.cancelledAt ? 'sale-cancelled' : ''}`}>
                  <div className="list-main">
                    <div className="list-title">
                      Tahsilat <span className="pill-pay">{PAYMENT_LABELS[e.payment.method]}</span>
                      {e.payment.cancelledAt && <span className="pill-cancel">İptal</span>}
                    </div>
                    <div className="list-sub">
                      <span>{formatDateTimeTr(e.payment.createdAt)}</span>
                      {e.payment.note && <span>{e.payment.note}</span>}
                    </div>
                  </div>
                  <div className="sale-row-right">
                    <div className={`sale-row-total ${e.payment.cancelledAt ? 'strike' : ''}`}>
                      −{formatKurus(e.payment.amountKurus)}
                    </div>
                    {!e.payment.cancelledAt && (
                      <button type="button" className="btn small danger" onClick={() => handleCancelPayment(e.payment)}>
                        İptal Et
                      </button>
                    )}
                  </div>
                </div>
              ),
            )}
          </div>
          {entries.length > visibleCount && (
            <button type="button" className="btn" onClick={() => setVisibleCount(c => c + PAGE_SIZE)}>
              Daha Fazla Göster ({entries.length - visibleCount} kaldı)
            </button>
          )}
        </section>
      </div>

      {movingSale && (
        <Modal open onClose={() => setMovingSale(null)} ariaLabel="Satışın müşterisini değiştir">
          <div className="modal-head">
            <h3>#{movingSale.saleNo} kimin borcu?</h3>
          </div>
          <CustomerPicker
            selectedId={null}
            excludeId={customer.id}
            onErr={onErr}
            onSelect={target => {
              if (!target) return;
              const saleId = movingSale.id;
              setMovingSale(null);
              void run(() => moveCreditSale(saleId, target.id), `Satış ${target.name} hesabına taşındı.`, 'Satış taşınamadı.');
            }}
          />
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setMovingSale(null)}>
              Vazgeç
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
