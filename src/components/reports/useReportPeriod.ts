import { useMemo, useState } from 'react';
import { getPeriodRange, type PeriodPreset } from '../../domain/reportPeriods';
import { useToday } from '../../hooks/useToday';

export function useReportPeriod(dayStartHour: number) {
  const today = useToday(dayStartHour);
  const [preset, setPreset] = useState<PeriodPreset>('today');
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const range = useMemo(
    () => getPeriodRange(preset, today, customFrom, customTo),
    [preset, today, customFrom, customTo],
  );
  return { today, preset, setPreset, customFrom, setCustomFrom, customTo, setCustomTo, range };
}

export type ReportPeriod = ReturnType<typeof useReportPeriod>;
