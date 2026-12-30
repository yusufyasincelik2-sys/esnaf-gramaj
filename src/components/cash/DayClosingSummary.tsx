import type { DayClosing, Settings } from '../../db';
import { formatKurus } from '../../domain/money';
import { closingDifference, closingLeftInDrawer, reopenDay } from '../../services/cashService';
import { saveBackup } from '../../utils/backupFolder';
import { formatDateTimeTr, formatDayTr } from '../../utils/date';
import { copyTextSafely } from '../../utils/download';
import type { ConfirmOptions } from '../ConfirmModal';

export function DayClosingSummary(props: {
  closing: DayClosing;
  /** Only for the current day, where sales may continue after closing. */
  liveNetCashKurus?: number;
  canReopen: boolean;
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { closing: c, liveNetCashKurus, canReopen, settings, onOk, onErr, askConfirm } = props;
  const diff = closingDifference(c);
  const diffText = diff === 0 ? 'Kasa tam' : `${formatKurus(Math.abs(diff))} ${diff < 0 ? 'eksik' : 'fazla'}`;
  const changedKurus = liveNetCashKurus === undefined ? 0 : c.openingKurus + liveNetCashKurus - c.expectedKurus;

  const rows: Array<[string, string]> = [
    ['Ciro', `${formatKurus(c.revenueKurus)} (${c.saleCount} satış)`],
    ['Kart (POS)', formatKurus(c.cardKurus)],
    ['Havale / EFT', formatKurus(c.transferKurus)],
    ['Verilen veresiye', formatKurus(c.creditGivenKurus)],
    ['Gün başı nakit', formatKurus(c.openingKurus)],
    ['Nakit satış', formatKurus(c.cashSalesKurus)],
    ['Nakit veresiye tahsilatı', formatKurus(c.cashCollectedKurus)],
    ['Kasaya konan', formatKurus(c.depositsKurus)],
    ['Gider', formatKurus(-c.expensesKurus)],
    ['Kasadan alınan', formatKurus(-c.withdrawalsKurus)],
    ['Kapanmış günlere iade', formatKurus(-c.refundsKurus)],
    ['Olması gereken', formatKurus(c.expectedKurus)],
    ['Sayılan', formatKurus(c.countedKurus)],
    ['Sayımdan sonra alınan', formatKurus(c.takenKurus)],
    ['Ertesi güne kalan', formatKurus(closingLeftInDrawer(c))],
  ];

  const handleCopy = async () => {
    const title = settings?.businessName?.trim() || 'Esnaf Gramaj';
    const text = [
      `${title} — Gün Sonu (${formatDayTr(c.businessDay)})`,
      ...rows.map(([label, value]) => `${label}: ${value}`),
      `Fark: ${diffText}`,
      ...(c.note ? [`Not: ${c.note}`] : []),
    ].join('\n');
    if (await copyTextSafely(text)) onOk('Gün sonu özeti panoya kopyalandı.');
    else onErr('Panoya kopyalanamadı.');
  };

  const handleBackup = async () => {
    try {
      const message = await saveBackup();
      if (message) onOk(message);
    } catch {
      onErr('Yedek oluşturulamadı.');
    }
  };

  const handleReopen = () =>
    askConfirm(
      {
        title: 'Günü Yeniden Aç',
        message: `${formatDayTr(c.businessDay)} kapanışı silinsin mi?\nSatış ve gider kayıtları kalır, günü yeniden sayıp kapatmanız gerekir.`,
        confirmLabel: 'Yeniden Aç',
        danger: true,
      },
      async () => {
        try {
          await reopenDay(c.businessDay);
          onOk(`${formatDayTr(c.businessDay)} yeniden açıldı.`);
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Gün yeniden açılamadı.');
        }
      },
    );

  return (
    <>
      {changedKurus !== 0 && (
        <div className="banner warn" role="status">
          <span>
            Kapanıştan sonra kasa {formatKurus(Math.abs(changedKurus))} {changedKurus > 0 ? 'arttı' : 'azaldı'}. Günü
            yeniden açıp tekrar kapatın.
          </span>
        </div>
      )}
      {canReopen && (settings?.lastBackupAt ?? 0) < c.closedAt && (
        <div className="banner warn" role="status">
          <span>Bu kapanışın yedeği henüz alınmadı.</span>
          <div className="banner-actions">
            <button type="button" className="btn small primary" onClick={() => void handleBackup()}>
              Yedek Al
            </button>
          </div>
        </div>
      )}
      <div className="stat-card stat-main">
        <div className="stat-label">Kasa Farkı</div>
        <div className="stat-value" style={diff < 0 ? { color: 'var(--danger)' } : undefined}>
          {diffText}
        </div>
        <div className="stat-sub">Kapanış: {formatDateTimeTr(c.closedAt)}</div>
      </div>
      <dl className="cash-rows">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {c.note && <p className="muted small">Not: {c.note}</p>}
      <div className="banner-actions">
        <button type="button" className="btn" onClick={() => void handleCopy()}>
          Özeti Kopyala
        </button>
        {canReopen && (
          <button type="button" className="btn" onClick={handleReopen}>
            Yeniden Aç
          </button>
        )}
      </div>
    </>
  );
}
