import superjson from 'superjson';
import { tabStorage } from '@/lib/safe-storage';

/**
 * The quiz attempts of the current guest, oldest first.
 *
 * Kept in memory and mirrored to sessionStorage, so they survive a reload,
 * even a mid-quiz one, and the browser erases them when the tab closes.
 */
export interface GuestAttempt {
  id: number;
  moduleId: number;
  score: number;
  answers: number[];
  completedAt: Date;
}

const STORAGE_KEY = 'ai_dlh_guest_attempts';

let attempts: GuestAttempt[] | null = null;

function load(): GuestAttempt[] {
  const stored = tabStorage.get(STORAGE_KEY);
  if (!stored) return [];
  try {
    return superjson.parse<GuestAttempt[]>(stored);
  } catch {
    tabStorage.remove(STORAGE_KEY);
    return [];
  }
}

export function listGuestAttempts(): readonly GuestAttempt[] {
  attempts ??= load();
  return attempts;
}

export function addGuestAttempt(attempt: Omit<GuestAttempt, 'id'>): GuestAttempt {
  const previous = listGuestAttempts();
  const saved = { ...attempt, id: previous.length + 1 };
  attempts = [...previous, saved];
  tabStorage.set(STORAGE_KEY, superjson.stringify(attempts));
  return saved;
}

export function clearGuestAttempts(): void {
  attempts = null;
  tabStorage.remove(STORAGE_KEY);
}
