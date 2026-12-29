import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { Modal } from '../components/Modal';
import { ReceiptModal } from '../components/ReceiptModal';
import { db, type CreditSettleMethod, type Sale, type Settings, type StockMovement } from '../db';
import {
  PAYMENT_LABELS,
  formatGram,
  formatItemQty,
  formatKurus,
  formatPrice10k,
  normalizeTr,
  parseTlScaled,
} from '../domain/money';
import { summarizeSales } from '../domain/summarizeSales';
import { cancelSale, getSaleCreditKurus, isSaleCreditSale, settleCreditSale } from '../services/saleService';
import { formatDateTimeTr, formatDayTr, getBusinessDay, shiftDay } from '../utils/date';
import { copyTextSafely, csvEscape, downloadBlob } from '../utils/download';

type RangePreset = 'today' | 'yesterday' | 'last7' | 'open_credit' | 'all' | 'custom';
const PAGE_SIZE = 50;
const ALL_PRESET_LIMIT = 1000;

export function SalesPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr, askConfirm } = props;
  const [nowTs, setNowTs] = useState(() => Date.now());
  const dayStartHour = settings?.dayStartHour ?? 0;

  useEffect(() => {
    const refresh = () => setNowTs(Date.now());
    const onVis = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const todayDay = getBusinessDay(nowTs, dayStartHour);
  const yesterdayDay = shiftDay(todayDay, -1);
  const last7Start = shiftDay(todayDay, -6);

  const [preset, setPreset] = useState<RangePreset>('today');
  const [fromDay, setFromDay] = useState(todayDay);
  const [toDay, setToDay] = useState(todayDay);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [settlingSale, setSettlingSale] = useState<Sale | null>(null);
  const [settleMethod, setSettleMethod] = useState<CreditSettleMethod>('cash');

  // Optional end-of-day cash count (collapsed by default)
  const [cashCountOpen, setCashCountOpen] = useState(false);
  const [openingCashInput, setOpeningCashInput] = useState('');
  const [countedCashInput, setCountedCashInput] = useState('');

  const effectiveRange = useMemo(() => {
    if (preset === 'today') return { from: todayDay, to: todayDay };
    if (preset === 'yesterday') return { from: yesterdayDay, to: yesterdayDay };
    if (preset === 'last7') return { from: last7Start, to: todayDay };
    if (preset === 'all' || preset === 'open_credit') return { from: '0000-01-01', to: '9999-12-31' };
    return {
      from: fromDay <= toDay ? fromDay : toDay,
      to: fromDay <= toDay ? toDay : fromDay,
    };
  }, [preset, todayDay, yesterdayDay, last7Start, fromDay, toDay]);

  const rangeSales = useLiveQuery(
    async () => {
      if (preset === 'open_credit') {
        const all = await db.sales.orderBy('createdAt').reverse().toArray();
        return all.filter(s => s.status !== 'cancelled' && isSaleCreditSale(s) && !s.creditSettledAt);
      }
      if (preset === 'all') {
        return db.sales.orderBy('createdAt').reverse().limit(ALL_PRESET_LIMIT).toArray();
      }
      const [byBusinessDay, bySettledDay] = await Promise.all([
        db.sales.where('businessDay').between(effectiveRange.from, effectiveRange.to, true, true).toArray(),
        db.sales
          .where('creditSettledBusinessDay')
          .between(effectiveRange.from, effectiveRange.to, true, true)
          .toArray(),
      ]);
      const merged = new Map<string, Sale>();
      for (const s of byBusinessDay) merged.set(s.id, s);
      for (const s of bySettledDay) merged.set(s.id, s);
      return Array.from(merged.values()).sort((a, b) => b.createdAt - a.createdAt);
    },
    [preset, effectiveRange.from, effectiveRange.to],
    [] as Sale[],
  );

  // Compound index [type+createdAt] bounds waste query to selected period
  const wasteMovements = useLiveQuery(
    async () => {
      if (preset === 'open_credit') return [] as StockMovement[];
      if (preset === 'all') {
        return db.stockMovements
          .where('[type+createdAt]')
          .between(['waste', 0], ['waste', Number.MAX_SAFE_INTEGER], true, true)
          .reverse()
          .limit(ALL_PRESET_LIMIT)
          .toArray();
      }
      const [fy = 2020, fm = 1, fd = 1] = effectiveRange.from.split('-').map(Number);
      const [ty = 2030, tm = 12, td = 31] = effectiveRange.to.split('-').map(Number);
      const startMs = new Date(fy, fm - 1, fd, dayStartHour, 0, 0).getTime() - 86_400_000;
      const endMs = new Date(ty, tm - 1, td + 1, dayStartHour, 0, 0).getTime() + 86_400_000;
      return db.stockMovements
        .where('[type+createdAt]')
        .between(['waste', startMs], ['waste', endMs], true, true)
        .toArray();
    },
    [preset, effectiveRange.from, effectiveRange.to, dayStartHour],
    [] as StockMovement[],
  );

  const filteredSales = useMemo(() => {
    const q = normalizeTr(deferredSearch);
    if (!q) return rangeSales;
    return rangeSales.filter(s => {
      if (normalizeTr(s.saleNo).includes(q)) return true;
      if (s.creditNote && normalizeTr(s.creditNote).includes(q)) return true;
      return s.items.some(it => normalizeTr(it.productNameSnapshot).includes(q));
    });
  }, [rangeSales, deferredSearch]);

  const wasteCostInRangeKurus = useMemo(() => {
    let total = 0;
    for (const m of wasteMovements) {
      if (m.costKurusSnapshot === undefined) continue;
      const bDay = getBusinessDay(m.createdAt, dayStartHour);
      if (bDay >= effectiveRange.from && bDay <= effectiveRange.to) {
        total += m.costKurusSnapshot;
      }
    }
    return total;
  }, [wasteMovements, dayStartHour, effectiveRange.from, effectiveRange.to]);

  // Totals and cash count cover the whole period; the search box only narrows the list below.
  const summary = useMemo(
    () => summarizeSales(rangeSales, effectiveRange, settings?.estimatedVatPercent ?? 0),
    [rangeSales, effectiveRange, settings?.estimatedVatPercent],
  );

  const cashCountResult = useMemo(() => {
    const opening = openingCashInput.trim() ? parseTlScaled(openingCashInput, 2) : 0;
    const counted = countedCashInput.trim() ? parseTlScaled(countedCashInput, 2) : null;
    if (opening === null || opening < 0 || counted === null || counted < 0) return null;
    const expected = opening + summary.cashTotal;
    return { expected, diff: counted - expected };
  }, [openingCashInput, countedCashInput, summary.cashTotal]);

  const handleCancelSale = (sale: Sale) => {
    if (sale.status === 'cancelled') return;
    askConfirm(
      {
        title: `Satış İptali (#${sale.saleNo})`,
        message: `${formatKurus(sale.totalKurus)} tutarındaki satış iptal edilsin mi?\nKayıt silinmez, iptal olarak işaretlenir ve toplamdan düşülür.`,
        confirmLabel: 'Satışı İptal Et',
        danger: true,
      },
      async () => {
        try {
          await cancelSale(sale.id);
          onOk(`#${sale.saleNo} iptal edildi.`);
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Satış iptal edilemedi.');
        }
      },
    );
  };

  const handleConfirmSettle = async () => {
    if (!settlingSale) return;
    try {
      await settleCreditSale(settlingSale.id, settleMethod, dayStartHour);
      onOk(`#${settlingSale.saleNo} veresiye (${PAYMENT_LABELS[settleMethod]}) tahsil edildi.`);
      setSettlingSale(null);
      setSettleMethod('cash');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Veresiye tahsil edilemedi.');
    }
  };

  const copyEndOfDaySummary = async () => {
    const title = settings?.businessName?.trim() || 'Esnaf Gramaj';
    const rangeLabel =
      preset === 'today'
        ? formatDayTr(todayDay)
        : preset === 'yesterday'
          ? formatDayTr(yesterdayDay)
          : preset === 'open_credit'
            ? 'Açık Veresiyeler'
            : preset === 'all'
              ? `Son ${ALL_PRESET_LIMIT} Kayıt`
              : `${formatDayTr(effectiveRange.from)} - ${formatDayTr(effectiveRange.to)}`;

    const lines = [
      `${title} — Satış Özeti (${rangeLabel})`,
      `Toplam Ciro: ${formatKurus(summary.completedTotal)}`,
      ...(summary.totalDiscount > 0 ? [`Toplam İndirim: ${formatKurus(summary.totalDiscount)}`] : []),
      ...(summary.totalRounding !== 0
        ? [`Yuvarlama Farkı: ${summary.totalRounding > 0 ? '+' : ''}${formatKurus(summary.totalRounding)}`]
        : []),
      ...(summary.estimatedVatKurus > 0
        ? [`Tahmini KDV (%${settings?.estimatedVatPercent}, bilgi amaçlı): ${formatKurus(summary.estimatedVatKurus)}`]
        : []),
      ...(summary.fullCostSalesCount + summary.partialCostSalesCount > 0
        ? [`Tahmini Kâr (maliyetli kalemler): ${formatKurus(summary.knownProfitTotal)}`]
        : []),
      ...(wasteCostInRangeKurus > 0 ? [`Fire Maliyeti: −${formatKurus(wasteCostInRangeKurus)}`] : []),
      `Satış Adedi: ${summary.completedCount}${summary.cancelledCount > 0 ? ` (İptal: ${summary.cancelledCount})` : ''}`,
      `Nakit: ${formatKurus(summary.cashTotal)}${summary.creditSettledCash > 0 ? ` (Veresiye tahsilatından: +${formatKurus(summary.creditSettledCash)})` : ''}`,
      `Kart (POS): ${formatKurus(summary.cardTotal)}${summary.creditSettledCard > 0 ? ` (Veresiye tahsilatından: +${formatKurus(summary.creditSettledCard)})` : ''}`,
      `Havale/EFT: ${formatKurus(summary.transferTotal)}${summary.creditSettledTransfer > 0 ? ` (Veresiye tahsilatından: +${formatKurus(summary.creditSettledTransfer)})` : ''}`,
      ...(summary.creditOpenTotal > 0 ? [`Açık Veresiye: ${formatKurus(summary.creditOpenTotal)}`] : []),
      ...(summary.creditSettledTotal > 0 ? [`Tahsil Edilen Veresiye: ${formatKurus(summary.creditSettledTotal)}`] : []),
    ];
    if (summary.topProducts.length > 0) {
      lines.push('En Çok Satanlar:');
      for (const tp of summary.topProducts) {
        const qtyStr = tp.unit === 'piece' ? `${tp.totalPieces} adet` : formatGram(tp.totalGramTenths);
        lines.push(`- ${tp.name}: ${qtyStr} · ${formatKurus(tp.totalKurus)}`);
      }
    }
    const ok = await copyTextSafely(lines.join('\n'));
    if (ok) onOk('Gün sonu özeti panoya kopyalandı.');
    else onErr('Panoya kopyalanamadı.');
  };

  const exportCsv = () => {
    if (filteredSales.length === 0) {
      onErr('Dışa aktarılacak satış bulunamadı.');
      return;
    }
    const header = [
      'Satış No',
      'Tarih/Saat',
      'İş Günü',
      'Durum',
      'Ödeme Tipi',
      'Nakit (TL)',
      'Kart (TL)',
      'Havale (TL)',
      'Veresiye (TL)',
      'Tahsilat Durumu',
      'Tahsilat İş Günü',
      'Ara Toplam (TL)',
      'İndirim (TL)',
      'Yuvarlama (TL)',
      'Genel Toplam (TL)',
      'Kâr (TL)',
      'Not',
      'Kalemler',
    ];
    const fmtNum = (k: number) => (k / 100).toFixed(2).replace('.', ',');

    const blobParts: BlobPart[] = ['\uFEFF', header.map(h => csvEscape(h)).join(';')];
    for (const s of filteredSales) {
      const isCancelled = s.status === 'cancelled';
      let cashK = 0;
      let cardK = 0;
      let transferK = 0;
      let creditK = 0;
      if (!isCancelled) {
        if (s.splitPayments && s.splitPayments.length > 0) {
          for (const sp of s.splitPayments) {
            if (sp.method === 'cash') cashK += sp.amountKurus;
            else if (sp.method === 'card') cardK += sp.amountKurus;
            else if (sp.method === 'transfer') transferK += sp.amountKurus;
            else if (sp.method === 'credit') creditK += sp.amountKurus;
          }
        } else if (s.paymentMethod === 'cash') cashK = s.totalKurus;
        else if (s.paymentMethod === 'card') cardK = s.totalKurus;
        else if (s.paymentMethod === 'transfer') transferK = s.totalKurus;
        else if (s.paymentMethod === 'credit') creditK = s.totalKurus;
      }

      const creditPresent = isSaleCreditSale(s);
      const settleStatus = !creditPresent
        ? ''
        : s.creditSettledAt
          ? `Tahsil Edildi (${PAYMENT_LABELS[s.creditSettledMethod ?? 'cash']})`
          : 'Açık Veresiye';

      const itemsText = s.items
        .map(it => `${it.productNameSnapshot} (${formatItemQty(it)} = ${formatKurus(it.lineTotalKurus)})`)
        .join(' | ');

      const row = [
        csvEscape(s.saleNo),
        csvEscape(formatDateTimeTr(s.createdAt)),
        csvEscape(s.businessDay),
        csvEscape(isCancelled ? 'İptal' : 'Tamamlandı'),
        csvEscape(PAYMENT_LABELS[s.paymentMethod]),
        csvEscape(fmtNum(cashK), true),
        csvEscape(fmtNum(cardK), true),
        csvEscape(fmtNum(transferK), true),
        csvEscape(fmtNum(creditK), true),
        csvEscape(settleStatus),
        csvEscape(s.creditSettledBusinessDay ?? ''),
        csvEscape(isCancelled ? '0,00' : fmtNum(s.subtotalKurus), true),
        csvEscape(isCancelled ? '0,00' : fmtNum(s.discountKurus ?? 0), true),
        csvEscape(isCancelled ? '0,00' : fmtNum(s.roundingKurus ?? 0), true),
        csvEscape(isCancelled ? '0,00' : fmtNum(s.totalKurus), true),
        csvEscape(!isCancelled && s.profitKurus !== undefined ? fmtNum(s.profitKurus) : '', true),
        csvEscape(s.creditNote ?? ''),
        csvEscape(itemsText),
      ].join(';');
      blobParts.push(`\r\n${row}`);
    }

    const blob = new Blob(blobParts, { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `esnaf-satislar-${todayDay}.csv`);
    onOk('CSV raporu indirildi.');
  };

  const pagedSales = filteredSales.slice(0, visibleCount);

  return (
    <>
      <div className="sales-page">
      <section className="panel">
        <div className="panel-header">
          <h2>Satış Raporu & Gün Sonu Özeti</h2>
          <div className="banner-actions">
            <button type="button" className="btn small" onClick={exportCsv}>
              CSV İndir
            </button>
            <button type="button" className="btn small" onClick={() => void copyEndOfDaySummary()}>
              Özeti Kopyala
            </button>
          </div>
        </div>

        <div className="chip-row">
          <button
            type="button"
            className={preset === 'today' ? 'chip active' : 'chip'}
            aria-pressed={preset === 'today'}
            onClick={() => { setPreset('today'); setVisibleCount(PAGE_SIZE); }}
          >
            Bugün
          </button>
          <button
            type="button"
            className={preset === 'yesterday' ? 'chip active' : 'chip'}
            aria-pressed={preset === 'yesterday'}
            onClick={() => { setPreset('yesterday'); setVisibleCount(PAGE_SIZE); }}
          >
            Dün
          </button>
          <button
            type="button"
            className={preset === 'last7' ? 'chip active' : 'chip'}
            aria-pressed={preset === 'last7'}
            onClick={() => { setPreset('last7'); setVisibleCount(PAGE_SIZE); }}
          >
            Son 7 Gün
          </button>
          {(settings?.creditEnabled || summary.creditOpenTotal > 0 || preset === 'open_credit') && (
            <button
              type="button"
              className={preset === 'open_credit' ? 'chip active' : 'chip'}
              aria-pressed={preset === 'open_credit'}
              onClick={() => { setPreset('open_credit'); setVisibleCount(PAGE_SIZE); }}
            >
              Açık Veresiyeler
            </button>
          )}
          <button
            type="button"
            className={preset === 'all' ? 'chip active' : 'chip'}
            aria-pressed={preset === 'all'}
            onClick={() => { setPreset('all'); setVisibleCount(PAGE_SIZE); }}
          >
            Son {ALL_PRESET_LIMIT}
          </button>
          <button
            type="button"
            className={preset === 'custom' ? 'chip active' : 'chip'}
            aria-pressed={preset === 'custom'}
            onClick={() => { setPreset('custom'); setVisibleCount(PAGE_SIZE); }}
          >
            Tarih Seç
          </button>
        </div>

        {preset === 'custom' && (
          <div className="field-row" style={{ marginBottom: 14, maxWidth: 460 }}>
            <label className="field" style={{ flex: 1, marginBottom: 0 }}>
              <span className="label">Başlangıç</span>
              <input type="date" className="input" value={fromDay} onChange={e => setFromDay(e.target.value)} />
            </label>
            <label className="field" style={{ flex: 1, marginBottom: 0 }}>
              <span className="label">Bitiş</span>
              <input type="date" className="input" value={toDay} onChange={e => setToDay(e.target.value)} />
            </label>
          </div>
        )}

        <div className="summary-grid">
          <div className="stat-card stat-main">
            <div className="stat-label">Toplam Ciro</div>
            <div className="stat-value">{formatKurus(summary.completedTotal)}</div>
            <div className="stat-sub">
              {summary.completedCount} satış
              {summary.cancelledCount > 0 ? ` · ${summary.cancelledCount} iptal` : ''}
              {summary.totalDiscount > 0 ? ` · İndirim: ${formatKurus(summary.totalDiscount)}` : ''}
              {summary.totalRounding !== 0
                ? ` · Yuvarlama: ${summary.totalRounding > 0 ? '+' : ''}${formatKurus(summary.totalRounding)}`
                : ''}
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Nakit</div>
            <div className="stat-value-sm">{formatKurus(summary.cashTotal)}</div>
            {summary.creditSettledCash > 0 && (
              <div className="stat-sub">Veresiye tahsilatından: +{formatKurus(summary.creditSettledCash)}</div>
            )}
          </div>
          <div className="stat-card">
            <div className="stat-label">Kart (POS)</div>
            <div className="stat-value-sm">{formatKurus(summary.cardTotal)}</div>
            {summary.creditSettledCard > 0 && (
              <div className="stat-sub">Veresiye tahsilatından: +{formatKurus(summary.creditSettledCard)}</div>
            )}
          </div>
          <div className="stat-card">
            <div className="stat-label">Havale / EFT</div>
            <div className="stat-value-sm">{formatKurus(summary.transferTotal)}</div>
            {summary.creditSettledTransfer > 0 && (
              <div className="stat-sub">Veresiye tahsilatından: +{formatKurus(summary.creditSettledTransfer)}</div>
            )}
          </div>
        </div>

        {(summary.creditOpenTotal > 0 || summary.creditSettledTotal > 0) && (
          <div className="tare-summary" style={{ marginBottom: 12 }}>
            Açık Veresiye: <strong>{formatKurus(summary.creditOpenTotal)}</strong>
            {summary.creditSettledTotal > 0 && (
              <span>
                {' '}
                · Dönemde Tahsil Edilen Veresiye: <strong>{formatKurus(summary.creditSettledTotal)}</strong>
              </span>
            )}
          </div>
        )}

        {summary.estimatedVatKurus > 0 && (
          <div className="storage-status" style={{ marginBottom: 12, marginTop: 0 }}>
            Bilgi Amaçlı Tahmini KDV (%{settings?.estimatedVatPercent}):{' '}
            <strong>{formatKurus(summary.estimatedVatKurus)}</strong>
          </div>
        )}

        {(summary.fullCostSalesCount > 0 || summary.partialCostSalesCount > 0 || wasteCostInRangeKurus > 0) && (
          <div className="tare-summary" style={{ marginBottom: 12 }}>
            <div>
              Tahmini Brüt Kâr:{' '}
              <strong>{formatKurus(summary.knownProfitTotal)}</strong>{' '}
              <span className="muted small">
                ({summary.fullCostSalesCount} tam maliyetli
                {summary.partialCostSalesCount > 0 ? `, ${summary.partialCostSalesCount} kısmi maliyetli satış` : ''}
                {summary.missingCostItemCount > 0 ? ` · ${summary.missingCostItemCount} kalemde alış fiyatı yok` : ''})
              </span>
            </div>
            {wasteCostInRangeKurus > 0 && (
              <div className="muted small" style={{ marginTop: 4 }}>
                Dönem Fire/Zayiat Maliyeti: <strong>−{formatKurus(wasteCostInRangeKurus)}</strong>
              </div>
            )}
          </div>
        )}

        {summary.topProducts.length > 0 && (
          <div className="top-products">
            <div className="fav-strip-label">Dönemin En Çok Satanları</div>
            <div className="top-products-list">
              {summary.topProducts.map(tp => (
                <div key={tp.key} className="top-product-pill">
                  <strong>{tp.name}</strong>
                  <span className="muted small">
                    {tp.unit === 'piece' ? `${tp.totalPieces} adet` : formatGram(tp.totalGramTenths)} ·{' '}
                    {formatKurus(tp.totalKurus)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="cash-count-wrap">
          <button
            type="button"
            className="btn small"
            aria-expanded={cashCountOpen}
            onClick={() => setCashCountOpen(v => !v)}
          >
            {cashCountOpen ? 'Hızlı Kasa Sayımını Gizle' : 'Hızlı Kasa Sayımı (Opsiyonel)'}
          </button>
          {cashCountOpen && (
            <div className="cash-count-box">
              <div className="field-row">
                <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <span className="label">Gün Başı Nakit (TL)</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    placeholder="örn. 500"
                    value={openingCashInput}
                    onChange={e => setOpeningCashInput(e.target.value)}
                  />
                </label>
                <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <span className="label">Kasada Sayılan Nakit (TL)</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    placeholder="örn. 2450"
                    value={countedCashInput}
                    onChange={e => setCountedCashInput(e.target.value)}
                  />
                </label>
              </div>
              {cashCountResult && (
                <div className="tare-summary" style={{ marginTop: 10 }}>
                  Beklenen Nakit: <strong>{formatKurus(cashCountResult.expected)}</strong> · Fark:{' '}
                  <strong style={{ color: cashCountResult.diff < 0 ? 'var(--danger)' : 'var(--green)' }}>
                    {cashCountResult.diff > 0 ? '+' : ''}
                    {formatKurus(cashCountResult.diff)}
                  </strong>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Satış Geçmişi</h2>
          <span className="muted small">{filteredSales.length} kayıt</span>
        </div>

        <div className="search-row">
          <input
            className="input"
            aria-label="Satış no, ürün adı veya müşteri notu ara"
            placeholder="Satış no, ürün adı veya müşteri notu ara..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {filteredSales.length === 0 && <div className="empty">Seçilen aralıkta satış kaydı bulunamadı.</div>}

        <div className="list">
          {pagedSales.map(sale => {
            const isExpanded = expandedId === sale.id;
            const isCancelled = sale.status === 'cancelled';
            const hasCredit = isSaleCreditSale(sale);
            const creditAmt = getSaleCreditKurus(sale);
            const splitBadge =
              sale.splitPayments && sale.splitPayments.length > 0
                ? `Parçalı (${sale.splitPayments.map(sp => PAYMENT_LABELS[sp.method]).join('+')})`
                : PAYMENT_LABELS[sale.paymentMethod];

            return (
              <div key={sale.id} className={`sale-row ${isCancelled ? 'sale-cancelled' : ''}`}>
                <div className="sale-row-head">
                  <div className="sale-row-info" style={{ flex: 1 }}>
                    <div className="list-title">
                      <span>#{sale.saleNo}</span>
                      <span className="pill-pay">{splitBadge}</span>
                      {hasCredit && !isCancelled && (
                        <span className={sale.creditSettledAt ? 'pill-pay' : 'pill-warn'}>
                          {sale.creditSettledAt
                            ? `Tahsil Edildi (${PAYMENT_LABELS[sale.creditSettledMethod ?? 'cash']})`
                            : `Açık Veresiye: ${formatKurus(creditAmt)}`}
                        </span>
                      )}
                      {isCancelled && <span className="pill-cancel">İptal</span>}
                    </div>
                    <div className="list-sub">
                      <span>{formatDateTimeTr(sale.createdAt)}</span>
                      <span>· {sale.items.length} kalem</span>
                      {sale.discountKurus > 0 && <span>· İndirim: −{formatKurus(sale.discountKurus)}</span>}
                      {sale.creditNote && <span>· Not: {sale.creditNote}</span>}
                    </div>
                  </div>
                  <div className="sale-row-right">
                    <div className={`sale-row-total ${isCancelled ? 'strike' : ''}`}>{formatKurus(sale.totalKurus)}</div>
                    <div className="list-actions">
                      {hasCredit && !sale.creditSettledAt && !isCancelled && (
                        <button
                          type="button"
                          className="btn small primary"
                          onClick={() => {
                            setSettlingSale(sale);
                            setSettleMethod('cash');
                          }}
                        >
                          Tahsil Edildi
                        </button>
                      )}
                      <button type="button" className="btn small" onClick={() => setReceiptSale(sale)}>
                        Fiş
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedId(isExpanded ? null : sale.id)}
                      >
                        {isExpanded ? 'Gizle' : 'Detay'}
                      </button>
                      {!isCancelled && (
                        <button type="button" className="btn small danger" onClick={() => handleCancelSale(sale)}>
                          İptal Et
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="sale-detail">
                    {sale.items.map(it => (
                      <div key={it.id} className="sale-detail-item">
                        <div>
                          <strong>{it.productNameSnapshot}</strong>{' '}
                          <span className="muted small">({it.categoryNameSnapshot})</span>
                          <div className="muted small">
                            {formatItemQty(it)} × {formatPrice10k(it.unitPrice10kSnapshot, it.priceUnitSnapshot)}
                            {(it.tareWeightTenths ?? 0) > 0 && it.grossWeightTenths
                              ? ` · Brüt ${formatGram(it.grossWeightTenths)} − Dara ${formatGram(it.tareWeightTenths!)}`
                              : ''}
                          </div>
                        </div>
                        <strong>{formatKurus(it.lineTotalKurus)}</strong>
                      </div>
                    ))}
                    {isCancelled && sale.cancelledAt && (
                      <div className="muted small" style={{ marginTop: 8 }}>
                        İptal zamanı: {formatDateTimeTr(sale.cancelledAt)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {filteredSales.length > visibleCount && (
          <div style={{ marginTop: 14, textAlign: 'center' }}>
            <button type="button" className="btn" onClick={() => setVisibleCount(c => c + PAGE_SIZE)}>
              Daha Fazla Göster ({filteredSales.length - visibleCount} kaldı)
            </button>
          </div>
        )}
      </section>
      </div>

      <Modal open={!!settlingSale} onClose={() => setSettlingSale(null)} ariaLabel="Veresiye Tahsilatı" className="confirm-card">
        {settlingSale && (
          <>
            <div className="modal-head">
              <h3>
                Veresiye Tahsilatı{' '}
                <span style={{ whiteSpace: 'nowrap' }}>(#{settlingSale.saleNo})</span>
              </h3>
            </div>
            <p className="confirm-message">
              Tahsil edilecek tutar: <strong>{formatKurus(getSaleCreditKurus(settlingSale))}</strong>
              {settlingSale.creditNote ? `\nMüşteri / Not: ${settlingSale.creditNote}` : ''}
            </p>
            <div className="label" style={{ marginBottom: 8 }}>Tahsilat Yöntemi</div>
            <div className="payment-row" style={{ marginBottom: 14 }}>
              {(['cash', 'card', 'transfer'] as CreditSettleMethod[]).map(m => (
                <button
                  key={m}
                  type="button"
                  className={settleMethod === m ? 'pay-btn active' : 'pay-btn'}
                  aria-pressed={settleMethod === m}
                  onClick={() => setSettleMethod(m)}
                >
                  {PAYMENT_LABELS[m]}
                </button>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-lg primary" style={{ flex: 1 }} onClick={() => void handleConfirmSettle()}>
                Tahsilatı Onayla
              </button>
              <button type="button" className="btn btn-lg" style={{ flex: 1 }} onClick={() => setSettlingSale(null)}>
                Vazgeç
              </button>
            </div>
          </>
        )}
      </Modal>

      {receiptSale && (
        <ReceiptModal
          sale={receiptSale}
          businessName={settings?.businessName}
          businessPhone={settings?.businessPhone}
          onClose={() => setReceiptSale(null)}
          onOk={onOk}
          onErr={onErr}
        />
      )}
    </>
  );
}
