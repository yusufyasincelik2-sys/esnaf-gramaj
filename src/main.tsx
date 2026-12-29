import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ensureDefaults } from './db';

function renderBootstrapError(rootEl: HTMLElement, msg: string) {
  rootEl.textContent = '';
  const box = document.createElement('div');
  box.className = 'bootstrap-error-box';

  const h1 = document.createElement('h1');
  h1.className = 'bootstrap-error-title';
  h1.textContent = 'Veritabanı Açılamadı';

  const p = document.createElement('p');
  p.className = 'bootstrap-error-desc';
  p.textContent = 'Tarayıcı gizli sekmede olabilir veya yerel depolama izni kısıtlı olabilir.';

  const pre = document.createElement('pre');
  pre.className = 'bootstrap-error-pre';
  pre.textContent = msg;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn primary';
  btn.textContent = 'Tekrar Dene';
  btn.addEventListener('click', () => window.location.reload());

  box.append(h1, p, pre, btn);
  rootEl.appendChild(box);
}

async function bootstrap() {
  const rootEl = document.getElementById('root')!;
  try {
    await ensureDefaults();
    if (navigator.storage?.persist) {
      try {
        await navigator.storage.persist();
      } catch {
        // non-fatal
      }
    }
    createRoot(rootEl).render(
      <StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StrictMode>,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Veritabanı başlatılamadı.';
    renderBootstrapError(rootEl, msg);
  }
}

void bootstrap();
