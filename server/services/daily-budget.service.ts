import { lt, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { dailyUsage } from '../db/schema.js';
import { config } from '../utils/env.js';
import { logger } from '../utils/logger.js';
import { dailyAllowance } from '../utils/metrics.js';
import { DailyLimitReachedError, type PaidResource } from './daily-limit-error.js';

const LIMITS: Record<PaidResource, number> = {
  ai_call: config.DAILY_LIMIT_AI_CALLS,
  onchain_tx: config.DAILY_LIMIT_ONCHAIN_TX,
};

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/**
 * Takes one unit from today's allowance, or throws DailyLimitReachedError.
 *
 * Call it immediately before the paid side effect, once per side effect: the
 * per-user limits do not bound the total, because a wallet is free to create.
 *
 * - One atomic statement. The ON CONFLICT row lock serialises concurrent
 *   callers and the WHERE refuses the one past the limit, so two requests can
 *   never both take the last unit.
 * - Never refunded. A provider may bill a call that failed on our side, and an
 *   allowance that errs has to err towards spending less.
 * - Fails closed. If the counter cannot be written the error propagates and
 *   the paid call does not happen.
 */
export async function spendDailyAllowance(resource: PaidResource): Promise<void> {
  const now = new Date();
  const limit = LIMITS[resource];

  // The first INSERT of the day has no row to compare against, so a limit of
  // zero (the kill switch) has to be refused before it.
  const [spent] =
    limit > 0
      ? await db
          .insert(dailyUsage)
          .values({ day: now.toISOString().slice(0, 10), resource, used: 1 })
          .onConflictDoUpdate({
            target: [dailyUsage.day, dailyUsage.resource],
            set: { used: sql`${dailyUsage.used} + 1` },
            setWhere: lt(dailyUsage.used, limit),
          })
          .returning({ used: dailyUsage.used })
      : [];

  dailyAllowance.inc({ resource, result: spent ? 'granted' : 'refused' });
  if (!spent) {
    logger.warn(`Daily limit reached: ${resource} (${limit}/day)`);
    throw new DailyLimitReachedError(resource, nextUtcMidnight(now));
  }
  if (spent.used === limit) {
    logger.warn(`Last unit of the daily limit spent: ${resource} (${limit}/day)`);
  }
}
