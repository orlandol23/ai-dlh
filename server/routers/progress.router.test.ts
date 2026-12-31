import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TRPCError } from '@trpc/server';
import { and, DrizzleQueryError, eq, ne } from 'drizzle-orm';

const mocks = vi.hoisted(() => ({
  modulesFindFirst: vi.fn(),
  progressFindFirst: vi.fn(),
  insertValues: vi.fn(),
  insertReturning: vi.fn(),
  updateSet: vi.fn(),
  updateWhere: vi.fn(),
  updateReturning: vi.fn(),
  recordCompletion: vi.fn(),
  progressFindMany: vi.fn(),
  queueWake: vi.fn(),
}));

// The router nudges the queue worker (push, don't poll) whenever it enqueues
// an on-chain write. Mocked out: the real module pulls in web3.service, which
// builds an ethers provider at import time.
vi.mock('../services/blockchain-queue.service.js', () => ({
  blockchainQueueService: { wake: mocks.queueWake },
}));

// env.ts validates process.env and exits on failure — stub it out so the
// test runs without a real environment.
vi.mock('../utils/env.js', () => ({
  config: {
    NODE_ENV: 'test',
    RATE_LIMIT_QUIZ_SUBMIT_PER_HOUR: 30,
    RATE_LIMIT_AI_GENERATE_PER_HOUR: 10,
    RATE_LIMIT_BLOCKCHAIN_RETRY_PER_HOUR: 10,
  },
  allowedOrigins: [],
  allowedOriginSuffixes: [],
  isProduction: () => false,
  isDevelopment: () => false,
  isTest: () => true,
}));

vi.mock('../db/index.js', () => ({
  db: {
    query: {
      modules: { findFirst: mocks.modulesFindFirst },
      progressRecords: { findFirst: mocks.progressFindFirst, findMany: mocks.progressFindMany },
    },
    insert: vi.fn(() => ({
      values: mocks.insertValues.mockReturnValue({ returning: mocks.insertReturning }),
    })),
    update: vi.fn(() => ({
      set: mocks.updateSet.mockReturnValue({
        where: mocks.updateWhere.mockReturnValue({ returning: mocks.updateReturning }),
      }),
    })),
  },
}));

import { progressRouter } from './progress.router.js';
import { modules, progressRecords } from '../db/schema.js';

function callerForUser(userId: number) {
  return progressRouter.createCaller({
    user: { id: userId },
    req: { headers: {} },
    res: {},
    // Test context only carries what submitQuiz uses.
  } as never);
}

const quizData = [
  // Q1 carries a real explanation so the "explanation pass-through" assertion
  // is meaningful (a null-only fixture could never catch a dropped field).
  { question: 'Q1 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 0, explanation: 'Because a.' },
  { question: 'Q2 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 1 },
  { question: 'Q3 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 2 },
];

describe('progress.submitQuiz ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks() resets call history but NOT mock implementations, so
    // pin the default here to avoid inheriting a stale value from another
    // describe block regardless of test execution order.
    mocks.progressFindFirst.mockResolvedValue(undefined);
  });

  it('queries the module scoped by (id, userId) of the caller', async () => {
    mocks.modulesFindFirst.mockResolvedValue(undefined);
    const caller = callerForUser(1);

    await expect(
      caller.submitQuiz({ moduleId: 99, answers: [0, 1, 2] })
    ).rejects.toThrow(TRPCError);

    expect(mocks.modulesFindFirst).toHaveBeenCalledWith({
      where: and(eq(modules.id, 99), eq(modules.userId, 1)),
    });
  });

  it("rejects another user's module with NOT_FOUND (no id enumeration)", async () => {
    // The ownership filter lives in the query itself, so a module owned by
    // someone else comes back as undefined — same as a nonexistent one.
    mocks.modulesFindFirst.mockResolvedValue(undefined);
    const caller = callerForUser(2);

    const error = await caller
      .submitQuiz({ moduleId: 1, answers: [0, 1, 2] })
      .then(() => null)
      .catch((e: unknown) => e as TRPCError);

    expect(error).toBeInstanceOf(TRPCError);
    expect(error?.code).toBe('NOT_FOUND');
  });

  it('accepts the owner and computes the score (status "none" below 70%)', async () => {
    mocks.modulesFindFirst.mockResolvedValue({
      id: 1,
      userId: 1,
      topic: 'Solidity',
      quizData,
    });
    mocks.insertReturning.mockResolvedValue([{ id: 7, blockchainStatus: 'none' }]);
    const caller = callerForUser(1);

    // 1 of 3 correct → 33%, below the 70% on-chain threshold.
    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 0, 0] });

    expect(result.score).toBe(33);
    expect(result.passed).toBe(false);
    expect(result.blockchainStatus).toBe('none');
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ blockchainStatus: 'none' })
    );
  });
});

