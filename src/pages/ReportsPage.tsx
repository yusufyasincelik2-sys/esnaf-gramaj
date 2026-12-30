import { useState } from 'react';
import type { ConfirmOptions } from '../components/ConfirmModal';
import type { Settings } from '../db';
import { CashPage } from './CashPage';
import { SalesPage } from './SalesPage';

export function ReportsPage(props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const [view, setView] = useState<'sales' | 'cash'>('sales');
  return (
    <>
      <div className="subtabs">
        <button
          type="button"
          className={view === 'sales' ? 'chip active' : 'chip'}
          aria-pressed={view === 'sales'}
          onClick={() => setView('sales')}
        >
          Satışlar
        </button>
        <button
          type="button"
          className={view === 'cash' ? 'chip active' : 'chip'}
          aria-pressed={view === 'cash'}
          onClick={() => setView('cash')}
        >
          Kasa ve Gün Sonu
        </button>
      </div>
      {view === 'sales' ? <SalesPage {...props} /> : <CashPage {...props} />}
    </>
  );
}
