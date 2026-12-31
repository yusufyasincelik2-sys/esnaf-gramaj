import { ALL_PRESET_LIMIT, formatRangeTr, type PeriodPreset } from '../../domain/reportPeriods';
import type { ReportPeriod } from './useReportPeriod';

const PRESETS: { id: PeriodPreset; label: string }[] = [
  { id: 'today', label: 'Bugün' },
  { id: 'yesterday', label: 'Dün' },
  { id: 'last7', label: 'Son 7 Gün' },
  { id: 'thisMonth', label: 'Bu Ay' },
  { id: 'lastMonth', label: 'Geçen Ay' },
  { id: 'all', label: `Son ${ALL_PRESET_LIMIT}` },
  { id: 'custom', label: 'Tarih Seç' },
];

export function PeriodPicker({ period, onChange }: { period: ReportPeriod; onChange?: () => void }) {
  const { preset, range } = period;
  return (
    <>
      <div className="chip-row" role="group" aria-label="Dönem">
        {PRESETS.map(p => (
          <button
            key={p.id}
            type="button"
            className={preset === p.id ? 'chip active' : 'chip'}
            aria-pressed={preset === p.id}
            onClick={() => {
              period.setPreset(p.id);
              onChange?.();
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="field-row report-dates">
          <label className="field">
            <span className="label">Başlangıç</span>
            <input
              type="date"
              className="input"
              value={period.customFrom}
              onChange={e => {
                period.setCustomFrom(e.target.value);
                onChange?.();
              }}
            />
          </label>
          <label className="field">
            <span className="label">Bitiş</span>
            <input
              type="date"
              className="input"
              value={period.customTo}
              onChange={e => {
                period.setCustomTo(e.target.value);
                onChange?.();
              }}
            />
          </label>
        </div>
      )}
      <p className="muted small report-range">
        {preset === 'all' ? `En son ${ALL_PRESET_LIMIT} satış kaydı` : formatRangeTr(range)}
      </p>
    </>
  );
}
