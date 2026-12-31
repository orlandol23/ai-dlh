import { describe, expect, it, vi } from 'vitest';
import { UserRejectedRequestError, type EIP1193Provider } from 'viem';
import {
  buildLoginMessage,
  connectAndSign,
  findRpcErrorCode,
  isRequestPending,
  isUserRejection,
} from './wallet';

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as const;
const SIGNATURE = `0x${'ab'.repeat(65)}` as const;
const ORIGIN = 'https://ai-dlh.example';
const NONCE = '0123456789abcdef0123456789abcdef';
const ISSUED_AT = new Date('2026-06-11T12:00:00.000Z');

const signIn = (provider: EIP1193Provider, getNonce = async () => NONCE) =>
  connectAndSign(provider, { origin: ORIGIN, getNonce, now: () => ISSUED_AT });

/**
 * Minimal EIP-1193 provider: viem only needs `request`, so a recorded call
 * log is enough to assert the whole flow without a browser or a wallet.
 */
function fakeProvider(
  handlers: Partial<Record<string, (params?: unknown) => unknown>> = {},
): { provider: EIP1193Provider; calls: string[] } {
  const calls: string[] = [];
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown }) => {
      calls.push(method);
      const handler = handlers[method];
      if (handler) return handler(params);
      if (method === 'eth_requestAccounts') return [ADDRESS];
      if (method === 'personal_sign') return SIGNATURE;
      throw new Error(`unexpected method: ${method}`);
    },
  } as unknown as EIP1193Provider;
  return { provider, calls };
}

describe('buildLoginMessage', () => {
  it('emits the exact EIP-4361 message the server accepts', () => {
    expect(
      buildLoginMessage({ address: ADDRESS, origin: ORIGIN, issuedAt: ISSUED_AT, nonce: NONCE }),
    ).toBe(
      'ai-dlh.example wants you to sign in with your Ethereum account:\n' +
        `${ADDRESS}\n` +
        '\n' +
        'Sign in to AI-DLH. This does not send a transaction and costs no gas.\n' +
        '\n' +
        'URI: https://ai-dlh.example\n' +
        'Version: 1\n' +
        'Chain ID: 11155111\n' +
        `Nonce: ${NONCE}\n` +
        'Issued At: 2026-06-11T12:00:00.000Z',
    );
  });

  it('keeps the port in the domain, as the browser and the wallet see it', () => {
    const message = buildLoginMessage({
      address: ADDRESS,
      origin: 'http://localhost:5173',
      issuedAt: ISSUED_AT,
      nonce: NONCE,
    });

    expect(message.startsWith('localhost:5173 wants you to sign in')).toBe(true);
  });
});

describe('connectAndSign', () => {
  it('requests accounts, then signs, and returns all three fields', async () => {
    const { provider, calls } = fakeProvider();

    const result = await signIn(provider);

    expect(calls).toEqual(['eth_requestAccounts', 'personal_sign']);
    expect(result.address).toBe(ADDRESS);
    expect(result.signature).toBe(SIGNATURE);
    expect(result.message).toContain(ADDRESS);
    expect(result.message).toContain(`Nonce: ${NONCE}`);
  });

  it('asks the server for the nonce of the connected address, before signing', async () => {
    const { provider, calls } = fakeProvider();
    const getNonce = vi.fn(async () => {
      expect(calls).toEqual(['eth_requestAccounts']);
      return NONCE;
    });

    await signIn(provider, getNonce);

    expect(getNonce).toHaveBeenCalledWith(ADDRESS);
  });

  it('does not open the signature prompt when the server gives no nonce', async () => {
    const { provider, calls } = fakeProvider();

    await expect(
      signIn(provider, () => Promise.reject(new Error('server down'))),
    ).rejects.toThrow('server down');
    expect(calls).not.toContain('personal_sign');
  });

  it('signs the very message it returns, so the backend can verify it', async () => {
    const signed: string[] = [];
    const { provider } = fakeProvider({
      personal_sign: (params) => {
        // personal_sign params are [dataHex, address]; viem hex-encodes the message.
        const [dataHex] = params as [string, string];
        const bytes = dataHex.slice(2).match(/.{2}/g) ?? [];
        signed.push(bytes.map((b) => String.fromCharCode(parseInt(b, 16))).join(''));
        return SIGNATURE;
      },
    });

    const result = await signIn(provider);

    expect(signed).toHaveLength(1);
    expect(signed[0]).toBe(result.message);
  });

  it('throws a clear error when the wallet returns no accounts', async () => {
    const { provider } = fakeProvider({ eth_requestAccounts: () => [] });

    await expect(signIn(provider)).rejects.toThrow(/no accounts/i);
  });

  it('does not sign when account access is rejected', async () => {
    const { provider, calls } = fakeProvider({
      eth_requestAccounts: () => {
        throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
      },
    });

    await expect(signIn(provider)).rejects.toThrow();
    expect(calls).not.toContain('personal_sign');
  });
});

describe('findRpcErrorCode', () => {
  it('reads a code off the thrown object', () => {
    expect(findRpcErrorCode({ code: 4001 })).toBe(4001);
  });

  it('finds a code nested in the cause chain, which is where viem puts it', () => {
    expect(findRpcErrorCode({ cause: { cause: { code: -32002 } } })).toBe(-32002);
  });

  it('ignores string codes, the ethers v6 shape that broke the old check', () => {
    expect(findRpcErrorCode({ code: 'ACTION_REJECTED' })).toBeUndefined();
  });

  it('returns undefined instead of looping on a self-referential cause', () => {
    const error: { cause?: unknown } = {};
    error.cause = error;
    expect(findRpcErrorCode(error)).toBeUndefined();
  });

  it('handles null and primitives without throwing', () => {
    expect(findRpcErrorCode(null)).toBeUndefined();
    expect(findRpcErrorCode('boom')).toBeUndefined();
    expect(findRpcErrorCode(undefined)).toBeUndefined();
  });
});

describe('isUserRejection', () => {
  it('recognizes viem’s typed rejection', () => {
    expect(isUserRejection(new UserRejectedRequestError(new Error('denied')))).toBe(true);
  });

  it('recognizes a raw 4001 from an injected provider', () => {
    expect(isUserRejection({ code: 4001 })).toBe(true);
  });

  it('recognizes 4001 nested in the cause chain', () => {
    expect(isUserRejection({ cause: { code: 4001 } })).toBe(true);
  });

  it('does not fire on unrelated failures', () => {
    expect(isUserRejection(new Error('network down'))).toBe(false);
    expect(isUserRejection({ code: -32002 })).toBe(false);
  });
});

describe('isRequestPending', () => {
  it('recognizes a raw -32002', () => {
    expect(isRequestPending({ code: -32002 })).toBe(true);
  });

  it('recognizes -32002 nested in the cause chain', () => {
    expect(isRequestPending({ cause: { code: -32002 } })).toBe(true);
  });

  it('does not fire on a rejection', () => {
    expect(isRequestPending({ code: 4001 })).toBe(false);
  });
});
