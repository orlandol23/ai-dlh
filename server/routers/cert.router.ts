import { z } from 'zod';
import { router, publicProcedure } from '../trpc.js';
import { db } from '../db/index.js';
import { progressRecords, modules } from '../db/schema.js';
import { and, eq, type SQL } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';

/**
 * Everything the public certificate page shows, and nothing more.
 *
 * Keep it an explicit allow-list: this is an unauthenticated endpoint.
 *  - No wallet address. The contract records every completion under the
 *    server's own wallet, so this endpoint would be the only place that ties a
 *    public transaction to the learner (see ADR-0010).
 *  - No quizData, which holds the answer key (security P2).
 */
const PUBLIC_CERTIFICATE = {
  score: progressRecords.score,
  completedAt: progressRecords.completedAt,
  transactionHash: progressRecords.transactionHash,
  topic: modules.topic,
  title: modules.title,
  level: modules.level,
};

async function findCertificate(match: SQL) {
  const [certificate] = await db
    .select(PUBLIC_CERTIFICATE)
    .from(progressRecords)
    .innerJoin(modules, eq(progressRecords.moduleId, modules.id))
    .where(and(match, eq(progressRecords.blockchainStatus, 'confirmed')))
    .limit(1);

  if (!certificate) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Certificate not found' });
  }
  return certificate;
}

/**
 * Cert Router — public, read-only endpoints for shareable certificate pages.
 *
 * Used by the /cert/:id route. No auth required so links can be shared in
 * social media or LinkedIn previews without forcing the visitor to sign in.
 */
export const certRouter = router({
  /** By the opaque code in the links the app shares. */
  getByToken: publicProcedure
    .input(z.object({ token: z.string().uuid() }))
    .query(({ input }) => findCertificate(eq(progressRecords.certToken, input.token))),

  /** By transaction hash, so links shared before the opaque code keep working. */
  getByHash: publicProcedure
    .input(z.object({ hash: z.string().regex(/^0x[a-fA-F0-9]{64}$/, 'Invalid tx hash') }))
    .query(({ input }) => findCertificate(eq(progressRecords.transactionHash, input.hash))),
});
