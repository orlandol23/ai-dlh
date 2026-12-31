import { describe, expect, it } from 'vitest';
import { shuffledIndices } from './shuffle';

describe('shuffledIndices', () => {
  it('returns every index exactly once', () => {
    expect(shuffledIndices(4).sort()).toEqual([0, 1, 2, 3]);
  });

  it('gives every order the same chance', () => {
    const picks = [0.99, 0.0, 0.5];
    expect(shuffledIndices(4, () => picks.shift() ?? 0)).toEqual([2, 1, 0, 3]);
  });
});
