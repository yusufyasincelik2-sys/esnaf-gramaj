import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CashMovements } from '../components/cash/CashMovements';
import { DayClosingForm } from '../components/cash/DayClosingForm';
import { DayClosingSummary } from '../components/cash/DayClosingSummary';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { db, type DayClosing, type Settings } from '../db';
import { formatKurus } from '../domain/money';
import { useToday } from '../hooks/useToday';
import { closingDifference, getCashDay } from '../services/cashService';
import { formatDayTr, shiftDay } from '../utils/date';

const HISTORY_LIMIT = 30;

export function CashPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr, askConfirm } = props;
  const today = useToday(settings?.dayStartHour ?? 0);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const day = selectedDay ?? today;
  const selectDay = (d: string) => setSelectedDay(d >= today ? null : d);

  const loaded = useLiveQuery(() => getCashDay(day), [day]);
  const cash = loaded?.businessDay === day ? loaded : undefined;
  const closings = useLiveQuery(
    () => db.dayClosings.orderBy('id').reverse().limit(HISTORY_LIMIT).toArray(),
    [],
    [] as DayClosing[],
  );
  const monthExpenses = useLiveQuery(
    async () => {
      const rows = await db.cashMovements.where('businessDay').between(`${day.slice(0, 7)}-01`, day, true, true).toArray();
      return rows.filter(m => m.type === 'expense' && !m.cancelledAt).reduce((sum, m) => sum + m.amountKurus, 0);
    },
    [day],
    0,
  );

  if (!cash) return <div className="panel">Yükleniyor...</div>;

  const { closing, totals } = cash;
  const lastUnclosed = cash.unclosedDays[cash.unclosedDays.length - 1];
  const rows: Array<[string, number]> = [
    ['Nakit satış', totals.cashSalesKurus],
    ['Nakit veresiye tahsilatı', totals.cashCollectedKurus],
    ['Kasaya konan', totals.depositsKurus],
    ['Gider', -totals.expensesKurus],
    ['Kasadan alınan', -totals.withdrawalsKurus],
    ['Kapanmış günlere iade', -totals.refundsKurus],
  ];

  return (
    <div className="two-col">
      <section className="panel">
        <div className="panel-header">
          <h2>{day === today ? 'Bugünkü Kasa' : `${formatDayTr(day)} Kasası`}</h2>
          {closing && <span className="pill-pay">Kapatıldı</span>}
        </div>
        <div className="field-row" style={{ marginBottom: 14 }}>
          <button type="button" className="btn small" aria-label="Önceki gün" onClick={() => selectDay(shiftDay(day, -1))}>
            ‹
          </button>
          <input
            type="date"
            className="input"
            style={{ flex: 1, width: 'auto', minWidth: 140 }}
            aria-label="Gün seç"
            max={today}
            value={day}
            onChange={e => e.target.value && selectDay(e.target.value)}
          />
          <button
            type="button"
            className="btn small"
            aria-label="Sonraki gün"
            disabled={day === today}
            onClick={() => selectDay(shiftDay(day, 1))}
          >
            ›
          </button>
        </div>

        {!closing && lastUnclosed && (
          <div className="banner warn" role="status">
            <span>{cash.unclosedDays.map(formatDayTr).join(', ')} kapatılmamış. Önce en eskisini kapatın.</span>
            <div className="banner-actions">
              <button type="button" className="btn small" onClick={() => selectDay(cash.unclosedDays[0]!)}>
                {formatDayTr(cash.unclosedDays[0]!)} Gününe Git
              </button>
            </div>
          </div>
        )}

        {closing ? (
          <DayClosingSummary
            closing={closing}
            liveNetCashKurus={day === today ? cash.netCashKurus : undefined}
            canReopen={closings[0]?.id === closing.id}
            settings={settings}
            onOk={onOk}
            onErr={onErr}
            askConfirm={askConfirm}
          />
        ) : (
          <>
            <div className="stat-card stat-main">
              <div className="stat-label">Gün İçinde Kasaya Giren Net Nakit</div>
              <div className="stat-value">{formatKurus(cash.netCashKurus)}</div>
              {cash.suggestedOpeningKurus !== undefined && (
                <div className="stat-sub">
                  Gün başı {formatKurus(cash.suggestedOpeningKurus)} ile kasada olması gereken:{' '}
                  {formatKurus(cash.suggestedOpeningKurus + cash.netCashKurus)}
                </div>
              )}
            </div>
            <dl className="cash-rows">
              {rows
                .filter(([, kurus], i) => i === 0 || kurus !== 0)
                .map(([label, kurus]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{formatKurus(kurus)}</dd>
                  </div>
                ))}
            </dl>
            {cash.locked ? (
              <div className="empty">Daha sonraki bir gün kapatıldığı için bu gün artık kapatılamaz.</div>
            ) : (
              <DayClosingForm key={day} cash={cash} settings={settings} onOk={onOk} onErr={onErr} askConfirm={askConfirm} />
            )}
          </>
        )}
      </section>

      <div>
        <CashMovements cash={cash} monthExpensesKurus={monthExpenses} onOk={onOk} onErr={onErr} askConfirm={askConfirm} />

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-header">
            <h2>Kapatılan Günler</h2>
          </div>
          {closings.length === 0 && <div className="empty">Henüz kapatılan gün yok.</div>}
          <div className="list">
            {closings.map(c => {
              const diff = closingDifference(c);
              return (
                <div key={c.id} className="list-row">
                  <div className="list-main">
                    <div className="list-title">
                      <button type="button" className="customer-name-btn" onClick={() => selectDay(c.businessDay)}>
                        {formatDayTr(c.businessDay)}
                      </button>
                    </div>
                    <div className="list-sub">Ciro: {formatKurus(c.revenueKurus)}</div>
                  </div>
                  <div className={diff < 0 ? 'balance owes' : 'balance'}>
                    {diff === 0 ? 'Tam' : `${diff > 0 ? '+' : ''}${formatKurus(diff)}`}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
