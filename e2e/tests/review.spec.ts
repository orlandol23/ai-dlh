import { expect, test } from '@playwright/test';
import { callApi, generateModule, signIn } from './support/api';

interface ReviewResult {
  isCorrect: boolean;
  correctAnswer: number;
  nextReviewAt: string;
}

const daysFromNow = (date: string) => (Date.parse(date) - Date.now()) / (24 * 60 * 60 * 1000);

test('a question can be reviewed only by its owner, and only after the quiz is passed', async () => {
  const owner = await signIn();
  const { data: module } = await generateModule(owner);
  const review = (token: string, answer = 1) =>
    callApi<ReviewResult>(
      'review.answer',
      { moduleId: module.id, questionIndex: 0, answer },
      token,
    );

  // Otherwise a review would give away the answers of a quiz still to be taken.
  expect((await review(owner)).status).toBe(404);
  await callApi('progress.submitQuiz', { moduleId: module.id, answers: [1, 2, 0] }, owner);
  expect((await review(await signIn())).status).toBe(404);

  const twoTabs = await Promise.all([review(owner), review(owner)]);
  for (const { data } of twoTabs) {
    expect(data.isCorrect).toBe(true);
    expect(daysFromNow(data.nextReviewAt)).toBeCloseTo(3, 1); // one review, not two
  }
});
