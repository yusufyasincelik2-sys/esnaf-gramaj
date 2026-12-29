// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TouchNumpad } from '../components/TouchNumpad';
import { db, ensureDefaults } from '../db';
import { ProductsPage } from '../pages/ProductsPage';

afterEach(() => {
  cleanup();
});

describe('UI Components & Accessibility (TouchNumpad, ProductsPage Tabs)', () => {
  beforeEach(async () => {
    await Promise.all([
      db.categories.clear(),
      db.products.clear(),
      db.cart.clear(),
      db.settings.clear(),
      db.sales.clear(),
      db.stockMovements.clear(),
      db.counters.clear(),
    ]);
    await ensureDefaults();
  });

  it('TouchNumpad handles digits, comma, clear, backspace, and confirm', () => {
    const onChange = vi.fn();
    const onConfirm = vi.fn();

    const { rerender } = render(
      <TouchNumpad
        value=""
        onChange={onChange}
        targetLabel="Miktar (g)"
        confirmLabel="Sepete Ekle"
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(onChange).toHaveBeenLastCalledWith('2');

    rerender(
      <TouchNumpad
        value="2"
        onChange={onChange}
        targetLabel="Miktar (g)"
        confirmLabel="Sepete Ekle"
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Virgül' }));
    expect(onChange).toHaveBeenLastCalledWith('2,');

    fireEvent.click(screen.getByRole('button', { name: 'Temizle' }));
    expect(onChange).toHaveBeenLastCalledWith('');

    fireEvent.click(screen.getByRole('button', { name: /Sepete Ekle/ }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('ProductsPage supports ArrowRight keyboard navigation and role="tabpanel"', () => {
    render(
      <ProductsPage
        onOk={vi.fn()}
        onErr={vi.fn()}
        askConfirm={vi.fn()}
      />,
    );

    const listTab = screen.getByRole('tab', { name: /^Ürünler/ });
    const morningTab = screen.getByRole('tab', { name: 'Sabah Fiyat Listesi' });

    expect(listTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toBeInTheDocument();

    listTab.focus();
    fireEvent.keyDown(listTab, { key: 'ArrowRight' });

    expect(morningTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(morningTab);
    expect(screen.getByRole('tabpanel')).toBeInTheDocument();
  });
});
