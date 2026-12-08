import { describe, expect, it } from 'vitest';
import { lockDurationMs, MAX_LOCK_MS } from './login-backoff.js';

describe('lockDurationMs', () => {
  it('allows four failures, then locks for 1, 2, 4, 8 minutes, capped at 15', () => {
    const minutes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 20].map((n) => lockDurationMs(n) / 60_000);
    expect(minutes).toEqual([0, 0, 0, 0, 1, 2, 4, 8, 15, 15]);
    expect(lockDurationMs(1000)).toBe(MAX_LOCK_MS);
  });
});
