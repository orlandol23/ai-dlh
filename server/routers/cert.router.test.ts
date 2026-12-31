import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[][],
  statements: [] as Array<{ sql: string; params: unknown[] }>,
}));

// env.ts validates process.env and exits on failure — stub it out so the
// test runs without a real environment.
vi.mock('../utils/env.js', () => ({
  config: { NODE_ENV: 'test' },
  allowedOrigins: [],
  allowedOriginSuffixes: [],
  isProduction: () => false,
  isDevelopment: () => false,
  isTest: () => true,
}));

// A real Drizzle instance over a fake executor: what matters here is which
// columns the public endpoint asks the database for.
vi.mock('../db/index.js', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  return {
    db: drizzle(async (sql, params) => {
      mocks.statements.push({ sql, params });
      return { rows: mocks.rows };
    }),
  };
});

import { certRouter } from './cert.router.js';

const TOKEN = '3f1b0c9e-4a2d-4c8b-9e7a-1d2c3b4a5f60';
const HASH = `0x${'ab'.repeat(32)}`;
const caller = certRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as never);

const lookups = [
  ['the opaque code', '"cert_token"', TOKEN, () => caller.getByToken({ token: TOKEN })],
  ['the transaction hash', '"transaction_hash"', HASH, () => caller.getByHash({ hash: HASH })],
] as const;

describe.each(lookups)('public certificate by %s', (_name, column, value, lookUp) => {
  beforeEach(() => {
    mocks.statements.length = 0;
    mocks.rows = [[88, '2026-06-11 12:00:00', HASH, 'Queues', 'Idempotent queues', 'beginner']];
  });

  it('returns what the page shows, without the wallet of the learner', async () => {
    const certificate = await lookUp();

    expect(certificate).toEqual({
      score: 88,
      completedAt: new Date('2026-06-11T12:00:00Z'),
      transactionHash: HASH,
      topic: 'Queues',
      title: 'Idempotent queues',
      level: 'beginner',
    });
    expect(mocks.statements[0].sql).not.toMatch(/wallet|user_id|quiz_data/);
  });

  it('finds only confirmed records', async () => {
    await lookUp();

    const [{ sql, params }] = mocks.statements;
    expect(sql).toContain(`${column} = $1`);
    expect(params.slice(0, 2)).toEqual([value, 'confirmed']);
  });

  it('answers NOT_FOUND when nothing matches', async () => {
    mocks.rows = [];

    await expect(lookUp()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
