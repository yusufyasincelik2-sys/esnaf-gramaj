import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Customer } from '../../db';
import { formatKurus, normalizeTr } from '../../domain/money';
import { createCustomer, getAllBalances } from '../../services/creditService';

const MAX_VISIBLE = 6;

/** Search a customer by name or phone, or add a new one by typing only a name. */
export function CustomerPicker(props: {
  selectedId: string | null;
  onSelect: (customer: Customer | null) => void;
  onErr: (t: string) => void;
  initialSearch?: string;
  excludeId?: string;
}) {
  const { selectedId, onSelect, onErr, initialSearch = '', excludeId } = props;
  const [search, setSearch] = useState(initialSearch);
  const customers = useLiveQuery(() => db.customers.toArray(), [], [] as Customer[]);
  const balances = useLiveQuery(() => getAllBalances(), [], new Map<string, number>());

  const query = normalizeTr(search);
  const matches = useMemo(() => {
    const digits = query.replace(/\D/g, '');
    return customers
      .filter(c => c.isActive && c.id !== excludeId)
      .filter(
        c =>
          !query ||
          normalizeTr(c.name).includes(query) ||
          (digits.length >= 3 && (c.phone ?? '').replace(/\D/g, '').includes(digits)),
      )
      .sort((a, b) => (balances.get(b.id) ?? 0) - (balances.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'tr'))
      .slice(0, MAX_VISIBLE);
  }, [customers, balances, query, excludeId]);

  const selected = customers.find(c => c.id === selectedId);
  if (selected) {
    return (
      <div className="customer-selected">
        <div>
          <strong>{selected.name}</strong>
          <div className="muted small">Mevcut borç: {formatKurus(balances.get(selected.id) ?? 0)}</div>
        </div>
        <button type="button" className="btn small" onClick={() => onSelect(null)}>
          Değiştir
        </button>
      </div>
    );
  }

  const exactMatch = customers.some(c => normalizeTr(c.name) === query);
  const canCreate = query.length >= 2 && !exactMatch;

  const create = async () => {
    try {
      onSelect(await createCustomer({ name: search }));
      setSearch('');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Müşteri eklenemedi.');
    }
  };

  return (
    <div className="customer-picker">
      <input
        className="input"
        aria-label="Müşteri ara veya yeni ad yaz"
        placeholder="Müşteri ara veya yeni ad yaz"
        value={search}
        maxLength={60}
        autoComplete="off"
        onChange={e => setSearch(e.target.value)}
        onKeyDown={e => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (matches.length === 1) onSelect(matches[0]!);
          else if (matches.length === 0 && canCreate) void create();
        }}
      />
      <div className="customer-options">
        {matches.map(c => (
          <button key={c.id} type="button" className="btn small" onClick={() => onSelect(c)}>
            {c.name}
            <span className="muted small"> · {formatKurus(balances.get(c.id) ?? 0)}</span>
          </button>
        ))}
        {canCreate && (
          <button type="button" className="btn small primary" onClick={() => void create()}>
            + Yeni müşteri: {search.trim()}
          </button>
        )}
      </div>
    </div>
  );
}
