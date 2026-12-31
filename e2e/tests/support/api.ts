import { createSiweMessage } from 'viem/siwe';
import { createWallet } from './wallet';

const API_URL = 'http://localhost:3000/trpc';
const APP_ORIGIN = 'http://localhost:8080';

export interface ApiResponse<T> {
  status: number;
  data: T;
  error?: { message: string; data: { code: string; dailyLimitResetsAt?: string } };
}

/** Calls the API without a browser, for what a person cannot do by clicking. */
export async function callApi<T>(
  procedure: string,
  input: unknown,
  token?: string,
): Promise<ApiResponse<T>> {
  const response = await fetch(`${API_URL}/${procedure}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ json: input }),
  });
  const body = await response.json();
  return { status: response.status, data: body.result?.data.json, error: body.error?.json };
}

/** Signs a new user in and returns the session token. */
export async function signIn(): Promise<string> {
  const wallet = createWallet();
  const challenge = await callApi<{ nonce: string }>('auth.getNonce', {
    walletAddress: wallet.address,
  });
  const message = createSiweMessage({
    domain: new URL(APP_ORIGIN).host,
    address: wallet.address,
    statement: 'Sign in to AI-DLH. This does not send a transaction and costs no gas.',
    uri: APP_ORIGIN,
    version: '1',
    chainId: 11155111,
    nonce: challenge.data.nonce,
    issuedAt: new Date(),
  });
  const login = await callApi<{ token: string }>('auth.login', {
    walletAddress: wallet.address,
    message,
    signature: await wallet.signMessage({ message }),
  });
  return login.data.token;
}

export function generateModule(token: string): Promise<ApiResponse<{ id: number }>> {
  return callApi('ai.generateModule', { topic: 'Idempotency', level: 'beginner' }, token);
}

export async function getOnChainRecords(token: string): Promise<number> {
  const response = await fetch(`${API_URL}/progress.getStatistics`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return (await response.json()).result.data.json.onChainRecords;
}
