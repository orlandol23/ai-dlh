import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ spendDailyAllowance: vi.fn() }));

vi.mock('../../utils/env.js', () => ({
  config: { AI_PROVIDER: 'recorded', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: 'a-paid-key' },
}));
vi.mock('../daily-budget.service.js', () => ({ spendDailyAllowance: mocks.spendDailyAllowance }));
vi.mock('../../utils/logger.js', () => ({ logger: { warn: vi.fn() } }));

import { ProviderRouter } from './router.js';

const REQUEST = { topic: 'Anything', level: 'beginner', locale: 'en' } as const;

describe('ProviderRouter with AI_PROVIDER=recorded', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('answers from the recording, even for a premium user with a paid key configured', async () => {
    const network = vi.fn();
    vi.stubGlobal('fetch', network);

    const { result, providerUsed } = await new ProviderRouter().generate(REQUEST, {
      tier: 'premium',
    });

    expect(providerUsed).toBe('recorded');
    expect(result.quiz).toHaveLength(3);
    expect(network).not.toHaveBeenCalled();
  });

  it('counts against the daily limit, so the limit can be tried for free', async () => {
    await new ProviderRouter().generate(REQUEST, { tier: 'default' });

    expect(mocks.spendDailyAllowance).toHaveBeenCalledWith('ai_call');
  });
});
