import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { answerReview, getReviewQueue } from '../services/review.service.js';
import { protectedProcedure, router } from '../trpc.js';

/**
 * Review Router: spaced repetition over the quizzes the user already passed.
 *
 * - getQueue: the questions due now, without their answers
 * - answer: grade one of them and schedule its next review
 */
export const reviewRouter = router({
  getQueue: protectedProcedure.query(({ ctx }) => getReviewQueue(ctx.user.id, new Date())),

  answer: protectedProcedure
    .input(
      z.object({
        moduleId: z.number().int().positive(),
        questionIndex: z.number().int().min(0),
        answer: z.number().int().min(0).max(3),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const result = await answerReview(ctx.user.id, input, new Date());
      // One answer for "does not exist", "not yours" and "not passed yet", so
      // that ids of other users cannot be probed.
      if (!result) throw new TRPCError({ code: 'NOT_FOUND', message: 'Question not found' });
      return result;
    }),
});
