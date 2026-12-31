import { useEffect, useState } from 'react';
import { db, type Settings } from '../db';
import { verifySecret } from '../utils/auth';

const MAX_PIN_ATTEMPTS = 5;
const LOCKOUT_MS = 30_000;

export function LockScreen(props: {
  settings: Settings;
  onUnlock: () => void;
}) {
  const { settings, onUnlock } = props;
  const [pin, setPin] = useState('');
  const [mode, setMode] = useState<'pin' | 'recovery'>('pin');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());

  const lockedUntil = settings.pinLockedUntil ?? 0;
  // Capped, so a wrong device clock can never lock the owner out for longer
  const remainingSec = Math.min(LOCKOUT_MS / 1000, Math.max(0, Math.ceil((lockedUntil - nowTs) / 1000)));
  const isTemporarilyLocked = remainingSec > 0;

  // A lockout written while the clock was ahead would otherwise last until that wrong time passes
  useEffect(() => {
    const latest = Date.now() + LOCKOUT_MS;
    if (lockedUntil > latest) void db.settings.update('main', { pinLockedUntil: latest }).catch(() => undefined);
  }, [lockedUntil]);

  useEffect(() => {
    if (!isTemporarilyLocked) return;
    const timer = setInterval(() => setNowTs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [isTemporarilyLocked]);

  const submitPin = async (candidate: string) => {
    if (busy || isTemporarilyLocked) return;
    if (candidate.length < 4) {
      setError('PIN en az 4 haneli olmalıdır.');
      return;
    }
    if (!settings.pinHash || !settings.pinSalt) {
      onUnlock();
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const ok = await verifySecret(candidate, settings.pinSalt, settings.pinHash);
      if (ok) {
        // The right PIN opens the app even when the storage is full
        await db.settings.update('main', { failedPinAttempts: 0, pinLockedUntil: 0 }).catch(() => undefined);
        setPin('');
        onUnlock();
        return;
      }

      const nextAttempts = (settings.failedPinAttempts ?? 0) + 1;
      if (nextAttempts >= MAX_PIN_ATTEMPTS) {
        const until = Date.now() + LOCKOUT_MS;
        await db.settings.update('main', { failedPinAttempts: 0, pinLockedUntil: until });
        setNowTs(Date.now());
        setError('Çok fazla hatalı deneme. Lütfen 30 saniye bekleyin.');
      } else {
        await db.settings.update('main', { failedPinAttempts: nextAttempts });
        setError(`Hatalı PIN. Kalan deneme hakkı: ${MAX_PIN_ATTEMPTS - nextAttempts}`);
      }
      setPin('');
    } catch {
      setPin('');
      setError('PIN denetlenemedi. Tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  };

  const submitRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !settings.recoveryHash || !settings.recoverySalt) return;
    // Accepts the code with, without or with misplaced dashes
    const chars = recoveryInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const cleaned = (chars.match(/.{1,4}/g) ?? []).join('-');
    if (!cleaned) {
      setError('Kurtarma kodunu girin.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const ok = await verifySecret(cleaned, settings.recoverySalt, settings.recoveryHash);
      if (!ok) {
        setError('Kurtarma kodu geçersiz.');
        return;
      }
      await db.settings.update('main', {
        pinEnabled: false,
        pinHash: undefined,
        pinSalt: undefined,
        recoveryHash: undefined,
        recoverySalt: undefined,
        failedPinAttempts: 0,
        pinLockedUntil: 0,
      });
      onUnlock();
    } catch {
      setError('Kilit kaldırılamadı. Tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  };

  const pressDigit = (d: string) => {
    if (busy || isTemporarilyLocked || pin.length >= 6) return;
    setError(null);
    setPin(prev => `${prev}${d}`);
  };

  useEffect(() => {
    if (mode !== 'pin') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        pressDigit(e.key);
      } else if (e.key === 'Backspace') {
        setPin(prev => prev.slice(0, -1));
      } else if (e.key === 'Escape') {
        setPin('');
      } else if (e.key === 'Enter' && pin.length >= 4) {
        // Otherwise Enter would also press the focused key of the pad
        e.preventDefault();
        void submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="lock-overlay" role="dialog" aria-modal="true" aria-label="Giriş Kilidi">
      <div className="lock-card">
        <div className="lock-brand">
          <span className="brand-mark">⚖</span>
          <div>
            <h1 className="lock-title">{settings.businessName?.trim() || 'Gramaj Hesap'}</h1>
            <div className="muted small">Devam etmek için PIN kodunuzu girin</div>
          </div>
        </div>

        {mode === 'pin' ? (
          <>
            <div className="pin-dots" aria-label={`${pin.length} hane girildi`}>
              {[0, 1, 2, 3, 4, 5].map(i => (
                <span key={i} className={`pin-dot ${i < pin.length ? 'filled' : ''}`} />
              ))}
            </div>

            {isTemporarilyLocked && (
              <div className="inline-err" role="alert" style={{ marginBottom: 12, textAlign: 'center' }}>
                Çok fazla hatalı deneme. {remainingSec} sn sonra tekrar deneyin.
              </div>
            )}
            {!isTemporarilyLocked && error && (
              <div className="inline-err" role="alert" style={{ marginBottom: 12, textAlign: 'center' }}>
                {error}
              </div>
            )}

            <div className="pin-pad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                <button
                  key={d}
                  type="button"
                  className="pin-key"
                  disabled={busy || isTemporarilyLocked}
                  onClick={() => pressDigit(d)}
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                className="pin-key fn"
                disabled={busy}
                aria-label="Temizle"
                onClick={() => setPin('')}
              >
                C
              </button>
              <button
                type="button"
                className="pin-key"
                disabled={busy || isTemporarilyLocked}
                onClick={() => pressDigit('0')}
              >
                0
              </button>
              <button
                type="button"
                className="pin-key fn"
                disabled={busy}
                aria-label="Sil"
                onClick={() => setPin(prev => prev.slice(0, -1))}
              >
                ⌫
              </button>
            </div>

            <button
              type="button"
              className="btn primary btn-lg complete-btn"
              style={{ marginTop: 14 }}
              disabled={busy || isTemporarilyLocked || pin.length < 4}
              onClick={() => void submitPin(pin)}
            >
              {busy ? 'Kontrol ediliyor...' : 'Kilidi Aç'}
            </button>

            {settings.recoveryHash && (
              <button
                type="button"
                className="btn ghost small"
                style={{ marginTop: 10, width: '100%' }}
                onClick={() => {
                  setMode('recovery');
                  setError(null);
                  setPin('');
                }}
              >
                PIN kodumu unuttum (Kurtarma kodu)
              </button>
            )}
          </>
        ) : (
          <form onSubmit={e => void submitRecovery(e)}>
            <label className="field">
              <span className="label">Kurtarma Kodu (XXXX-XXXX-XXXX)</span>
              <input
                className="input"
                placeholder="örn. A7K2-9P4M-X3Q8"
                value={recoveryInput}
                onChange={e => setRecoveryInput(e.target.value)}
                autoFocus
              />
            </label>
            {error && (
              <div className="inline-err" role="alert" style={{ marginBottom: 12 }}>
                {error}
              </div>
            )}
            <p className="muted small" style={{ marginBottom: 12 }}>
              Doğru kurtarma kodunu girdiğinizde kilit açılır ve mevcut PIN kaldırılır. Ayarlar ekranından yeni PIN
              oluşturabilirsiniz.
            </p>
            <div className="form-actions">
              <button type="submit" className="btn primary" style={{ flex: 1 }} disabled={busy}>
                Kilidi Kaldır ve Gir
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setMode('pin');
                  setError(null);
                  setRecoveryInput('');
                }}
              >
                Geri
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
