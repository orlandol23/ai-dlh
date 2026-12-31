import { expect, test } from '@playwright/test';
import { callApi, generateModule, getOnChainRecords, signIn } from './support/api';

const PASSES = 5;

// The local chain mines at once, so the queue settles these within milliseconds
// of each other. They used to be given the same nonce, and all but the first
// ended up waiting for a human.
test('several passes at once are all recorded on the chain', async () => {
  const token = await signIn();
  const modules = await Promise.all(Array.from({ length: PASSES }, () => generateModule(token)));

  await Promise.all(
    modules.map(({ data }) =>
      callApi('progress.submitQuiz', { moduleId: data.id, answers: [1, 2, 0] }, token),
    ),
  );

  await expect.poll(() => getOnChainRecords(token)).toBe(PASSES);
});
