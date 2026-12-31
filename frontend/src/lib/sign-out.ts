import { TRPCClientError, type CreateTRPCProxyClient } from '@trpc/client';
import { useAuthStore } from '@/store/authStore';
import type { AppRouter } from '../../../server/routers';

/**
 * Ends the session on this device at once, then asks the server to revoke it.
 *
 * The local half never waits for the network: signing out has to work while
 * the API is down. In that case the token is gone from this browser and expires
 * on its own. The token travels with the request because the store no longer
 * has it by the time the request leaves.
 */
export function signOut(client: CreateTRPCProxyClient<AppRouter>): void {
  const { token, logout } = useAuthStore.getState();
  logout();
  if (!token) return; // a guest has nothing to revoke

  client.auth.logout
    .mutate(undefined, { context: { authToken: token } })
    .catch((error: unknown) => console.warn('Session not revoked on the server', error));
}

/**
 * Forgets a wallet session the server no longer accepts, because it expired or
 * was signed out on another device. Without this the pages would keep showing
 * errors for an account that looks signed in.
 */
export function forgetRejectedSession(error: unknown): void {
  const isRejected = error instanceof TRPCClientError && error.data?.code === 'UNAUTHORIZED';
  const { token, logout } = useAuthStore.getState();
  if (isRejected && token) logout();
}
