import { initTRPC, TRPCError } from '@trpc/server';
import { Context } from './context.js';
import superjson from 'superjson';
import { ZodError } from 'zod';
import { SlidingWindowRateLimiter } from './utils/rate-limit.js';
import { logger } from './utils/logger.js';
import { DailyLimitReachedError } from './services/daily-limit-error.js';

// Initialize tRPC with context
const t = initTRPC.context<Context>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError
            ? error.cause.flatten()
            : null,
        // Tells "come back tomorrow" apart from the per-user hourly limit,
        // which shares the TOO_MANY_REQUESTS code.
        dailyLimitResetsAt:
          error.cause instanceof DailyLimitReachedError
            ? error.cause.resetsAt.toISOString()
            : null,
      },
    };
  },
});

// Export reusable router and procedure helpers
export const router = t.router;
export const publicProcedure = t.procedure;

/**
 * Auth middleware - ensures user is authenticated
 */
const isAuthed = t.middleware(({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'You must be logged in to access this resource',
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user, // Now user is guaranteed to be non-null
    },
  });
});

/**
 * Protected procedure - requires authentication
 */
export const protectedProcedure = t.procedure.use(isAuthed);

interface RateLimitOptions {
  /** Procedure name, used in logs (e.g. "ai.generateModule"). */
  name: string;
  /** Max allowed calls per caller within the window. */
  max: number;
  /** Window size in milliseconds. */
  windowMs: number;
}

/**
 * Each call to this factory owns its own in-memory sliding window, so limits
 * are independent per procedure. `callerKey` says whose window a call counts
 * against, and may throw to refuse a caller it cannot identify.
 */
function rateLimit(options: RateLimitOptions, callerKey: (ctx: Context) => string) {
  const limiter = new SlidingWindowRateLimiter({
    windowMs: options.windowMs,
    max: options.max,
  });

  return t.middleware(({ ctx, next }) => {
    const caller = callerKey(ctx);
    const result = limiter.consume(caller);
    if (!result.allowed) {
      logger.warn(
        `Rate limit exceeded on ${options.name} (${caller}, limit=${options.max}/${options.windowMs}ms)`
      );
      throw new TRPCError({
        code: 'TOO_MANY_REQUESTS',
        message: `Rate limit exceeded for this operation. Try again in ~${result.retryAfterSeconds}s.`,
      });
    }

    return next();
  });
}

/**
 * Per-user limit for expensive procedures (AI generation spends provider
 * quota, quiz submission can spend ETH from the server's custodial wallet).
 *
 * Must be chained after authentication (e.g. `protectedProcedure.use(...)`);
 * unauthenticated requests are rejected defensively.
 */
export function rateLimitByUser(options: RateLimitOptions) {
  return rateLimit(options, (ctx) => {
    if (!ctx.user) {
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: 'You must be logged in to access this resource',
      });
    }
    return `user=${ctx.user.id}`;
  });
}

/** Per-IP limit for procedures that anyone can call without a session. */
export function rateLimitByIp(options: RateLimitOptions) {
  return rateLimit(options, (ctx) => `ip=${ctx.req.ip}`);
}

/**
 * Middleware
 */
export const middleware = t.middleware;

/**
 * Merge routers
 */
export const mergeRouters = t.mergeRouters;
