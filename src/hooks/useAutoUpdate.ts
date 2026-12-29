import { useEffect, useRef } from 'react';

const OPEN_TAB_LOCK = 'esnaf-gramaj-open-tab';

/**
 * Applies a waiting version right after opening, before the user touches anything.
 * Once they have, or when another tab is open (it would reload too), the "Güncelle" notice is used instead.
 */
export function useAutoUpdate(needRefresh: boolean, applyUpdate: () => void) {
  const touchedRef = useRef(false);
  const applyRef = useRef(applyUpdate);
  useEffect(() => {
    applyRef.current = applyUpdate;
  });

  useEffect(() => {
    const onTouch = () => {
      touchedRef.current = true;
    };
    window.addEventListener('pointerdown', onTouch, true);
    window.addEventListener('keydown', onTouch, true);
    const closed = new AbortController();
    // Held until the tab closes, so tabs can count each other
    navigator.locks
      ?.request(OPEN_TAB_LOCK, { mode: 'shared', signal: closed.signal }, () =>
        new Promise<void>(resolve => closed.signal.addEventListener('abort', () => resolve())),
      )
      .catch(() => undefined);
    return () => {
      window.removeEventListener('pointerdown', onTouch, true);
      window.removeEventListener('keydown', onTouch, true);
      closed.abort();
    };
  }, []);

  useEffect(() => {
    if (!needRefresh || touchedRef.current || !navigator.locks) return;
    let cancelled = false;
    void navigator.locks.query().then(({ held = [] }) => {
      const openTabs = held.filter(lock => lock.name === OPEN_TAB_LOCK).length;
      if (!cancelled && !touchedRef.current && openTabs <= 1) applyRef.current();
    });
    return () => {
      cancelled = true;
    };
  }, [needRefresh]);
}
