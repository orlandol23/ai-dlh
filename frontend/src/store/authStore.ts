import { create } from 'zustand';
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import superjson from 'superjson';
import { createGuestUser } from '@/guest/guest-user';
import { clearGuestAttempts } from '@/guest/attempts';
import { deviceStorage, tabStorage, type SafeStorage } from '@/lib/safe-storage';
import type { RouterOutputs } from '@/lib/trpc';

/**
 * The authenticated user. Derived from the tRPC `auth.login` mutation
 * output instead of redeclared, so any change in the backend's `User`
 * shape (added/renamed fields, type tightening) shows up here as a
 * compile error rather than silently drifting. On this branch that
 * includes the i18n preference fields (preferredTier / preferredLocale /
 * preferredTimezone) coming straight from the server schema.
 */
export type User = RouterOutputs['auth']['login']['user'];

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  /** A visitor without a wallet: see docs/adr/0007-guest-mode-in-the-browser.md. */
  isGuest: boolean;
  /** Replaces the profile of the current session (preferences, VARK style). */
  setUser: (user: User) => void;
  startWalletSession: (session: { user: User; token: string }) => void;
  /** No-op when a session of either kind is already open. */
  startGuestSession: () => void;
  logout: () => void;
}

/**
 * The subset of AuthState that actually gets written to storage — see
 * `partialize` below. Typing the storage to this shape (instead of
 * `unknown`) keeps `getItem`/`setItem` honest: any future change to
 * partialize that adds or renames a field has to be reflected here too.
 */
type PersistedAuthState = Pick<AuthState, 'user' | 'token' | 'isAuthenticated' | 'isGuest'>;

const AUTH_TOKEN_KEY = 'auth_token';

const SIGNED_OUT: PersistedAuthState = {
  user: null,
  token: null,
  isAuthenticated: false,
  isGuest: false,
};

function readSession(
  storage: SafeStorage,
  name: string,
  onCorrupt?: () => void,
): StorageValue<PersistedAuthState> | null {
  const value = storage.get(name);
  if (!value) return null;
  try {
    return superjson.parse(value);
  } catch {
    // Corrupt or pre-superjson payload — drop it so persist starts clean
    // instead of throwing on every render and breaking auth.
    storage.remove(name);
    onCorrupt?.();
    return null;
  }
}

/**
 * Custom storage that round-trips through superjson instead of JSON.
 *
 * The User type carries Date fields (createdAt, lastLoginAt) returned by
 * tRPC via superjson. Default JSON.stringify would serialize them to ISO
 * strings on persist, and on reload they'd come back as strings —
 * making the runtime value disagree with the inferred type. Using
 * superjson here keeps Dates as Dates across reloads, and stays the
 * same transformer tRPC already uses on the wire.
 *
 * Where a session is written depends on whose it is. A wallet session goes
 * to localStorage and is remembered. A guest session goes to sessionStorage,
 * so the browser erases it with the tab and it can never replace a wallet
 * session that another tab has open.
 */
const sessionStorageByKind: PersistStorage<PersistedAuthState> = {
  getItem: (name) =>
    readSession(tabStorage, name) ??
    // Also wipe the standalone bearer token: if we keep the token but lose
    // the user/isAuthenticated state, the UI re-mounts as logged-out while
    // tRPC still sends an Authorization header backed by stale credentials.
    readSession(deviceStorage, name, () => deviceStorage.remove(AUTH_TOKEN_KEY)),
  setItem: (name, value) => {
    if (value.state.isGuest) {
      tabStorage.set(name, superjson.stringify(value));
      return;
    }
    const isLeavingGuestMode = tabStorage.get(name) !== null;
    tabStorage.remove(name);
    // Leaving guest mode signs nobody out, so there is nothing to record.
    if (isLeavingGuestMode && !value.state.user) return;
    deviceStorage.set(name, superjson.stringify(value));
  },
  removeItem: (name) => {
    tabStorage.remove(name);
    deviceStorage.remove(name);
  },
};

/**
 * Auth store using Zustand
 */
export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      ...SIGNED_OUT,

      setUser: (user) => set({ user }),

      startWalletSession: ({ user, token }) => {
        // Update the in-memory store first so the UI is consistent
        // regardless of whether the storage write succeeds (it can fail in
        // private mode, with cookies blocked, or when the quota is full).
        // The session just won't survive a reload — same trade-off
        // themeStore makes.
        set({ user, token, isAuthenticated: true, isGuest: false });
        deviceStorage.set(AUTH_TOKEN_KEY, token);
        clearGuestAttempts();
      },

      startGuestSession: () => {
        if (get().isAuthenticated) return;
        set({ user: createGuestUser(), token: null, isAuthenticated: true, isGuest: true });
      },

      logout: () => {
        const { isGuest } = get();
        set(SIGNED_OUT);
        if (isGuest) clearGuestAttempts();
        else deviceStorage.remove(AUTH_TOKEN_KEY);
      },
    }),
    {
      name: 'auth-storage',
      storage: sessionStorageByKind,
      partialize: ({ user, token, isAuthenticated, isGuest }) => ({
        user,
        token,
        isAuthenticated,
        isGuest,
      }),
    }
  )
);
