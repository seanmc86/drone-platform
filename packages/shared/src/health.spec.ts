import { describe, expect, it } from 'vitest';
import { HealthResponseSchema } from './health.js';

describe('HealthResponseSchema', () => {
  it('accepts a valid payload', () => {
    expect(
      HealthResponseSchema.safeParse({ status: 'ok', uptimeSeconds: 1.5, version: '0.0.0' })
        .success,
    ).toBe(true);
  });

  it('rejects an unknown status and negative uptime', () => {
    expect(
      HealthResponseSchema.safeParse({ status: 'up', uptimeSeconds: -1, version: '0.0.0' }).success,
    ).toBe(false);
  });
});