describe('progress.submitQuiz async on-chain queue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.modulesFindFirst.mockResolvedValue({
      id: 1,
      userId: 1,
      topic: 'Solidity',
      quizData,
    });
    // No prior payable record → a passing submission enqueues normally.
    mocks.progressFindFirst.mockResolvedValue(undefined);
  });

  it('enqueues a passing score as "pending" and responds without touching the chain', async () => {
    mocks.insertReturning.mockResolvedValue([{ id: 42, blockchainStatus: 'pending' }]);
    const caller = callerForUser(1);

    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 2] });

    expect(result).toMatchObject({
      recordId: 42,
      score: 100,
      correct: 3,
      total: 3,
      passed: true,
      blockchainStatus: 'pending',
    });
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ blockchainStatus: 'pending' })
    );
    // The mutation must NOT wait for (or trigger) the on-chain write —
    // that's the queue worker's job. No UPDATE happens here either.
    expect(mocks.recordCompletion).not.toHaveBeenCalled();
    expect(mocks.updateSet).not.toHaveBeenCalled();
    // …but it must NUDGE the worker: the idle loop sleeps for hours (so the
    // scale-to-zero database can suspend) and never discovers new work by
    // polling. Without this wake the record would wait for the safety net.
    expect(mocks.queueWake).toHaveBeenCalledTimes(1);
  });

  it('does not wake the queue worker when nothing was enqueued (failing score)', async () => {
    mocks.insertReturning.mockResolvedValue([{ id: 44, blockchainStatus: 'none' }]);
    const caller = callerForUser(1);

    // 0 of 3 correct → status 'none', no on-chain work created.
    const result = await caller.submitQuiz({ moduleId: 1, answers: [3, 3, 3] });

    expect(result.passed).toBe(false);
    expect(mocks.queueWake).not.toHaveBeenCalled();
  });

  it('never leaks blockchainError or a transaction hash in the submit response', async () => {
    mocks.insertReturning.mockResolvedValue([{ id: 43, blockchainStatus: 'pending' }]);
    const caller = callerForUser(1);

    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 2] });

    expect(result).not.toHaveProperty('blockchainError');
    expect(result).not.toHaveProperty('transactionHash');
  });
});

