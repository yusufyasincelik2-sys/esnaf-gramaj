import { useEffect, useRef, useState } from 'react';
import type { ConfirmOptions } from '../components/ConfirmModal';
import { FeedbackPanel } from '../components/FeedbackPanel';
import { PinSettingsCard } from '../components/PinSettingsCard';
import { db, DEFAULT_QUICK_WEIGHTS, DEFAULT_TARE_PRESETS, PIN_SETTING_KEYS, type Settings } from '../db';
import type { CashRoundingMode } from '../domain/money';
import { exportSalesArchive, pruneArchivedSales, restoreSalesArchive } from '../utils/archive';
import { BackupFolderPanel } from '../components/BackupFolderPanel';
import {
  exportAndDownloadBackup,
  parseAndMigrateBackupStrict,
  restoreBackupWithSafety,
  shareBackupViaWebShare,
  WARN_BACKUP_BYTES,
} from '../utils/backup';
import { formatDateTimeTr } from '../utils/date';

// Changing these must not remount the form and drop unsaved input: they are saved on their own
const NOT_IN_FORM_KEY: ReadonlySet<string> = new Set([
  ...PIN_SETTING_KEYS,
  'lastBackupAt',
  'creditEnabled',
  'creditRiskAccepted',
  'stockEnabled',
]);

export function SettingsPage(props: {
  settings?: Settings;
  stats: { categories: number; products: number; sales: number };
  needRefresh?: boolean;
  onUpdateSw?: () => void;
  onLockNow?: () => void;
  onRecoveryPendingChange?: (pending: boolean) => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, onLockNow, onRecoveryPendingChange, onOk, onErr } = props;
  const formKey = settings
    ? JSON.stringify(Object.entries(settings).filter(([key]) => !NOT_IN_FORM_KEY.has(key)))
    : 'loading';
  return (
    <>
      <SettingsForm key={formKey} {...props} />
      <PinSettingsCard
        settings={settings}
        onLockNow={onLockNow}
        onRecoveryPendingChange={onRecoveryPendingChange}
        onOk={onOk}
        onErr={onErr}
      />
      <FeedbackPanel onOk={onOk} onErr={onErr} />
    </>
  );
}

