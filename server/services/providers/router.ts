import { config } from '../../utils/env.js';
import { logger } from '../../utils/logger.js';
import { aiRequestSeconds } from '../../utils/metrics.js';
import { getErrorCode, getErrorMessage } from '../../utils/errors.js';
import { spendDailyAllowance } from '../daily-budget.service.js';
import type { ModuleContent } from '../ai.service.js';
import { GeminiProvider } from './gemini.provider.js';
import { ClaudeProvider } from './claude.provider.js';
import { QwenProvider } from './qwen.provider.js';
import { RecordedProvider } from './recorded.provider.js';
import type { AIProvider, GenerateModuleInput, ProviderName, RouterContext } from './types.js';

/**
 * ProviderRouter — picks an AIProvider based on RouterContext (tier + region)
 * and falls back to a secondary provider on 5xx / schema-validation failure.
 *
 * Locale is NOT used for routing in v1 — every provider supports every
 * MVP locale via the prompt-builder. Locale routing for quality is opt-in
 * later if metrics show specific languages underperform on the default.
 */
export class ProviderRouter {
  private gemini: GeminiProvider;
  private claude: ClaudeProvider | null;
  private qwen: QwenProvider | null;
  /** When set, answers everything: no other provider is ever called. */
  private recorded: RecordedProvider | null;

  constructor() {
    this.recorded = config.AI_PROVIDER === 'recorded' ? new RecordedProvider() : null;
    if (this.recorded) logger.warn('AI_PROVIDER=recorded: modules are a recording, not generated');
    this.gemini = new GeminiProvider(config.GEMINI_API_KEY);
    this.claude = config.ANTHROPIC_API_KEY
      ? new ClaudeProvider(config.ANTHROPIC_API_KEY)
      : null;
    this.qwen = config.DASHSCOPE_API_KEY
      ? new QwenProvider(config.DASHSCOPE_API_KEY)
      : null;
  }

  /**
   * Cheap health probe: true when the primary provider (Gemini) has an API
   * key configured. Performs NO network/LLM calls — the unauthenticated
   * /health endpoint relies on this staying free of side effects.
   */
  isConfigured(): boolean {
    return Boolean(this.recorded ?? config.GEMINI_API_KEY);
  }

  pickPrimary(ctx: RouterContext): AIProvider {
    if (this.recorded) return this.recorded;
    if (ctx.region === 'cn' && this.qwen) return this.qwen;
    if (ctx.tier === 'premium' && this.claude) return this.claude;
    return this.gemini;
  }

  pickFallback(_ctx: RouterContext, primary: AIProvider): AIProvider | null {
    // Cross-provider fallback chain: prefer a different vendor than the one
    // that just failed, in case the failure is provider-side.
    if (primary.name === 'gemini') return this.claude ?? null;
    if (primary.name === 'claude') return this.gemini;
    if (primary.name === 'qwen') return this.gemini; // not always reachable from CN, but try
    return null;
  }

  async generate(
    input: GenerateModuleInput,
    ctx: RouterContext,
  ): Promise<{ result: ModuleContent; providerUsed: ProviderName }> {
    const primary = this.pickPrimary(ctx);
    // Outside the try: a spent allowance is not a provider failure, and must
    // not send the request to the fallback.
    await spendDailyAllowance('ai_call');
    try {
      const result = await timed(primary, input);
      return { result, providerUsed: primary.name };
    } catch (err) {
      // Log the narrowed message, never the thrown value: an AxiosError
      // carries the request config, and that config carries the provider's
      // API key in an Authorization header.
      logger.warn(`Primary provider ${primary.name} failed, trying fallback`, {
        error: getErrorMessage(err),
        code: getErrorCode(err),
      });
      const fallback = this.pickFallback(ctx, primary);
      if (!fallback) throw err;
      await spendDailyAllowance('ai_call'); // a second paid request
      const result = await timed(fallback, input);
      return { result, providerUsed: fallback.name };
    }
  }
}

/** One provider request, with its duration and result measured. */
async function timed(provider: AIProvider, input: GenerateModuleInput): Promise<ModuleContent> {
  const stopTimer = aiRequestSeconds.startTimer({ provider: provider.name });
  try {
    const result = await provider.generateModule(input);
    stopTimer({ outcome: 'ok' });
    return result;
  } catch (error) {
    stopTimer({ outcome: 'error' });
    throw error;
  }
}

export const providerRouter = new ProviderRouter();
