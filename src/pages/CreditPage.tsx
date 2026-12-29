import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { CustomerDetail } from '../components/credit/CustomerDetail';
import { UnassignedCredits } from '../components/credit/UnassignedCredits';
import { db, type Customer, type Settings } from '../db';
import { formatKurus, normalizeTr } from '../domain/money';
import { createCustomer, getAllBalances } from '../services/creditService';

export function CreditPage(props: {
  settings?: Settings;
  onOk: (t: string, undoAction?: () => void) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr, askConfirm } = props;
  const customers = useLiveQuery(() => db.customers.toArray(), [], [] as Customer[]);
  const balances = useLiveQuery(() => getAllBalances(), [], new Map<string, number>());
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  const visible = useMemo(() => {
    const q = normalizeTr(search);
    return customers
      .filter(c => (q ? normalizeTr(`${c.name} ${c.phone ?? ''}`).includes(q) : c.isActive))
      .sort((a, b) => (balances.get(b.id) ?? 0) - (balances.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'tr'));
  }, [customers, balances, search]);

  const debts = [...balances.values()].filter(b => b > 0);
  const totalReceivable = debts.reduce((sum, b) => sum + b, 0);

  const openCustomer = customers.find(c => c.id === openId);
  if (openCustomer) {
    return (
      <CustomerDetail
        key={openCustomer.id}
        customer={openCustomer}
        settings={settings}
        onBack={() => setOpenId(null)}
        onOk={onOk}
        onErr={onErr}
        askConfirm={askConfirm}
      />
    );
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const customer = await createCustomer({ name, phone });
      setName('');
      setPhone('');
      onOk(`${customer.name} eklendi.`);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Müşteri eklenemedi.');
    }
  };

  return (
    <>
      <UnassignedCredits dayStartHour={settings?.dayStartHour ?? 0} onOk={onOk} onErr={onErr} />
      <div className="two-col">
        <section className="panel">
          <div className="panel-header">
            <h2>Veresiye Defteri</h2>
          </div>
          <div className="stat-card stat-main">
            <div className="stat-label">Toplam Alacak</div>
            <div className="stat-value">{formatKurus(totalReceivable)}</div>
            <div className="stat-sub">{debts.length} müşteride borç var</div>
          </div>
          <div className="search-row" style={{ marginTop: 14 }}>
            <input
              className="input"
              aria-label="Müşteri adı veya telefon ara"
              placeholder="Müşteri adı veya telefon ara..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          {visible.length === 0 && (
            <div className="empty">{search ? 'Müşteri bulunamadı.' : 'Henüz müşteri yok.'}</div>
          )}
          <div className="list">
            {visible.map(c => {
              const balance = balances.get(c.id) ?? 0;
              return (
                <div key={c.id} className="list-row">
                  <div className="list-main">
                    <div className="list-title">
                      <button type="button" className="customer-name-btn" onClick={() => setOpenId(c.id)}>
                        {c.name}
                      </button>
                      {!c.isActive && <span className="pill-muted">Pasif</span>}
                    </div>
                    {c.phone && <div className="list-sub">{c.phone}</div>}
                  </div>
                  <BalanceText kurus={balance} />
                </div>
              );
            })}
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2>Yeni Müşteri</h2>
          </div>
          <form onSubmit={e => void handleCreate(e)}>
            <label className="field">
              <span className="label">Ad *</span>
              <input
                className="input"
                value={name}
                maxLength={60}
                placeholder="örn. Ahmet Yılmaz"
                onChange={e => setName(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="label">Telefon (isteğe bağlı)</span>
              <input
                className="input"
                type="tel"
                value={phone}
                maxLength={30}
                placeholder="05XX XXX XX XX"
                onChange={e => setPhone(e.target.value)}
              />
            </label>
            <button type="submit" className="btn primary">
              Müşteri Ekle
            </button>
          </form>
          <p className="muted small note">
            Borçlar yalnızca bu cihazda saklanır. Kaybetmemek için Ayarlar ekranından düzenli yedek alın.
          </p>
        </section>
      </div>
    </>
  );
}

function BalanceText({ kurus }: { kurus: number }) {
  if (kurus < 0) {
    return (
      <div style={{ textAlign: 'right' }}>
        <div className="balance in-credit">{formatKurus(-kurus)}</div>
        <div className="balance-caption">müşteri alacaklı</div>
      </div>
    );
  }
  return <div className={kurus > 0 ? 'balance owes' : 'balance'}>{formatKurus(kurus)}</div>;
}
