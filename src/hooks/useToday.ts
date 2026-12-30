import { useEffect, useState } from 'react';
import { getBusinessDay } from '../utils/date';

/** Current business day, refreshed every minute and when the app becomes visible again. */
export function useToday(dayStartHour: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return getBusinessDay(now, dayStartHour);
}
