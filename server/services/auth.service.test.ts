import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { ethers } from 'ethers';
import jwt from 'jsonwebtoken';

const JWT_SECRET = 'test-jwt-secret-with-at-least-32-chars!!';
const MAX_AGE_MS = 300_000; // mirrors the 5 min default

const mocks = vi.hoisted(() => ({
  /** The auth_nonces table, by nonce. */
  nonces: new Map<string, { wallet: string; issuedAt: number; spent: boolean }>(),
  /** The one row of the users table. */
  user: { id: 42, walletAddress: '', tokenVersion: 0 },
  upserts: 0,
  nonceError: null as Error | null,
  upsertError: null as Error | null,
}));

// env.ts validates process.env and exits on failure — stub it out so the
// test runs without a real environment.
vi.mock('../utils/env.js', () => ({
  config: {
    NODE_ENV: 'test',
    JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars!!',
    JWT_EXPIRES_IN: '7d',
    FRONTEND_URL: 'http://localhost:5173',
    AUTH_MESSAGE_MAX_AGE_MS: 300_000,
  },
  allowedOrigins: [],
  allowedOriginSuffixes: [],
  isProduction: () => false,
  isDevelopment: () => false,
  isTest: () => true,
}));

// A real Drizzle instance over a fake executor, so the SQL under test is the
// SQL that ships. The executor applies the WHERE of the login to the maps above
// using the parameters the statement really carries.
vi.mock('../db/index.js', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  const userRow = () => {
    const { id, walletAddress, tokenVersion } = mocks.user;
    const created = '2026-01-01 00:00:00';
    const profile = [null, null, null, 'default', null, null, null];
    return [id, walletAddress, ...profile, tokenVersion, created, created];
  };
  const executor = async (statement: string, params: unknown[]) => {
    const values = params as string[];
    if (statement.startsWith('insert into "auth_nonces"')) {
      const [nonce, wallet] = values;
      mocks.nonces.set(nonce, { wallet, issuedAt: Date.now(), spent: false });
      return { rows: [] };
    }
    if (statement.startsWith('update "auth_nonces"')) {
      if (mocks.nonceError) throw mocks.nonceError;
      expect(statement).toContain('"used_at" is null');
      const [, nonce, wallet, issuedAfter] = values;
      const row = mocks.nonces.get(nonce);
      const isUsable =
        row && !row.spent && row.wallet === wallet && row.issuedAt > Date.parse(issuedAfter);
      if (!isUsable) return { rows: [] };
      row.spent = true;
      return { rows: [[1]] };
    }
    if (statement.startsWith('insert into "users"')) {
      if (mocks.upsertError) throw mocks.upsertError;
      mocks.upserts += 1;
      mocks.user.walletAddress = values[0];
      return { rows: [userRow()] };
    }
    if (statement.startsWith('update "users" set "token_version" = "users"."token_version" + 1')) {
      mocks.user.tokenVersion += 1;
      return { rows: [] };
    }
    if (statement.startsWith('delete from "auth_nonces"')) return { rows: [] };
    throw new Error(`unexpected statement: ${statement}`);
  };
  const db = drizzle(executor);
  return {
    db: {
      insert: db.insert.bind(db),
      update: db.update.bind(db),
      delete: db.delete.bind(db),
      transaction: (work: (tx: typeof db) => unknown) => work(db),
      query: { users: { findFirst: async () => ({ ...mocks.user }) } },
    },
  };
});

// Real signature recovery (mirrors Web3Service.verifySignature exactly),
// without constructing the real service — its constructor needs an RPC URL,
// a funded private key and a contract address. Using actual ethers here is
// the point of the suite: messages are signed by real ephemeral wallets.
vi.mock('./web3.service.js', async () => {
  const { ethers: realEthers } = await import('ethers');
  return {
    web3Service: {
      verifySignature: (message: string, signature: string, expected: string) => {
        try {
          return realEthers.verifyMessage(message, signature).toLowerCase() === expected.toLowerCase();
        } catch {
          return false;
        }
      },
    },
  };
});

