import type { User } from '@/store/authStore';

/**
 * The profile a guest session runs under. It has the shape of a real user so
 * the pages need no second code path, and an empty wallet address because a
 * guest has no wallet. It exists only in the browser: no row in `users`.
 */
export function createGuestUser(): User {
  const now = new Date();
  return {
    id: 0,
    walletAddress: '',
    name: null,
    email: null,
    avatar: null,
    preferredTier: 'default',
    preferredLocale: null,
    preferredTimezone: null,
    learningStyle: null,
    tokenVersion: 0,
    createdAt: now,
    lastLoginAt: now,
  };
}
