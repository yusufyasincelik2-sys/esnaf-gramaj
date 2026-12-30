import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  backupToFolder,
  chooseBackupFolder,
  forgetBackupFolder,
  getBackupFolder,
  isBackupFolderSupported,
} from '../utils/backupFolder';

export function BackupFolderPanel(props: { onOk: (t: string) => void; onErr: (t: string) => void }) {
  const { onOk, onErr } = props;
  const folder = useLiveQuery(() => getBackupFolder(), []);
  const [busy, setBusy] = useState(false);

  if (!isBackupFolderSupported()) {
    return (
      <p className="muted small">
        Bu cihazda klasöre otomatik yedek alınamaz. Günü kapatınca yedek almanız hatırlatılır.
      </p>
    );
  }

  const backupNow = async () => {
    const result = await backupToFolder({ mayAsk: true });
    if (result.status === 'saved') onOk(`Yedek klasöre kaydedildi: ${result.filename}`);
    else onErr('Klasöre yazma izni verilmedi, yedek alınmadı.');
  };

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (err) {
      onErr(err instanceof Error && err.name === 'Error' ? err.message : 'Klasöre yazılamadı. Klasörü yeniden seçin.');
    } finally {
      setBusy(false);
    }
  };

  const choose = () =>
    run(async () => {
      if (await chooseBackupFolder()) await backupNow();
    });

  return (
    <div className="tare-summary" style={{ margin: '14px 0' }}>
      <div>
        Otomatik yedek klasörü: <strong>{folder ? folder.name : 'Seçilmedi'}</strong>
      </div>
      <p className="muted small">
        Gün kapatılınca ve günün ilk açılışında yedek bu klasöre yazılır. OneDrive içinde boş bir klasör seçerseniz yedek
        internette de durur. Yedekte müşteri adları ve telefonları vardır, klasörü paylaşmayın. Son 30 yedek ve her ayın
        son yedeği tutulur.
      </p>
      <div className="banner-actions">
        {folder && (
          <button type="button" className="btn small primary" disabled={busy} onClick={() => void run(backupNow)}>
            Klasöre Şimdi Yedekle
          </button>
        )}
        <button
          type="button"
          className={folder ? 'btn small' : 'btn small primary'}
          disabled={busy}
          onClick={() => void choose()}
        >
          {folder ? 'Klasörü Değiştir' : 'Klasör Seç'}
        </button>
        {folder && (
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await forgetBackupFolder();
                onOk('Otomatik yedek kapatıldı. Klasördeki dosyalar duruyor.');
              })
            }
          >
            Otomatik Yedeği Kapat
          </button>
        )}
      </div>
    </div>
  );
}
