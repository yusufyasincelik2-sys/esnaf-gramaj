import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useAutoUpdate } from './hooks/useAutoUpdate';
import { useScrollToTop } from './hooks/useScrollToTop';
import { formDrafts } from './services/formDrafts';
import { ConfirmModal, type ConfirmOptions } from './components/ConfirmModal';
import { LockScreen } from './components/LockScreen';
import { db, type DraftCart } from './db';
import { SalePage } from './pages/SalePage';
import { isOpenUnassignedCredit, isSaleCreditSale } from './services/saleService';
import { useDailyFolderBackup } from './hooks/useDailyFolderBackup';
import { saveBackup } from './utils/backupFolder';
import { formatDateTimeTr, getBusinessDay } from './utils/date';

const ReportsPage = lazy(() => import('./pages/ReportsPage').then(m => ({ default: m.ReportsPage })));
const ProductsPage = lazy(() => import('./pages/ProductsPage').then(m => ({ default: m.ProductsPage })));
const CreditPage = lazy(() => import('./pages/CreditPage').then(m => ({ default: m.CreditPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })));

type Tab = 'sale' | 'sales' | 'credit' | 'products' | 'settings';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const TOAST_DURATION_MS = 5500;
const RECOVERY_PENDING_TEXT = 'Önce kurtarma kodunu not alın ve “Not Aldım, Kapat” düğmesine basın.';
const VALID_TABS: readonly Tab[] = ['sale', 'sales', 'credit', 'products', 'settings'];

function getInitialTab(): Tab {
  if (typeof window === 'undefined') return 'sale';
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('tab');
  if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
    window.history.replaceState({}, '', window.location.pathname);
    return raw as Tab;
  }
  return 'sale';
}

interface BannerState {
  type: 'ok' | 'err';
  text: string;
  undoAction?: () => void;
}