describe('progress.retryBlockchain', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('re-enqueues a failed_permanent record owned by the caller', async () => {
    mocks.updateReturning.mockResolvedValue([{ id: 5 }]);
    const caller = callerForUser(1);

    const result = await caller.retryBlockchain({ recordId: 5 });

    expect(result).toEqual({ recordId: 5, blockchainStatus: 'pending' });
    // Full queue-state reset so the worker starts from attempt 1. Both
    // halves of the lock go together: the database rejects a row holding a
    // token with no timestamp, and a row the fence cannot guard is worse
    // than one that is plainly free.
    expect(mocks.updateSet).toHaveBeenCalledWith({
      blockchainStatus: 'pending',
      blockchainAttempts: 0,
      blockchainNextAttemptAt: null,
      blockchainLockedAt: null,
      blockchainLockToken: null,
      blockchainError: null,
    });
    // Ownership and state checks live IN the WHERE — one atomic statement.
    expect(mocks.updateWhere).toHaveBeenCalledWith(
      and(
        eq(progressRecords.id, 5),
        eq(progressRecords.userId, 1),
        eq(progressRecords.blockchainStatus, 'failed_permanent')
      )
    );
    // Same push-not-poll contract as submitQuiz: the re-enqueued record is
    // handed to the worker immediately instead of waiting for the safety net.
    expect(mocks.queueWake).toHaveBeenCalledTimes(1);
  });

  it('keeps the exactly-once journal so the retry recovers instead of double-sending', async () => {
    mocks.updateReturning.mockResolvedValue([{ id: 5 }]);
    const caller = callerForUser(1);

    await caller.retryBlockchain({ recordId: 5 });

    // A journal only exists once a transaction was broadcast. Clearing it
    // here would let the worker allocate a fresh nonce next to one that is
    // still in flight — two records for one completion on an append-only
    // contract. The worker's recovery path resolves it from receipts.
    const values = mocks.updateSet.mock.calls[0][0] as Record<string, unknown>;
    expect(values).not.toHaveProperty('blockchainNonce');
    expect(values).not.toHaveProperty('blockchainSentHashes');
  });

  it("returns NOT_FOUND for another user's record (conditional update misses)", async () => {
    mocks.updateReturning.mockResolvedValue([]);
    const caller = callerForUser(2);

    const error = await caller
      .retryBlockchain({ recordId: 5 })
      .then(() => null)
      .catch((e: unknown) => e as TRPCError);

    expect(error).toBeInstanceOf(TRPCError);
    expect(error?.code).toBe('NOT_FOUND');
    expect(mocks.updateWhere).toHaveBeenCalledWith(
      and(
        eq(progressRecords.id, 5),
        eq(progressRecords.userId, 2),
        eq(progressRecords.blockchainStatus, 'failed_permanent')
      )
    );
    // Nothing was re-enqueued, so the worker (and the database) stay asleep.
    expect(mocks.queueWake).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND when the record is not failed_permanent (e.g. still pending)', async () => {
    // Same empty RETURNING — the status predicate in the WHERE missed.
    mocks.updateReturning.mockResolvedValue([]);
    const caller = callerForUser(1);

    await expect(caller.retryBlockchain({ recordId: 9 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('rejects non-positive record ids at the schema boundary', async () => {
    const caller = callerForUser(1);

    await expect(caller.retryBlockchain({ recordId: 0 })).rejects.toThrow();
    expect(mocks.updateSet).not.toHaveBeenCalled();
  });
});

describe('progress.submitQuiz server-side grading (security P2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.modulesFindFirst.mockResolvedValue({
      id: 1,
      userId: 1,
      topic: 'Solidity',
      quizData,
    });
    // No prior payable record by default.
    mocks.progressFindFirst.mockResolvedValue(undefined);
    mocks.insertReturning.mockResolvedValue([{ id: 7, blockchainStatus: 'pending' }]);
  });

  it('reveals answer + explanation only for questions answered correctly (all-correct → all revealed)', async () => {
    const caller = callerForUser(1);

    // All correct → 100% → every entry revealed (incl. Q1's real explanation,
    // which proves the field is carried through, not a hardcoded null).
    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 2] });

    expect(result.score).toBe(100);
    expect(result.passed).toBe(true);
    expect(result.alreadyRecorded).toBe(false);
    expect(result.blockchainStatus).toBe('pending');
    expect(result.review).toEqual([
      { isCorrect: true, correctAnswer: 0, explanation: 'Because a.' },
      { isCorrect: true, correctAnswer: 1, explanation: null },
      { isCorrect: true, correctAnswer: 2, explanation: null },
    ]);
  });

  it('reveals the correct ones but HIDES the missed ones, even on a failing attempt', async () => {
    mocks.insertReturning.mockResolvedValue([{ id: 7, blockchainStatus: 'none' }]);
    const caller = callerForUser(1);

    // Correct on Q1 and Q2, wrong on Q3 → 2/3 = 67% → fail.
    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 0] });

    expect(result.score).toBe(67);
    expect(result.correct).toBe(2);
    expect(result.passed).toBe(false);
    // The correctly-answered ones are revealed (incl. Q1's explanation); the
    // missed Q3 exposes neither its correct answer nor its explanation, so a
    // deliberate fail can't harvest the full key.
    expect(result.review).toEqual([
      { isCorrect: true, correctAnswer: 0, explanation: 'Because a.' },
      { isCorrect: true, correctAnswer: 1, explanation: null },
      { isCorrect: false, correctAnswer: null, explanation: null },
    ]);
    // A failing attempt never even checks for an existing payout.
    expect(mocks.progressFindFirst).not.toHaveBeenCalled();
  });

  it('a passing attempt STILL hides the answers to questions the user missed', async () => {
    // 5 questions so a pass (>=70%) can coexist with a miss (4/5 = 80%).
    const quizData5 = [
      { question: 'Q1 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 0, explanation: 'Because a.' },
      { question: 'Q2 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 1 },
      { question: 'Q3 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 2 },
      { question: 'Q4 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 0 },
      { question: 'Q5 — at least ten chars?', options: ['a', 'b', 'c', 'd'], correctAnswer: 1 },
    ];
    mocks.modulesFindFirst.mockResolvedValue({ id: 1, userId: 1, topic: 'Solidity', quizData: quizData5 });
    const caller = callerForUser(1);

    // 4/5 correct, Q5 wrong → 80% → PASS, but Q5 was missed.
    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 2, 0, 2] });

    expect(result.score).toBe(80);
    expect(result.passed).toBe(true);
    // The missed Q5 stays hidden despite the pass — so retaking can't be gamed
    // to 100% off answers handed over on the passing screen.
    expect(result.review[4]).toEqual({ isCorrect: false, correctAnswer: null, explanation: null });
    expect(result.review.slice(0, 4)).toEqual([
      { isCorrect: true, correctAnswer: 0, explanation: 'Because a.' },
      { isCorrect: true, correctAnswer: 1, explanation: null },
      { isCorrect: true, correctAnswer: 2, explanation: null },
      { isCorrect: true, correctAnswer: 0, explanation: null },
    ]);
  });

  it('rejects an answers array that does not match the quiz length', async () => {
    const caller = callerForUser(1);

    const error = await caller
      .submitQuiz({ moduleId: 1, answers: [0, 1] })
      .then(() => null)
      .catch((e: unknown) => e as TRPCError);

    expect(error).toBeInstanceOf(TRPCError);
    expect(error?.code).toBe('BAD_REQUEST');
  });
});

