import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { useScrollToTop } from '../hooks/useScrollToTop';
import { PurchaseForm } from '../components/purchases/PurchaseForm';
import { SupplierDetail } from '../components/purchases/SupplierDetail';
import { db, type Settings, type Supplier } from '../db';
import { formatKurus, normalizeTr } from '../domain/money';
import { createSupplier, getAllSupplierBalances } from '../services/supplierService';
import '../styles/purchases.css';

export function PurchasesPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr, askConfirm } = props;
  const suppliers = useLiveQuery(() => db.suppliers.toArray(), [], [] as Supplier[]);
  const balances = useLiveQuery(() => getAllSupplierBalances(), [], new Map<string, number>());
  const [openId, setOpenId] = useState<string | null>(null);
  useScrollToTop(openId);
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);

  const visible = useMemo(() => {
    const q = normalizeTr(search);
    return suppliers
      .filter(s =>
        q ? normalizeTr(`${s.name} ${s.phone ?? ''}`).includes(q) : s.isActive || (balances.get(s.id) ?? 0) !== 0,
      )
      .sort((a, b) => (balances.get(b.id) ?? 0) - (balances.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'tr'));
  }, [suppliers, balances, search]);

  const debts = [...balances.values()].filter(b => b > 0);
  const totalDebt = debts.reduce((sum, b) => sum + b, 0);
  const totalCredit = -[...balances.values()].filter(b => b < 0).reduce((sum, b) => sum + b, 0);
  const openSupplier = suppliers.find(s => s.id === openId);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const supplier = await createSupplier({ name, phone });
      setName('');
      setPhone('');
      onOk(`${supplier.name} eklendi.`);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Toptancı eklenemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {openSupplier && (
        <SupplierDetail
          key={openSupplier.id}
          supplier={openSupplier}
          settings={settings}
          onBack={() => setOpenId(null)}
          onOk={onOk}
          onErr={onErr}
          askConfirm={askConfirm}
        />
      )}
      {/* Stays mounted so a half-filled purchase survives a look at a supplier */}
      <div className="two-col purchases-main" style={openSupplier ? { display: 'none' } : undefined}>
        <section className="panel">
          <div className="panel-header">
            <h2>Toptancılar</h2>
          </div>
          <div className="stat-card stat-main">
            <div className="stat-label">Toptancılara Toplam Borç</div>
            <div className="stat-value">{formatKurus(totalDebt)}</div>
            <div className="stat-sub">{debts.length} toptancıya borcunuz var</div>
            {totalCredit > 0 && <div className="stat-sub">Toptancılardan alacağınız: {formatKurus(totalCredit)}</div>}
          </div>
          <div className="search-row" style={{ marginTop: 14 }}>
            <input
              className="input"
              aria-label="Toptancı adı veya telefon ara"
              placeholder="Toptancı adı veya telefon ara..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          {visible.length === 0 && (
            <div className="empty">{search ? 'Toptancı bulunamadı.' : 'Henüz toptancı yok.'}</div>
          )}
          <div className="list">
            {visible.map(s => {
              const balance = balances.get(s.id) ?? 0;
              return (
                <div key={s.id} className="list-row">
                  <div className="list-main">
                    <div className="list-title">
                      <button type="button" className="customer-name-btn supplier-name-btn" onClick={() => setOpenId(s.id)}>
                        {s.name}
                      </button>
                      {!s.isActive && <span className="pill-muted">Pasif</span>}
                    </div>
                    {s.phone && <div className="list-sub">{s.phone}</div>}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className={balance > 0 ? 'balance owes' : balance < 0 ? 'balance in-credit' : 'balance'}>
                      {formatKurus(Math.abs(balance))}
                    </div>
                    {balance !== 0 && <div className="balance-caption">{balance > 0 ? 'borcunuz' : 'alacağınız'}</div>}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="divider" />
          <h3 style={{ margin: '0 0 10px' }}>Yeni Toptancı</h3>
          <form onSubmit={e => void handleCreate(e)}>
            <label className="field">
              <span className="label">Ad *</span>
              <input
                className="input"
                value={name}
                maxLength={60}
                placeholder="örn. Hal Kardeşler"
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
            <button type="submit" className="btn" disabled={saving}>
              Toptancı Ekle
            </button>
          </form>
        </section>

        <PurchaseForm suppliers={suppliers} balances={balances} settings={settings} onOk={onOk} onErr={onErr} />
      </div>
    </>
  );
}
