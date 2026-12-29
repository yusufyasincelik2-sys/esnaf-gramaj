import { Modal } from './Modal';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export function ConfirmModal(props: {
  state: (ConfirmOptions & { onConfirm: () => void }) | null;
  onClose: () => void;
}) {
  const { state, onClose } = props;
  return (
    <Modal open={!!state} onClose={onClose} ariaLabel={state?.title || 'Onay'} className="confirm-card">
      {state && (
        <>
          <div className="modal-head">
            <h3>{state.title}</h3>
          </div>
          <p className="confirm-message">{state.message}</p>
          <div className="modal-actions">
            <button
              type="button"
              className={state.danger ? 'btn btn-lg danger-solid' : 'btn btn-lg primary'}
              style={{ flex: 1 }}
              onClick={() => {
                const fn = state.onConfirm;
                onClose();
                fn();
              }}
            >
              {state.confirmLabel || 'Onayla'}
            </button>
            <button type="button" className="btn btn-lg" style={{ flex: 1 }} onClick={onClose}>
              {state.cancelLabel || 'Vazgeç'}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
