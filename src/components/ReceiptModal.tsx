import { useState } from 'react';
import type { Sale } from '../db';
import { PAYMENT_LABELS, formatGram, formatItemQty, formatKurus, formatPrice10k } from '../domain/money';
import { isSaleCreditSale } from '../services/saleService';
import { formatDateTimeTr } from '../utils/date';
import { copyTextSafely } from '../utils/download';
import { Modal } from './Modal';

export function ReceiptModal(props: {
  sale: Sale;
  businessName?: string;
  businessPhone?: string;
  onClose: () => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
}) {
  const { sale, businessName, businessPhone, onClose, onOk, onErr } = props;
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>('80mm');

  const title = businessName?.trim() || 'Gramaj Hesap';

  const buildPlainText = () => {
    const lines: string[] = [
      title,
      ...(businessPhone?.trim() ? [`Tel: ${businessPhone.trim()}`] : []),
      'BİLGİ FİŞİ (Mali değeri yoktur)',
      `Tarih: ${formatDateTimeTr(sale.createdAt)}`,
      `İşlem No: #${sale.saleNo}`,
      ...(sale.status === 'cancelled'
        ? [`*** İPTAL EDİLDİ${sale.cancelledAt ? ` (${formatDateTimeTr(sale.cancelledAt)})` : ''} ***`]
        : []),
      '--------------------------------',
    ];
    for (const it of sale.items) {
      lines.push(it.productNameSnapshot);
      lines.push(
        `  ${formatItemQty(it)} x ${formatPrice10k(it.unitPrice10kSnapshot, it.priceUnitSnapshot)} = ${formatKurus(it.lineTotalKurus)}`,
      );
      if ((it.tareWeightTenths ?? 0) > 0 && it.grossWeightTenths) {
        lines.push(`  (Brüt ${formatGram(it.grossWeightTenths)} - Dara ${formatGram(it.tareWeightTenths!)})`);
      }
    }
    lines.push('--------------------------------');
    if (sale.discountKurus > 0 || sale.roundingKurus !== 0) {
      lines.push(`Ara Toplam: ${formatKurus(sale.subtotalKurus)}`);
    }
    if (sale.discountKurus > 0) {
      lines.push(`İndirim: -${formatKurus(sale.discountKurus)}`);
    }
    if (sale.roundingKurus !== 0) {
      const sign = sale.roundingKurus > 0 ? '+' : '';
      lines.push(`Yuvarlama: ${sign}${formatKurus(sale.roundingKurus)}`);
    }
    lines.push(`GENEL TOPLAM: ${formatKurus(sale.totalKurus)}`);
    if (sale.splitPayments && sale.splitPayments.length > 0) {
      lines.push(
        `Ödeme (Parçalı): ${sale.splitPayments.map(sp => `${PAYMENT_LABELS[sp.method]} ${formatKurus(sp.amountKurus)}`).join(' + ')}`,
      );
    } else {
      lines.push(`Ödeme: ${PAYMENT_LABELS[sale.paymentMethod]}${sale.creditNote ? ` (${sale.creditNote})` : ''}`);
    }
    if (sale.customerName) lines.push(`Müşteri: ${sale.customerName}`);
    if (isSaleCreditSale(sale)) {
      lines.push(
        sale.customerId
          ? 'Veresiye Durumu: Müşteri hesabına yazıldı'
          : sale.creditSettledAt
          ? `Veresiye Durumu: Tahsil Edildi (${PAYMENT_LABELS[sale.creditSettledMethod ?? 'cash']})`
          : 'Veresiye Durumu: Açık Veresiye',
      );
    }
    lines.push('--------------------------------');
    lines.push('Fiyatlara KDV dahildir.');
    lines.push('Bilgi fişidir, mali değeri yoktur.');
    return lines.join('\n');
  };

  const handleShare = async () => {
    const text = buildPlainText();
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `Bilgi Fişi #${sale.saleNo}`, text });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return; // User cancelled share dialog, do not falsely say copied
        }
      }
    }
    const copied = await copyTextSafely(text);
    if (copied) onOk('Bilgi fişi metni panoya kopyalandı.');
    else onErr('Panoya kopyalanamadı.');
  };

  const handleWhatsApp = async () => {
    const text = buildPlainText();
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    if (url.length > 1850) {
      const copied = await copyTextSafely(text);
      if (copied) {
        onOk('Fiş uzun olduğu için metin panoya kopyalandı; WhatsApp’ta yapıştırabilirsiniz.');
      } else {
        onErr('Fiş WhatsApp link sınırı için çok uzun.');
      }
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <Modal open onClose={onClose} ariaLabel="Bilgi Fişi">
      <div className="modal-head no-print">
        <h3>Bilgi Fişi / Sipariş Özeti</h3>
        <div className="segmented">
          <button
            type="button"
            className={paperWidth === '58mm' ? 'seg active' : 'seg'}
            aria-pressed={paperWidth === '58mm'}
            onClick={() => setPaperWidth('58mm')}
          >
            58 mm
          </button>
          <button
            type="button"
            className={paperWidth === '80mm' ? 'seg active' : 'seg'}
            aria-pressed={paperWidth === '80mm'}
            onClick={() => setPaperWidth('80mm')}
          >
            80 mm
          </button>
        </div>
      </div>

      <div id="printable-receipt" className={`receipt paper-${paperWidth}`}>
        <div className="receipt-head">
          <div className="receipt-title">{title}</div>
          {businessPhone?.trim() && <div className="receipt-sub">Tel: {businessPhone.trim()}</div>}
          <div className="receipt-legal-top">BİLGİ FİŞİ — MALİ DEĞERİ YOKTUR</div>
          <div className="receipt-sub">
            {formatDateTimeTr(sale.createdAt)} · İşlem #{sale.saleNo}
          </div>
          {sale.status === 'cancelled' && (
            <div className="receipt-cancel">
              *** İPTAL EDİLDİ{sale.cancelledAt ? ` (${formatDateTimeTr(sale.cancelledAt)})` : ''} ***
            </div>
          )}
        </div>

        <div className="receipt-sep" />

        <div className="receipt-items">
          {sale.items.map(it => (
            <div key={it.id} className="receipt-item">
              <div className="receipt-item-name">{it.productNameSnapshot}</div>
              <div className="receipt-item-row">
                <span>
                  {formatItemQty(it)} × {formatPrice10k(it.unitPrice10kSnapshot, it.priceUnitSnapshot)}
                </span>
                <strong>{formatKurus(it.lineTotalKurus)}</strong>
              </div>
              {(it.tareWeightTenths ?? 0) > 0 && it.grossWeightTenths && (
                <div className="receipt-item-tare">
                  Brüt {formatGram(it.grossWeightTenths)} − Dara {formatGram(it.tareWeightTenths!)}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="receipt-sep" />

        <div className="receipt-totals">
          {(sale.discountKurus > 0 || sale.roundingKurus !== 0) && (
            <div className="receipt-line">
              <span>Ara Toplam</span>
              <span>{formatKurus(sale.subtotalKurus)}</span>
            </div>
          )}
          {sale.discountKurus > 0 && (
            <div className="receipt-line">
              <span>İndirim</span>
              <span>−{formatKurus(sale.discountKurus)}</span>
            </div>
          )}
          {sale.roundingKurus !== 0 && (
            <div className="receipt-line">
              <span>Yuvarlama</span>
              <span>
                {sale.roundingKurus > 0 ? '+' : ''}
                {formatKurus(sale.roundingKurus)}
              </span>
            </div>
          )}
          <div className="receipt-line receipt-grand">
            <span>GENEL TOPLAM</span>
            <span>{formatKurus(sale.totalKurus)}</span>
          </div>
          <div className="receipt-line">
            <span>Ödeme</span>
            <span>
              {sale.splitPayments && sale.splitPayments.length > 0
                ? sale.splitPayments.map(sp => `${PAYMENT_LABELS[sp.method]} ${formatKurus(sp.amountKurus)}`).join(' + ')
                : PAYMENT_LABELS[sale.paymentMethod]}
            </span>
          </div>
          {sale.customerName && (
            <div className="receipt-line">
              <span>Müşteri</span>
              <span>{sale.customerName}</span>
            </div>
          )}
          {sale.creditNote && (
            <div className="receipt-line">
              <span>Not</span>
              <span>{sale.creditNote}</span>
            </div>
          )}
          {isSaleCreditSale(sale) && (
            <div className="receipt-line">
              <span>Veresiye</span>
              <strong>
                {sale.customerId
                  ? 'Hesaba yazıldı'
                  : sale.creditSettledAt
                  ? `Tahsil Edildi (${PAYMENT_LABELS[sale.creditSettledMethod ?? 'cash']})`
                  : 'Açık Veresiye'}
              </strong>
            </div>
          )}
        </div>

        <div className="receipt-sep" />
        <div className="receipt-sub" style={{ textAlign: 'center', marginBottom: 4 }}>
          Fiyatlara KDV dahildir.
        </div>
        <div className="receipt-legal">Bilgi fişidir, mali değeri yoktur.</div>
      </div>

      <div className="modal-actions no-print">
        <button type="button" className="btn primary" onClick={() => window.print()}>
          Yazdır
        </button>
        <button type="button" className="btn" onClick={handleWhatsApp}>
          WhatsApp
        </button>
        <button type="button" className="btn" onClick={handleShare}>
          Paylaş / Kopyala
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Kapat
        </button>
      </div>
    </Modal>
  );
}
