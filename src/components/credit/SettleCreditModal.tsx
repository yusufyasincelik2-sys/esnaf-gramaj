import { useState } from 'react';
import type { CreditSettleMethod, Sale } from '../../db';
import { PAYMENT_LABELS, formatKurus } from '../../domain/money';
import { getSaleCreditKurus, settleCreditSale } from '../../services/saleService';
import { Modal } from '../Modal';
import { SettleMethodPicker } from './SettleMethodPicker';

/** Collects a whole credit sale that has no customer (records from before the ledger). */
export function SettleCreditModal(props: {
  sale: Sale;
  dayStartHour: number;
  onClose: () => void;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
}) {
  const { sale, dayStartHour, onClose, onOk, onErr } = props;
  const [method, setMethod] = useState<CreditSettleMethod>('cash');

  const confirm = async () => {
    try {
      await settleCreditSale(sale.id, method, dayStartHour);
      onOk(`#${sale.saleNo} veresiye (${PAYMENT_LABELS[method]}) tahsil edildi.`);
      onClose();
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Veresiye tahsil edilemedi.');
    }
  };

  return (
    <Modal open onClose={onClose} ariaLabel="Veresiye Tahsilatı" className="confirm-card">
      <div className="modal-head">
        <h3>
          Veresiye Tahsilatı <span style={{ whiteSpace: 'nowrap' }}>(#{sale.saleNo})</span>
        </h3>
      </div>
      <p className="confirm-message">
        Tahsil edilecek tutar: <strong>{formatKurus(getSaleCreditKurus(sale))}</strong>
        {sale.creditNote ? `\nMüşteri / Not: ${sale.creditNote}` : ''}
      </p>
      <SettleMethodPicker value={method} onChange={setMethod} />
      <div className="modal-actions">
        <button type="button" className="btn btn-lg primary" style={{ flex: 1 }} onClick={() => void confirm()}>
          Tahsilatı Onayla
        </button>
        <button type="button" className="btn btn-lg" style={{ flex: 1 }} onClick={onClose}>
          Vazgeç
        </button>
      </div>
    </Modal>
  );
}
