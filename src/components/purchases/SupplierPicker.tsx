import { useState } from 'react';
import type { Supplier } from '../../db';
import { formatKurus, normalizeTr } from '../../domain/money';
import { createSupplier } from '../../services/supplierService';

const MAX_VISIBLE = 6;

/** Choose a supplier, or add a new one by typing only a name. */
export function SupplierPicker(props: {
  suppliers: Supplier[];
  balances: Map<string, number>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onErr: (t: string) => void;
}) {
  const { suppliers, balances, selectedId, onSelect, onErr } = props;
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const selected = suppliers.find(s => s.id === selectedId);
  if (selected) {
    const balance = balances.get(selected.id) ?? 0;
    return (
      <div className="customer-selected purchase-picker">
        <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <strong>{selected.name}</strong>
          <div className="muted small">
            {balance < 0
              ? `${formatKurus(-balance)} alacağınız var; yeni borçtan kendiliğinden düşer.`
              : `Mevcut borcunuz: ${formatKurus(balance)}`}
          </div>
        </div>
        <button type="button" className="btn small" onClick={() => onSelect(null)}>
          Değiştir
        </button>
      </div>
    );
  }

  const query = normalizeTr(search);
  const matches = suppliers
    .filter(s => s.isActive && (!query || normalizeTr(s.name).includes(query)))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
    .slice(0, MAX_VISIBLE);
  const exactMatch = suppliers.find(s => normalizeTr(s.name) === query);
  const canCreate = query.length >= 2 && !exactMatch;

  const create = async () => {
    if (saving) return;
    setSaving(true);
    try {
      onSelect((await createSupplier({ name: search })).id);
      setSearch('');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Toptancı eklenemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="customer-picker purchase-picker">
      <label className="label" htmlFor="purchase-supplier">
        Kimden aldınız? *
      </label>
      <input
        id="purchase-supplier"
        className="input"
        placeholder="Toptancı ara veya yeni ad yaz"
        value={search}
        maxLength={60}
        autoComplete="off"
        onChange={e => setSearch(e.target.value)}
        onKeyDown={e => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (matches.length === 1) onSelect(matches[0]!.id);
          else if (matches.length === 0 && canCreate) void create();
        }}
      />
      <div className="customer-options">
        {matches.map(s => (
          <button key={s.id} type="button" className="btn small" onClick={() => onSelect(s.id)}>
            {s.name}
          </button>
        ))}
        {canCreate && (
          <button type="button" className="btn small primary" disabled={saving} onClick={() => void create()}>
            + Yeni toptancı: {search.trim()}
          </button>
        )}
      </div>
      {exactMatch && !exactMatch.isActive && (
        <div className="muted small">
          {exactMatch.name} pasif durumda. Toptancılar listesinde adını aratıp açın, “Aktif Et” düğmesine basın.
        </div>
      )}
    </div>
  );
}
