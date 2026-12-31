import { and, asc, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { progressRecords, type BlockchainStatus } from '../db/schema.js';
import {
  web3Service,
  NonRetryableBlockchainError,
  NonceTakenError,
  type BlockchainReceipt,
} from './web3.service.js';
import { config } from '../utils/env.js';
import { logger } from '../utils/logger.js';
import { captureException } from '../utils/sentry.js';
import { getErrorMessage } from '../utils/errors.js';
import { queueConfirmationSeconds, queueOutcomes } from '../utils/metrics.js';
import { measureQueueBacklog } from './queue-backlog.js';
import { LockLostError } from './queue-errors.js';
import { spendDailyAllowance } from './daily-budget.service.js';
import { DailyLimitReachedError } from './daily-limit-error.js';

/**
 * Exponential backoff schedule between send attempts.
 *
 * Attempt N failed → wait RETRY_BACKOFF_MS[N-1] before attempt N+1
 * (clamped to the last entry). With the default
 * BLOCKCHAIN_QUEUE_MAX_ATTEMPTS=5 a record is retried at
 * +1min, +5min, +30min, +30min before becoming `failed_permanent`.
 */
export const RETRY_BACKOFF_MS = [60_000, 300_000, 1_800_000] as const;

/** Backoff to apply after `attempt` (1-based) failed. */
export function backoffForAttempt(attempt: number): number {
  const idx = Math.min(Math.max(attempt, 1), RETRY_BACKOFF_MS.length) - 1;
  return RETRY_BACKOFF_MS[idx];
}

/** Statuses a worker is allowed to claim (plus stale `processing`). */
const CLAIMABLE_STATUSES: BlockchainStatus[] = ['pending', 'failed'];

/** Max records pulled per tick. Keeps a burst of submissions from
 * monopolizing one tick forever; leftovers are picked up next tick. */
const BATCH_SIZE = 10;

/** Shape of a queue candidate (progress record + owning module's topic). */
interface QueueCandidate {
  id: number;
  moduleId: number;
  score: number;
  blockchainStatus: string;
  blockchainAttempts: number;
  blockchainNonce: number | null;
  blockchainSentHashes: string | null;
  module: { topic: string } | null;
}

/** A claimed row, as returned by the conditional claim UPDATE. */
interface ClaimedRecord {
  id: number;
  moduleId: number;
  score: number;
  blockchainAttempts: number;
  /** Proof that THIS claim, not a later one, holds the row. */
  blockchainLockToken: string | null;
  blockchainNonce: number | null;
  blockchainSentHashes: string | null;
}

/**
 * Hashes journaled for a record's nonce. Stored as JSON text; a value
 * that somehow isn't a string array is treated as "no hashes", which is
 * still safe — recovery falls back to the account nonce check.
 */
function parseSentHashes(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((hash): hash is string => typeof hash === 'string');
  } catch {
    return [];
  }
}

