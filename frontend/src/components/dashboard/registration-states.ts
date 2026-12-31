/**
 * Registration state vocabulary + tone map for the evidence ledger
 * (v3 §9 P1/P4). Pure constants — no components in this file, so any module
 * can import it without tripping react-refresh.
 *
 * The CALLER decides the state; these mappings only attach the approved
 * glyph and tokenized classes to a known state id. No backend mapping here.
 */
export type RegistrationState =
  | 'recorded'
  | 'registering'
  | 'queued'
  | 'retryScheduled'
  | 'failedNeedsAttention'
  | 'notRecorded'
  | 'belowThreshold'
  | 'noAttempt';

interface MarkerTone {
  glyph: string;
  className: string;
  /** Border-side colour for the 4px ledger gutter (v3 §9 P1). */
  gutterClassName: string;
}

const TONES: Record<RegistrationState, MarkerTone> = {
  recorded: {
    glyph: '◉',
    className: 'bg-success-bg text-success-fg border-success-border',
    gutterClassName: 'border-s-success',
  },
  registering: {
    glyph: '◐',
    className: 'bg-primary/10 text-primary border-primary/30',
    gutterClassName: 'border-s-primary',
  },
  queued: {
    glyph: '○',
    className: 'bg-info-bg text-info-fg border-info-border',
    gutterClassName: 'border-s-info',
  },
  retryScheduled: {
    glyph: '↻',
    className: 'bg-warning-bg text-warning-fg border-warning-border',
    gutterClassName: 'border-s-warning',
  },
  failedNeedsAttention: {
    glyph: '✕',
    className: 'bg-error-bg text-error-fg border-error-border',
    gutterClassName: 'border-s-error',
  },
  notRecorded: {
    glyph: '○',
    className: 'bg-muted text-foreground border-border',
    gutterClassName: 'border-s-border-strong',
  },
  belowThreshold: {
    glyph: '·',
    className: 'bg-muted text-muted-foreground border-border',
    gutterClassName: 'border-s-border',
  },
  noAttempt: {
    glyph: '·',
    className: 'bg-muted text-muted-foreground border-dashed border-border',
    gutterClassName: 'border-s-border',
  },
};

export function registrationTone(state: RegistrationState): MarkerTone {
  return TONES[state];
}

/** 4px state-gutter class for a ledger row (caller decides the state). */
export function ledgerGutterClass(state: RegistrationState): string {
  return TONES[state].gutterClassName;
}

/**
 * Pure state resolution for one graded attempt (v3 §9 P1) — the single place
 * where `blockchainStatus` + score map to a ledger state.
 *
 * Score has priority over status (review finding: the server schema defines
 * blockchainStatus "none" as score < 70 with nothing recorded on-chain, so a
 * below-threshold attempt must never render as "registering"):
 *   score < 70                          → belowThreshold (always wins)
 *   score ≥ 70 + confirmed + tx hash    → recorded
 *   score ≥ 70 + none                   → notRecorded (nothing was enqueued:
 *                                         a repeat pass of a module already
 *                                         recorded, or a guest attempt)
 *   score ≥ 70 + pending                → queued
 *   score ≥ 70 + processing             → registering
 *   score ≥ 70 + failed                 → retryScheduled
 *   score ≥ 70 + failed_permanent       → failedNeedsAttention
 *   score ≥ 70 + anything else          → registering (unknown in-progress
 *                                         status; same fallback as before)
 */
export function resolveRegistrationState(
  score: number,
  blockchainStatus: string,
  transactionHash?: string | null,
): RegistrationState {
  if (score < 70) return 'belowThreshold';
  if (blockchainStatus === 'confirmed' && !!transactionHash) return 'recorded';
  switch (blockchainStatus) {
    case 'none':
      return 'notRecorded';
    case 'pending':
      return 'queued';
    case 'processing':
      return 'registering';
    case 'failed':
      return 'retryScheduled';
    case 'failed_permanent':
      return 'failedNeedsAttention';
    default:
      return 'registering';
  }
}

/**
 * When a queued record will be registered, if the server postponed it because
 * the daily limit of transactions was reached. Null for every other record.
 *
 * Only that limit parks a `pending` record: one that waits for a retry after
 * an error is `failed`.
 */
export function postponedUntil(
  record: { blockchainStatus: string; blockchainNextAttemptAt: Date | null } | null | undefined,
  now: number = Date.now(),
): Date | null {
  if (record?.blockchainStatus !== 'pending' || !record.blockchainNextAttemptAt) return null;
  return record.blockchainNextAttemptAt.getTime() > now ? record.blockchainNextAttemptAt : null;
}