describe('progress.submitQuiz on-chain payout farming guard (security P2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.modulesFindFirst.mockResolvedValue({
      id: 1,
      userId: 1,
      topic: 'Solidity',
      quizData,
    });
  });

  it('does NOT enqueue a second payout when the module already has a payable record', async () => {
    // A prior passing submission already owns the payout slot.
    mocks.progressFindFirst.mockResolvedValue({ id: 99 });
    mocks.insertReturning.mockResolvedValue([{ id: 8, blockchainStatus: 'none' }]);
    const caller = callerForUser(1);

    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 2] });

    expect(result.passed).toBe(true);
    expect(result.alreadyRecorded).toBe(true);
    expect(result.blockchainStatus).toBe('none');
    // The record is saved for history, but with NO new on-chain payout.
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ blockchainStatus: 'none' })
    );
    expect(mocks.insertValues).not.toHaveBeenCalledWith(
      expect.objectContaining({ blockchainStatus: 'pending' })
    );
    // The existence check is scoped to (user, module) AND a non-'none' status.
    expect(mocks.progressFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: and(
          eq(progressRecords.userId, 1),
          eq(progressRecords.moduleId, 1),
          ne(progressRecords.blockchainStatus, 'none')
        ),
        columns: { id: true },
      })
    );
    expect(mocks.recordCompletion).not.toHaveBeenCalled();
    // No enqueue → no reason to wake the worker (and thus the database).
    expect(mocks.queueWake).not.toHaveBeenCalled();
  });

  it('still enqueues a payout when the only prior record is a non-payable failed attempt', async () => {
    // A previously FAILED attempt is stored as 'none', which the
    // (ne blockchain_status, 'none') filter excludes — so findFirst returns
    // nothing and a later passing attempt earns its first, legitimate payout.
    mocks.progressFindFirst.mockResolvedValue(undefined);
    mocks.insertReturning.mockResolvedValue([{ id: 10, blockchainStatus: 'pending' }]);
    const caller = callerForUser(1);

    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 2] });

    expect(result.passed).toBe(true);
    expect(result.alreadyRecorded).toBe(false);
    expect(result.blockchainStatus).toBe('pending');
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ blockchainStatus: 'pending' })
    );
  });

  it('loses the payout race gracefully: a unique violation downgrades the record to "none"', async () => {
    // No payable record seen at check time…
    mocks.progressFindFirst.mockResolvedValue(undefined);
    // …but the 'pending' insert hits the partial unique index (concurrent
    // passing submission won). The fallback insert records it as 'none'.
    // Drizzle wraps the driver's error, so the Postgres code is on the cause.
    const uniqueViolation = Object.assign(new Error('duplicate key'), { code: '23505' });
    mocks.insertReturning
      .mockRejectedValueOnce(new DrizzleQueryError('insert …', [], uniqueViolation))
      .mockResolvedValueOnce([{ id: 9, blockchainStatus: 'none' }]);
    const caller = callerForUser(1);

    const result = await caller.submitQuiz({ moduleId: 1, answers: [0, 1, 2] });

    expect(result.passed).toBe(true);
    expect(result.alreadyRecorded).toBe(true);
    expect(result.blockchainStatus).toBe('none');
    // First attempt tried 'pending', the retry recorded 'none'.
    expect(mocks.insertValues).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ blockchainStatus: 'pending' })
    );
    expect(mocks.insertValues).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ blockchainStatus: 'none' })
    );
    expect(mocks.recordCompletion).not.toHaveBeenCalled();
    // The race loser recorded 'none' — nothing was enqueued, so no wake.
    expect(mocks.queueWake).not.toHaveBeenCalled();
  });
});

describe('progress.getModuleProgress', () => {
  it('returns null, not undefined, for a module without attempts', async () => {
    // TanStack Query turns an undefined result into a failed query.
    mocks.progressFindFirst.mockResolvedValue(undefined);

    await expect(callerForUser(1).getModuleProgress({ moduleId: 1 })).resolves.toBeNull();
  });
});

describe('progress.getUserProgress — joined module carries no answer key', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('excludes quizData from the joined module columns (security P2)', async () => {
    mocks.progressFindMany.mockResolvedValue([]);
    const caller = callerForUser(1);

    await caller.getUserProgress();

    expect(mocks.progressFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        with: { module: { columns: { quizData: false } } },
      })
    );
  });
});
