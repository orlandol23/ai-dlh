import { describe, expect, it } from 'vitest';
import { parseCertificateId } from './certificate';

const TOKEN = '3f1b0c9e-4a2d-4c8b-9e7a-1d2c3b4a5f60';
const HASH = `0x${'ab'.repeat(32)}`;

describe('parseCertificateId', () => {
  it('reads the opaque code of a new link', () => {
    expect(parseCertificateId(TOKEN)).toEqual({ token: TOKEN });
  });

  it('still reads the transaction hash of a link shared before', () => {
    expect(parseCertificateId(HASH)).toEqual({ hash: HASH });
  });

  it('rejects anything else, so the page never asks the server about it', () => {
    for (const id of [undefined, '', 'undefined', '0x1234', `${TOKEN}0`, `${HASH}/x`]) {
      expect(parseCertificateId(id)).toBeNull();
    }
  });
});