function SettingsForm(props: {
  settings?: Settings;
  stats: { categories: number; products: number; sales: number };
  needRefresh?: boolean;
  onUpdateSw?: () => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { settings, stats, needRefresh, onUpdateSw, onOk, onErr, askConfirm } = props;
  const [businessName, setBusinessName] = useState(settings?.businessName || '');
  const [businessPhone, setBusinessPhone] = useState(settings?.businessPhone || '');
  const [dayStartHour, setDayStartHour] = useState(String(settings?.dayStartHour ?? 0));
  const [quickWeightsRaw, setQuickWeightsRaw] = useState(
    (settings?.quickWeights?.length ? settings.quickWeights : DEFAULT_QUICK_WEIGHTS).join(', '),
  );
  const [tarePresetsRaw, setTarePresetsRaw] = useState(
    (settings?.tarePresets?.length ? settings.tarePresets : DEFAULT_TARE_PRESETS).join(', '),
  );
  const [cashRounding, setCashRounding] = useState<CashRoundingMode>(settings?.cashRounding ?? 'none');
  const [stockEnabled, setStockEnabled] = useState(settings?.stockEnabled ?? false);
  const [negativeStockPolicy, setNegativeStockPolicy] = useState<'warn' | 'block'>(
    settings?.negativeStockPolicy ?? 'warn',
  );
  const [highContrast, setHighContrast] = useState(settings?.highContrast ?? false);
  const [quickAddSingleTap, setQuickAddSingleTap] = useState(settings?.quickAddSingleTap ?? false);
  const [estimatedVatRaw, setEstimatedVatRaw] = useState(
    settings?.estimatedVatPercent ? String(settings.estimatedVatPercent) : '',
  );
  const [creditEnabled, setCreditEnabled] = useState(settings?.creditEnabled ?? false);
  const [creditRiskAccepted, setCreditRiskAccepted] = useState(settings?.creditRiskAccepted ?? false);
  const [restoring, setRestoring] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{ persisted: boolean | null; usedMb?: string }>({
    persisted: null,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pruneInputRef = useRef<HTMLInputElement | null>(null);
  const archiveRestoreInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    const loadStorage = async () => {
      try {
        const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
        const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
        const usedMb = est?.usage !== undefined ? (est.usage / (1024 * 1024)).toFixed(2) : undefined;
        if (active) setStorageInfo({ persisted, usedMb });
      } catch {
        // ignore
      }
    };
    void loadStorage();
    return () => {
      active = false;
    };
  }, []);

  /** Saved at once: these add whole screens, and are easily lost by leaving without the save button. */
  const saveSwitch = async (patch: Partial<Settings>, okText: string) => {
    try {
      await db.settings.update('main', patch);
      onOk(okText);
      return true;
    } catch {
      onErr('Ayar kaydedilemedi.');
      return false;
    }
  };

  const toggleCredit = async (next: boolean) => {
    const patch = next ? { creditEnabled: true, creditRiskAccepted: true } : { creditEnabled: false };
    if (!(await saveSwitch(patch, next ? 'Veresiye defteri açıldı.' : 'Veresiye defteri kapatıldı.'))) return;
    setCreditEnabled(next);
    if (next) setCreditRiskAccepted(true);
  };

  const toggleStock = async (next: boolean) => {
    if (await saveSwitch({ stockEnabled: next }, next ? 'Stok takibi açıldı.' : 'Stok takibi kapatıldı.')) {
      setStockEnabled(next);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const hourTrimmed = dayStartHour.trim();
    if (!/^\d+$/.test(hourTrimmed)) {
      onErr('Gün başlangıç saati 0 ile 23 arasında bir tam sayı olmalıdır.');
      return;
    }
    const hour = Number(hourTrimmed);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      onErr('Gün başlangıç saati 0 ile 23 arasında bir tam sayı olmalıdır.');
      return;
    }

    const parsedWeights = Array.from(
      new Set(
        quickWeightsRaw
          .split(/[,;\s]+/)
          .map(s => Number(s.trim()))
          .filter(n => Number.isFinite(n) && n > 0 && n <= 100000),
      ),
    );
    if (parsedWeights.length === 0) {
      onErr('En az bir geçerli hızlı gramaj değeri girin (örn. 100, 250, 500, 1000).');
      return;
    }

    const parsedTares = Array.from(
      new Set(
        tarePresetsRaw
          .split(/[,;\s]+/)
          .map(s => Number(s.trim()))
          .filter(n => Number.isFinite(n) && n > 0 && n <= 10000),
      ),
    );

    let vatPercent = 0;
    if (estimatedVatRaw.trim()) {
      const v = Number(estimatedVatRaw.trim().replace(',', '.'));
      if (!Number.isFinite(v) || v < 0 || v > 100) {
        onErr('Tahmini KDV oranı 0 ile 100 arasında olmalıdır.');
        return;
      }
      vatPercent = v;
    }

    try {
      await db.settings.update('main', {
        businessName: businessName.trim(),
        businessPhone: businessPhone.trim(),
        dayStartHour: hour,
        quickWeights: parsedWeights.slice(0, 8),
        tarePresets: parsedTares.length > 0 ? parsedTares.slice(0, 6) : [...DEFAULT_TARE_PRESETS],
        cashRounding,
        stockEnabled,
        negativeStockPolicy,
        highContrast,
        quickAddSingleTap,
        estimatedVatPercent: vatPercent,
        creditEnabled,
        creditRiskAccepted,
      });
      onOk('Ayarlar kaydedildi.');
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Ayarlar kaydedilemedi.');
    }
  };

  const handleExport = async () => {
    try {
      const filename = await exportAndDownloadBackup();
      onOk(`Yedek indirildi: ${filename}`);
    } catch {
      onErr('Yedek oluşturulurken hata oluştu.');
    }
  };

  const handleShareBackup = async () => {
    try {
      const res = await shareBackupViaWebShare();
      if (res === 'shared') {
        onOk('Yedek dosyası paylaşıldı.');
      } else if (res === 'unsupported') {
        const filename = await exportAndDownloadBackup();
        onOk(`Bu tarayıcıda doğrudan paylaşım desteklenmiyor; dosya indirildi (${filename}).`);
      }
    } catch {
      onErr('Yedek paylaşılamadı.');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const proceedParse = async () => {
      setRestoring(true);
      try {
        const text = await file.text();
        const payload = parseAndMigrateBackupStrict(text);
        askConfirm(
          {
            title: 'Yedekten Geri Yükle',
            message:
              `Yedek dosyasından geri yüklenecek:\n` +
              `• ${payload.data.categories.length} kategori\n` +
              `• ${payload.data.products.length} ürün\n` +
              `• ${payload.data.sales.length} satış\n\n` +
              `Mevcut tüm veriler değiştirilecek (öncesinde mevcut durum otomatik güvenlik yedeği olarak indirilecektir). Açık diğer sekmeler yenilenecektir. Devam edilsin mi?`,
            confirmLabel: 'Yedeği Geri Yükle',
            danger: true,
          },
          async () => {
            setRestoring(true);
            try {
              const { autoBackupFile } = await restoreBackupWithSafety(payload);
              onOk(`Yedek geri yüklendi. Güvenlik yedeği indirildi: ${autoBackupFile}`);
            } catch (err) {
              onErr(err instanceof Error ? err.message : 'Yedek geri yüklenemedi.');
            } finally {
              setRestoring(false);
            }
          },
        );
      } catch (err) {
        onErr(err instanceof Error ? err.message : 'Yedek dosyası geçersiz.');
      } finally {
        setRestoring(false);
      }
    };

    if (file.size > WARN_BACKUP_BYTES) {
      askConfirm(
        {
          title: 'Büyük Yedek Dosyası',
          message: `Seçilen yedek dosyası ${(file.size / (1024 * 1024)).toFixed(1)} MB boyutunda. İşlem birkaç saniye sürebilir. Devam edilsin mi?`,
          confirmLabel: 'Devam Et',
        },
        () => void proceedParse(),
      );
      return;
    }

    await proceedParse();
  };

  const handleArchiveExport = async () => {
    setArchiving(true);
    try {
      const res = await exportSalesArchive(365);
      if (res.salesCount === 0) {
        onOk('365 günden eski arşivlenecek satış kaydı bulunamadı.');
        return;
      }
      askConfirm(
        {
          title: 'Arşiv Dosyasını Doğrula',
          message:
            `${res.salesCount} eski satış için arşiv dosyası indiriliyor: ${res.filename}\n\n` +
            'Henüz hiçbir kayıt silinmedi. İndirme bitince dosyayı seçin; yalnızca dosyada bulunduğu doğrulanan satışlar uygulamadan temizlenir. Açık veresiyeler korunur.',
          confirmLabel: 'Dosyayı Seç ve Temizle',
          cancelLabel: 'Şimdi Değil',
        },
        () => pruneInputRef.current?.click(),
      );
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Arşivleme başarısız.');
    } finally {
      setArchiving(false);
    }
  };

  const handleArchiveFile = async (e: React.ChangeEvent<HTMLInputElement>, action: 'prune' | 'restore') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setArchiving(true);
    try {
      const text = await file.text();
      if (action === 'prune') {
        const { removedSales, keptSales } = await pruneArchivedSales(text);
        onOk(
          `${removedSales} satış doğrulandı ve temizlendi.${keptSales > 0 ? ` ${keptSales} kayıt temizlenmedi.` : ''} Arşiv dosyasını saklayın.`,
        );
      } else {
        const { restoredSales, skippedSales } = await restoreSalesArchive(text);
        onOk(
          `${restoredSales} satış arşivden geri yüklendi.${skippedSales > 0 ? ` ${skippedSales} kayıt zaten vardı, atlandı.` : ''}`,
        );
      }
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Arşiv dosyası işlenemedi.');
    } finally {
      setArchiving(false);
    }
  };

  return (
    <div className="two-col">
      <section className="panel">
        <div className="panel-header">
          <h2>İşletme & Uygulama Ayarları</h2>
        </div>

        <form onSubmit={saveSettings}>
          <label className="field">
            <span className="label">İşletme adı (isteğe bağlı)</span>
            <input
              className="input"
              value={businessName}
              onChange={e => setBusinessName(e.target.value)}
              placeholder="örn. Yıldız Şarküteri"
              maxLength={60}
            />
          </label>

          <label className="field">
            <span className="label">Telefon (isteğe bağlı)</span>
            <input
              className="input"
              value={businessPhone}
              onChange={e => setBusinessPhone(e.target.value)}
              placeholder="örn. 05XX XXX XX XX"
              maxLength={30}
            />
          </label>

          <label className="field">
            <span className="label">Gün başlangıç saati (0–23)</span>
            <input
              className="input"
              type="number"
              min={0}
              max={23}
              value={dayStartHour}
              onChange={e => setDayStartHour(e.target.value)}
            />
            <span className="muted small" style={{ display: 'block', marginTop: 4 }}>
              Gece yarısından sonra açık dükkanlar için (örn. 4 yazarsanız 02:30’daki satış önceki güne yazılır).
            </span>
          </label>

          <label className="field">
            <span className="label">Hızlı gramaj butonları (gram, virgülle ayırın)</span>
            <input
              className="input"
              value={quickWeightsRaw}
              onChange={e => setQuickWeightsRaw(e.target.value)}
              placeholder="100, 250, 500, 1000"
            />
          </label>

          <label className="field">
            <span className="label">Hazır dara kapları (gram, virgülle ayırın)</span>
            <input
              className="input"
              value={tarePresetsRaw}
              onChange={e => setTarePresetsRaw(e.target.value)}
              placeholder="10, 15, 25, 45"
            />
          </label>

          <div className="field-row">
            <label className="field" style={{ flex: 1 }}>
              <span className="label">Kasa yuvarlaması (yalnızca Nakit)</span>
              <select
                className="input"
                value={cashRounding}
                onChange={e => setCashRounding(e.target.value as CashRoundingMode)}
              >
                <option value="none">Yok (tam kuruş)</option>
                <option value="0.50">En yakın 0,50 TL</option>
                <option value="1.00">En yakın 1,00 TL</option>
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="label">Tahmini KDV % (bilgi amaçlı)</span>
              <input
                className="input"
                inputMode="decimal"
                value={estimatedVatRaw}
                onChange={e => setEstimatedVatRaw(e.target.value)}
                placeholder="0 (kapalı)"
              />
            </label>
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={quickAddSingleTap}
              onChange={e => setQuickAddSingleTap(e.target.checked)}
            />
            <span>Hızlı gramaj/adet tuşuna basınca direkt sepete ekle (dara = 0 iken)</span>
          </label>

          <label className="check">
            <input type="checkbox" checked={highContrast} onChange={e => setHighContrast(e.target.checked)} />
            <span>Dış mekan ekstra kontrast modu (güneş ışığı altında daha net görünüm)</span>
          </label>

          <label className="check">
            <input
              type="checkbox"
              checked={creditEnabled}
              onChange={e => {
                const next = e.target.checked;
                if (!next || creditRiskAccepted) {
                  void toggleCredit(next);
                  return;
                }
                askConfirm(
                  {
                    title: 'Veresiye (Deftere) Seçeneğini Aç',
                    message:
                      'Veresiye kayıtları yalnızca bu cihazda (IndexedDB) tutulur. Telefon bozulursa veya tarayıcı verisi silinirse kayıtlar geri getirilemez.\n\nBu nedenle düzenli yedek almanız zorunludur. Devam edilsin mi?',
                    confirmLabel: 'Riski Kabul Et ve Aç',
                  },
                  () => void toggleCredit(true),
                );
              }}
            />
            <span>Veresiye defterini aç (müşteri borcu ve tahsilat takibi, düzenli yedek gerekir)</span>
          </label>

          <label className="check">
            <input type="checkbox" checked={stockEnabled} onChange={e => void toggleStock(e.target.checked)} />
            <span>Stok takibi aktif (satışta stoktan düşülsün)</span>
          </label>

          {stockEnabled && (
            <label className="field">
              <span className="label">Stok yetersizse davranış</span>
              <select
                className="input"
                value={negativeStockPolicy}
                onChange={e => setNegativeStockPolicy(e.target.value as 'warn' | 'block')}
              >
                <option value="warn">Uyar ama satışa izin ver</option>
                <option value="block">Satışı engelle</option>
              </select>
            </label>
          )}

          <div className="form-actions">
            <button type="submit" className="btn primary">
              Ayarları Kaydet
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Yedekleme & Veri Güvenliği</h2>
        </div>

        <div className="backup-stats">
          <div>
            <strong>{stats.categories}</strong> kategori
          </div>
          <div>
            <strong>{stats.products}</strong> ürün
          </div>
          <div>
            <strong>{stats.sales}</strong> satış kaydı
          </div>
        </div>

        <div className="storage-status">
          <div>
            Depolama Kalıcılığı:{' '}
            <strong>
              {storageInfo.persisted === true
                ? 'Kalıcı (Tarayıcı koruyor)'
                : storageInfo.persisted === false
                  ? 'Geçici (Düzenli yedek alın / Ana Ekrana ekleyin)'
                  : 'Standart'}
            </strong>
          </div>
          {storageInfo.usedMb && <div className="muted small">Kullanılan alan: ~{storageInfo.usedMb} MB</div>}
        </div>

        <p className="muted small" style={{ marginTop: 12 }}>
          Son yedekleme:{' '}
          <strong>
            {settings?.lastBackupAt ? formatDateTimeTr(settings.lastBackupAt) : 'Henüz yedek alınmadı'}
          </strong>
        </p>

        <BackupFolderPanel onOk={onOk} onErr={onErr} />

        <div className="backup-actions">
          <button type="button" className="btn primary btn-lg" onClick={handleExport}>
            Yedeği İndir (.json)
          </button>

          <button type="button" className="btn btn-lg" onClick={handleShareBackup}>
            WhatsApp / Drive ile Paylaş
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="btn btn-lg"
            onClick={() => fileInputRef.current?.click()}
            disabled={restoring}
          >
            {restoring ? 'Geri Yükleniyor...' : 'Yedekten Geri Yükle (.json)'}
          </button>

          <input
            ref={pruneInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Temizlenecek arşiv dosyası"
            style={{ display: 'none' }}
            onChange={e => void handleArchiveFile(e, 'prune')}
          />
          <input
            ref={archiveRestoreInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Geri yüklenecek arşiv dosyası"
            style={{ display: 'none' }}
            onChange={e => void handleArchiveFile(e, 'restore')}
          />
          <button type="button" className="btn" onClick={() => void handleArchiveExport()} disabled={archiving}>
            {archiving ? 'İşleniyor...' : 'Eski Satışları Arşivle (365+ gün)'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => archiveRestoreInputRef.current?.click()}
            disabled={archiving}
          >
            Arşivi Geri Yükle (.json)
          </button>
        </div>

        {needRefresh && onUpdateSw && (
          <div className="tare-summary" style={{ marginTop: 14 }}>
            Yeni uygulama sürümü hazır.{' '}
            <button type="button" className="btn small primary" style={{ marginLeft: 8 }} onClick={onUpdateSw}>
              Güncelle
            </button>
          </div>
        )}

        <p className="muted small note">
          Geri yükleme yapmadan önce mevcut verilerinizin otomatik güvenlik yedeği cihazınıza indirilir. Tüm veriler
          yalnızca bu cihazda (IndexedDB) saklanır.
        </p>
      </section>
    </div>
  );
}
