// @vitest-environment jsdom
import { fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAutoUpdate } from '../hooks/useAutoUpdate';

function stubOpenTabs(count: number) {
  const query = vi.fn(async () => ({ held: Array.from({ length: count }, () => ({ name: 'esnaf-gramaj-open-tab' })) }));
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: vi.fn(async () => undefined), query },
  });
  return query;
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'locks');
});

describe('useAutoUpdate', () => {
  it('applies a waiting version when the app was just opened', async () => {
    stubOpenTabs(1);
    const apply = vi.fn();
    const { rerender } = renderHook(({ ready }) => useAutoUpdate(ready, apply), { initialProps: { ready: false } });
    expect(apply).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
  });

  it('does not reload once the user has started working', () => {
    const query = stubOpenTabs(1);
    const { rerender } = renderHook(({ ready }) => useAutoUpdate(ready, vi.fn()), { initialProps: { ready: false } });
    fireEvent.pointerDown(document.body);
    rerender({ ready: true });
    expect(query).not.toHaveBeenCalled();
  });

  it('does not reload while another tab is open', async () => {
    const query = stubOpenTabs(2);
    const apply = vi.fn();
    renderHook(() => useAutoUpdate(true, apply));
    await waitFor(() => expect(query).toHaveBeenCalled());
    await Promise.resolve();
    expect(apply).not.toHaveBeenCalled();
  });
});
