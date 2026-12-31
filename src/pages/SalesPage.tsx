import { useDeferredValue, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { SettleCreditModal } from '../components/credit/SettleCreditModal';
import { ReceiptModal } from '../components/ReceiptModal';
import { PeriodComparison } from '../components/reports/PeriodComparison';
import { PeriodPicker } from '../components/reports/PeriodPicker';
import { RevenueChart } from '../components/reports/RevenueChart';
import { useRangeSales } from '../components/reports/useRangeSales';
import { useReportPeriod } from '../components/reports/useReportPeriod';
import { db, type CreditPayment, type Customer, type Sale, type Settings, type StockMovement } from '../db';
import {
  PAYMENT_LABELS,
  formatGram,
  formatItemQty,
  formatKurus,
  formatPrice10k,
  normalizeTr,
} from '../domain/money';
import { ALL_PRESET_LIMIT, buildRevenueSeries, formatRangeTr, getComparison } from '../domain/reportPeriods';
import { summarizeSales } from '../domain/summarizeSales';
import { cancelSale, getSaleCreditKurus, isOpenUnassignedCredit, isSaleCreditSale } from '../services/saleService';
import { formatDateTimeTr, getBusinessDay } from '../utils/date';
import { copyTextSafely, csvEscape, downloadBlob } from '../utils/download';
import '../styles/reports.css';

const PAGE_SIZE = 50;
const NO_SALES: Sale[] = [];

export function SalesPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr, askConfirm } = props;
  const dayStartHour = settings?.dayStartHour ?? 0;
  const period = useReportPeriod(dayStartHour);
  const { preset, today: todayDay, range: effectiveRange } = period;
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [settlingSale, setSettlingSale] = useState<Sale | null>(null);

  const loadedSales = useRangeSales(preset, effectiveRange, { withCreditSettledInRange: true });
  const rangeSales = loadedSales ?? NO_SALES;
  const isLoading = loadedSales === undefined;

  const comparison = useMemo(() => getComparison(preset, effectiveRange, todayDay), [preset, effectiveRange, todayDay]);
  const previousSales = useRangeSales(preset, comparison?.range ?? null);

  // "Son 1000" lists sales by count, so payments and waste are limited to the days those sales span
  const paymentsFrom = useMemo(
    () =>
      preset === 'all'
        ? rangeSales.reduce((min, s) => (s.businessDay < min ? s.businessDay : min), todayDay)
        : effectiveRange.from,
    [preset, rangeSales, todayDay, effectiveRange.from],
  );

  // Compound index [type+createdAt] bounds waste query to selected period
  const wasteMovements = useLiveQuery(
    async () => {
      const [fy = 2020, fm = 1, fd = 1] = paymentsFrom.split('-').map(Number);
      const [ty = 2030, tm = 12, td = 31] = effectiveRange.to.split('-').map(Number);
      const startMs = new Date(fy, fm - 1, fd, dayStartHour, 0, 0).getTime() - 86_400_000;
      const endMs = new Date(ty, tm - 1, td + 1, dayStartHour, 0, 0).getTime() + 86_400_000;
      return db.stockMovements
        .where('[type+createdAt]')
        .between(['waste', startMs], ['waste', endMs], true, true)
        .toArray();
    },
    [paymentsFrom, effectiveRange.to, dayStartHour],
    [] as StockMovement[],
  );

  const rangePayments = useLiveQuery(
    () => db.creditPayments.where('businessDay').between(paymentsFrom, effectiveRange.to, true, true).toArray(),
    [paymentsFrom, effectiveRange.to],
    [] as CreditPayment[],
  );
  const customers = useLiveQuery(() => db.customers.toArray(), [], [] as Customer[]);

  const filteredSales = useMemo(() => {
    const q = normalizeTr(deferredSearch);
    if (!q) return rangeSales;
    return rangeSales.filter(s => {
      if (normalizeTr(s.saleNo).includes(q)) return true;
      if (s.creditNote && normalizeTr(s.creditNote).includes(q)) return true;
      if (s.customerName && normalizeTr(s.customerName).includes(q)) return true;
      return s.items.some(it => normalizeTr(it.productNameSnapshot).includes(q));
    });
  }, [rangeSales, deferredSearch]);

  const wasteCostInRangeKurus = useMemo(() => {
    let total = 0;
    for (const m of wasteMovements) {
      if (m.costKurusSnapshot === undefined) continue;
      const bDay = getBusinessDay(m.createdAt, dayStartHour);
      if (bDay >= paymentsFrom && bDay <= effectiveRange.to) {
        total += m.costKurusSnapshot;
      }
    }
    return total;
  }, [wasteMovements, dayStartHour, paymentsFrom, effectiveRange.to]);

  // Totals cover the whole period; the search box only narrows the list below.
  const summary = useMemo(
    () => summarizeSales(rangeSales, effectiveRange, settings?.estimatedVatPercent ?? 0, rangePayments),
    [rangeSales, rangePayments, effectiveRange, settings?.estimatedVatPercent],
  );

  const previousSummary = useMemo(
    () => (comparison && previousSales ? summarizeSales(previousSales, comparison.range) : null),
    [comparison, previousSales],
  );
  const revenueSeries = useMemo(
    () => (preset === 'all' ? null : buildRevenueSeries(rangeSales, effectiveRange, todayDay)),
    [preset, rangeSales, effectiveRange, todayDay],
  );

  const handleCancelSale = (sale: Sale) => {
    if (sale.status === 'cancelled') return;
    askConfirm(
      {
        title: `Satış İptali (#${sale.saleNo})`,
        message: `${formatKurus(sale.totalKurus)} tutarındaki satış iptal edilsin mi?\nKayıt silinmez, iptal olarak işaretlenir ve toplamdan düşülür.${sale.customerId ? `\n${sale.customerName ?? 'Müşteri'} hesabındaki borç da silinir.` : ''}`,
        confirmLabel: 'Satışı İptal Et',
        danger: true,
      },
      async () => {
        try {
          const { refundKurus } = await cancelSale(sale.id, dayStartHour);
          onOk(
            refundKurus > 0
              ? `#${sale.saleNo} iptal edildi. Günü kapandığı için ${formatKurus(refundKurus)} bugünkü kasadan iade yazıldı.`
              : `#${sale.saleNo} iptal edildi.`,
          );
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Satış iptal edilemedi.');
        }
      },
    );
  };

  const copyEndOfDaySummary = async () => {
    const title = settings?.businessName?.trim() || 'Esnaf Gramaj';
    const rangeLabel = preset === 'all' ? `Son ${ALL_PRESET_LIMIT} Kayıt` : formatRangeTr(effectiveRange);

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
      ...(summary.creditGivenTotal > 0 ? [`Verilen Veresiye: ${formatKurus(summary.creditGivenTotal)}`] : []),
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
    const customerNames = new Map(customers.map(c => [c.id, c.name]));
    const q = normalizeTr(deferredSearch);
    const csvPayments = rangePayments.filter(
      p => !p.cancelledAt && (!q || normalizeTr(customerNames.get(p.customerId) ?? '').includes(q)),
    );
    if (filteredSales.length === 0 && csvPayments.length === 0) {
      onErr('Dışa aktarılacak kayıt bulunamadı.');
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
      'Müşteri',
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
        : s.customerId
          ? 'Müşteri Hesabında'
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
        csvEscape(s.customerName ?? ''),
        csvEscape(s.creditNote ?? ''),
        csvEscape(itemsText),
      ].join(';');
      blobParts.push(`\r\n${row}`);
    }

    // Payments are separate rows: they fill the register columns but add nothing to revenue
    for (const p of csvPayments) {
      const amount = (method: CreditPayment['method']) => csvEscape(p.method === method ? fmtNum(p.amountKurus) : '0,00', true);
      const row = [
        'Tahsilat',
        csvEscape(formatDateTimeTr(p.createdAt)),
        csvEscape(p.businessDay),
        'Tahsilat',
        csvEscape(PAYMENT_LABELS[p.method]),
        amount('cash'),
        amount('card'),
        amount('transfer'),
        '0,00',
        'Veresiye Tahsilatı',
        csvEscape(p.businessDay),
        '0,00',
        '0,00',
        '0,00',
        '0,00',
        '',
        csvEscape(customerNames.get(p.customerId) ?? ''),
        csvEscape(p.note ?? ''),
        '',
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
          <h2>Satış Raporu</h2>
          <div className="banner-actions">
            <button type="button" className="btn small" disabled={isLoading} onClick={exportCsv}>
              CSV İndir
            </button>
            <button type="button" className="btn small" disabled={isLoading} onClick={() => void copyEndOfDaySummary()}>
              Özeti Kopyala
            </button>
          </div>
        </div>

        <PeriodPicker period={period} onChange={() => setVisibleCount(PAGE_SIZE)} />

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

        {(summary.creditGivenTotal > 0 || summary.creditSettledTotal > 0) && (
          <div className="tare-summary" style={{ marginBottom: 12 }}>
            Dönemde Verilen Veresiye: <strong>{formatKurus(summary.creditGivenTotal)}</strong>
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

        {!isLoading && comparison && previousSummary && (
          <PeriodComparison
            label={comparison.label}
            current={summary}
            previous={previousSummary}
            isOngoing={effectiveRange.from <= todayDay && effectiveRange.to >= todayDay}
          />
        )}

        {!isLoading && revenueSeries && (
          <RevenueChart key={`${effectiveRange.from}|${effectiveRange.to}`} series={revenueSeries} />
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

        {filteredSales.length === 0 && (
          <div className="empty">{isLoading ? 'Yükleniyor...' : 'Seçilen aralıkta satış kaydı bulunamadı.'}</div>
        )}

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
                        <span className={isOpenUnassignedCredit(sale) ? 'pill-warn' : 'pill-pay'}>
                          {sale.customerId
                            ? `Veresiye: ${formatKurus(creditAmt)}`
                            : sale.creditSettledAt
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
                      {sale.customerName && <span>· Müşteri: {sale.customerName}</span>}
                      {sale.creditNote && <span>· Not: {sale.creditNote}</span>}
                    </div>
                  </div>
                  <div className="sale-row-right">
                    <div className={`sale-row-total ${isCancelled ? 'strike' : ''}`}>{formatKurus(sale.totalKurus)}</div>
                    <div className="list-actions">
                      {isOpenUnassignedCredit(sale) && (
                        <button
                          type="button"
                          className="btn small primary"
                          onClick={() => setSettlingSale(sale)}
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

      {settlingSale && (
        <SettleCreditModal
          sale={settlingSale}
          dayStartHour={dayStartHour}
          onClose={() => setSettlingSale(null)}
          onOk={onOk}
          onErr={onErr}
        />
      )}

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
