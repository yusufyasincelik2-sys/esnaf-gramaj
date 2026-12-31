import { useEffect, useState } from 'react';
import { db, type Settings } from '../db';
import { generateRecoveryCode, generateSalt, hashSecret, verifySecret } from '../utils/auth';
import { copyTextSafely } from '../utils/download';

export function PinSettingsCard(props: {
  settings?: Settings;
  onLockNow?: () => void;
  onRecoveryPendingChange?: (pending: boolean) => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
}) {
  const { settings, onLockNow, onRecoveryPendingChange, onOk, onErr } = props;
  const pinEnabled = Boolean(settings?.pinEnabled && settings?.pinHash && settings?.pinSalt);

  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [autoLockMinutes, setAutoLockMinutes] = useState<string>(String(settings?.autoLockMinutes ?? 0));
  const [recoveryShown, setRecoveryShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    onRecoveryPendingChange?.(recoveryShown !== null);
    return () => onRecoveryPendingChange?.(false);
  }, [recoveryShown, onRecoveryPendingChange]);

  const handleEnablePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,6}$/.test(newPin)) {
      onErr('PIN yalnızca rakamlardan oluşmalı ve 4–6 haneli olmalıdır.');
      return;
    }
    if (newPin !== confirmPin) {
      onErr('Girdiğiniz iki PIN birbiriyle eşleşmiyor.');
      return;
    }

    setBusy(true);
    try {
      if (pinEnabled && settings?.pinSalt && settings?.pinHash) {
        const ok = await verifySecret(currentPin, settings.pinSalt, settings.pinHash);
        if (!ok) {
          onErr('Mevcut PIN hatalı.');
          return;
        }
      }

      const pinSalt = generateSalt();
      const pinHash = await hashSecret(newPin, pinSalt);
      const recoveryCode = generateRecoveryCode();
      const recoverySalt = generateSalt();
      const recoveryHash = await hashSecret(recoveryCode, recoverySalt);

      await db.settings.update('main', {
        pinEnabled: true,
        pinSalt,
        pinHash,
        recoverySalt,
        recoveryHash,
        autoLockMinutes: Number(autoLockMinutes) || 0,
        failedPinAttempts: 0,
        pinLockedUntil: 0,
      });

      setNewPin('');
      setConfirmPin('');
      setCurrentPin('');
      setRecoveryShown(recoveryCode);
      onOk(pinEnabled ? 'PIN güncellendi.' : 'Giriş PIN kilidi etkinleştirildi.');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'PIN kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisablePin = async () => {
    if (!pinEnabled || !settings?.pinSalt || !settings?.pinHash) return;
    if (!currentPin.trim()) {
      onErr('PIN kilidini kaldırmak için önce mevcut PIN kodunuzu girin.');
      return;
    }
    setBusy(true);
    try {
      const ok = await verifySecret(currentPin, settings.pinSalt, settings.pinHash);
      if (!ok) {
        onErr('Mevcut PIN hatalı.');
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
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setRecoveryShown(null);
      onOk('Giriş PIN kilidi kaldırıldı.');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'PIN kaldırılamadı.');
    } finally {
      setBusy(false);
    }
  };

  const handleAutoLockChange = async (val: string) => {
    setAutoLockMinutes(val);
    if (!pinEnabled) return;
    try {
      await db.settings.update('main', { autoLockMinutes: Number(val) || 0 });
      onOk('Otomatik kilit süresi güncellendi.');
    } catch {
      onErr('Otomatik kilit süresi kaydedilemedi.');
    }
  };

  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="panel-header">
        <h3>Giriş Kilidi (PIN)</h3>
        <span className={pinEnabled ? 'pill-pay' : 'pill-muted'}>{pinEnabled ? 'Açık' : 'Kapalı'}</span>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Uygulama açıldığında veya işlem yapılmadığında ekranı 4–6 haneli PIN ile kilitler. PIN düz metin olarak
        saklanmaz ve yedek dosyalarına yazılmaz. PIN ekranı kilitler, kayıtları şifrelemez; cihazınızın kendi ekran
        kilidini de açık tutun.
      </p>

      {recoveryShown && (
        <div className="recovery-code-box" role="alert">
          <div style={{ fontWeight: 800, marginBottom: 4 }}>Tek Seferlik Kurtarma Kodunuz</div>
          <div className="muted small" style={{ marginBottom: 8 }}>
            PIN kodunuzu unutursanız kilidi açmak için yalnızca bu kod kullanılabilir. Güvenli bir yere not alın.
          </div>
          <div className="recovery-code-value">{recoveryShown}</div>
          <div className="banner-actions" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                const ok = await copyTextSafely(recoveryShown);
                if (ok) onOk('Kurtarma kodu panoya kopyalandı.');
                else onErr('Panoya kopyalanamadı.');
              }}
            >
              Kopyala
            </button>
            <button type="button" className="btn small primary" onClick={() => setRecoveryShown(null)}>
              Not Aldım, Kapat
            </button>
          </div>
        </div>
      )}

      <form onSubmit={e => void handleEnablePin(e)}>
        {pinEnabled && (
          <label className="field">
            <span className="label">Mevcut PIN</span>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="Mevcut PIN"
              value={currentPin}
              onChange={e => setCurrentPin(e.target.value.replace(/\D/g, ''))}
            />
          </label>
        )}

        <div className="field-row">
          <label className="field" style={{ flex: 1 }}>
            <span className="label">{pinEnabled ? 'Yeni PIN (4–6 rakam)' : 'PIN Belirle (4–6 rakam)'}</span>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="örn. 2580"
              value={newPin}
              onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span className="label">PIN Tekrar</span>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="Tekrar girin"
              value={confirmPin}
              onChange={e => setConfirmPin(e.target.value.replace(/\D/g, ''))}
            />
          </label>
        </div>

        <label className="field">
          <span className="label">Hareketsizlikte otomatik kilit</span>
          <select
            className="input"
            value={autoLockMinutes}
            onChange={e => void handleAutoLockChange(e.target.value)}
          >
            <option value="0">Kapalı (sadece açılışta)</option>
            <option value="5">5 dakika</option>
            <option value="15">15 dakika</option>
            <option value="30">30 dakika</option>
          </select>
        </label>

        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={busy}>
            {pinEnabled ? 'PIN’i Güncelle' : 'PIN Kilidini Aç'}
          </button>
          {pinEnabled && onLockNow && (
            <button type="button" className="btn" disabled={recoveryShown !== null} onClick={onLockNow}>
              Şimdi Kilitle
            </button>
          )}
          {pinEnabled && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => void handleDisablePin()}>
              PIN’i Kaldır
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
