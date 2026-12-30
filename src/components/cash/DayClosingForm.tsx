import { useState } from 'react';
import type { Settings } from '../../db';
import { formatKurus, parseTlScaled } from '../../domain/money';
import { closeDay, type CashDay } from '../../services/cashService';
import { backupToFolder } from '../../utils/backupFolder';
import { formatDayTr } from '../../utils/date';
import type { ConfirmOptions } from '../ConfirmModal';

function toInput(kurus: number): string {
  return (kurus / 100).toFixed(2).replace('.', ',').replace(/,00$/, '');
}

/** Empty means "not entered"; anything unreadable or negative is null. */
function parseCash(raw: string): number | null | undefined {
  if (!raw.trim()) return undefined;
  const v = parseTlScaled(raw, 2);
  return v === null || v < 0 ? null : v;
}

export function DayClosingForm(props: {
  cash: CashDay;
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { cash, settings, onOk, onErr, askConfirm } = props;
  // Until edited, the opening follows the previous closing
  const [openingEdit, setOpeningEdit] = useState<string | null>(null);
  const [counted, setCounted] = useState('');
  const [taken, setTaken] = useState('');
  const [note, setNote] = useState('');

  const openingText =
    openingEdit ?? (cash.suggestedOpeningKurus === undefined ? '' : toInput(cash.suggestedOpeningKurus));
  const openingKurus = parseCash(openingText);
  const countedKurus = parseCash(counted);
  const takenKurus = parseCash(taken);
  const expected = typeof openingKurus === 'number' ? openingKurus + cash.netCashKurus : null;
  const diff = expected !== null && typeof countedKurus === 'number' ? countedKurus - expected : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof openingKurus !== 'number') return onErr('Gün başında kasada olan nakdi yazın (yoksa 0).');
    if (typeof countedKurus !== 'number') return onErr('Kasada saydığınız nakdi yazın (yoksa 0).');
    if (takenKurus === null) return onErr('Kasadan alınan tutar geçersiz.');
    const taking = takenKurus ?? 0;
    if (taking > countedKurus) return onErr('Kasadan sayılandan fazlası alınamaz.');
    const difference = countedKurus - (openingKurus + cash.netCashKurus);
    askConfirm(
      {
        title: `${formatDayTr(cash.businessDay)} Gününü Kapat`,
        message: [
          difference === 0
            ? 'Kasa tam.'
            : `Kasada ${formatKurus(Math.abs(difference))} ${difference < 0 ? 'eksik' : 'fazla'} var.`,
          `Yarına kasada kalacak: ${formatKurus(countedKurus - taking)}.`,
          'Bu günün gider ve kasa kayıtları kilitlenir.',
        ].join('\n'),
        confirmLabel: 'Günü Kapat',
      },
      async () => {
        try {
          await closeDay({
            businessDay: cash.businessDay,
            openingKurus,
            countedKurus,
            takenKurus: taking,
            note,
            dayStartHour: settings?.dayStartHour,
          });
          // Without a chosen folder the closing summary shows a backup button instead
          const backup = await backupToFolder({ mayAsk: true }).catch(() => null);
          onOk(
            `${formatDayTr(cash.businessDay)} kapatıldı.${backup?.status === 'saved' ? ' Yedek klasöre kaydedildi.' : ''}`,
          );
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Gün kapatılamadı.');
        }
      },
    );
  };

  return (
    <form onSubmit={handleSubmit}>
      <h3 style={{ margin: '18px 0 10px' }}>Gün Sonu</h3>
      <label className="field">
        <span className="label">Gün başında kasada olan (TL)</span>
        <input
          className="input"
          inputMode="decimal"
          placeholder="örn. 500"
          value={openingText}
          onChange={e => setOpeningEdit(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="label">Şimdi saydığınız nakit (TL)</span>
        <input
          className="input"
          inputMode="decimal"
          placeholder="örn. 2450"
          value={counted}
          onChange={e => setCounted(e.target.value)}
        />
      </label>
      {expected !== null && (
        <div className="tare-summary" style={{ marginBottom: 14 }}>
          Kasada olması gereken: <strong>{formatKurus(expected)}</strong>
          {diff !== null && (
            <div>
              Fark:{' '}
              <strong style={{ color: diff < 0 ? 'var(--danger)' : 'var(--green)' }}>
                {diff === 0 ? 'Yok, kasa tam' : `${formatKurus(Math.abs(diff))} ${diff < 0 ? 'eksik' : 'fazla'}`}
              </strong>
            </div>
          )}
        </div>
      )}
      <label className="field">
        <span className="label">Sayımdan sonra eve/bankaya alınan (TL, isteğe bağlı)</span>
        <input
          className="input"
          inputMode="decimal"
          placeholder="Kalan, yarının gün başı nakdi olur"
          value={taken}
          onChange={e => setTaken(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="label">Not (isteğe bağlı)</span>
        <input className="input" maxLength={120} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      <button type="submit" className="btn primary btn-lg" style={{ width: '100%' }}>
        Günü Kapat
      </button>
    </form>
  );
}
