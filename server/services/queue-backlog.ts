import { count, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { progressRecords } from '../db/schema.js';
import { getErrorMessage } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { queueLastPoll, queueRecords } from '../utils/metrics.js';

const UNSETTLED = ['pending', 'processing', 'failed', 'failed_permanent'] as const;

/**
 * Refreshes the backlog gauges. The worker calls it right after a poll, while
 * the database is awake anyway, so measuring never wakes it up.
 */
export async function measureQueueBacklog(): Promise<void> {
  queueLastPoll.setToCurrentTime();
  try {
    const rows = await db
      .select({ status: progressRecords.blockchainStatus, records: count() })
      .from(progressRecords)
      .where(inArray(progressRecords.blockchainStatus, [...UNSETTLED]))
      .groupBy(progressRecords.blockchainStatus);

    const records = new Map(rows.map((row) => [row.status, row.records]));
    for (const status of UNSETTLED) queueRecords.set({ status }, records.get(status) ?? 0);
  } catch (error) {
    // A measurement must not stop the work it measures.
    logger.warn('Could not measure the queue backlog', { error: getErrorMessage(error) });
  }
}
