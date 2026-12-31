import { expect, it, vi } from 'vitest';

vi.mock('./env.js', () => ({ config: { NODE_ENV: 'production' } }));

import { logger } from './logger.js';

it('writes one JSON object per line in production, to the console only', () => {
  const [consoleTransport, ...others] = logger.transports;
  const lines: string[] = [];
  consoleTransport.log = (info: Record<symbol, string>, next: () => void) => {
    lines.push(info[Symbol.for('message')]);
    next();
  };

  logger.error('Payment failed', { error: new Error('no gas'), token: 'a-credential' });

  expect(others).toHaveLength(0);
  const line = JSON.parse(lines[0]);
  expect(line).toMatchObject({ level: 'error', message: 'Payment failed' });
  expect(line.details).toContain('no gas');
  expect(line.details).not.toContain('a-credential');
});