/**
 * In-process asynchronous worker that writes passing quiz completions
 * on-chain (roadmap Onda 2: "fila/retry para escrita on-chain").
 *
 * Flow:
 *  - `submitQuiz` only INSERTs the record with `blockchain_status='pending'`
 *    and returns immediately — the HTTP response no longer waits for the
 *    Sepolia confirmation (which can take minutes when gas spikes).
 *  - The endpoints that enqueue work also call `wake()`, so a fresh record
 *    is processed within milliseconds. Each poll claims records that are
 *    `pending`, `failed` past their `blockchain_next_attempt_at`, or stuck
 *    in `processing` longer than BLOCKCHAIN_STALE_LOCK_MS (crash recovery),
 *    and processes them sequentially. While the queue is busy the loop
 *    re-polls every BLOCKCHAIN_QUEUE_INTERVAL_MS; once empty it sleeps
 *    until the earliest scheduled retry / stale lock, or the
 *    BLOCKCHAIN_QUEUE_MAX_INTERVAL_MS safety net when nothing is parked —
 *    an idle deployment must not keep waking a scale-to-zero database
 *    (see idleWaitMs for the billing arithmetic that forces this).
 *
 * Exactly-once on-chain writes (sign, journal, then broadcast):
 *  - Signing, broadcasting and waiting are three separate calls into
 *    web3.service, and the nonce and hash are written to the row between
 *    the first and the second. A signed transaction already has its final
 *    hash, so this is possible before any node has seen it. Every failure
 *    from that write onwards — a lost acknowledgement, a timeout, a hard
 *    kill — therefore leaves a row naming the exact transaction that may
 *    be in flight, and the worker that reclaims it after the stale-lock
 *    window resolves it from its receipts (recoverInFlight) instead of
 *    broadcasting a second one. Since the recovery path re-broadcasts on
 *    the SAME nonce, at most one of those transactions can ever mine. See
 *    sendAndJournal for why journaling after the broadcast was not enough.
 *  - Replace-by-fee replacements follow the same order, inside
 *    web3.service: the fee-bumped transaction is signed locally, its hash
 *    is reported through the journal callback (onReplacement) and only
 *    then are the bytes handed to the node. A replacement whose
 *    acknowledgement is lost therefore lands as a hash the row already
 *    names, and recovery confirms from its receipt rather than reporting
 *    the nonce consumed by an unknown transaction. If the journal callback
 *    reports the lock lost, the replacement is not broadcast at all.
 *
 * Claim semantics (idempotency):
 *  - A record is claimed via a single conditional UPDATE
 *    (`... WHERE id = ? AND status IN ('pending','failed') ...` RETURNING)
 *    that also flips it to `processing`, increments the attempt counter
 *    and mints a fresh lock token. The UPDATE is atomic in Postgres, so
 *    even if two pollers select the same candidate, exactly one claim
 *    succeeds — the loser's WHERE no longer matches and it skips the
 *    record.
 *  - Every write after the claim is fenced by that token (heldBy), not by
 *    the status alone. A reclaimed row is still `processing`, so a
 *    status-only guard would let a worker whose lock went stale mid-send
 *    overwrite the worker that owns the row now.
 *
 * Single-instance limitation (documented on purpose):
 *  - This worker is designed for the current single-server deployment
 *    (Railway, one container). The conditional-UPDATE claim is safe even
 *    with multiple instances, and the journal keeps a stale-lock reclaim
 *    from double-submitting (the reclaimer reuses the journaled nonce),
 *    but two instances working the same nonce still fight over it — one
 *    of the two broadcasts is simply rejected as underpriced — and
 *    sequential sending per process is what keeps the fee-bump strategy
 *    in web3.service predictable. For horizontal scaling, move the claim
 *    to `FOR UPDATE SKIP LOCKED` in a transaction and elect a single
 *    worker (or use an external queue).
 */
