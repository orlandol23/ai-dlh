/** What the project pays for: one AI provider request, one on-chain nonce. */
export type PaidResource = 'ai_call' | 'onchain_tx';

/**
 * The whole deployment has spent today's allowance of one resource.
 *
 * In its own module so that trpc.ts can recognise it in the error formatter
 * without importing the database through daily-budget.service.
 */
export class DailyLimitReachedError extends Error {
  constructor(
    readonly resource: PaidResource,
    readonly resetsAt: Date
  ) {
    super(`Daily limit reached for ${resource}; resets at ${resetsAt.toISOString()}`);
    this.name = 'DailyLimitReachedError';
  }
}
