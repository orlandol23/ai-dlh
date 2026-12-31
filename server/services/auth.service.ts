import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../utils/env.js';
import { logger } from '../utils/logger.js';
import { db } from '../db/index.js';
import { users, authNonces, type User } from '../db/schema.js';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { web3Service } from './web3.service.js';

export interface JWTPayload {
  userId: number;
  walletAddress: string;
  /** Missing in tokens issued before sessions could be revoked; read as 0. */
  tokenVersion?: number;
}

export interface AuthResult {
  token: string;
  user: User;
}

/** The fields of a Sign-In with Ethereum message that the server checks. */
interface ParsedLoginMessage {
  domain: string;
  address: string;
  uri: string;
  issuedAt: number;
  nonce: string;
}

// The one EIP-4361 message the frontend builds (frontend/src/lib/wallet.ts),
// not the whole EIP-4361 grammar: optional fields we never send are a reason
// to reject, not something to parse. The payload is attacker-controlled.
const LOGIN_MESSAGE_REGEX =
  /^(?<domain>[^\s/]+) wants you to sign in with your Ethereum account:\n(?<address>0x[a-fA-F0-9]{40})\n\nSign in to AI-DLH\. This does not send a transaction and costs no gas\.\n\nURI: (?<uri>\S+)\nVersion: 1\nChain ID: 11155111\nNonce: (?<nonce>[a-zA-Z0-9]{16,128})\nIssued At: (?<issuedAt>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/;

function parseLoginMessage(message: string): ParsedLoginMessage | null {
  const match = LOGIN_MESSAGE_REGEX.exec(message);
  if (!match || !match.groups) return null;
  const { domain, address, uri, issuedAt, nonce } = match.groups;
  const timestamp = Date.parse(issuedAt);
  if (!Number.isFinite(timestamp)) return null;
  return { domain, address, uri, issuedAt: timestamp, nonce };
}

/** Bytes of entropy in a login nonce. Hex, because EIP-4361 allows only letters and digits. */
const NONCE_BYTES = 16;

/**
 * Render a URL's host component with the default port for its scheme
 * stripped. Browsers omit default ports from `window.location.host`,
 * so we need the same normalization server-side to avoid spurious
 * "Domain mismatch" errors when the operator writes FRONTEND_URL with
 * an explicit `:443` / `:80`.
 */
function normalizeHostForProtocol(url: URL): string {
  const defaultPort =
    url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '';
  return url.port && url.port !== defaultPort
    ? `${url.hostname.toLowerCase()}:${url.port}`
    : url.hostname.toLowerCase();
}

function isSameOrigin(uri: string, expected: URL): boolean {
  try {
    return new URL(uri).origin === expected.origin;
  } catch {
    return false;
  }
}

export class AuthService {
  generateToken(payload: JWTPayload): string {
    return jwt.sign(payload, config.JWT_SECRET, {
      expiresIn: config.JWT_EXPIRES_IN,
    } as jwt.SignOptions);
  }

  verifyToken(token: string): JWTPayload | null {
    try {
      return jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }) as JWTPayload;
    } catch (error) {
      // Stale/expired/invalid client tokens are normal traffic noise.
      // Only escalate when the failure looks like a server-side problem
      // (i.e. not one of the known jwt.* classes), since that may
      // indicate a misconfigured JWT_SECRET or library breakage.
      if (
        error instanceof jwt.TokenExpiredError ||
        error instanceof jwt.JsonWebTokenError ||
        error instanceof jwt.NotBeforeError
      ) {
        logger.debug('Token verification failed');
      } else {
        logger.error('Unexpected token verification error', error as Error);
      }
      return null;
    }
  }

  /** The user a session token belongs to, or null if it is invalid or revoked. */
  async getUserByToken(token: string): Promise<User | null> {
    const payload = this.verifyToken(token);
    if (!payload) return null;
    const user = await this.getUserById(payload.userId);
    return user && user.tokenVersion === (payload.tokenVersion ?? 0) ? user : null;
  }

  /** Ends every session of the user, on every device. */
  async revokeSessions(userId: number): Promise<void> {
    await db
      .update(users)
      .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
      .where(eq(users.id, userId));
  }

  /** Issues the single-use challenge a wallet has to sign to log in. */
  async issueNonce(walletAddress: string): Promise<string> {
    const nonce = randomBytes(NONCE_BYTES).toString('hex');
    await db.insert(authNonces).values({ nonce, walletAddress: walletAddress.toLowerCase() });
    return nonce;
  }

  /**
   * Authenticate user with Web3 signature.
   *
   * Security properties enforced here:
   *  - Strict message grammar: one fixed EIP-4361 message.
   *  - Signature recovered address must match declared address.
   *  - Declared address in the message must match the address used for lookup.
   *  - Domain and URI must match the server's expected origin (FRONTEND_URL).
   *    The wallet checks the same domain against the site that is asking, which
   *    is what stops another site from collecting a signature for this one.
   *  - Timestamp must be within AUTH_MESSAGE_MAX_AGE_MS and not in the future.
   *  - The nonce must be one this server issued to this wallet, recent and
   *    unspent. One conditional UPDATE checks that and spends it.
   */
  async authenticateWithSignature(
    walletAddress: string,
    message: string,
    signature: string
  ): Promise<AuthResult> {
    const normalizedWallet = walletAddress.toLowerCase();
    logger.info(`Authenticating wallet: ${normalizedWallet}`);

    const parsed = parseLoginMessage(message);
    if (!parsed) {
      throw new Error('Malformed login message');
    }

    if (parsed.address.toLowerCase() !== normalizedWallet) {
      throw new Error('Address mismatch');
    }

    // Verify signature over the exact message we received.
    const isValid = web3Service.verifySignature(message, signature, normalizedWallet);
    if (!isValid) {
      logger.warn(`Invalid signature for ${normalizedWallet}`);
      throw new Error('Invalid signature');
    }

    // Domain binding: reject messages signed for a different site (prevents
    // a signature captured elsewhere from being replayed against us).
    // Hostnames are case-insensitive per RFC 3986. Default ports are also
    // normalized so that a FRONTEND_URL of "https://x:443" matches a
    // browser's `window.location.host` of "x" (which omits default ports).
    const frontendUrl = new URL(config.FRONTEND_URL);
    const expectedDomain = normalizeHostForProtocol(frontendUrl);

    let actualDomain: string;
    try {
      const parsedDomainUrl = new URL(`${frontendUrl.protocol}//${parsed.domain.trim()}`);
      actualDomain = normalizeHostForProtocol(parsedDomainUrl);
    } catch {
      throw new Error('Malformed login message');
    }

    if (actualDomain !== expectedDomain || !isSameOrigin(parsed.uri, frontendUrl)) {
      logger.warn(`Domain mismatch: expected=${expectedDomain} got=${parsed.domain} ${parsed.uri}`);
      throw new Error('Domain mismatch');
    }

    // Time window.
    const now = Date.now();
    const age = now - parsed.issuedAt;
    if (age > config.AUTH_MESSAGE_MAX_AGE_MS) {
      throw new Error('Message expired');
    }
    // 30s of tolerated forward clock skew; anything beyond that is suspect.
    if (age < -30_000) {
      throw new Error('Message timestamp is in the future');
    }

    // Spend the nonce and upsert the user in a single transaction, so a
    // transient failure in the upsert gives the nonce back and the client can
    // retry the same signed message.
    //
    // DB failures are logged server-side and surfaced to the client as a
    // generic message, because `auth.router.ts` forwards `error.message`
    // verbatim via `TRPCError` — raw DB details must not reach the client.
    const user = await db.transaction(async (tx) => {
      let spent: Array<{ id: number }>;
      try {
        // Checking and spending in one statement: of two concurrent logins
        // with the same signature, only one finds the row still unspent.
        spent = await tx
          .update(authNonces)
          .set({ usedAt: new Date() })
          .where(
            and(
              eq(authNonces.nonce, parsed.nonce),
              eq(authNonces.walletAddress, normalizedWallet),
              isNull(authNonces.usedAt),
              gt(authNonces.issuedAt, new Date(now - config.AUTH_MESSAGE_MAX_AGE_MS))
            )
          )
          .returning({ id: authNonces.id });
      } catch (error) {
        logger.error('Failed to consume authentication nonce', {
          error,
          walletAddress: normalizedWallet,
        });
        throw new Error('Authentication failed');
      }
      if (spent.length === 0) {
        logger.warn(`Unknown, expired or replayed nonce for ${normalizedWallet}`);
        throw new Error('Login challenge expired or already used. Please try again.');
      }

      // Atomic upsert: two concurrent first-time logins for the same
      // wallet would both observe no existing row under a naive
      // SELECT-then-INSERT pattern and the second INSERT would trip the
      // users.wallet_address unique constraint. Using ON CONFLICT DO
      // UPDATE collapses that race into a single statement and always
      // returns a row — existing or freshly created.
      const loginAt = new Date();
      try {
        const [upserted] = await tx
          .insert(users)
          .values({
            walletAddress: normalizedWallet,
            lastLoginAt: loginAt,
          })
          .onConflictDoUpdate({
            target: users.walletAddress,
            set: { lastLoginAt: loginAt },
          })
          .returning();
        return upserted;
      } catch (error) {
        logger.error('Failed to upsert authenticated user', {
          error,
          walletAddress: normalizedWallet,
        });
        throw new Error('Authentication failed');
      }
    });

    const token = this.generateToken({
      userId: user.id,
      walletAddress: user.walletAddress,
      tokenVersion: user.tokenVersion,
    });

    logger.info(`User authenticated: ${user.id}`);

    // Opportunistic housekeeping. Serverless deploys (Vercel) have no
    // long-running scheduler, so we trigger pruning probabilistically on
    // login. Roughly 1% of logins pay the cost; the table stays bounded
    // without needing an external cron.
    if (Math.random() < 0.01) {
      this.pruneExpiredNonces().catch((error) => {
        logger.warn('Background nonce prune failed', error as Error);
      });
    }

    return { token, user };
  }

  /**
   * Housekeeping: drop nonces older than twice the validity window, spent or
   * not. They can no longer log anyone in. Safe to call concurrently.
   */
  async pruneExpiredNonces(): Promise<void> {
    const cutoff = new Date(Date.now() - config.AUTH_MESSAGE_MAX_AGE_MS * 2);
    try {
      await db.delete(authNonces).where(lt(authNonces.issuedAt, cutoff));
    } catch (error) {
      logger.warn('Failed to prune expired nonces', error as Error);
    }
  }

  async getUserById(userId: number): Promise<User | null> {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    return user || null;
  }

  async getUserByWallet(walletAddress: string): Promise<User | null> {
    const user = await db.query.users.findFirst({
      where: eq(users.walletAddress, walletAddress.toLowerCase()),
    });
    return user || null;
  }

  async updateUserProfile(
    userId: number,
    data: { name?: string; email?: string; avatar?: string }
  ): Promise<User> {
    const [updated] = await db
      .update(users)
      .set(data)
      .where(eq(users.id, userId))
      .returning();

    if (!updated) throw new Error('User not found');
    return updated;
  }

  async updateUserPreferences(
    userId: number,
    data: {
      preferredTier?: 'default' | 'premium';
      preferredLocale?: string | null;
      preferredTimezone?: string | null;
    }
  ): Promise<User> {
    const [updated] = await db
      .update(users)
      .set(data)
      .where(eq(users.id, userId))
      .returning();

    if (!updated) throw new Error('User not found');
    return updated;
  }
}

export const authService = new AuthService();
