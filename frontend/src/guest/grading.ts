import type { GuestQuizQuestion } from './course';

/** Same threshold as `progress.submitQuiz`. */
export const PASS_SCORE = 70;

/**
 * Grades a sample quiz: the frontend mirror of `progress.submitQuiz`
 * (server/routers/progress.router.ts), including its reveal rule. The correct
 * answer and its explanation come back only for the questions the learner got
 * right, so a guest meets the same locked rows a wallet user does.
 */
export function gradeQuiz(quiz: readonly GuestQuizQuestion[], answers: readonly number[]) {
  if (answers.length !== quiz.length) {
    throw new Error('Answer count does not match quiz questions');
  }

  const review = quiz.map((question, index) => {
    const isCorrect = answers[index] === question.correctAnswer;
    return {
      isCorrect,
      correctAnswer: isCorrect ? question.correctAnswer : null,
      explanation: isCorrect ? question.explanation : null,
    };
  });
  const correct = review.filter((entry) => entry.isCorrect).length;
  const score = Math.round((correct / quiz.length) * 100);

  return { score, correct, total: quiz.length, passed: score >= PASS_SCORE, review };
}
