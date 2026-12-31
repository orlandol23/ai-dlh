import { createTRPCClientProxy } from '@trpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openTab } from '@/test/browser-storage';
import { GUEST_COURSES } from './course';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T12:00:00Z');
const [lesson] = GUEST_COURSES.en;
const rightAnswers = lesson.quiz.map(({ correctAnswer }) => correctAnswer);

async function openAsGuest() {
  vi.resetModules();
  const { createTRPCClient } = await import('@/lib/trpc');
  const { useAuthStore } = await import('@/store/authStore');
  useAuthStore.getState().startGuestSession();
  return createTRPCClientProxy(createTRPCClient());
}

describe('spaced review in guest mode', () => {
  beforeEach(() => {
    openTab();
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.stubGlobal('fetch', () => Promise.reject(new Error('network reached')));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('has nothing to review until a quiz is passed', async () => {
    const api = await openAsGuest();
    await api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers.map(() => 0) });

    expect(await api.review.getQueue.query()).toEqual({
      dueCount: 0,
      nextDueAt: null,
      questions: [],
    });
  });

  it('brings the questions of a passed quiz back without their answers', async () => {
    const api = await openAsGuest();
    await api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers });

    const { dueCount, questions } = await api.review.getQueue.query();

    expect(dueCount).toBe(lesson.quiz.length);
    expect(Object.keys(questions[0]).sort()).toEqual(
      ['moduleId', 'moduleTitle', 'options', 'question', 'questionIndex'].sort(),
    );
  });

  // The same dates as server/services/review-schedule.test.ts.
  it('waits 3 days after a remembered question and 1 after a missed one', async () => {
    const api = await openAsGuest();
    await api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers });

    const remembered = await api.review.answer.mutate({
      moduleId: 1,
      questionIndex: 0,
      answer: rightAnswers[0],
    });
    const missed = await api.review.answer.mutate({
      moduleId: 1,
      questionIndex: 1,
      answer: (rightAnswers[1] + 1) % 4,
    });

    expect(remembered).toMatchObject({
      isCorrect: true,
      nextReviewAt: new Date(NOW.getTime() + 3 * DAY),
    });
    expect(missed).toMatchObject({
      isCorrect: false,
      correctAnswer: rightAnswers[1],
      nextReviewAt: new Date(NOW.getTime() + DAY),
    });
    expect((await api.review.getQueue.query()).dueCount).toBe(lesson.quiz.length - 2);
  });

  it('keeps the schedule across a reload and forgets it with the guest session', async () => {
    const api = await openAsGuest();
    await api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers });
    await api.review.answer.mutate({ moduleId: 1, questionIndex: 0, answer: rightAnswers[0] });

    vi.resetModules();
    const reloaded = await import('./reviews');
    expect(reloaded.findGuestReview(1, 0)?.dueAt).toEqual(new Date(NOW.getTime() + 3 * DAY));

    const { useAuthStore } = await import('@/store/authStore');
    useAuthStore.getState().logout();
    expect(reloaded.findGuestReview(1, 0)).toBeNull();
  });
});