import { authService } from './auth.service.js';

/**
 * The exact message `buildLoginMessage` produces in frontend/src/lib/wallet.ts.
 * Both suites spell it out, so changing one side alone turns a test red.
 */
function loginMessage(opts: {
  address: string;
  nonce: string;
  domain?: string;
  uri?: string;
  issuedAt?: number;
}): string {
  return [
    `${opts.domain ?? 'localhost:5173'} wants you to sign in with your Ethereum account:`,
    opts.address,
    '',
    'Sign in to AI-DLH. This does not send a transaction and costs no gas.',
    '',
    `URI: ${opts.uri ?? 'http://localhost:5173'}`,
    'Version: 1',
    'Chain ID: 11155111',
    `Nonce: ${opts.nonce}`,
    `Issued At: ${new Date(opts.issuedAt ?? Date.now()).toISOString()}`,
  ].join('\n');
}

/** A message for `wallet`, on a nonce the server issued to it. */
async function challengeFor(
  signer: { address: string },
  overrides: Partial<Parameters<typeof loginMessage>[0]> = {},
): Promise<string> {
  const nonce = await authService.issueNonce(signer.address);
  return loginMessage({ address: signer.address, nonce, ...overrides });
}

/** Sign + submit in one go (the happy-path plumbing most tests share). */
async function login(
  wallet: ethers.HDNodeWallet,
  message: string,
): Promise<Awaited<ReturnType<typeof authService.authenticateWithSignature>>> {
  const signature = await wallet.signMessage(message);
  return authService.authenticateWithSignature(wallet.address, message, signature);
}

const REFUSED = 'Login challenge expired or already used';

let wallet: ethers.HDNodeWallet;

beforeEach(() => {
  mocks.nonces.clear();
  mocks.user = { id: 42, walletAddress: '', tokenVersion: 0 };
  mocks.upserts = 0;
  mocks.nonceError = null;
  mocks.upsertError = null;

  // Pin the probabilistic post-login nonce pruning (fires when < 0.01) off.
  vi.spyOn(Math, 'random').mockReturnValue(0.99);

  wallet = ethers.Wallet.createRandom();
});

describe('authenticateWithSignature — happy path', () => {
  it('accepts a signed challenge and returns a verifiable JWT + user', async () => {
    const result = await login(wallet, await challengeFor(wallet));

    expect(result.user).toMatchObject({
      id: 42,
      walletAddress: wallet.address.toLowerCase(),
    });
    expect(authService.verifyToken(result.token)).toMatchObject({
      userId: 42,
      walletAddress: wallet.address.toLowerCase(),
      tokenVersion: 0,
    });
  });
});

describe('authenticateWithSignature — strict message grammar', () => {
  const tamper: Array<[string, (message: string) => string]> = [
    ['extra content at the end', (m) => `${m}\nResources:\n- https://evil.example`],
    ['a missing nonce line', (m) => m.replace(/\nNonce: \w+/, '')],
    ['a different statement', (m) => m.replace('costs no gas', 'is free')],
    ['another chain', (m) => m.replace('Chain ID: 11155111', 'Chain ID: 1')],
    ['reordered fields', (m) => m.replace(/(Version: 1)\n(Chain ID: \d+)/, '$2\n$1')],
    ['a nonce that is too short', (m) => m.replace(/Nonce: \w+/, 'Nonce: short')],
    ['a nonce with other characters', (m) => m.replace(/Nonce: \w{4}/, 'Nonce: a-b_')],
    ['a malformed address', (m) => m.replace(/0x\w{40}/, '0x1234')],
    ['a date that does not exist', (m) => m.replace(/\d{4}-\d\d-\d\dT/, '2026-13-45T')],
    [
      'the format used before EIP-4361',
      () =>
        `AI-DLH Authentication\nDomain: localhost:5173\nAddress: ${wallet.address}\n` +
        `Timestamp: ${Date.now()}\nNonce: 0123456789abcdef`,
    ],
  ];

  it.each(tamper)('rejects %s', async (_name, change) => {
    const message = change(await challengeFor(wallet));

    await expect(login(wallet, message)).rejects.toThrow('Malformed login message');
  });
});

