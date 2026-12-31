import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { register } from '../utils/metrics.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * GET /metrics, for whoever holds the token. With no token configured the
 * endpoint does not exist: error rates and wallet activity are not public.
 */
export function metricsEndpoint(token: string | undefined) {
  return async (req: Request, res: Response): Promise<void> => {
    if (!token) {
      res.sendStatus(404);
      return;
    }
    // Hashing first gives timingSafeEqual the equal lengths it requires.
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), digest(`Bearer ${token}`))) {
      res.sendStatus(401);
      return;
    }
    res.type(register.contentType).send(await register.metrics());
  };
}
