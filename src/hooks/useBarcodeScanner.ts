import { useEffect, useRef } from 'react';

const MIN_LENGTH = 4;
const MAX_KEY_GAP_MS = 50;
const MAX_ENTER_GAP_MS = 120;

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** USB scanners act as a keyboard: a burst faster than any person types, ended by Enter. */
export function useBarcodeScanner(onScan: (code: string) => void): void {
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  });

  useEffect(() => {
    let buffer = '';
    let lastAt = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift' || e.key === 'CapsLock') return;
      if (isTypingTarget(e.target) || e.ctrlKey || e.altKey || e.metaKey || e.repeat) {
        buffer = '';
        return;
      }
      const gap = e.timeStamp - lastAt;
      lastAt = e.timeStamp;

      if (e.key === 'Enter') {
        const code = buffer;
        buffer = '';
        if (code.length < MIN_LENGTH || gap > MAX_ENTER_GAP_MS) return;
        // Otherwise the scanner's Enter would press whichever button has the focus
        e.preventDefault();
        e.stopPropagation();
        if (!document.querySelector('[aria-modal="true"]')) onScanRef.current(code.trim());
        return;
      }
      if (e.key.length !== 1) {
        buffer = '';
        return;
      }
      buffer = buffer && gap <= MAX_KEY_GAP_MS ? buffer + e.key : e.key;
      if (e.key === ' ' && buffer.length > 1) e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
}
