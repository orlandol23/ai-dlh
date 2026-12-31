import { z } from 'zod';
import { router, publicProcedure, protectedProcedure, rateLimitByIp } from '../trpc.js';
import { config } from '../utils/env.js';
import { authService } from '../services/auth.service.js';
import { TRPCError } from '@trpc/server';
import { getErrorMessage } from '../utils/errors.js';

const walletAddress = z.string().regex(/^0x[a-fA-F0-9]{40}$/, 'Invalid wallet address');

/**
 * Both steps of a login are open to anyone and write to the database, so each
 * one has its own limit per IP, tighter than the global one.
 */
const loginLimit = (name: string) =>
  rateLimitByIp({
    name,
    max: config.RATE_LIMIT_LOGIN_MAX,
    windowMs: config.RATE_LIMIT_LOGIN_WINDOW_MS,
  });

export const authRouter = router({
  /**
   * First step of a login: the single-use nonce the wallet has to sign.
   */
  getNonce: publicProcedure
    .use(loginLimit('auth.getNonce'))
    .input(z.object({ walletAddress }))
    .mutation(async ({ input }) => ({ nonce: await authService.issueNonce(input.walletAddress) })),

  /**
   * Second step: the signed message (EIP-4361).
   */
  login: publicProcedure
    .use(loginLimit('auth.login'))
    .input(
      z.object({
        walletAddress,
        message: z.string().min(10),
        signature: z.string().regex(/^0x[a-fA-F0-9]{130}$/, 'Invalid signature'),
      })
    )
    .mutation(async ({ input }) => {
      try {
        const result = await authService.authenticateWithSignature(
          input.walletAddress,
          input.message,
          input.signature
        );

        return result;
      } catch (error) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: getErrorMessage(error, 'Authentication failed'),
        });
      }
    }),

  /**
   * Get current user profile
   */
  me: protectedProcedure.query(async ({ ctx }) => {
    return ctx.user;
  }),

  /**
   * Update user profile
   */
  updateProfile: protectedProcedure
    .input(
      z.object({
        name: z.string().min(2).max(255).optional(),
        email: z.string().email().optional(),
        avatar: z.string().url().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const updated = await authService.updateUserProfile(ctx.user.id, input);
      return updated;
    }),

  /**
   * Update user preferences — controls AI tier, locale and timezone defaults.
   *
   * preferredTier 'premium' activates Claude Sonnet routing for next module
   * generations (requires ANTHROPIC_API_KEY on the server).
   */
  updatePreferences: protectedProcedure
    .input(
      z.object({
        preferredTier: z.enum(['default', 'premium']).optional(),
        preferredLocale: z
          .enum(['en', 'pt-BR', 'es', 'fr', 'ja', 'ar'])
          .nullable()
          .optional(),
        preferredTimezone: z.string().max(64).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const updated = await authService.updateUserPreferences(ctx.user.id, input);
      return updated;
    }),

  /**
   * Logout: revokes every session of the user, not only this one. A token
   * copied from the browser stops working too.
   */
  logout: protectedProcedure.mutation(async ({ ctx }) => {
    await authService.revokeSessions(ctx.user.id);
    return { success: true };
  }),
});
