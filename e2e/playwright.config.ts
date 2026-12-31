import { defineConfig, devices } from '@playwright/test';

/** Runs against the stack in compose.yaml: `docker compose up --build --wait`. */
export default defineConfig({
  testDir: './tests',
  forbidOnly: Boolean(process.env.CI),
  // One stack, one custodial wallet and one daily limit are shared by all tests.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:8080',
    locale: 'en-US',
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  projects: [
    { name: 'app', testIgnore: 'daily-limit.spec.ts' },
    // Uses up the day's allowance, so it has to be the last one.
    { name: 'daily-limit', testMatch: 'daily-limit.spec.ts', dependencies: ['app'] },
  ],
});
