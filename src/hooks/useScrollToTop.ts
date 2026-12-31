import { useEffect, useRef } from 'react';

/** Starts a newly opened screen at its top instead of where the previous one was scrolled to. */
export function useScrollToTop(screenKey: string | null): void {
  const shownRef = useRef(screenKey);
  useEffect(() => {
    if (shownRef.current === screenKey) return;
    shownRef.current = screenKey;
    window.scrollTo(0, 0);
  }, [screenKey]);
}
