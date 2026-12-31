import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';

const mocks = vi.hoisted(() => ({
  /** The daily_usage table: `${day} ${resource}` -> units used. */
  usage: new Map<string, number>(),
  statements: [] as string[],
  usageError: null as Error | null,
  gemini: vi.fn(),
  claude: vi.fn(),
}));

// env.ts validates process.env and exits on failure — stub it out so the
// test runs without a real environment.
vi.mock('../utils/env.js', () => ({
  config: {
    NODE_ENV: 'test',
    GEMINI_API_KEY: 'gemini-key',
    ANTHROPIC_API_KEY: 'anthropic-key',
    RATE_LIMIT_AI_GENERATE_PER_HOUR: 1_000,
    DAILY_LIMIT_AI_CALLS: 2,
    DAILY_LIMIT_ONCHAIN_TX: 0,
  },
  allowedOrigins: [],
  allowedOriginSuffixes: [],
  isProduction: () => false,
  isDevelopment: () => false,
  isTest: () => true,
}));

// A real Drizzle instance over a fake executor, so the SQL under test is the
// SQL that ships. The executor applies what Postgres does with it: insert the
// first unit, then add one only while the WHERE holds.
vi.mock('../db/index.js', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  const executor = async (statement: string, params: unknown[]) => {
    if (statement.includes('"daily_usage"')) {
      if (mocks.usageError) throw mocks.usageError;
      mocks.statements.push(statement);
      const [day, resource, , limit] = params as [string, string, number, number];
      const key = `${day} ${resource}`;
      const used = mocks.usage.get(key);
      if (used !== undefined && used >= limit) return { rows: [] };
      mocks.usage.set(key, (used ?? 0) + 1);
      return { rows: [[(used ?? 0) + 1]] };
    }
    // insert into "modules" ... returning every column, in schema order.
    const created = '2026-01-01 00:00:00';
    return {
      rows: [[1, 1, 'Title', 'Content', 'Topic', 'beginner', 'en', 'gemini', '[]', 15, created]],
    };
  };
  return { db: drizzle(executor) };
});

vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: vi.fn(() => ({
    getGenerativeModel: () => ({ generateContent: mocks.gemini }),
  })),
}));
vi.mock('@anthropic-ai/sdk', () => ({
  default: vi.fn(() => ({ messages: { create: mocks.claude } })),
}));

import { aiRouter } from '../routers/ai.router.js';
import { spendDailyAllowance } from './daily-budget.service.js';
import { DailyLimitReachedError } from './daily-limit-error.js';

const NOON = new Date('2026-06-11T12:00:00Z');
const MIDNIGHT = '2026-06-12T00:00:00.000Z';

const generatedModule = JSON.stringify({
  title: 'Introduction to Idempotency',
  content: 'An operation is idempotent when repeating it changes nothing. '.repeat(10),
  estimatedTime: 15,
  quiz: Array.from({ length: 3 }, () => ({
    question: 'Which operation is idempotent?',
    options: ['Set', 'Add', 'Append', 'Increment'],
    correctAnswer: 0,
  })),
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  mocks.usage.clear();
  mocks.statements.length = 0;
  mocks.usageError = null;
  mocks.gemini.mockResolvedValue({ response: { text: () => generatedModule } });
  mocks.claude.mockResolvedValue({ content: [{ type: 'text', text: generatedModule }] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('spendDailyAllowance', () => {
  it('allows up to the limit, then says when it resets', async () => {
    await spendDailyAllowance('ai_call');
    await spendDailyAllowance('ai_call');

    const refusal = await spendDailyAllowance('ai_call').catch((e: unknown) => e);

    expect(refusal).toBeInstanceOf(DailyLimitReachedError);
    expect((refusal as DailyLimitReachedError).resetsAt.toISOString()).toBe(MIDNIGHT);
  });

  it('starts over on the next UTC day', async () => {
    await spendDailyAllowance('ai_call');
    await spendDailyAllowance('ai_call');
    vi.setSystemTime(MIDNIGHT);

    await expect(spendDailyAllowance('ai_call')).resolves.toBeUndefined();
  });

  it('treats a limit of zero as a kill switch, without touching the database', async () => {
    await expect(spendDailyAllowance('onchain_tx')).rejects.toThrow(DailyLimitReachedError);
    expect(mocks.statements).toHaveLength(0);
  });

  it('checks and increments in a single statement', async () => {
    await spendDailyAllowance('ai_call');

    expect(mocks.statements).toHaveLength(1);
    expect(mocks.statements[0]).toMatch(
      /on conflict \("day","resource"\) do update set "used" = "daily_usage"."used" \+ 1 where "daily_usage"."used" < \$4/
    );
  });
});

describe('ai.generateModule under the daily limit', () => {
  /** What the client receives, error included, after superjson. */
  interface ErrorBody {
    error: { json: { message: string; data: Record<string, unknown> } };
  }

  async function generateOverHttp(preferredTier = 'default') {
    const response = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request('http://localhost/trpc/generateModule', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: { topic: 'Queues', level: 'beginner', locale: 'en' } }),
      }),
      router: aiRouter,
      createContext: () =>
        ({ user: { id: 1, preferredTier, learningStyle: null }, req: { headers: {} } }) as never,
    });
    return { status: response.status, body: (await response.json()) as ErrorBody };
  }

  const paidCalls = () => mocks.gemini.mock.calls.length + mocks.claude.mock.calls.length;

  it('answers 429 with the reset time and makes no further paid call', async () => {
    expect((await generateOverHttp()).status).toBe(200);
    expect((await generateOverHttp()).status).toBe(200);
    expect(paidCalls()).toBe(2);

    const { status, body } = await generateOverHttp();

    expect(status).toBe(429);
    expect(body.error.json.message).toMatch(/daily limit/i);
    expect(body.error.json.data).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      dailyLimitResetsAt: MIDNIGHT,
    });
    expect(paidCalls()).toBe(2);
  });

  it('counts the fallback to another provider as a second paid call', async () => {
    await spendDailyAllowance('ai_call'); // one unit left
    mocks.gemini.mockRejectedValue(new Error('provider down'));

    const { status } = await generateOverHttp();

    expect(status).toBe(429);
    expect(mocks.gemini).toHaveBeenCalledTimes(1);
    expect(mocks.claude).not.toHaveBeenCalled();
  });

  it('makes no paid call when the counter cannot be written', async () => {
    mocks.usageError = new Error('connection refused: host=10.0.0.5');

    const { status, body } = await generateOverHttp('premium');

    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('10.0.0.5');
    expect(paidCalls()).toBe(0);
  });
});
