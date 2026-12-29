import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Sale } from '../../db';
import { formatKurus, normalizeTr } from '../../domain/money';
import { assignOpenCredits } from '../../services/creditService';
import { getSaleCreditKurus, isOpenUnassignedCredit } from '../../services/saleService';
import { formatDateTimeTr } from '../../utils/date';
import { Modal } from '../Modal';
import { CustomerPicker } from './CustomerPicker';
import { SettleCreditModal } from './SettleCreditModal';

interface Group {
  key: string;
  note: string;
  sales: Sale[];
  totalKurus: number;
}

/** Open credits recorded with only a note. Same notes are grouped, but the user picks the customer. */
export function UnassignedCredits(props: {
  dayStartHour: number;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
}) {
  const { dayStartHour, onOk, onErr } = props;
  const sales = useLiveQuery(
    () => db.sales.where('paymentMethod').anyOf('credit', 'split').filter(isOpenUnassignedCredit).toArray(),
    [],
    [] as Sale[],
  );
  const [assigning, setAssigning] = useState<{ note: string; saleIds: string[] } | null>(null);
  const [settling, setSettling] = useState<Sale | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const sale of sales) {
      const note = sale.creditNote?.trim() ?? '';
      const key = note ? normalizeTr(note) : sale.id; // sales without a note may belong to anyone
      const group = map.get(key) ?? { key, note, sales: [], totalKurus: 0 };
      group.sales.push(sale);
      group.totalKurus += getSaleCreditKurus(sale);
      map.set(key, group);
    }
    return [...map.values()].sort((a, b) => b.totalKurus - a.totalKurus);
  }, [sales]);

  const assign = async (saleIds: string[], customerId: string, customerName: string) => {
    try {
      await assignOpenCredits(saleIds, customerId);
      onOk(`${saleIds.length} veresiye ${customerName} hesabına bağlandı.`);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Veresiye bağlanamadı.');
    }
  };

  return (
    <>
      {groups.length > 0 && (
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-header">
            <h2>Müşterisi Seçilmemiş Veresiyeler</h2>
            <span className="muted small">{sales.length} kayıt</span>
          </div>
          <p className="muted small">
            Eski veresiyeler. Aynı notlar gruplandı; aynı ad farklı kişiler olabileceği için müşteriyi siz seçin.
            Toplam Alacak'a ancak bağladıktan sonra eklenirler.
          </p>
          <div className="list">
            {groups.map(g => (
              <div key={g.key} className="sale-row">
                <div className="sale-row-head">
                  <div className="list-title">{g.note || 'Not yok'}</div>
                  <div className="sale-row-right">
                    <div className="sale-row-total">{formatKurus(g.totalKurus)}</div>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => setAssigning({ note: g.note, saleIds: g.sales.map(s => s.id) })}
                    >
                      {g.sales.length > 1 ? `${g.sales.length} Kaydı Müşteriye Bağla` : 'Müşteriye Bağla'}
                    </button>
                  </div>
                </div>
                <div className="sale-detail">
                  {g.sales.map(s => (
                    <div key={s.id} className="sale-detail-item">
                      <div>
                        <strong>#{s.saleNo}</strong>
                        <div className="muted small">
                          {formatDateTimeTr(s.createdAt)} · {formatKurus(getSaleCreditKurus(s))}
                        </div>
                      </div>
                      <div className="list-actions">
                        {g.sales.length > 1 && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => setAssigning({ note: g.note, saleIds: [s.id] })}
                          >
                            Yalnız Bunu Bağla
                          </button>
                        )}
                        <button type="button" className="btn small" onClick={() => setSettling(s)}>
                          Tahsil Edildi
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {assigning && (
        <Modal open onClose={() => setAssigning(null)} ariaLabel="Veresiyeyi müşteriye bağla">
          <div className="modal-head">
            <h3>{assigning.saleIds.length} veresiye kimin?</h3>
          </div>
          <CustomerPicker
            selectedId={null}
            initialSearch={assigning.note}
            onErr={onErr}
            onSelect={c => {
              if (!c) return;
              const { saleIds } = assigning;
              setAssigning(null);
              void assign(saleIds, c.id, c.name);
            }}
          />
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setAssigning(null)}>
              Vazgeç
            </button>
          </div>
        </Modal>
      )}

      {settling && (
        <SettleCreditModal
          sale={settling}
          dayStartHour={dayStartHour}
          onClose={() => setSettling(null)}
          onOk={onOk}
          onErr={onErr}
        />
      )}
    </>
  );
}
