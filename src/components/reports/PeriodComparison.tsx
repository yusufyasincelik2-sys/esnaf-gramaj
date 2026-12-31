import { formatKurus } from '../../domain/money';
import { calcChange, formatPercentTenths, type Change } from '../../domain/reportPeriods';
import type { SalesSummaryResult } from '../../domain/summarizeSales';

const ARROW: Record<Change['direction'], string> = { up: '▲', down: '▼', same: '=' };

function ChangeRow(props: { label: string; current: number; previous: number; format: (n: number) => string }) {
  const { label, current, previous, format } = props;
  const { diff, direction, percentTenths } = calcChange(current, previous);
  const size = `${format(Math.abs(diff))}${percentTenths !== null ? ` (${formatPercentTenths(percentTenths)})` : ''}`;
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <span className={`change change-${direction}`}>
          <span aria-hidden="true">{ARROW[direction]}</span>{' '}
          {direction === 'same' ? 'Aynı' : `${size} ${direction === 'up' ? 'fazla' : 'az'}`}
        </span>
        <span className="muted small">Önceki: {format(previous)}</span>
      </dd>
    </div>
  );
}

const hasKnownCost = (s: SalesSummaryResult) => s.fullCostSalesCount + s.partialCostSalesCount > 0;

export function PeriodComparison(props: {
  label: string;
  current: SalesSummaryResult;
  previous: SalesSummaryResult;
  /** The period includes today, which is not over yet. */
  isOngoing: boolean;
}) {
  const { label, current, previous, isOngoing } = props;
  const canCompareProfit = hasKnownCost(current) && hasKnownCost(previous);
  const isCostMissing = current.missingCostItemCount > 0 || previous.missingCostItemCount > 0;
  return (
    <section className="report-compare" aria-label="Önceki dönemle karşılaştırma">
      <h3>{label}</h3>
      {previous.completedCount === 0 ? (
        <p className="muted">Karşılaştırılamıyor: önceki dönemde satış yok.</p>
      ) : (
        <>
          <dl>
            <ChangeRow
              label="Ciro"
              current={current.completedTotal}
              previous={previous.completedTotal}
              format={formatKurus}
            />
            <ChangeRow
              label="Satış sayısı"
              current={current.completedCount}
              previous={previous.completedCount}
              format={n => `${n} satış`}
            />
            {canCompareProfit && (
              <ChangeRow
                label="Tahmini brüt kâr"
                current={current.knownProfitTotal}
                previous={previous.knownProfitTotal}
                format={formatKurus}
              />
            )}
          </dl>
          {!canCompareProfit && current.completedCount > 0 && (
            <p className="muted small">Kâr karşılaştırması için iki dönemde de alış fiyatı girilmiş satış olmalı.</p>
          )}
          {canCompareProfit && isCostMissing && (
            <p className="muted small">Bazı kalemlerde alış fiyatı yok; kâr farkı tam olmayabilir.</p>
          )}
          {isOngoing && <p className="muted small">Bugün henüz bitmedi, fark gün içinde değişir.</p>}
        </>
      )}
    </section>
  );
}
