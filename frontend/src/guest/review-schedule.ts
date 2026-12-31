import { DefaultScheduler, Rating, type DefaultSchedulerCard } from 'ts-fsrs';

/**
 * The server's schedule (server/services/review-schedule.ts), for a guest whose
 * reviews never leave the browser. The options must match: a test on each side
 * pins the same dates.
 */
const loadScheduler = DefaultScheduler({
  version: 'FSRS-6',
  desiredRetention: 0.9,
  enableShortTerm: false,
});

/** The card as the scheduler returned it, dates included. */
export type ReviewState = DefaultSchedulerCard<'FSRS-6'>;

export async function scheduleReview(
  previous: ReviewState | null,
  remembered: boolean,
  now: Date,
): Promise<ReviewState> {
  const scheduler = await loadScheduler;
  return scheduler.review({
    card: previous ?? scheduler.newCard({ now }),
    grade: remembered ? Rating.Good : Rating.Again,
    now,
  }).card;
}
