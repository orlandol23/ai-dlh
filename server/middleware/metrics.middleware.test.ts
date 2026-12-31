import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { queueOutcomes } from '../utils/metrics.js';
import { metricsEndpoint } from './metrics.middleware.js';

const TOKEN = 'a-token-for-the-scraper';
let close = () => {};

async function get(token: string | undefined, authorization?: string): Promise<Response> {
  const app = express().get('/metrics', metricsEndpoint(token));
  const server = app.listen(0);
  close = () => server.close();
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/metrics`, {
    headers: authorization ? { authorization } : {},
  });
}

describe('GET /metrics', () => {
  afterEach(() => close());

  it('does not exist when no token is configured', async () => {
    expect((await get(undefined, 'Bearer undefined')).status).toBe(404);
  });

  it('refuses a missing or wrong token', async () => {
    expect((await get(TOKEN)).status).toBe(401);
    close();
    expect((await get(TOKEN, 'Bearer something-else')).status).toBe(401);
  });

  it('serves the counters to whoever holds the token', async () => {
    queueOutcomes.inc({ outcome: 'confirmed' }, 2);

    const response = await get(TOKEN, `Bearer ${TOKEN}`);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('aidlh_queue_outcomes_total{outcome="confirmed"} 2');
  });
});
