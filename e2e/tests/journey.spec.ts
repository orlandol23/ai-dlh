import { expect, test } from '@playwright/test';
import { createWallet, installWallet } from './support/wallet';

test('a new user signs in, passes a quiz and gets a public certificate', async ({ page, browser }) => {
  await installWallet(page, createWallet());

  await test.step('sign in with a wallet signature', async () => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Connect Wallet' }).first().click();
    await expect(page).toHaveURL(/\/dashboard/);
  });

  await test.step('generate a module', async () => {
    await page.getByLabel('Study topic').fill('Idempotency');
    await page.getByRole('button', { name: 'Generate module' }).click();
    await expect(page).toHaveURL(/\/module\/\d+/);
  });

  await test.step('pass the quiz', async () => {
    await page.getByRole('button', { name: 'Start quiz' }).click();
    await page.getByRole('radio', { name: 'Set the status to paid' }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('radio', { name: 'Because it never received the answer' }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('radio', { name: 'A unique constraint in the database' }).click();
    await page.getByRole('button', { name: 'Finish Quiz' }).click();
    await expect(page.getByText('3 of 3 correct')).toBeVisible();
  });

  const certificateLink = await test.step('see it recorded on the chain by the queue', async () => {
    const share = page.getByRole('link', { name: 'LinkedIn' });
    await expect(share).toBeVisible({ timeout: 45_000 });
    const target = new URL((await share.getAttribute('href')) ?? '').searchParams.get('url');
    return target ?? '';
  });

  await test.step('open the certificate as someone who is not signed in', async () => {
    const visitor = await browser.newPage();
    await visitor.goto(certificateLink);
    await expect(visitor.getByText('100%')).toBeVisible();
    await expect(visitor.getByText(/^0x[0-9a-f]{64}$/)).toBeVisible();
    await visitor.close();
  });

  await test.step('review a question ahead of time and see when it comes back', async () => {
    await page.goto('/review');
    await page.getByRole('button', { name: 'Review ahead' }).click();
    await page.getByRole('radio', { name: 'Set the status to paid' }).check();
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.getByText('Correct.')).toBeVisible();
    await expect(page.getByText(/^This question comes back on/)).toBeVisible();
  });

  await test.step('sign out, which ends the session on the server too', async () => {
    const token = await page.evaluate(() => localStorage.getItem('auth_token'));
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await expect(page.getByRole('button', { name: 'Connect Wallet' }).first()).toBeVisible();

    const reused = await page.request.get('http://localhost:3000/trpc/progress.getStatistics', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(reused.status()).toBe(401);
  });
});