describe('authenticateWithSignature — address binding', () => {
  it('rejects when the message address differs from the claimed wallet', async () => {
    const other = ethers.Wallet.createRandom();
    const message = await challengeFor(other);
    const signature = await wallet.signMessage(message);

    await expect(
      authService.authenticateWithSignature(wallet.address, message, signature),
    ).rejects.toThrow('Address mismatch');
  });
});

describe('authenticateWithSignature — signature verification', () => {
  it('rejects a message signed by a different wallet', async () => {
    const attacker = ethers.Wallet.createRandom();
    const message = await challengeFor(wallet);
    const signature = await attacker.signMessage(message);

    await expect(
      authService.authenticateWithSignature(wallet.address, message, signature),
    ).rejects.toThrow('Invalid signature');
  });

  it('rejects garbage signature bytes', async () => {
    const message = await challengeFor(wallet);

    await expect(
      authService.authenticateWithSignature(wallet.address, message, '0xdeadbeef'),
    ).rejects.toThrow('Invalid signature');
  });

  it('rejects when the message was altered after signing', async () => {
    const original = await challengeFor(wallet);
    const signature = await wallet.signMessage(original);
    const tampered = original.replace(/Nonce: \w{4}/, 'Nonce: zzzz');

    await expect(
      authService.authenticateWithSignature(wallet.address, tampered, signature),
    ).rejects.toThrow('Invalid signature');
  });
});

describe('authenticateWithSignature — domain binding', () => {
  it('rejects a message signed for a different site', async () => {
    const message = await challengeFor(wallet, { domain: 'evil.example.com' });
    await expect(login(wallet, message)).rejects.toThrow('Domain mismatch');
  });

  it('rejects a message whose URI points to a different site', async () => {
    const message = await challengeFor(wallet, { uri: 'https://evil.example.com' });
    await expect(login(wallet, message)).rejects.toThrow('Domain mismatch');
  });

  it('rejects the bare hostname when the expected origin carries a port', async () => {
    const message = await challengeFor(wallet, { domain: 'localhost' });
    await expect(login(wallet, message)).rejects.toThrow('Domain mismatch');
  });

  it('accepts the expected domain case-insensitively (RFC 3986 hostnames)', async () => {
    const message = await challengeFor(wallet, { domain: 'LOCALHOST:5173' });
    const result = await login(wallet, message);
    expect(result.user.id).toBe(42);
  });
});

describe('authenticateWithSignature — time window', () => {
  it('rejects a message older than AUTH_MESSAGE_MAX_AGE_MS', async () => {
    const message = await challengeFor(wallet, { issuedAt: Date.now() - MAX_AGE_MS - 1_000 });
    await expect(login(wallet, message)).rejects.toThrow('Message expired');
  });

  it('tolerates up to 30s of forward clock skew', async () => {
    const message = await challengeFor(wallet, { issuedAt: Date.now() + 29_000 });
    const result = await login(wallet, message);
    expect(result.user.id).toBe(42);
  });

  it('rejects a timestamp more than 30s in the future', async () => {
    const message = await challengeFor(wallet, { issuedAt: Date.now() + 31_000 });
    await expect(login(wallet, message)).rejects.toThrow('Message timestamp is in the future');
  });
});

