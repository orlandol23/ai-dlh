import { DefaultScheduler, Rating, type DefaultSchedulerCard } from 'ts-fsrs';

/**
 * When to ask a question again, decided by FSRS-6, the open algorithm Anki
 * uses. It estimates how fast each memory fades and picks the day on which the
 * chance of remembering drops to 90%.
 *
 * Whole days only: a question missed today comes back tomorrow, not in ten
 * minutes, because recalling it after a night is what makes it last.
 */
const scheduler = await DefaultScheduler({
  version: 'FSRS-6',
  desiredRetention: 0.9,
  enableShortTerm: false,
});

type Card = DefaultSchedulerCard<'FSRS-6'>;

/** What FSRS remembers about one question, apart from the two dates. */
export type ReviewMemory = Omit<Card, 'dueAt' | 'lastReviewAt'>;

export interface ReviewState {
  dueAt: Date;
  lastReviewAt: Date;
  memory: ReviewMemory;
}

/** `previous` is null the first time a question is reviewed. */
export function scheduleReview(
  previous: ReviewState | null,
  remembered: boolean,
  now: Date,
): ReviewState {
  const card = previous
    ? { ...previous.memory, dueAt: previous.dueAt, lastReviewAt: previous.lastReviewAt }
    : scheduler.newCard({ now });
  const grade = remembered ? Rating.Good : Rating.Again;

  const { dueAt, ...memory } = scheduler.review({ card, grade, now }).card;
  delete (memory as Partial<Card>).lastReviewAt;
  return { dueAt, lastReviewAt: now, memory };
}
