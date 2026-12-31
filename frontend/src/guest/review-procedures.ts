import type { RouterInputs, RouterOutputs } from '@/lib/trpc';
import { listGuestAttempts } from './attempts';
import type { GuestLesson } from './course';
import { PASS_SCORE } from './grading';
import { scheduleReview } from './review-schedule';
import { findGuestReview, saveGuestReview } from './reviews';

type Queue = RouterOutputs['review']['getQueue'];

/**
 * The review queue of a guest. It follows the server's rules with one
 * difference: the first review is due right after the quiz instead of the next
 * day, because a guest session ends with the tab.
 */
export function getGuestReviewQueue(course: readonly GuestLesson[], now = new Date()): Queue {
  const passed = new Set(
    listGuestAttempts()
      .filter(({ score }) => score >= PASS_SCORE)
      .map(({ moduleId }) => moduleId),
  );
  const scheduled = course
    .filter(({ id }) => passed.has(id))
    .flatMap((lesson) =>
      lesson.quiz.map(({ question, options }, questionIndex) => ({
        dueAt: findGuestReview(lesson.id, questionIndex)?.dueAt ?? now,
        card: { moduleId: lesson.id, moduleTitle: lesson.title, questionIndex, question, options },
      })),
    )
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());

  const due = scheduled.filter(({ dueAt }) => dueAt <= now);
  return {
    dueCount: due.length,
    nextDueAt: scheduled.find(({ dueAt }) => dueAt > now)?.dueAt ?? null,
    questions: (due.length > 0 ? due : scheduled).map(({ card }) => card),
  };
}

export async function answerGuestReview(
  lesson: GuestLesson,
  { questionIndex, answer }: RouterInputs['review']['answer'],
): Promise<RouterOutputs['review']['answer']> {
  const question = lesson.quiz[questionIndex];
  if (!question) throw new Error('Question not found');

  const isCorrect = answer === question.correctAnswer;
  const next = await scheduleReview(
    findGuestReview(lesson.id, questionIndex),
    isCorrect,
    new Date(),
  );
  saveGuestReview(lesson.id, questionIndex, next);

  return {
    isCorrect,
    correctAnswer: question.correctAnswer,
    explanation: question.explanation ?? null,
    nextReviewAt: next.dueAt,
  };
}
