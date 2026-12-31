import { expect, test } from '@playwright/test';
import { generateModule, signIn } from './support/api';
import { createWallet, installWallet } from './support/wallet';

const limit = Number(process.env.DAILY_LIMIT_AI_CALLS);

test.skip(
  !limit || limit > 5,
  'Start the stack and this test with the same DAILY_LIMIT_AI_CALLS, from 1 to 5',
);

test('past the daily limit, the user is told when it reopens', async ({ page }) => {
  const token = await signIn();
  let last = await generateModule(token);
  for (let calls = 1; calls <= limit && last.status === 200; calls++) {
    last = await generateModule(token);
  }

  expect(last.status).toBe(429);
  expect(Date.parse(last.error?.data.dailyLimitResetsAt ?? '')).toBeGreaterThan(Date.now());

  await installWallet(page, createWallet());
  await page.goto('/');
  await page.getByRole('button', { name: 'Connect Wallet' }).first().click();
  await page.getByLabel('Study topic').fill('Idempotency');
  await page.getByRole('button', { name: 'Generate module' }).click();
  await expect(page.getByText('Daily limit reached')).toBeVisible();
});
