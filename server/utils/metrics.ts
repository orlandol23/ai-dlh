import { Counter, Gauge, Histogram, collectDefaultMetrics, register } from 'prom-client';

/**
 * What the server counts about itself, in Prometheus format at /metrics.
 *
 * Everything here lives in memory and is updated when something happens.
 * Reading /metrics must never query the database: Prometheus reads it several
 * times a minute, which would keep a scale-to-zero Postgres awake all month.
 */
collectDefaultMetrics();

/** Where an attempt to record a completion on-chain ended. */
export type QueueOutcome =
  | 'confirmed'
  | 'retry_scheduled'
  | 'failed_permanent'
  | 'postponed'
  | 'lock_lost';

export const queueOutcomes = new Counter<'outcome'>({
  name: 'aidlh_queue_outcomes_total',
  help: 'Attempts to record a completion on-chain, by how they ended',
  labelNames: ['outcome'],
});

export const queueConfirmationSeconds = new Histogram({
  name: 'aidlh_queue_confirmation_seconds',
  help: 'Time from claiming a record to its receipt',
  buckets: [0.25, 0.5, 1, 5, 15, 30, 60, 120, 300, 600],
});

export const queueRecords = new Gauge<'status'>({
  name: 'aidlh_queue_records',
  help: 'Records not settled yet, by status, as of the last poll',
  labelNames: ['status'],
});

export const queueLastPoll = new Gauge({
  name: 'aidlh_queue_last_poll_timestamp_seconds',
  help: 'When the worker last polled the database successfully',
});

export const aiRequestSeconds = new Histogram<'provider' | 'outcome'>({
  name: 'aidlh_ai_request_seconds',
  help: 'Requests to an AI provider, by result',
  labelNames: ['provider', 'outcome'],
  buckets: [1, 2.5, 5, 10, 20, 40, 80],
});

export const dailyAllowance = new Counter<'resource' | 'result'>({
  name: 'aidlh_daily_allowance_total',
  help: 'Units asked from the daily spending limits',
  labelNames: ['resource', 'result'],
});

// A counter that has never moved is absent, which a graph cannot tell from a
// broken scrape. Start the ones worth an alert at zero.
for (const outcome of ['confirmed', 'retry_scheduled', 'failed_permanent', 'postponed', 'lock_lost'] as const) {
  queueOutcomes.inc({ outcome }, 0);
}

export { register };
