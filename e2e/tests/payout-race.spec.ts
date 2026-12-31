import { expect, test } from '@playwright/test';
import { callApi, generateModule, signIn } from './support/api';

interface QuizResult {
  passed: boolean;
  blockchainStatus: string;
}

// Only a real database can show this: the unique index decides who wins, and
// the losers depend on recognising the error the driver throws.
test('passing the same quiz five times at once pays for one record', async () => {
  const token = await signIn();
  const generated = await generateModule(token);

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      callApi<QuizResult>(
        'progress.submitQuiz',
        { moduleId: generated.data.id, answers: [1, 2, 0] },
        token,
      ),
    ),
  );

  expect(results.map((result) => result.status)).toEqual([200, 200, 200, 200, 200]);
  expect(results.every((result) => result.data.passed)).toBe(true);
  expect(results.filter((result) => result.data.blockchainStatus === 'pending')).toHaveLength(1);
  expect(results.filter((result) => result.data.blockchainStatus === 'none')).toHaveLength(4);
});
