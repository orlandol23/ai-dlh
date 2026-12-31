import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTRPCClientProxy } from '@trpc/client';
import i18n from 'i18next';
import { deriveAchievements } from '@/lib/achievements';
import { openTab } from '@/test/browser-storage';
import { GUEST_COURSES } from './course';

/**
 * Drives the client the app really uses (createTRPCClient), so the routing
 * between the guest link and the HTTP link is under test too.
 */
async function openApp() {
  vi.resetModules();
  const { createTRPCClient } = await import('@/lib/trpc');
  const { useAuthStore } = await import('@/store/authStore');
  return { api: createTRPCClientProxy(createTRPCClient()), session: useAuthStore };
}

const [firstLesson] = GUEST_COURSES.en;
const rightAnswers = firstLesson.quiz.map(({ correctAnswer }) => correctAnswer);
const wrongAnswers = rightAnswers.map((answer) => (answer + 1) % 4);

describe('guest mode', () => {
  const fetchSpy = vi.fn(() => Promise.reject(new Error('network reached')));

  beforeEach(() => {
    openTab();
    vi.stubGlobal('fetch', fetchSpy);
    fetchSpy.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('takes a visitor from the first lesson to a graded quiz without touching the network', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();

    const lesson = await api.ai.getModuleById.query({ moduleId: 1 });
    expect(lesson.title).toBe(firstLesson.title);
    expect(await api.progress.getModuleProgress.query({ moduleId: 1 })).toBeNull();

    const result = await api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers });
    expect(result).toMatchObject({ score: 100, passed: true });

    const [attempt] = await api.progress.getUserProgress.query();
    expect(attempt).toMatchObject({ id: result.recordId, score: 100 });
    expect(attempt.module.title).toBe(firstLesson.title);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('never claims an on-chain record for a passing attempt', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();

    const result = await api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers });
    const progress = await api.progress.getModuleProgress.query({ moduleId: 1 });
    const stats = await api.progress.getStatistics.query();

    expect(result.blockchainStatus).toBe('none');
    expect(progress).toMatchObject({ blockchainStatus: 'none', transactionHash: null });
    expect(stats.onChainRecords).toBe(0);
  });

  it('serves the quiz without its answer key', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();

    for (const { quizData } of await api.ai.getUserModules.query()) {
      for (const question of quizData) {
        expect(Object.keys(question)).toEqual(['question', 'options']);
      }
    }
  });

  it('aggregates attempts the way the dashboard reads them', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();

    await api.progress.submitQuiz.mutate({ moduleId: 1, answers: wrongAnswers });
    await api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers });

    expect(await api.progress.getStatistics.query()).toMatchObject({
      quizzesTaken: 2,
      passedModules: 1,
      avgScore: 50,
      completionRate: 50,
      hasPerfectScore: true,
      distinctTopicsCount: 1,
      currentStreakCapped: 1,
    });
  });

  it('unlocks the first achievement with the first quiz, not on arrival', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();
    const isFirstStepUnlocked = async () =>
      deriveAchievements(await api.progress.getStatistics.query()).find(
        ({ id }) => id === 'first-step',
      )?.unlocked;

    expect(await isFirstStepUnlocked()).toBe(false);
    await api.progress.submitQuiz.mutate({ moduleId: 1, answers: wrongAnswers });
    expect(await isFirstStepUnlocked()).toBe(true);
  });

  it('refuses every other procedure instead of forwarding it to the server', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();

    await expect(
      api.ai.generateModule.mutate({ topic: 'Solidity', level: 'beginner' }),
    ).rejects.toThrow(/not available in guest mode/);
    await expect(api.progress.retryBlockchain.mutate({ recordId: 1 })).rejects.toThrow(
      /not available in guest mode/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still lets a guest reach the wallet login and the public certificates', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();

    await expect(
      api.cert.getByHash.query({ hash: `0x${'ab'.repeat(32)}` }),
    ).rejects.toThrow('network reached');
    await expect(api.auth.getNonce.mutate({ walletAddress: '0x' })).rejects.toThrow(
      'network reached',
    );
    await expect(
      api.auth.login.mutate({ walletAddress: '0x', message: '', signature: '0x' }),
    ).rejects.toThrow('network reached');
  });

  it('sends a wallet session to the server as before', async () => {
    const { api } = await openApp();

    await expect(api.ai.getUserModules.query()).rejects.toThrow('network reached');
  });

  it('keeps the attempts across a reload and erases them on leaving', async () => {
    const beforeReload = await openApp();
    beforeReload.session.getState().startGuestSession();
    await beforeReload.api.progress.submitQuiz.mutate({ moduleId: 1, answers: rightAnswers });

    const { api, session } = await openApp();
    expect(session.getState().isGuest).toBe(true);
    expect(await api.progress.getUserProgress.query()).toHaveLength(1);

    session.getState().logout();
    session.getState().startGuestSession();
    expect(await api.progress.getUserProgress.query()).toHaveLength(0);
  });

  it('saves the VARK profile on the guest session only', async () => {
    const { api, session } = await openApp();
    session.getState().startGuestSession();

    const { user, style } = await api.learningStyle.submitVarkResult.mutate({
      answers: Array.from({ length: 15 }, () => 'visual' as const),
    });

    expect(style).toBe('visual');
    expect(user).toMatchObject({ id: 0, learningStyle: 'visual' });
  });
});

describe('guest course language', () => {
  it('follows the interface language', async () => {
    openTab();
    await i18n.init({ lng: 'pt-BR', resources: { 'pt-BR': { common: { loaded: 'yes' } } } });
    const { callGuestProcedure } = await import('./procedures');

    expect(callGuestProcedure('ai.getModuleById', { moduleId: 1 })).toMatchObject({
      locale: 'pt-BR',
      title: GUEST_COURSES['pt-BR'][0].title,
    });
    vi.unstubAllGlobals();
  });
});
