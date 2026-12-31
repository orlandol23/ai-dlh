import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTRPCClientProxy } from '@trpc/client';
import { openTab } from '@/test/browser-storage';
import type { User } from '@/store/authStore';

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

async function openApp() {
  vi.resetModules();
  const { createTRPCClient } = await import('@/lib/trpc');
  const { useAuthStore } = await import('@/store/authStore');
  const { signOut, forgetRejectedSession } = await import('./sign-out');
  const api = createTRPCClientProxy(createTRPCClient());
  return { api, session: useAuthStore, signOut, forgetRejectedSession };
}

/** The API answering that the session token is not valid. */
const unauthorized = () =>
  Promise.resolve(
    new Response(
      JSON.stringify([
        {
          error: {
            json: {
              message: 'You must be logged in to access this resource',
              code: -32001,
              data: { code: 'UNAUTHORIZED', httpStatus: 401 },
            },
          },
        },
      ]),
      { status: 401, headers: { 'content-type': 'application/json' } },
    ),
  );

describe('sign out', () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    openTab();
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchSpy.mockReset().mockRejectedValue(new Error('server down'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ends the session at once and revokes the token it just removed', async () => {
    const { api, session, signOut } = await openApp();
    session.getState().startWalletSession({ user: walletUser, token: 'jwt' });

    signOut(api);

    // Before any answer, and here the server never gives one.
    expect(session.getState()).toMatchObject({ isAuthenticated: false, token: null });
    expect(window.localStorage.getItem('auth_token')).toBeNull();
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url, request] = fetchSpy.mock.calls[0];
    expect(url).toContain('auth.logout');
    expect(request.headers).toMatchObject({ authorization: 'Bearer jwt' });
  });

  it('sends nothing when a guest leaves', async () => {
    const { api, session, signOut } = await openApp();
    session.getState().startGuestSession();

    signOut(api);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(session.getState().isAuthenticated).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('forgets a session that was signed out on another device', async () => {
    const { api, session, forgetRejectedSession } = await openApp();
    session.getState().startWalletSession({ user: walletUser, token: 'jwt' });
    fetchSpy.mockImplementation(unauthorized);

    await api.ai.getUserModules.query().catch(forgetRejectedSession);

    expect(session.getState().isAuthenticated).toBe(false);
  });

  it('keeps the session when the request failed for any other reason', async () => {
    const { api, session, forgetRejectedSession } = await openApp();
    session.getState().startWalletSession({ user: walletUser, token: 'jwt' });

    await api.ai.getUserModules.query().catch(forgetRejectedSession);

    expect(session.getState().isAuthenticated).toBe(true);
  });
});
