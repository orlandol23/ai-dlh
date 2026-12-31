import { afterEach, describe, expect, it, vi } from 'vitest';
import { openTab } from '@/test/browser-storage';
import type { User } from './authStore';

/** Loads the store as a page load would: from whatever storage holds. */
async function loadStore() {
  vi.resetModules();
  const { useAuthStore } = await import('./authStore');
  return useAuthStore;
}

const walletUser: User = {
  id: 7,
  walletAddress: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
  name: null,
  email: null,
  avatar: null,
  preferredTier: 'default',
  preferredLocale: null,
  preferredTimezone: null,
  learningStyle: null,
  tokenVersion: 0,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  lastLoginAt: null,
};

describe('authStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('remembers a wallet session across reloads, dates included', async () => {
    openTab();
    (await loadStore()).getState().startWalletSession({ user: walletUser, token: 'jwt' });

    const { user, token, isAuthenticated, isGuest } = (await loadStore()).getState();

    expect({ user, token, isAuthenticated, isGuest }).toEqual({
      user: walletUser,
      token: 'jwt',
      isAuthenticated: true,
      isGuest: false,
    });
  });

  it('forgets a guest session when the tab closes', async () => {
    const { device } = openTab();
    (await loadStore()).getState().startGuestSession();
    expect((await loadStore()).getState().isGuest).toBe(true);

    openTab(device);

    expect((await loadStore()).getState().isAuthenticated).toBe(false);
  });

  it('leaves the wallet session of another tab alone when a guest leaves', async () => {
    const { device } = openTab();
    const guestTab = await loadStore();
    guestTab.getState().startGuestSession();
    // Another tab of the same browser signs in with a wallet meanwhile.
    device.setItem('auth-storage', 'wallet session');
    device.setItem('auth_token', 'jwt');

    guestTab.getState().logout();

    expect(guestTab.getState().isAuthenticated).toBe(false);
    expect(device.getItem('auth-storage')).toBe('wallet session');
    expect(device.getItem('auth_token')).toBe('jwt');
  });

  it('replaces the guest session when the guest connects a wallet', async () => {
    openTab();
    const store = await loadStore();
    store.getState().startGuestSession();

    store.getState().startWalletSession({ user: walletUser, token: 'jwt' });

    const reloaded = (await loadStore()).getState();
    expect(reloaded.isGuest).toBe(false);
    expect(reloaded.user?.id).toBe(walletUser.id);
  });

  it('does not turn a wallet session into a guest one', async () => {
    openTab();
    const store = await loadStore();
    store.getState().startWalletSession({ user: walletUser, token: 'jwt' });

    store.getState().startGuestSession();

    expect(store.getState().isGuest).toBe(false);
    expect(store.getState().user?.id).toBe(walletUser.id);
  });

  it('drops a corrupt wallet session together with its token', async () => {
    const { device } = openTab();
    device.setItem('auth-storage', '{not json');
    device.setItem('auth_token', 'jwt');

    expect((await loadStore()).getState().isAuthenticated).toBe(false);
    expect(device.getItem('auth_token')).toBeNull();
  });

  it('still works in memory when the browser blocks storage', async () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('SecurityError');
      },
      get sessionStorage(): Storage {
        throw new Error('SecurityError');
      },
    });
    const store = await loadStore();

    store.getState().startGuestSession();

    expect(store.getState().isGuest).toBe(true);
  });
});
