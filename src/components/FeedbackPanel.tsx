import { useState } from 'react';
import { copyTextSafely } from '../utils/download';
import { buildFeedbackText } from '../utils/feedback';

export function FeedbackPanel(props: { onOk: (t: string) => void; onErr: (t: string) => void }) {
  const { onOk, onErr } = props;
  const [message, setMessage] = useState('');

  const withMessage = (send: (text: string) => void) => () => {
    if (!message.trim()) return onErr('Önce sorunu veya önerinizi yazın.');
    send(buildFeedbackText(message));
  };

  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="panel-header">
        <h3>Sorun veya Öneri Bildir</h3>
      </div>
      <label className="field">
        <span className="label">Ne oldu? Ne yapmak istiyordunuz?</span>
        <textarea
          className="input"
          rows={3}
          maxLength={800}
          value={message}
          onChange={e => setMessage(e.target.value)}
        />
      </label>
      <div className="form-actions">
        <button
          type="button"
          className="btn primary"
          onClick={withMessage(text =>
            window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer'),
          )}
        >
          WhatsApp ile Gönder
        </button>
        <button
          type="button"
          className="btn"
          onClick={withMessage(async text => {
            if (await copyTextSafely(text)) onOk('Mesaj kopyalandı.');
            else onErr('Panoya kopyalanamadı.');
          })}
        >
          Kopyala
        </button>
      </div>
      <p className="muted small note">
        Mesaja yalnızca yazdığınız metin, uygulama sürümü, ekran boyutu ve tarayıcı bilgisi eklenir. WhatsApp
        açılınca uygulamayı size gönderen kişiyi seçin. Satış ve müşteri kayıtlarınız
        gönderilmez. Sürüm: {__APP_VERSION__}
      </p>
    </div>
  );
}
