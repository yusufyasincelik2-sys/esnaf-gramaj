import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatKurus } from '../../domain/money';
import { formatRangeTr, type BucketSize, type RevenueBucket, type RevenueSeries } from '../../domain/reportPeriods';
import { formatDayTr } from '../../utils/date';

const TITLE: Record<BucketSize, string> = {
  day: 'Günlük Ciro',
  week: 'Haftalık Ciro',
  month: 'Aylık Ciro',
  year: 'Yıllık Ciro',
};
const UNIT: Record<BucketSize, string> = { day: 'gün', week: 'hafta', month: 'ay', year: 'yıl' };

const weekdayFormat = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' });
const dayWithName = (day: string) => `${formatDayTr(day)} ${weekdayFormat.format(new Date(`${day}T00:00:00Z`))}`;

/** Smallest of 1, 2, 5 x 10^n TL that is not below the highest bar. */
function axisTopKurus(maxKurus: number): number {
  let step = 100;
  while (true) {
    for (const factor of [1, 2, 5]) if (step * factor >= maxKurus) return step * factor;
    step *= 10;
  }
}

function axisLabel(kurus: number): string {
  const units: [number, string][] = [
    [100_000_000, ' mn'],
    [100_000, ' bin'],
  ];
  const [size, suffix] = units.find(([u]) => kurus >= u) ?? [100, ''];
  return `${(kurus / size).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}${suffix}`;
}

export function RevenueChart({ series }: { series: RevenueSeries }) {
  const { size, buckets, bestDay } = series;
  const lastIndex = buckets.length - 1;
  const [picked, setPicked] = useState(lastIndex);
  const index = Math.min(picked, lastIndex);
  const selected = buckets[index]!;
  const top = axisTopKurus(Math.max(...buckets.map(b => b.totalKurus)));

  const bucketLabel = (b: RevenueBucket) => (b.from === b.to ? dayWithName(b.from) : formatRangeTr(b));
  const bucketValue = (b: RevenueBucket) =>
    b.saleCount === 0 ? 'satış yok' : `${formatKurus(b.totalKurus)} · ${b.saleCount} satış`;
  const move = (to: number) => setPicked(Math.max(0, Math.min(lastIndex, to)));

  // Bars can be a few pixels wide on a phone: the whole plot is the target and picks the bar under the finger
  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0) move(Math.floor(((e.clientX - box.left) / box.width) * buckets.length));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const targets: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      Home: 0,
      End: lastIndex,
    };
    const target = targets[e.key];
    if (target === undefined) return;
    e.preventDefault();
    move(target);
  };

  return (
    <section className="report-chart" aria-label={TITLE[size]}>
      <h3>{TITLE[size]} (TL)</h3>
      <div className="chart-readout">
        <button
          type="button"
          className="btn"
          aria-label={`Önceki ${UNIT[size]}`}
          disabled={index === 0}
          onClick={() => move(index - 1)}
        >
          ‹
        </button>
        <div>
          <strong>{selected.saleCount === 0 ? 'Satış yok' : formatKurus(selected.totalKurus)}</strong>
          <span className="muted small">
            {bucketLabel(selected)}
            {selected.saleCount > 0 ? ` · ${selected.saleCount} satış` : ''}
          </span>
        </div>
        <button
          type="button"
          className="btn"
          aria-label={`Sonraki ${UNIT[size]}`}
          disabled={index === lastIndex}
          onClick={() => move(index + 1)}
        >
          ›
        </button>
      </div>

      <div className="chart-body">
        <div className="chart-axis" aria-hidden="true">
          <span>{axisLabel(top)}</span>
          <span>{axisLabel(top / 2)}</span>
          <span>0</span>
        </div>
        <div
          className="chart-plot"
          role="slider"
          tabIndex={0}
          aria-label={`${TITLE[size]} grafiği`}
          aria-valuemin={1}
          aria-valuemax={buckets.length}
          aria-valuenow={index + 1}
          aria-valuetext={`${bucketLabel(selected)}: ${bucketValue(selected)}`}
          onKeyDown={onKeyDown}
          onPointerDown={pickAt}
          onPointerMove={pickAt}
        >
          {buckets.map((b, i) => (
            <div key={b.from} className={i === index ? 'chart-slot selected' : 'chart-slot'}>
              {b.totalKurus > 0 && <div className="chart-bar" style={{ height: `${(b.totalKurus / top) * 100}%` }} />}
            </div>
          ))}
        </div>
      </div>
      <div className="chart-ends muted small" aria-hidden="true">
        <span>{formatDayTr(buckets[0]!.from)}</span>
        <span>{formatDayTr(buckets[lastIndex]!.to)}</span>
      </div>

      <p className="chart-best">
        {bestDay ? (
          <>
            En iyi gün: <strong>{dayWithName(bestDay.day)}</strong>, {formatKurus(bestDay.totalKurus)}
          </>
        ) : (
          'Bu dönemde satış yok.'
        )}
      </p>

      <details>
        <summary>Rakamları liste olarak göster</summary>
        <table className="chart-table">
          <thead>
            <tr>
              <th scope="col">Tarih</th>
              <th scope="col">Ciro</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map(b => (
              <tr key={b.from}>
                <th scope="row">{bucketLabel(b)}</th>
                <td>{bucketValue(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
