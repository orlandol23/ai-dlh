import superjson from 'superjson';
import { tabStorage } from '@/lib/safe-storage';
import type { ReviewState } from './review-schedule';

/** The current guest's reviews, kept like their attempts: see attempts.ts. */
const STORAGE_KEY = 'ai_dlh_guest_reviews';

type Reviews = Readonly<Record<string, ReviewState>>;

let reviews: Reviews | null = null;

const keyOf = (moduleId: number, questionIndex: number) => `${moduleId}:${questionIndex}`;

function load(): Reviews {
  const stored = tabStorage.get(STORAGE_KEY);
  if (!stored) return {};
  try {
    return superjson.parse<Reviews>(stored);
  } catch {
    tabStorage.remove(STORAGE_KEY);
    return {};
  }
}

export function findGuestReview(moduleId: number, questionIndex: number): ReviewState | null {
  reviews ??= load();
  return reviews[keyOf(moduleId, questionIndex)] ?? null;
}

export function saveGuestReview(moduleId: number, questionIndex: number, state: ReviewState): void {
  reviews = { ...(reviews ?? load()), [keyOf(moduleId, questionIndex)]: state };
  tabStorage.set(STORAGE_KEY, superjson.stringify(reviews));
}

export function clearGuestReviews(): void {
  reviews = null;
  tabStorage.remove(STORAGE_KEY);
}
