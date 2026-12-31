import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { useScrollToTop } from '../hooks/useScrollToTop';
import { CreditFacts } from '../components/credit/CreditFacts';
import { CreditLimitField } from '../components/credit/CreditLimitField';
import { parseLimitInput } from '../components/credit/creditLimitInput';
import { CustomerDetail } from '../components/credit/CustomerDetail';
import { UnassignedCredits } from '../components/credit/UnassignedCredits';
import { db, type Customer, type Settings } from '../db';
import { formatKurus, normalizeTr } from '../domain/money';
import { useToday } from '../hooks/useToday';
import {
  createCustomer,
  getAllCustomerCredits,
  getUnpaidAge,
  OVERDUE_DAYS,
  type CustomerCredit,
} from '../services/creditService';
import '../styles/credit.css';

type SortKey = 'debt' | 'oldest' | 'name';

export function CreditPage(props: {
  settings?: Settings;
  onOk: (t: string, undoAction?: () => void) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr, askConfirm } = props;
  const customers = useLiveQuery(() => db.customers.toArray(), [], [] as Customer[]);
  const credits = useLiveQuery(() => getAllCustomerCredits(), [], new Map<string, CustomerCredit>());
  const today = useToday(settings?.dayStartHour ?? 0);
  const [openId, setOpenId] = useState<string | null>(null);
  useScrollToTop(openId);
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('debt');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [limit, setLimit] = useState('');

  const visible = useMemo(() => {
    const q = normalizeTr(search);
    const balanceOf = (c: Customer) => credits.get(c.id)?.balanceKurus ?? 0;
    const byName = (a: Customer, b: Customer) => a.name.localeCompare(b.name, 'tr');
    const byDebt = (a: Customer, b: Customer) => balanceOf(b) - balanceOf(a) || byName(a, b);
    const oldestDay = (c: Customer) => credits.get(c.id)?.oldestUnpaidDay ?? '9999';
    const byOldest = (a: Customer, b: Customer) => oldestDay(a).localeCompare(oldestDay(b)) || byDebt(a, b);
    return (
      customers
        // A passive customer can owe again after a payment is cancelled, so an open balance is always listed
        .filter(c => (q ? normalizeTr(`${c.name} ${c.phone ?? ''}`).includes(q) : c.isActive || balanceOf(c) !== 0))
        .filter(c => !overdueOnly || (getUnpaidAge(credits.get(c.id), today) ?? 0) >= OVERDUE_DAYS)
        .sort(sortKey === 'name' ? byName : sortKey === 'oldest' ? byOldest : byDebt)
    );
  }, [customers, credits, search, sortKey, overdueOnly, today]);

  const debts = [...credits.values()].map(c => c.balanceKurus).filter(b => b > 0);
  const overdue = [...credits.values()].filter(c => (getUnpaidAge(c, today) ?? 0) >= OVERDUE_DAYS);
  const overdueTotal = overdue.reduce((sum, c) => sum + c.balanceKurus, 0);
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
      const customer = await createCustomer({ name, phone, creditLimitKurus: parseLimitInput(limit) });
      setName('');
      setPhone('');
      setLimit('');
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
          <label className="credit-sort">
            <span className="label">Sırala</span>
            <select className="input" value={sortKey} onChange={e => setSortKey(e.target.value as SortKey)}>
              <option value="debt">En çok borç</option>
              <option value="oldest">En uzun bekleyen</option>
              <option value="name">Ada göre</option>
            </select>
          </label>
          {(overdue.length > 0 || overdueOnly) && (
            <div className="chip-row">
              <button
                type="button"
                className={overdueOnly ? 'chip active' : 'chip'}
                aria-pressed={overdueOnly}
                onClick={() => setOverdueOnly(v => !v)}
              >
                {OVERDUE_DAYS}+ gün geciken ({overdue.length}) · {formatKurus(overdueTotal)}
              </button>
            </div>
          )}
          {visible.length === 0 && (
            <div className="empty">
              {search ? 'Müşteri bulunamadı.' : overdueOnly ? 'Geciken borç yok.' : 'Henüz müşteri yok.'}
            </div>
          )}
          <div className="list credit-list">
            {visible.map(c => {
              const credit = credits.get(c.id);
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
                    <CreditFacts customer={c} credit={credit} today={today} />
                  </div>
                  <BalanceText kurus={credit?.balanceKurus ?? 0} />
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
            <CreditLimitField value={limit} onChange={setLimit} />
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