export default function App() {
  const [tab, setTab] = useState<Tab>(getInitialTab);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [dismissedBackupReminder, setDismissedBackupReminder] = useState(false);
  const [otherTabDetected, setOtherTabDetected] = useState(false);
  const [dismissedMultiTab, setDismissedMultiTab] = useState(false);
  const [productsDirty, setProductsDirty] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [confirmState, setConfirmState] = useState<(ConfirmOptions & { onConfirm: () => void }) | null>(null);
  // null until the settings are read; turning the PIN on later must not lock the screen that shows the recovery code
  const [locked, setLocked] = useState<boolean | null>(null);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const channelRef = useRef<BroadcastChannel | null>(null);
  useScrollToTop(tab);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerPausedRef = useRef(false);

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  useAutoUpdate(needRefresh, () => void updateServiceWorker(true));

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onVis = () => {
      if (document.visibilityState === 'visible') setNowTs(Date.now());
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVis);
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('esnaf-gramaj-tab');
    channelRef.current = channel;
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg === 'ping') {
        setOtherTabDetected(true);
        channel.postMessage('pong');
      } else if (msg === 'pong') {
        setOtherTabDetected(true);
      } else if (msg === 'lock') {
        setConfirmState(null);
        setBanner(null);
        setLocked(true);
      } else if (
        msg === 'restore-complete' ||
        (typeof msg === 'object' && msg !== null && (msg as { type?: string }).type === 'restore-complete')
      ) {
        window.location.reload();
      }
    };
    channel.addEventListener('message', onMessage);
    channel.postMessage('ping');
    return () => {
      channel.removeEventListener('message', onMessage);
      channelRef.current = null;
      channel.close();
    };
  }, []);

  const categoriesCount = useLiveQuery(() => db.categories.count(), [], 0);
  const productsCount = useLiveQuery(() => db.products.count(), [], 0);
  const allCarts = useLiveQuery(() => db.cart.toArray(), [], [] as DraftCart[]);
  const salesCount = useLiveQuery(() => db.sales.count(), [], 0);
  const settings = useLiveQuery(() => db.settings.get('main'), [], undefined);

  // Stay reachable after the option is turned off, as long as there are records to collect
  const hasCreditRecords = useLiveQuery(
    async () =>
      (await db.customers.count()) > 0 ||
      (await db.sales.where('paymentMethod').anyOf('credit', 'split').filter(isOpenUnassignedCredit).count()) > 0,
    [],
    false,
  );
  const showCredit = Boolean(settings?.creditEnabled) || hasCreditRecords;

  const activeCart = useMemo(() => allCarts.find(c => c.id === 'active'), [allCarts]);
  const parkedCarts = useMemo(
    () => allCarts.filter(c => c.id !== 'active' && c.items.length > 0).sort((a, b) => b.updatedAt - a.updatedAt),
    [allCarts],
  );

  // Track distinct business days only if user hasn't backed up yet (lightweight query)
  const firstDaysCount = useLiveQuery(
    async () => {
      if (!settings || settings.lastBackupAt) return 0;
      const sample = await db.sales.limit(50).toArray();
      return new Set(sample.map(s => s.businessDay || getBusinessDay(s.createdAt, settings.dayStartHour))).size;
    },
    [settings?.lastBackupAt, settings?.dayStartHour, salesCount],
    0,
  );

  const creditRecordsSinceBackup = useLiveQuery(
    async () => {
      if (!settings?.creditEnabled) return 0;
      const since = settings.lastBackupAt ?? 0;
      const payments = await db.creditPayments.where('createdAt').above(since).count();
      const creditSales = await db.sales
        .where('createdAt')
        .above(since)
        .filter(s => s.status !== 'cancelled' && isSaleCreditSale(s))
        .count();
      return payments + creditSales;
    },
    [settings?.creditEnabled, settings?.lastBackupAt, salesCount],
    0,
  );

  const scheduleBannerDismiss = useCallback((text: string) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => {
      if (!bannerPausedRef.current) {
        setBanner(b => (b?.text === text ? null : b));
      }
    }, TOAST_DURATION_MS);
  }, []);

  const showOk = useCallback(
    (text: string, undoAction?: () => void) => {
      bannerPausedRef.current = false;
      setBanner({ type: 'ok', text, undoAction });
      scheduleBannerDismiss(text);
    },
    [scheduleBannerDismiss],
  );

  const showErr = useCallback((text: string) => {
    bannerPausedRef.current = false;
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    setBanner({ type: 'err', text });
  }, []);

  const pauseBannerDismiss = () => {
    bannerPausedRef.current = true;
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
  };

  const resumeBannerDismiss = () => {
    bannerPausedRef.current = false;
    if (banner?.type === 'ok') {
      scheduleBannerDismiss(banner.text);
    }
  };

  const askConfirm = useCallback((opts: ConfirmOptions, onConfirm: () => void) => {
    setConfirmState({ ...opts, onConfirm });
  }, []);

  const switchTab = useCallback(
    (nextTab: Tab) => {
      if (nextTab === tab) return;
      if (recoveryPending) {
        showErr(RECOVERY_PENDING_TEXT);
        return;
      }
      if (tab === 'products' && productsDirty) {
        askConfirm(
          {
            title: 'Kaydedilmemiş Değişiklikler',
            message: 'Ürünler ekranında kaydedilmemiş değişiklikler var. Sayfadan çıkmak istiyor musunuz?',
            confirmLabel: 'Çık',
          },
          () => {
            formDrafts.prices = {};
            setProductsDirty(false);
            setTab(nextTab);
          },
        );
        return;
      }
      setTab(nextTab);
    },
    [tab, productsDirty, recoveryPending, askConfirm, showErr],
  );

  const folderIssue = useDailyFolderBackup(settings, salesCount > 0);

  const showBackupReminder = useMemo(() => {
    if (dismissedBackupReminder || !settings) return false;
    if (folderIssue) return true;
    if (settings.creditEnabled && creditRecordsSinceBackup >= 5) return true;
    if (!settings.lastBackupAt) {
      return salesCount >= 20 || firstDaysCount >= 3;
    }
    return nowTs - settings.lastBackupAt > SEVEN_DAYS_MS;
  }, [dismissedBackupReminder, settings, folderIssue, creditRecordsSinceBackup, salesCount, firstDaysCount, nowTs]);

  const quickBackup = async () => {
    try {
      const message = await saveBackup();
      if (message) showOk(message);
    } catch (err) {
      showErr(err instanceof Error ? err.message : 'Yedek oluşturulamadı.');
    }
  };

  const activeCartEmpty = (activeCart?.items.length ?? 0) === 0;
  const pinEnabled = Boolean(settings?.pinEnabled && settings?.pinHash && settings?.pinSalt);
  if (settings && locked === null) setLocked(pinEnabled);
  const isLocked = pinEnabled && locked !== false;

  const lockNow = useCallback(() => {
    setConfirmState(null);
    setBanner(null);
    setLocked(true);
  }, []);

  const handleLockClick = () => {
    if (recoveryPending) {
      showErr(RECOVERY_PENDING_TEXT);
      return;
    }
    channelRef.current?.postMessage('lock');
    lockNow();
  };

  // Auto-lock after configured idle minutes
  useEffect(() => {
    const minutes = settings?.autoLockMinutes ?? 0;
    // The recovery code is shown only once, so it stays until it is written down
    if (!pinEnabled || isLocked || recoveryPending || minutes <= 0) return;
    const ms = minutes * 60_000;
    let lastActivity = Date.now();
    // Timers stop while a phone sleeps, so the elapsed time decides, not the timer itself
    const lockIfIdle = () => {
      const idle = Date.now() - lastActivity >= ms;
      if (idle) lockNow();
      return idle;
    };
    const onActivity = (e: Event) => {
      if (lockIfIdle()) {
        e.preventDefault();
        e.stopPropagation();
      } else {
        lastActivity = Date.now();
      }
    };
    const timer = setInterval(lockIfIdle, 5_000);
    const events = ['pointerdown', 'keydown'] as const;
    for (const ev of events) window.addEventListener(ev, onActivity, { capture: true });
    document.addEventListener('visibilitychange', lockIfIdle);
    return () => {
      clearInterval(timer);
      for (const ev of events) window.removeEventListener(ev, onActivity, { capture: true });
      document.removeEventListener('visibilitychange', lockIfIdle);
    };
  }, [pinEnabled, isLocked, recoveryPending, settings?.autoLockMinutes, lockNow]);

  // Nothing may be visible before it is known whether a PIN is set
  if (!settings) return <div className="app" />;

  if (isLocked) {
    return (
      <div className={settings.highContrast ? 'app high-contrast' : 'app'}>
        <LockScreen settings={settings} onUnlock={() => setLocked(false)} />
      </div>
    );
  }

  return (
    <div className={settings?.highContrast ? 'app high-contrast' : 'app'}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">⚖</span>
          <div>
            <div className="brand-title">{settings?.businessName?.trim() || 'Gramaj Hesap'}</div>
            <div className="brand-sub">Esnaf için hızlı satış hesaplama</div>
          </div>
        </div>
        {pinEnabled && (
          <button type="button" className="btn small mobile-only-inline" onClick={handleLockClick}>
            🔒 Kilitle
          </button>
        )}
        <nav className="tabs desktop-tabs" aria-label="Bölümler">
          <button
            type="button"
            className={tab === 'sale' ? 'tab active' : 'tab'}
            aria-current={tab === 'sale' ? 'page' : undefined}
            onClick={() => switchTab('sale')}
          >
            Satış{parkedCarts.length > 0 ? ` (${parkedCarts.length})` : ''}
          </button>
          <button
            type="button"
            className={tab === 'sales' ? 'tab active' : 'tab'}
            aria-current={tab === 'sales' ? 'page' : undefined}
            onClick={() => switchTab('sales')}
          >
            Rapor & Geçmiş
          </button>
          {showCredit && (
            <button
              type="button"
              className={tab === 'credit' ? 'tab active' : 'tab'}
              aria-current={tab === 'credit' ? 'page' : undefined}
              onClick={() => switchTab('credit')}
            >
              Veresiye
            </button>
          )}
          <button
            type="button"
            className={tab === 'products' ? 'tab active' : 'tab'}
            aria-current={tab === 'products' ? 'page' : undefined}
            onClick={() => switchTab('products')}
          >
            Ürünler
          </button>
          <button
            type="button"
            className={tab === 'settings' ? 'tab active' : 'tab'}
            aria-current={tab === 'settings' ? 'page' : undefined}
            onClick={() => switchTab('settings')}
          >
            Ayarlar{needRefresh ? ' •' : ''}
          </button>
          {pinEnabled && (
            <button
              type="button"
              className="tab"
              aria-label="Ekranı kilitle"
              onClick={handleLockClick}
            >
              🔒 Kilitle
            </button>
          )}
        </nav>
      </header>

      <div className="toast-wrap" aria-live="polite" aria-atomic="true">
        {banner && (
          <div
            className={`toast ${banner.type}`}
            role={banner.type === 'err' ? 'alert' : 'status'}
            onMouseEnter={pauseBannerDismiss}
            onMouseLeave={resumeBannerDismiss}
            onFocus={pauseBannerDismiss}
            onBlur={resumeBannerDismiss}
          >
            <span>{banner.text}</span>
            <div className="toast-actions">
              {banner.undoAction && (
                <button
                  type="button"
                  className="toast-undo"
                  onClick={() => {
                    const action = banner.undoAction;
                    setBanner(null);
                    action?.();
                  }}
                >
                  Geri Al
                </button>
              )}
              <button
                type="button"
                className="toast-close"
                aria-label="Bildirimi kapat"
                onClick={() => setBanner(null)}
              >
                ✕
              </button>
            </div>
          </div>
        )}
      </div>

      {otherTabDetected && !dismissedMultiTab && (
        <div className="banner warn multi-tab-banner" role="status">
          <span>Uygulama başka bir sekmede de açık. Eşzamanlı düzenleme çakışmalarını önlemek için tek sekme kullanmanız önerilir.</span>
          <div className="banner-actions">
            <button type="button" className="btn small" onClick={() => setDismissedMultiTab(true)}>
              Kapat
            </button>
          </div>
        </div>
      )}

      {needRefresh && activeCartEmpty && (
        <div className="banner warn" role="status">
          <span>Uygulamanın yeni sürümü hazır.</span>
          <div className="banner-actions">
            <button type="button" className="btn small primary" onClick={() => void updateServiceWorker(true)}>
              Güncelle
            </button>
          </div>
        </div>
      )}

      {showBackupReminder && (
        <div className="banner warn" role="status">
          <span>
            {folderIssue ?? (settings?.creditEnabled && creditRecordsSinceBackup >= 5
              ? `Son yedeklemeden bu yana ${creditRecordsSinceBackup} yeni veresiye kaydı yapıldı. Yedek almanız önerilir.`
              : settings?.lastBackupAt
                ? 'Son yedeklemenin üzerinden 7 günden fazla geçti. Veri güvenliği için yedek almanız önerilir.'
                : 'Henüz yedek almadınız. Verilerinizi korumak için yedek indirmeniz önerilir.')}
          </span>
          <div className="banner-actions">
            <button type="button" className="btn small primary" onClick={() => void quickBackup()}>
              Şimdi Yedekle
            </button>
            <button type="button" className="btn small" onClick={() => setDismissedBackupReminder(true)}>
              Kapat
            </button>
          </div>
        </div>
      )}

      <main className="main">
        {tab === 'sale' && (
          <SalePage
            settings={settings}
            onGoProducts={() => switchTab('products')}
            onOk={showOk}
            onErr={showErr}
            askConfirm={askConfirm}
          />
        )}
        {tab !== 'sale' && (
          <Suspense fallback={<div className="panel">Yükleniyor...</div>}>
            {tab === 'sales' && (
              <ReportsPage settings={settings} onOk={showOk} onErr={showErr} askConfirm={askConfirm} />
            )}
            {tab === 'credit' && (
              <CreditPage settings={settings} onOk={showOk} onErr={showErr} askConfirm={askConfirm} />
            )}
            {tab === 'products' && (
              <ProductsPage
                settings={settings}
                onOk={showOk}
                onErr={showErr}
                askConfirm={askConfirm}
                onDirtyChange={setProductsDirty}
              />
            )}
            {tab === 'settings' && (
              <SettingsPage
                settings={settings}
                stats={{ categories: categoriesCount, products: productsCount, sales: salesCount }}
                needRefresh={needRefresh}
                onUpdateSw={() => void updateServiceWorker(true)}
                onLockNow={handleLockClick}
                onRecoveryPendingChange={setRecoveryPending}
                onOk={showOk}
                onErr={showErr}
                askConfirm={askConfirm}
              />
            )}
          </Suspense>
        )}
      </main>

      <footer className="footer">
        <span>
          {isOnline ? 'Çevrimiçi' : 'Çevrimdışı (Offline)'} · Veriler bu cihazda saklanır · Son yedek:{' '}
          {settings?.lastBackupAt ? formatDateTimeTr(settings.lastBackupAt) : 'yok'}
        </span>
      </footer>

      <nav className="bottom-nav" aria-label="Alt menü">
        <button
          type="button"
          className={tab === 'sale' ? 'bnav-btn active' : 'bnav-btn'}
          aria-current={tab === 'sale' ? 'page' : undefined}
          onClick={() => switchTab('sale')}
        >
          Satış{parkedCarts.length > 0 ? ` (${parkedCarts.length})` : ''}
        </button>
        <button
          type="button"
          className={tab === 'sales' ? 'bnav-btn active' : 'bnav-btn'}
          aria-current={tab === 'sales' ? 'page' : undefined}
          onClick={() => switchTab('sales')}
        >
          Rapor
        </button>
        {showCredit && (
          <button
            type="button"
            className={tab === 'credit' ? 'bnav-btn active' : 'bnav-btn'}
            aria-current={tab === 'credit' ? 'page' : undefined}
            onClick={() => switchTab('credit')}
          >
            Veresiye
          </button>
        )}
        <button
          type="button"
          className={tab === 'products' ? 'bnav-btn active' : 'bnav-btn'}
          aria-current={tab === 'products' ? 'page' : undefined}
          onClick={() => switchTab('products')}
        >
          Ürünler
        </button>
        <button
          type="button"
          className={tab === 'settings' ? 'bnav-btn active' : 'bnav-btn'}
          aria-current={tab === 'settings' ? 'page' : undefined}
          onClick={() => switchTab('settings')}
        >
          Ayarlar{needRefresh ? ' •' : ''}
        </button>
      </nav>

      <ConfirmModal state={confirmState} onClose={() => setConfirmState(null)} />
    </div>
  );
}
