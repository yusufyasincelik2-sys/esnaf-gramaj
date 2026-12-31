// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { db, ensureDefaults } from '../db';
import { generateSalt, hashSecret } from '../utils/auth';
import { createBackupPayload, restoreBackupWithSafety } from '../utils/backup';

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false], updateServiceWorker: vi.fn() }),
}));
vi.mock('../utils/download', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/download')>()),
  downloadBlob: vi.fn(),
}));

// PIN hashing is slow on purpose; a busy machine needs more than the default second
configure({ asyncUtilTimeout: 5000 });

async function setPin(pin: string, autoLockMinutes = 0) {
  const pinSalt = generateSalt();
  await db.settings.update('main', {
    pinEnabled: true,
    pinSalt,
    pinHash: await hashSecret(pin, pinSalt),
    autoLockMinutes,
  });
}

const typePin = async (pin: string) => {
  // The key listener is attached just after the lock screen is painted
  await act(async () => {});
  for (const key of [...pin, 'Enter']) fireEvent.keyDown(window, { key });
};

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await ensureDefaults();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('PIN lock', () => {
  it('shows nothing of the shop before unlocking and opens only with the right PIN', async () => {
    await setPin('2580');
    render(<App />);
    expect(screen.queryByText('Ürün Seç')).toBeNull();
    await screen.findByRole('dialog', { name: 'Giriş Kilidi' });
    await typePin('1111');
    await screen.findByText(/Hatalı PIN/);
    await typePin('2580');
    expect(await screen.findByText('Ürün Seç')).toBeInTheDocument();
  });

  it('keeps the recovery code on screen after the PIN is turned on', async () => {
    render(<App />);
    fireEvent.click((await screen.findAllByRole('button', { name: /^Ayarlar/ }))[0]!);
    fireEvent.change(await screen.findByLabelText(/PIN Belirle/), { target: { value: '2580' } });
    fireEvent.change(screen.getByLabelText('PIN Tekrar'), { target: { value: '2580' } });
    fireEvent.click(screen.getByRole('button', { name: /PIN Kilidini Aç/ }));
    expect(await screen.findByText('Tek Seferlik Kurtarma Kodunuz')).toBeInTheDocument();
    await waitFor(async () => expect((await db.settings.get('main'))?.pinEnabled).toBe(true));
    expect(screen.queryByRole('dialog', { name: 'Giriş Kilidi' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Not Aldım, Kapat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi Kilitle' }));
    expect(await screen.findByRole('dialog', { name: 'Giriş Kilidi' })).toBeInTheDocument();
  });

  it('locks when the device wakes up after the idle time', async () => {
    await setPin('2580', 5);
    render(<App />);
    await screen.findByRole('dialog', { name: 'Giriş Kilidi' });
    await typePin('2580');
    await screen.findByText('Ürün Seç');
    const later = Date.now() + 6 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByRole('dialog', { name: 'Giriş Kilidi' })).toBeInTheDocument();
  });

  it('leaves the PIN out of backups and keeps it after a restore', async () => {
    await setPin('2580', 15);
    const payload = await createBackupPayload();
    expect(JSON.stringify(payload)).not.toMatch(/pinHash|pinSalt|recovery|pinEnabled/);
    await restoreBackupWithSafety(payload);
    expect(await db.settings.get('main')).toMatchObject({ pinEnabled: true, autoLockMinutes: 15 });
    expect((await db.settings.get('main'))?.pinHash).toBeTruthy();
  });
});
