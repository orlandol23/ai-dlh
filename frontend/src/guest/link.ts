import { TRPCClientError, type Operation, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import type { AppRouter } from '../../../server/routers';

/** Procedures that need no session on the server, so a guest reaches the real one. */
const PUBLIC_PROCEDURES: ReadonlySet<string> = new Set([
  'auth.getNonce',
  'auth.login',
  'cert.getByHash',
  'cert.getByToken',
]);

/**
 * Whether a call must be answered in the browser. Everything that is not
 * public stays local, so a procedure added later cannot reach the server, an
 * AI provider or the on-chain queue from a guest session by accident.
 */
export function isAnsweredLocally(operation: Pick<Operation, 'path'>, isGuest: boolean): boolean {
  return isGuest && !PUBLIC_PROCEDURES.has(operation.path);
}

/**
 * Terminating link for guest sessions: takes the place of the HTTP link and
 * answers from the recorded course. The pages keep calling the same typed
 * procedures and do not know the difference.
 *
 * The course is imported on first use, so it stays out of the entry bundle.
 */
export const guestLink: TRPCLink<AppRouter> = () => ({ op }) =>
  observable((observer) => {
    import('./procedures')
      .then(({ callGuestProcedure }) => callGuestProcedure(op.path, op.input))
      .then((data) => {
        observer.next({ result: { type: 'data', data } });
        observer.complete();
      })
      .catch((cause) => observer.error(TRPCClientError.from(cause)));
  });