describe('authenticateWithSignature — nonce anti-replay', () => {
  it('rejects a perfectly signed message on a nonce this server never issued', async () => {
    // The replay this closes: until now the client made the nonce up, so a
    // signature obtained elsewhere was good for one login within five minutes.
    const nonce = randomBytes(16).toString('hex');

    await expect(login(wallet, loginMessage({ address: wallet.address, nonce }))).rejects.toThrow(
      REFUSED,
    );
    expect(mocks.upserts).toBe(0);
  });

  it('rejects the second submission of the same signature', async () => {
    const message = await challengeFor(wallet);
    await login(wallet, message);

    await expect(login(wallet, message)).rejects.toThrow(REFUSED);
    expect(mocks.upserts).toBe(1); // the replay never reached the upsert
  });

  it('rejects a nonce issued to another wallet', async () => {
    const other = ethers.Wallet.createRandom();
    const nonce = await authService.issueNonce(other.address);

    await expect(login(wallet, loginMessage({ address: wallet.address, nonce }))).rejects.toThrow(
      REFUSED,
    );
  });

  it('rejects a nonce older than the validity window, whatever date the message claims', async () => {
    const message = await challengeFor(wallet);
    for (const row of mocks.nonces.values()) row.issuedAt -= MAX_AGE_MS + 1_000;

    await expect(login(wallet, message)).rejects.toThrow(REFUSED);
  });

  it('accepts a new challenge after a replay attempt', async () => {
    const first = await challengeFor(wallet);
    await login(wallet, first);
    await expect(login(wallet, first)).rejects.toThrow(REFUSED);

    const result = await login(wallet, await challengeFor(wallet));
    expect(result.user.id).toBe(42);
  });

  it('maps DB failures to a generic error (no detail leaks)', async () => {
    const message = await challengeFor(wallet);
    mocks.nonceError = new Error('connection to server was lost: host=10.0.0.5 db=prod');

    await expect(login(wallet, message)).rejects.toThrow(/^Authentication failed$/);
  });

  it('maps user-upsert failures to the same generic error', async () => {
    const message = await challengeFor(wallet);
    mocks.upsertError = new Error('relation "users" does not exist');

    await expect(login(wallet, message)).rejects.toThrow(/^Authentication failed$/);
  });
});

describe('session revocation', () => {
  it('rejects a token captured before logout, and accepts one from a new login', async () => {
    const { token: captured } = await login(wallet, await challengeFor(wallet));
    await expect(authService.getUserByToken(captured)).resolves.toMatchObject({ id: 42 });

    await authService.revokeSessions(42);

    await expect(authService.getUserByToken(captured)).resolves.toBeNull();
    const { token: renewed } = await login(wallet, await challengeFor(wallet));
    await expect(authService.getUserByToken(renewed)).resolves.toMatchObject({ id: 42 });
  });

  it('keeps sessions opened before this feature valid until the first logout', async () => {
    const legacy = jwt.sign({ userId: 42, walletAddress: '0xabc' }, JWT_SECRET);
    await expect(authService.getUserByToken(legacy)).resolves.toMatchObject({ id: 42 });

    await authService.revokeSessions(42);

    await expect(authService.getUserByToken(legacy)).resolves.toBeNull();
  });
});

describe('JWT issuance and validation', () => {
  it('round-trips generateToken → verifyToken', () => {
    const token = authService.generateToken({ userId: 7, walletAddress: '0xabc' });
    expect(authService.verifyToken(token)).toMatchObject({
      userId: 7,
      walletAddress: '0xabc',
    });
  });

  it('returns null for a tampered token', () => {
    const token = authService.generateToken({ userId: 7, walletAddress: '0xabc' });
    const [header, , signature] = token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ userId: 1, walletAddress: '0xattacker' }),
    ).toString('base64url');

    expect(authService.verifyToken(`${header}.${forgedPayload}.${signature}`)).toBeNull();
  });

  it('returns null for a token signed with a different secret', () => {
    const forged = jwt.sign({ userId: 7, walletAddress: '0xabc' }, 'another-secret-entirely');
    expect(authService.verifyToken(forged)).toBeNull();
  });

  it('returns null for a token signed with another algorithm', () => {
    const other = jwt.sign({ userId: 7, walletAddress: '0xabc' }, JWT_SECRET, {
      algorithm: 'HS512',
    });
    expect(authService.verifyToken(other)).toBeNull();
  });

  it('returns null for an expired token', () => {
    const expired = jwt.sign({ userId: 7, walletAddress: '0xabc' }, JWT_SECRET, {
      expiresIn: '-1s',
    });
    expect(authService.verifyToken(expired)).toBeNull();
  });
});
