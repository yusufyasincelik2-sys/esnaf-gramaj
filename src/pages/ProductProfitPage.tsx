import type { ConfirmOptions } from '../components/ConfirmModal';
import type { Settings } from '../db';

export function ProductProfitPage(_props: {
  settings?: Settings;
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  return <section className="panel">Hazırlanıyor...</section>;
}
