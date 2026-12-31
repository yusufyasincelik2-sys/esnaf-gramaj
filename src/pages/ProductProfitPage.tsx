import { useDeferredValue, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { PeriodPicker } from '../components/reports/PeriodPicker';
import { useRangeSales } from '../components/reports/useRangeSales';
import { useReportPeriod } from '../components/reports/useReportPeriod';
import { db, type Product, type Settings } from '../db';
import { formatGram, formatKurus, formatPrice10k, normalizeTr } from '../domain/money';
import {
  buildProductProfit,
  calcMarginTenths,
  sortProductRows,
  type ProductSalesRow,
  type ProductSort,
} from '../domain/productProfit';
import { ALL_PRESET_LIMIT, formatPercentTenths } from '../domain/reportPeriods';
import { csvEscape, downloadBlob } from '../utils/download';
import '../styles/reports.css';

const PAGE_SIZE = 50;
const NO_PRODUCTS: Product[] = [];
const SORTS: { id: ProductSort; label: string }[] = [
  { id: 'profit', label: 'Kâra göre' },
  { id: 'revenue', label: 'Ciroya göre' },
  { id: 'count', label: 'Satış sayısına göre' },
];

const formatQty = (row: ProductSalesRow) =>
  row.unit === 'piece' ? `${row.totalPieces} adet` : formatGram(row.totalGramTenths);

const formatMargin = (profitKurus: number, revenueKurus: number) => {
  const margin = calcMarginTenths(profitKurus, revenueKurus);
  return margin === null ? '-' : formatPercentTenths(margin);
};

function ProfitFigures({ row }: { row: ProductSalesRow }) {
  const { profitKurus } = row;
  return (
    <dl className="profit-figures">
      <div>
        <dt>Ciro</dt>
        <dd>{formatKurus(row.revenueKurus)}</dd>
      </div>
      {profitKurus === undefined ? (
        <div className="profit-missing">alış fiyatı yok</div>
      ) : (
        <>
          <div>
            <dt>Maliyet</dt>
            <dd>{formatKurus(row.knownCostKurus)}</dd>
          </div>
          <div>
            <dt>{profitKurus < 0 ? 'Brüt zarar' : 'Brüt kâr'}</dt>
            <dd className={profitKurus < 0 ? 'is-loss' : undefined}>{formatKurus(Math.abs(profitKurus))}</dd>
          </div>
          <div>
            <dt>Kâr oranı</dt>
            <dd>{formatMargin(profitKurus, row.knownRevenueKurus)}</dd>
          </div>
        </>
      )}
    </dl>
  );
}

export function ProductProfitPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onOk, onErr } = props;
  const period = useReportPeriod(settings?.dayStartHour ?? 0);
  const { preset, range, today } = period;
  const [sort, setSort] = useState<ProductSort>('profit');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [visibleUnsold, setVisibleUnsold] = useState(PAGE_SIZE);

  const sales = useRangeSales(preset, range);
  const loadedProducts = useLiveQuery(() => db.products.toArray(), []);
  const isLoading = sales === undefined || loadedProducts === undefined;

  const report = useMemo(
    () => buildProductProfit(sales ?? [], loadedProducts ?? NO_PRODUCTS, range),
    [sales, loadedProducts, range],
  );
  const sortedRows = useMemo(() => sortProductRows(report.rows, sort), [report.rows, sort]);
  const query = normalizeTr(deferredSearch);
  const rows = useMemo(
    () => (query ? sortedRows.filter(r => normalizeTr(r.name).includes(query)) : sortedRows),
    [sortedRows, query],
  );
  const unsold = useMemo(
    () => (query ? report.unsold.filter(p => normalizeTr(p.name).includes(query)) : report.unsold),
    [report.unsold, query],
  );
  const { totals } = report;
  const uncostedRevenueKurus = totals.revenueKurus - totals.knownRevenueKurus;

  const resetPaging = () => {
    setVisibleCount(PAGE_SIZE);
    setVisibleUnsold(PAGE_SIZE);
  };

  const exportCsv = () => {
    if (rows.length === 0) {
      onErr('Dışa aktarılacak ürün bulunamadı.');
      return;
    }
    const fmtNum = (k: number) => (k / 100).toFixed(2).replace('.', ',');
    const header = [
      'Ürün',
      'Miktar',
      'Birim',
      'Satış Sayısı',
      'Ciro (TL)',
      'Alış Fiyatı Bilinen Ciro (TL)',
      'Maliyet (TL)',
      'Brüt Kâr (TL)',
      'Kâr Oranı (%)',
      'Not',
    ];
    const lines = rows.map(r => {
      const hasCost = r.profitKurus !== undefined;
      const margin = hasCost ? calcMarginTenths(r.profitKurus!, r.knownRevenueKurus) : null;
      return [
        csvEscape(r.name),
        csvEscape(r.unit === 'piece' ? r.totalPieces : (r.totalGramTenths / 10).toFixed(1).replace('.', ','), true),
        r.unit === 'piece' ? 'adet' : 'g',
        csvEscape(r.saleCount, true),
        csvEscape(fmtNum(r.revenueKurus), true),
        csvEscape(fmtNum(r.knownRevenueKurus), true),
        csvEscape(hasCost ? fmtNum(r.knownCostKurus) : '', true),
        csvEscape(hasCost ? fmtNum(r.profitKurus!) : '', true),
        csvEscape(margin === null ? '' : (margin / 10).toFixed(1).replace('.', ','), true),
        !hasCost ? 'alış fiyatı yok' : r.knownRevenueKurus !== r.revenueKurus ? 'bir kısmında alış fiyatı yok' : '',
      ].join(';');
    });
    const text = `\uFEFF${[header.map(h => csvEscape(h)).join(';'), ...lines].join('\r\n')}`;
    downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8;' }), `esnaf-urun-kari-${today}.csv`);
    onOk('CSV raporu indirildi.');
  };

  return (
    <div className="sales-page">
      <section className="panel">
        <div className="panel-header">
          <h2>Ürün Kârı</h2>
          <button type="button" className="btn small" disabled={isLoading} onClick={exportCsv}>
            CSV İndir
          </button>
        </div>
        <PeriodPicker period={period} onChange={resetPaging} />

        <div className="summary-grid">
          <div className="stat-card stat-main">
            <div className="stat-label">Toplam Ciro</div>
            <div className="stat-value">{formatKurus(totals.revenueKurus)}</div>
            <div className="stat-sub">{report.rows.length} çeşit ürün</div>
          </div>
          {totals.profitKurus !== undefined && (
            <>
              <div className="stat-card">
                <div className="stat-label">Maliyet</div>
                <div className="stat-value-sm">{formatKurus(totals.knownCostKurus)}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">{totals.profitKurus < 0 ? 'Tahmini Brüt Zarar' : 'Tahmini Brüt Kâr'}</div>
                <div className="stat-value-sm">{formatKurus(Math.abs(totals.profitKurus))}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Kâr Oranı</div>
                <div className="stat-value-sm">{formatMargin(totals.profitKurus, totals.knownRevenueKurus)}</div>
              </div>
            </>
          )}
        </div>
        {uncostedRevenueKurus > 0 && (
          <div className="tare-summary">
            {formatKurus(uncostedRevenueKurus)} tutarındaki satışın alış fiyatı yok, kâra katılmadı. Ürünlere alış fiyatı
            girerseniz sonraki satışların kârı da hesaplanır.
          </div>
        )}
        <p className="muted small note">
          İndirim ve yuvarlama ürünlere paylaştırılmıştır. Fire, kira gibi giderler düşülmez.
        </p>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Satılan Ürünler</h2>
          <span className="muted small">{rows.length} ürün</span>
        </div>
        <div className="search-row">
          <input
            className="input"
            aria-label="Ürün ara"
            placeholder="Ürün ara..."
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              resetPaging();
            }}
          />
        </div>
        <div className="chip-row" role="group" aria-label="Sıralama">
          {SORTS.map(s => (
            <button
              key={s.id}
              type="button"
              className={sort === s.id ? 'chip active' : 'chip'}
              aria-pressed={sort === s.id}
              onClick={() => setSort(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>

        {rows.length === 0 && (
          <div className="empty">
            {isLoading ? 'Yükleniyor...' : query ? 'Aramaya uyan satış yok.' : 'Bu dönemde satış yok.'}
          </div>
        )}
        <div className="list">
          {rows.slice(0, visibleCount).map(row => (
            <div key={row.key} className="list-row profit-row">
              <div className="list-main">
                <div className="list-title">{row.name}</div>
                <div className="list-sub">
                  <span>{formatQty(row)}</span>
                  <span>· {row.saleCount} satış</span>
                  {!row.productId && <span>· Serbest kalem</span>}
                </div>
                {row.profitKurus !== undefined && row.knownRevenueKurus !== row.revenueKurus && (
                  <div className="muted small">
                    {formatKurus(row.revenueKurus - row.knownRevenueKurus)} tutarında alış fiyatı yok, kâra katılmadı.
                  </div>
                )}
              </div>
              <ProfitFigures row={row} />
            </div>
          ))}
        </div>
        {rows.length > visibleCount && (
          <button type="button" className="btn" onClick={() => setVisibleCount(c => c + PAGE_SIZE)}>
            Daha Fazla Göster ({rows.length - visibleCount} kaldı)
          </button>
        )}
      </section>

      {!isLoading && (
        <section className="panel">
          <div className="panel-header">
            <h2>Bu dönemde satılmayanlar</h2>
            <span className="muted small">{unsold.length} ürün</span>
          </div>
          {preset === 'all' && <p className="muted small">Son {ALL_PRESET_LIMIT} satış kaydında hiç geçmeyen ürünler.</p>}
          {unsold.length === 0 && (
            <div className="empty">{query ? 'Aramaya uyan ürün yok.' : 'Satılmayan ürün yok.'}</div>
          )}
          <div className="list">
            {unsold.slice(0, visibleUnsold).map(p => (
              <div key={p.id} className="list-row">
                <div className="list-title">{p.name}</div>
                <span className="muted">{formatPrice10k(p.unitPrice10k, p.priceUnit)}</span>
              </div>
            ))}
          </div>
          {unsold.length > visibleUnsold && (
            <button type="button" className="btn" onClick={() => setVisibleUnsold(c => c + PAGE_SIZE)}>
              Daha Fazla Göster ({unsold.length - visibleUnsold} kaldı)
            </button>
          )}
        </section>
      )}
    </div>
  );
}
