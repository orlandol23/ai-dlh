import type { Page } from '@playwright/test';
import type { Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

/** A new user on every call: the key is random and never leaves the test. */
export function createWallet(): PrivateKeyAccount {
  return privateKeyToAccount(generatePrivateKey());
}

/**
 * Puts a wallet in the page the way MetaMask does (EIP-1193). It approves every
 * request, but the signatures are real: the server verifies them.
 */
export async function installWallet(page: Page, wallet: PrivateKeyAccount): Promise<void> {
  await page.exposeFunction('approveInWallet', async (method: string, params: unknown[]) => {
    switch (method) {
      case 'eth_requestAccounts':
        return [wallet.address];
      case 'personal_sign':
        return wallet.signMessage({ message: { raw: params[0] as Hex } });
      default:
        throw new Error(`The test wallet does not support ${method}`);
    }
  });

  await page.addInitScript(() => {
    const approve = (window as unknown as {
      approveInWallet: (method: string, params: unknown[]) => Promise<unknown>;
    }).approveInWallet;

    Object.assign(window, {
      ethereum: {
        request: ({ method, params }: { method: string; params?: unknown[] }) =>
          approve(method, params ?? []),
        on: () => undefined,
        removeListener: () => undefined,
      },
    });
  });
}