export class BlockchainQueueService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private running = false;
  /** Set when wake() lands while a tick is in flight; the tick's finally
   * block consumes it and re-polls immediately instead of sleeping. */
  private wakeRequested = false;
  /** Current wait between polls. Grows while failing, snaps back on work. */
  private intervalMs = config.BLOCKCHAIN_QUEUE_INTERVAL_MS;

  /** Current poll interval in ms. Exposed for tests and diagnostics. */
  get currentIntervalMs(): number {
    return this.intervalMs;
  }

  /** Start the polling loop. No-op if already started. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.intervalMs = config.BLOCKCHAIN_QUEUE_INTERVAL_MS;
    logger.info(
      `Blockchain queue worker started (interval ${config.BLOCKCHAIN_QUEUE_INTERVAL_MS}ms, ` +
        `idle safety net every ${config.BLOCKCHAIN_QUEUE_MAX_INTERVAL_MS}ms, ` +
        `max ${config.BLOCKCHAIN_QUEUE_MAX_ATTEMPTS} attempts)`
    );
    // Drain anything left over from a previous run right away. This also
    // schedules the next poll, so start() never needs its own timer.
    void this.tick();
  }

  /** Stop the polling loop (graceful shutdown). */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.wakeRequested = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.intervalMs = config.BLOCKCHAIN_QUEUE_INTERVAL_MS;
    logger.info('Blockchain queue worker stopped');
  }

  /**
   * Poll now instead of waiting out the current sleep. Called by the
   * endpoints that enqueue work (submitQuiz, retryBlockchain), which is
   * what lets the idle loop sleep for hours without adding latency: new
   * work is pushed to the worker, never discovered by polling.
   *
   * Safe to call at any moment: while the worker sleeps the timer is
   * cancelled and a tick runs immediately; while a tick is in flight the
   * request is remembered and honoured right after it (so a record
   * inserted mid-tick is never left to the safety net); when the worker
   * is stopped it is a no-op (start() drains on boot anyway).
   */
  wake(): void {
    if (!this.running) return;
    this.intervalMs = config.BLOCKCHAIN_QUEUE_INTERVAL_MS;
    if (this.ticking) {
      this.wakeRequested = true;
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    void this.tick();
  }

  /**
   * Decide how long to sleep after an empty (successful) poll.
   *
   * The old behaviour — double the wait per empty poll up to a 30min
   * ceiling — still woke a scale-to-zero Postgres 48 times a day, and the
   * provider bills a full suspend-window minimum (~5min on Neon's free
   * plan) per wakeup: ~4h of billed compute per idle day, which is how the
   * monthly allowance kept evaporating with zero traffic even after the
   * poll rate was reduced. What matters is the NUMBER of wakeups, not the
   * number of queries.
   *
   * Since work now arrives via wake() (and a crash between insert and wake
   * restarts the process, whose boot drain picks the record up), an empty
   * queue needs no gradual ramp: sleep straight to the safety-net ceiling.
   * The only time-based reason to wake earlier is a record already parked
   * for the future — a `failed` row waiting out its retry backoff, a
   * `pending` row postponed by the daily limit, or a `processing` row that
   * becomes reclaimable when its lock goes stale — so sleep exactly until the earliest of those, never past the ceiling,
   * and never below the base interval.
   */
  private async idleWaitMs(): Promise<number> {
    const nextWorkAt = await this.nextScheduledWorkAt();
    if (nextWorkAt === null) return config.BLOCKCHAIN_QUEUE_MAX_INTERVAL_MS;
    return Math.min(
      config.BLOCKCHAIN_QUEUE_MAX_INTERVAL_MS,
      Math.max(config.BLOCKCHAIN_QUEUE_INTERVAL_MS, nextWorkAt.getTime() - Date.now())
    );
  }

  /**
   * Earliest future moment a currently-parked record becomes claimable,
   * or null when nothing is parked. Runs right after an empty poll, while
   * the database is awake anyway — it never causes a wakeup of its own.
   */
  private async nextScheduledWorkAt(): Promise<Date | null> {
    const [nextRetry, oldestProcessing] = await Promise.all([
      // Rows parked for later: `failed` ones wait out their backoff and
      // `pending` ones the daily limit. Rows with no time set sort last.
      db.query.progressRecords.findFirst({
        where: inArray(progressRecords.blockchainStatus, CLAIMABLE_STATUSES),
        orderBy: [asc(progressRecords.blockchainNextAttemptAt)],
        columns: { blockchainNextAttemptAt: true },
      }),
      // In-flight rows become reclaimable (crash recovery) once their
      // lock is older than BLOCKCHAIN_STALE_LOCK_MS.
      db.query.progressRecords.findFirst({
        where: eq(progressRecords.blockchainStatus, 'processing'),
        orderBy: [asc(progressRecords.blockchainLockedAt)],
        columns: { blockchainLockedAt: true },
      }),
    ]);

    const candidates: number[] = [];
    if (nextRetry?.blockchainNextAttemptAt) {
      candidates.push(nextRetry.blockchainNextAttemptAt.getTime());
    }
    if (oldestProcessing?.blockchainLockedAt) {
      candidates.push(
        oldestProcessing.blockchainLockedAt.getTime() + config.BLOCKCHAIN_STALE_LOCK_MS
      );
    }
    return candidates.length > 0 ? new Date(Math.min(...candidates)) : null;
  }

  /** Schedule the next poll, unless the worker has been stopped. */
  private scheduleNext(): void {
    if (!this.running) return;
    // A wake() that landed mid-tick must not wait out an idle sleep —
    // there is a fresh record the finished tick's SELECT predates.
    const delayMs = this.wakeRequested ? 0 : this.intervalMs;
    this.wakeRequested = false;
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
    // Don't keep the process alive just for the poller.
    this.timer.unref?.();
  }

  /**
   * One guarded tick — never overlaps with a previous tick still running,
   * and always schedules the next one, success or failure.
   */
  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    const previous = this.intervalMs;
    try {
      const processed = await this.processOnce();
      await measureQueueBacklog();
      // Found work -> keep the fast cadence; the queue should drain at
      // full speed. Empty -> sleep until the next scheduled retry/stale
      // lock, or the safety-net ceiling when nothing is parked.
      this.intervalMs =
        processed > 0 ? config.BLOCKCHAIN_QUEUE_INTERVAL_MS : await this.idleWaitMs();
      if (this.intervalMs !== previous) {
        logger.debug(
          `Blockchain queue poll interval ${previous}ms -> ${this.intervalMs}ms ` +
            `(${processed} record(s) processed)`
        );
      }
    } catch (error) {
      // Never let a poll failure (e.g. DB hiccup) kill the loop. Back off
      // exponentially so a database that is down or over quota gets left
      // alone instead of hammered every base interval.
      logger.error('Blockchain queue tick failed', { error });
      captureException(error, { worker: 'blockchain-queue', stage: 'tick' });
      this.intervalMs = Math.min(previous * 2, config.BLOCKCHAIN_QUEUE_MAX_INTERVAL_MS);
    } finally {
      this.ticking = false;
      this.scheduleNext();
    }
  }

  /**
   * Process up to BATCH_SIZE eligible records, sequentially.
   * Public for tests and for the manual drain on start().
   *
   * @returns how many records were picked up. The poll loop uses this to
   *          decide whether to keep the fast cadence or back off.
   */
  async processOnce(): Promise<number> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - config.BLOCKCHAIN_STALE_LOCK_MS);

    const candidates = (await db.query.progressRecords.findMany({
      where: or(
        and(
          inArray(progressRecords.blockchainStatus, CLAIMABLE_STATUSES),
          or(
            isNull(progressRecords.blockchainNextAttemptAt),
            lte(progressRecords.blockchainNextAttemptAt, now)
          )
        ),
        // Crash recovery: rows claimed by a worker that died mid-send.
        and(
          eq(progressRecords.blockchainStatus, 'processing'),
          lte(progressRecords.blockchainLockedAt, staleBefore)
        )
      ),
      orderBy: [asc(progressRecords.completedAt)],
      limit: BATCH_SIZE,
      columns: {
        id: true,
        moduleId: true,
        score: true,
        blockchainStatus: true,
        blockchainAttempts: true,
        // Exactly-once journal: a row that already broadcast a tx must be
        // recovered from its nonce, never sent again (see processCandidate).
        blockchainNonce: true,
        blockchainSentHashes: true,
      },
      with: {
        module: { columns: { topic: true } },
      },
    })) as QueueCandidate[];

    for (const candidate of candidates) {
      // Sequential on purpose: one in-flight tx at a time keeps the nonce
      // strategy in web3.service simple and correct.
      await this.processCandidate(candidate, staleBefore);
    }

    return candidates.length;
  }

  /** Claim a single record and attempt the on-chain write. */
  private async processCandidate(
    candidate: QueueCandidate,
    staleBefore: Date
  ): Promise<void> {
    // Atomic claim: only succeeds if the row is still in a claimable
    // state. Increments the attempt counter at claim time so a crash
    // between claim and send still counts as a consumed attempt.
    const claimed = (await db
      .update(progressRecords)
      .set({
        blockchainStatus: 'processing',
        blockchainLockedAt: new Date(),
        blockchainLockToken: sql`gen_random_uuid()`,
        blockchainAttempts: sql`${progressRecords.blockchainAttempts} + 1`,
      })
      .where(
        and(
          eq(progressRecords.id, candidate.id),
          or(
            inArray(progressRecords.blockchainStatus, CLAIMABLE_STATUSES),
            and(
              eq(progressRecords.blockchainStatus, 'processing'),
              lte(progressRecords.blockchainLockedAt, staleBefore)
            )
          )
        )
      )
      .returning({
        id: progressRecords.id,
        moduleId: progressRecords.moduleId,
        score: progressRecords.score,
        blockchainAttempts: progressRecords.blockchainAttempts,
        // The fence. Every transition below is guarded by it, so a worker
        // whose lock was reclaimed mid-flight writes nothing instead of
        // overwriting the worker that owns the row now.
        blockchainLockToken: progressRecords.blockchainLockToken,
        // Read the journal from the claim itself: whatever the candidate
        // SELECT saw may be stale by the time the claim lands.
        blockchainNonce: progressRecords.blockchainNonce,
        blockchainSentHashes: progressRecords.blockchainSentHashes,
      })) as ClaimedRecord[];

    const record = claimed[0];
    if (!record) {
      // Someone else (another tick / instance) claimed it first.
      logger.debug(`Queue record ${candidate.id} already claimed — skipping`);
      return;
    }

    if (!candidate.module) {
      // Module row was deleted; the on-chain payload needs its topic and
      // can never be produced again. Permanent by construction.
      await this.markFailedPermanent(record, 'Owning module no longer exists');
      return;
    }

    const stopTimer = queueConfirmationSeconds.startTimer();
    try {
      // A journaled nonce means a transaction for this record was already
      // broadcast (by this worker before a crash, or by an attempt that
      // timed out). Resolving it from its receipts is the only safe move:
      // a fresh send next to a pending one is how the append-only contract
      // ends up with two records for one completion.
      const receipt =
        typeof record.blockchainNonce === 'number'
          ? await this.recoverInFlight(record, record.blockchainNonce, candidate.module.topic)
          : await this.sendAndJournal(record, candidate.module.topic);

      const confirmed = await db
        .update(progressRecords)
        .set({
          blockchainStatus: 'confirmed',
          transactionHash: receipt.hash,
          blockchainError: null,
          blockchainLockedAt: null,
          blockchainLockToken: null,
          blockchainNextAttemptAt: null,
        })
        .where(this.heldBy(record))
        .returning({ id: progressRecords.id });

      if (confirmed.length === 0) {
        queueOutcomes.inc({ outcome: 'lock_lost' });
        // The completion is on-chain and the row does not say so. Nothing
        // here can fix that, so the one thing it must not do is stay quiet:
        // the row is claimable again, and the next holder finds the journal
        // and recovers from the nonce rather than sending twice.
        logger.error(
          `Queue record ${record.id} was written on-chain (${receipt.hash}) but could not ` +
            `be confirmed: this worker's lock was reclaimed while the transaction was in ` +
            `flight. The journal still names nonce ${record.blockchainNonce ?? 'n/a'}, so ` +
            `recovery will resolve it rather than resend. Needs a human.`
        );
        return;
      }

      stopTimer();
      queueOutcomes.inc({ outcome: 'confirmed' });
      logger.info(
        `Queue record ${record.id} confirmed on-chain: ${receipt.hash} ` +
          `(attempt ${record.blockchainAttempts})`
      );
    } catch (error) {
      await this.handleSendFailure(record, error);
    }
  }

  /**
   * Fresh send: sign, journal what was signed, broadcast, then wait.
   *
   * The order is the whole design. Signing happens locally, so the hash is
   * final before any node has seen the transaction, and the journal can name
   * the exact transaction that is about to be broadcast instead of one the
   * network has to report back.
   *
   * That is what closes the lost-acknowledgement window. A socket reset, an
   * RPC timeout or a 502 from the gateway can make the broadcast throw AFTER
   * the node accepted the transaction. Journal first and the row already
   * names it, so the retry goes through `recoverInFlight`, finds the receipt
   * and confirms. Journal afterwards and the row names nothing: the retry
   * takes the fresh-send path, allocates a new nonce, and the append-only
   * contract records the completion twice. No crash required, only a bad
   * network moment, which is the common case rather than the rare one.
   *
   * An earlier version of this fix wrote the nonce before broadcasting but
   * still learned the hash from the acknowledgement. That prevents the
   * duplicate and not the false alarm: a lost acknowledgement whose
   * transaction then mined left the row parked as `failed_permanent` while
   * the completion sat on-chain under a hash nobody had written down.
   * Journaling the hash removes that case too, because there is no longer a
   * moment in which a transaction exists and the row cannot name it.
   */
  private async sendAndJournal(
    record: ClaimedRecord,
    topic: string
  ): Promise<BlockchainReceipt> {
    const nonce = await web3Service.nextNonce();
    const prepared = await web3Service.prepareCompletion(
      record.moduleId,
      record.score,
      topic,
      nonce
    );

    // After signing, which costs nothing, so an RPC failure up there does not
    // use up the allowance; before the journal, so a refusal leaves a row that
    // names no transaction. Recovery and fee bumps never come through here:
    // they reuse a nonce already paid for, and stopping one half-way would
    // block every nonce after it.
    await spendDailyAllowance('onchain_tx');

    // Written while the transaction still exists only in this process.
    const hashes = [prepared.hash];
    await this.journal(record, nonce, hashes);

    const sent = await web3Service.broadcastCompletion(prepared);

    return web3Service.waitForCompletion(
      sent,
      config.BLOCKCHAIN_TX_TIMEOUT_MS,
      async (replacementHash) => {
        // Replace-by-fee reuses the nonce, so the journal keeps the whole
        // set of hashes: recovery must be able to check every one of them.
        hashes.push(replacementHash);
        await this.journal(record, nonce, hashes);
      }
    );
  }

  /** Reclaimed row with a journal: resolve it from receipts, never resend blindly. */
  private async recoverInFlight(
    record: ClaimedRecord,
    nonce: number,
    topic: string
  ): Promise<BlockchainReceipt> {
    const hashes = parseSentHashes(record.blockchainSentHashes);

    logger.info(
      `Queue record ${record.id} carries nonce ${nonce} with ` +
        `${hashes.length} journaled hash(es) — recovering instead of resending`
    );

    const journaled = [...hashes];
    try {
      return await web3Service.recoverCompletion(
        { nonce, hashes, moduleId: record.moduleId, score: record.score, topic },
        config.BLOCKCHAIN_TX_TIMEOUT_MS,
        async (replacementHash) => {
          journaled.push(replacementHash);
          await this.journal(record, nonce, journaled);
        }
      );
    } catch (error) {
      if (!(error instanceof NonceTakenError)) throw error;
      if (!(await this.spentByAnotherRecord(nonce, record.id))) throw error;

      logger.info(
        `Queue record ${record.id}: nonce ${nonce} went to another record, sending on a new one`
      );
      return this.sendAndJournal(record, topic);
    }
  }

  /**
   * Whether another record of this queue is confirmed on this nonce.
   *
   * It happens after a send that never reached the node: the nonce stays free
   * on the chain, so the next record gets the same one and mines it. A nonce
   * mines once, so this record's transactions are dead for certain and sending
   * again cannot duplicate it. Without a confirmed record to explain the
   * spent nonce, the cause is unknown and the row still waits for a human.
   */
  private async spentByAnotherRecord(nonce: number, recordId: number): Promise<boolean> {
    const spender = await db.query.progressRecords.findFirst({
      where: and(
        eq(progressRecords.blockchainNonce, nonce),
        eq(progressRecords.blockchainStatus, 'confirmed'),
        ne(progressRecords.id, recordId)
      ),
      columns: { id: true },
    });
    return spender !== undefined;
  }

  /**
   * Persist the exactly-once journal. Status is deliberately untouched:
   * the row stays `processing` while the transaction is in flight, and
   * `transaction_hash` tracks the newest hash so the UI can link to the
   * transaction that is actually being waited on.
   */
  private async journal(record: ClaimedRecord, nonce: number, hashes: string[]): Promise<void> {
    const written = await db
      .update(progressRecords)
      .set({
        blockchainNonce: nonce,
        blockchainSentHashes: JSON.stringify(hashes),
        transactionHash: hashes[hashes.length - 1] ?? null,
      })
      .where(this.heldBy(record))
      .returning({ id: progressRecords.id });

    if (written.length === 0) {
      // Refusing here is the point. A superseded worker rewriting the
      // journal would point the current holder's recovery at the wrong
      // nonce, which is worse than the lost lock it is reporting.
      throw new LockLostError(record.id);
    }
  }

  /**
   * Decide between scheduling a retry and giving up permanently.
   *
   * Note what this does NOT do: it never clears `blockchain_nonce` /
   * `blockchain_sent_hashes`. A send that timed out leaves a transaction
   * in flight, and the next attempt must recover that nonce rather than
   * allocate a new one. `markFailedPermanent` and the `confirmed` UPDATE
   * keep the journal too — by then it is a record of what was sent.
   */
  private async handleSendFailure(
    record: ClaimedRecord,
    error: unknown
  ): Promise<void> {
    if (error instanceof LockLostError) {
      // Not a settlement failure. The row is another worker's now, and
      // scheduling a retry on it would be this worker writing to a record
      // it does not hold, which is the exact thing the fence prevents.
      this.logLostLock(record.id, 'continue: the lock was reclaimed mid-send');
      return;
    }

    if (error instanceof DailyLimitReachedError) {
      await this.postpone(record, error);
      return;
    }

    const message = getErrorMessage(error);

    // Observability (C1): every failed send is reported with enough
    // context to find the row — the wallet address is public by design;
    // no key material ever leaves this process.
    captureException(error, {
      worker: 'blockchain-queue',
      recordId: record.id,
      attempt: record.blockchainAttempts,
    });

    if (error instanceof NonRetryableBlockchainError) {
      logger.error(
        `Queue record ${record.id} failed permanently (non-retryable): ${message}`
      );
      await this.markFailedPermanent(record, message);
      return;
    }

    if (record.blockchainAttempts >= config.BLOCKCHAIN_QUEUE_MAX_ATTEMPTS) {
      logger.error(
        `Queue record ${record.id} failed permanently after ` +
          `${record.blockchainAttempts} attempts: ${message}`
      );
      await this.markFailedPermanent(record, message);
      return;
    }

    const delayMs = backoffForAttempt(record.blockchainAttempts);
    const nextAttemptAt = new Date(Date.now() + delayMs);
    logger.warn(
      `Queue record ${record.id} attempt ${record.blockchainAttempts} failed; ` +
        `retrying in ${Math.round(delayMs / 1000)}s: ${message}`
    );

    const updated = await db
      .update(progressRecords)
      .set({
        blockchainStatus: 'failed',
        blockchainError: message,
        blockchainNextAttemptAt: nextAttemptAt,
        blockchainLockedAt: null,
        blockchainLockToken: null,
      })
      .where(this.heldBy(record))
      .returning({ id: progressRecords.id });

    if (updated.length === 0) {
      this.logLostLock(record.id, 'schedule a retry');
      return;
    }
    queueOutcomes.inc({ outcome: 'retry_scheduled' });
  }

  /**
   * Put a record back in the queue until the daily limit resets.
   *
   * Not a failed attempt: nothing was broadcast, so the attempt counted by the
   * claim is given back. Otherwise a few busy days would park a good record as
   * `failed_permanent`.
   */
  private async postpone(record: ClaimedRecord, limit: DailyLimitReachedError): Promise<void> {
    const updated = await db
      .update(progressRecords)
      .set({
        blockchainStatus: 'pending',
        blockchainAttempts: record.blockchainAttempts - 1,
        blockchainError: limit.message,
        blockchainNextAttemptAt: limit.resetsAt,
        blockchainLockedAt: null,
        blockchainLockToken: null,
      })
      .where(this.heldBy(record))
      .returning({ id: progressRecords.id });

    if (updated.length === 0) {
      this.logLostLock(record.id, 'be postponed');
      return;
    }
    queueOutcomes.inc({ outcome: 'postponed' });
    logger.info(`Queue record ${record.id} postponed to ${limit.resetsAt.toISOString()}`);
  }

  private async markFailedPermanent(record: ClaimedRecord, message: string): Promise<void> {
    const updated = await db
      .update(progressRecords)
      .set({
        blockchainStatus: 'failed_permanent',
        blockchainError: message,
        blockchainNextAttemptAt: null,
        blockchainLockedAt: null,
        blockchainLockToken: null,
      })
      .where(this.heldBy(record))
      .returning({ id: progressRecords.id });

    if (updated.length === 0) {
      this.logLostLock(record.id, 'be failed permanently');
      return;
    }
    queueOutcomes.inc({ outcome: 'failed_permanent' });
  }

  /**
   * The fence: this row, still processing, still held by THIS claim.
   *
   * `blockchain_status = 'processing'` alone does not identify a holder. A
   * row whose stale lock another worker reclaimed is still 'processing', so
   * a status-only guard lets a superseded worker overwrite the current one.
   */
  private heldBy(record: { id: number; blockchainLockToken: string | null }) {
    return and(
      eq(progressRecords.id, record.id),
      eq(progressRecords.blockchainStatus, 'processing'),
      record.blockchainLockToken === null
        ? sql`false`
        : eq(progressRecords.blockchainLockToken, record.blockchainLockToken)
    );
  }

  private logLostLock(recordId: number, attempted: string): void {
    queueOutcomes.inc({ outcome: 'lock_lost' });
    logger.warn(
      `Queue record ${recordId} could not ${attempted}: this worker's lock was reclaimed ` +
        `while it was working. Another worker owns the record now and its outcome is the ` +
        `one that counts.`
    );
  }
}

// Singleton used by index.ts; tests instantiate their own.
export const blockchainQueueService = new BlockchainQueueService();
