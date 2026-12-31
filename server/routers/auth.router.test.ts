import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  issueNonce: vi.fn(),
  authenticateWithSignature: vi.fn(),
  revokeSessions: vi.fn(),
}));

// env.ts validates process.env and exits on failure — stub it out so the
// test runs without a real environment.
vi.mock('../utils/env.js', () => ({
  config: { NODE_ENV: 'test', RATE_LIMIT_LOGIN_MAX: 2, RATE_LIMIT_LOGIN_WINDOW_MS: 900_000 },
  allowedOrigins: [],
  allowedOriginSuffixes: [],
  isProduction: () => false,
  isDevelopment: () => false,
  isTest: () => true,
}));

vi.mock('../services/auth.service.js', () => ({ authService: mocks }));

import { authRouter } from './auth.router.js';

const WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const signedLogin = {
  walletAddress: WALLET,
  message: 'a signed message',
  signature: `0x${'ab'.repeat(65)}`,
};

const caller = (ip: string, user: { id: number } | null = null) =>
  authRouter.createCaller({ user, req: { ip, headers: {} }, res: {} } as never);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.issueNonce.mockResolvedValue('0123456789abcdef');
  mocks.authenticateWithSignature.mockResolvedValue({ token: 'jwt', user: { id: 1 } });
});

describe('login limits', () => {
  it('stops issuing nonces to an IP past its limit, and only to that IP', async () => {
    const abuser = caller('203.0.113.1');
    await abuser.getNonce({ walletAddress: WALLET });
    await abuser.getNonce({ walletAddress: WALLET });

    await expect(abuser.getNonce({ walletAddress: WALLET })).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
    });
    expect(mocks.issueNonce).toHaveBeenCalledTimes(2); // no write past the limit
    await expect(
      caller('203.0.113.2').getNonce({ walletAddress: WALLET }),
    ).resolves.toEqual({ nonce: '0123456789abcdef' });
  });

  it('limits login attempts separately from nonces', async () => {
    const visitor = caller('203.0.113.3');
    await visitor.getNonce({ walletAddress: WALLET });
    await visitor.getNonce({ walletAddress: WALLET });
    await visitor.login(signedLogin);
    await visitor.login(signedLogin);

    await expect(visitor.login(signedLogin)).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
    });
    expect(mocks.authenticateWithSignature).toHaveBeenCalledTimes(2);
  });
});

describe('auth.logout', () => {
  it('revokes the sessions of the caller', async () => {
    await caller('203.0.113.4', { id: 42 }).logout();

    expect(mocks.revokeSessions).toHaveBeenCalledWith(42);
  });
});
