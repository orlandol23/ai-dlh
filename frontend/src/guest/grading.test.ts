import { describe, expect, it } from 'vitest';
import type { GuestQuizQuestion } from './course';
import { gradeQuiz } from './grading';

const quiz: GuestQuizQuestion[] = [0, 1, 2, 3].map((correctAnswer) => ({
  question: `Q${correctAnswer}`,
  options: ['a', 'b', 'c', 'd'],
  correctAnswer,
  explanation: `Because ${correctAnswer}.`,
}));

describe('gradeQuiz', () => {
  it('passes at 70% or above', () => {
    expect(gradeQuiz(quiz, [0, 1, 2, 0])).toMatchObject({ score: 75, correct: 3, passed: true });
  });

  it('fails below 70%', () => {
    expect(gradeQuiz(quiz, [0, 1, 0, 0])).toMatchObject({ score: 50, correct: 2, passed: false });
  });

  it('reveals the answer only for the questions answered correctly, like the server', () => {
    const { review } = gradeQuiz(quiz, [0, 1, 2, 0]);

    expect(review[0]).toEqual({ isCorrect: true, correctAnswer: 0, explanation: 'Because 0.' });
    expect(review[3]).toEqual({ isCorrect: false, correctAnswer: null, explanation: null });
  });

  it('rejects an answers array that does not match the quiz length', () => {
    expect(() => gradeQuiz(quiz, [0])).toThrow(/does not match/);
  });
});
