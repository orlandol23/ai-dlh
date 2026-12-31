/**
 * Wallet connection and login-message signing, on top of viem.
 *
 * Kept free of React so the whole flow is unit-testable against a fake
 * EIP-1193 provider: `useAuth` only wires this to state and toasts.
 *
 * viem instead of ethers here for two concrete reasons:
 *   1. Tree-shaking. We use exactly two provider calls, and viem ships them
 *      without the rest of a full-node client library.
 *   2. Error fidelity. ethers v6 rewrites the EIP-1193 rejection into its own
 *      `ACTION_REJECTED` string code, which silently broke the numeric
 *      `code === 4001` check this app used to do. viem preserves the provider
 *      error and exposes a typed `UserRejectedRequestError`.
 */
import {
  ResourceUnavailableRpcError,
  UserRejectedRequestError,
  createWalletClient,
  custom,
  type Address,
  type EIP1193Provider,
  type Hex,
} from 'viem';
import { createSiweMessage } from 'viem/siwe';

export interface WalletLogin {
  /** Checksummed address returned by the wallet. */
  address: Address;
  /** Exact message that was signed, sent verbatim to the backend. */
  message: string;
  signature: Hex;
}

/** Sepolia: the network this app records on. Login itself sends no transaction. */
const CHAIN_ID = 11155111;

const STATEMENT = 'Sign in to AI-DLH. This does not send a transaction and costs no gas.';

/**
 * Builds the Sign-In with Ethereum (EIP-4361) message.
 *
 * The standard format is what lets the wallet help: it recognises the message,
 * compares the domain with the site that is asking, and warns when they differ.
 * The server accepts exactly this text (`server/services/auth.service.ts`), so
 * a change here has to be made there too; both sides assert it in tests.
 */
export function buildLoginMessage(params: {
  address: Address;
  origin: string;
  issuedAt: Date;
  nonce: string;
}): string {
  return createSiweMessage({
    domain: new URL(params.origin).host,
    address: params.address,
    statement: STATEMENT,
    uri: params.origin,
    version: '1',
    chainId: CHAIN_ID,
    nonce: params.nonce,
    issuedAt: params.issuedAt,
  });
}

/**
 * Walks the `cause` chain looking for a numeric JSON-RPC code.
 *
 * viem wraps provider errors, so the original `{ code: 4001 }` is usually one
 * or two levels down rather than on the thrown object. Checking only the top
 * level is precisely the bug this replaces.
 */
export function findRpcErrorCode(error: unknown, depth = 0): number | undefined {
  if (depth > 5 || !error || typeof error !== 'object') return undefined;

  if ('code' in error) {
    const code = (error as { code: unknown }).code;
    if (typeof code === 'number') return code;
  }

  return findRpcErrorCode((error as { cause?: unknown }).cause, depth + 1);
}

/** User dismissed the wallet prompt (EIP-1193 code 4001). */
export function isUserRejection(error: unknown): boolean {
  return error instanceof UserRejectedRequestError || findRpcErrorCode(error) === 4001;
}

/** A previous request is still open in the wallet UI (code -32002). */
export function isRequestPending(error: unknown): boolean {
  return error instanceof ResourceUnavailableRpcError || findRpcErrorCode(error) === -32002;
}

/**
 * Requests account access and signs the login message.
 *
 * `getNonce` asks the server for a single-use challenge. It runs after the
 * wallet has shared its address, because the challenge is issued per wallet.
 *
 * Throws if the wallet returns no accounts, which is what a locked wallet or
 * a dismissed permission dialog looks like on some providers.
 */
export async function connectAndSign(
  provider: EIP1193Provider,
  options: {
    origin: string;
    getNonce: (address: Address) => Promise<string>;
    now?: () => Date;
  },
): Promise<WalletLogin> {
  const client = createWalletClient({ transport: custom(provider) });

  const [address] = await client.requestAddresses();
  if (!address) throw new Error('Wallet returned no accounts');

  const nonce = await options.getNonce(address);
  const message = buildLoginMessage({
    address,
    origin: options.origin,
    issuedAt: options.now?.() ?? new Date(),
    nonce,
  });

  const signature = await client.signMessage({ account: address, message });

  return { address, message, signature };
}
