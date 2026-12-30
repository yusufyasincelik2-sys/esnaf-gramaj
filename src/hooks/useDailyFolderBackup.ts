import { useEffect, useRef, useState } from 'react';
import type { Settings } from '../db';
import { backupToFolder } from '../utils/backupFolder';
import { getBusinessDay } from '../utils/date';

/**
 * Writes the first backup of the day to the chosen folder when the app opens.
 * Returns a message when the user has to step in, null otherwise.
 */
export function useDailyFolderBackup(settings: Settings | undefined, hasSales: boolean): string | null {
  const startedRef = useRef(false);
  const [issue, setIssue] = useState<{ text: string; since: number } | null>(null);

  useEffect(() => {
    if (startedRef.current || !settings || !hasSales) return;
    startedRef.current = true;
    const { dayStartHour, lastBackupAt } = settings;
    if (lastBackupAt && getBusinessDay(lastBackupAt, dayStartHour) >= getBusinessDay(Date.now(), dayStartHour)) return;
    backupToFolder({ mayAsk: false }).then(
      result => {
        if (result.status === 'needs-permission') {
          setIssue({ text: 'Otomatik yedek için tarayıcı klasör iznini yeniden istiyor.', since: Date.now() });
        }
      },
      () => setIssue({ text: 'Yedek klasörüne yazılamadı. Klasör silinmiş veya taşınmış olabilir.', since: Date.now() }),
    );
  }, [settings, hasSales]);

  // Any later backup settles it
  return issue && (settings?.lastBackupAt ?? 0) < issue.since ? issue.text : null;
}
