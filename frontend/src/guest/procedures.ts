import i18n from 'i18next';
import { computeDominantStyle, countVarkAnswers } from '@/lib/vark';
import type { RouterInputs, RouterOutputs } from '@/lib/trpc';
import { useAuthStore } from '@/store/authStore';
import { addGuestAttempt, listGuestAttempts, type GuestAttempt } from './attempts';
import { getGuestCourse, resolveCourseLocale, type GuestLesson } from './course';
import { gradeQuiz, PASS_SCORE } from './grading';
import { answerGuestReview, getGuestReviewQueue } from './review-procedures';

/**
 * Browser-side answers for the procedures a guest can reach.
 *
 * Inputs and outputs are inferred from the server router, so a change to the
 * API contract breaks this file at compile time instead of drifting.
 *
 * Nothing here is recorded on-chain: a guest attempt always carries
 * `blockchainStatus: 'none'`, the status the server gives an attempt that
 * enqueued nothing.
 */
type Module = RouterOutputs['ai']['getModuleById'];
type ProgressRecord = RouterOutputs['progress']['getUserProgress'][number];

const course = () => getGuestCourse(resolveCourseLocale(i18n.resolvedLanguage));

function findLesson(moduleId: number): GuestLesson {
  const lesson = course().find(({ id }) => id === moduleId);
  if (!lesson) throw new Error('Module not found');
  return lesson;
}

function toModuleHeader(lesson: GuestLesson): ProgressRecord['module'] {
  const { id, title, content, topic, level, locale, estimatedTime } = lesson;
  return {
    id,
    title,
    content,
    topic,
    level,
    locale,
    estimatedTime,
    userId: 0,
    provider: 'sample',
    createdAt: new Date(),
  };
}

function toModule(lesson: GuestLesson): Module {
  return {
    ...toModuleHeader(lesson),
    // Same rule as the server's toPublicModule: the pages never see the key.
    quizData: lesson.quiz.map(({ question, options }) => ({ question, options })),
  };
}

function toProgressRecord({ answers, ...attempt }: GuestAttempt): Omit<ProgressRecord, 'module'> {
  return {
    ...attempt,
    userId: 0,
    answersData: answers,
    transactionHash: null,
    blockchainStatus: 'none',
    blockchainAttempts: 0,
    blockchainNextAttemptAt: null,
    blockchainLockedAt: null,
    blockchainLockToken: null,
    blockchainNonce: null,
    blockchainSentHashes: null,
    certToken: '', // never confirmed, so it has no certificate page
  };
}

const newestFirst = () => [...listGuestAttempts()].reverse();

function getUserModules(): RouterOutputs['ai']['getUserModules'] {
  return course().map(toModule);
}

function getModuleById({ moduleId }: RouterInputs['ai']['getModuleById']): Module {
  return toModule(findLesson(moduleId));
}

function submitQuiz({
  moduleId,
  answers,
}: RouterInputs['progress']['submitQuiz']): RouterOutputs['progress']['submitQuiz'] {
  const result = gradeQuiz(findLesson(moduleId).quiz, answers);
  const { id } = addGuestAttempt({
    moduleId,
    answers,
    score: result.score,
    completedAt: new Date(),
  });
  return { ...result, recordId: id, alreadyRecorded: false, blockchainStatus: 'none' };
}

function getModuleProgress({
  moduleId,
}: RouterInputs['progress']['getModuleProgress']): RouterOutputs['progress']['getModuleProgress'] {
  const latest = newestFirst().find((attempt) => attempt.moduleId === moduleId);
  return latest ? toProgressRecord(latest) : null;
}

function getUserProgress(): RouterOutputs['progress']['getUserProgress'] {
  return newestFirst().map((attempt) => ({
    ...toProgressRecord(attempt),
    module: toModuleHeader(findLesson(attempt.moduleId)),
  }));
}

function getStatistics(): RouterOutputs['progress']['getStatistics'] {
  const scores = newestFirst().map(({ score }) => score);
  const passed = scores.filter((score) => score >= PASS_SCORE).length;
  const firstMiss = scores.findIndex((score) => score < PASS_SCORE);
  const total = scores.length;

  return {
    modulesGenerated: course().length,
    quizzesTaken: total,
    passedModules: passed,
    avgScore: total ? Math.round(scores.reduce((sum, score) => sum + score, 0) / total) : 0,
    completionRate: total ? Math.round((passed / total) * 100) : 0,
    onChainRecords: 0,
    highScoreCount: scores.filter((score) => score >= 90).length,
    hasPerfectScore: scores.includes(100),
    // One topic per sample lesson.
    distinctTopicsCount: new Set(listGuestAttempts().map(({ moduleId }) => moduleId)).size,
    currentStreakCapped: firstMiss === -1 ? total : firstMiss,
  };
}

function submitVarkResult({
  answers,
}: RouterInputs['learningStyle']['submitVarkResult']): RouterOutputs['learningStyle']['submitVarkResult'] {
  const { user } = useAuthStore.getState();
  if (!user) throw new Error('You must be logged in to access this resource');

  const counts = countVarkAnswers(answers);
  const { style, isMultimodal } = computeDominantStyle(counts);
  return { user: { ...user, learningStyle: style }, style, counts, isMultimodal };
}

const PROCEDURES: Readonly<Record<string, ((input: never) => unknown) | undefined>> = {
  'ai.getUserModules': getUserModules,
  'ai.getModuleById': getModuleById,
  'progress.submitQuiz': submitQuiz,
  'progress.getModuleProgress': getModuleProgress,
  'progress.getUserProgress': getUserProgress,
  'progress.getStatistics': getStatistics,
  'learningStyle.submitVarkResult': submitVarkResult,
  'review.getQueue': () => getGuestReviewQueue(course()),
  'review.answer': (input: RouterInputs['review']['answer']) =>
    answerGuestReview(findLesson(input.moduleId), input),
};

export function callGuestProcedure(path: string, input: unknown): unknown {
  const procedure = PROCEDURES[path];
  if (!procedure) throw new Error(`${path} is not available in guest mode`);
  return procedure(input as never);
}
