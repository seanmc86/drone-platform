import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

const valid = { DATABASE_URL: 'postgres://drone:drone@localhost:5432/drone' };

describe('validateEnv', () => {
  it('applies defaults', () => {
    expect(validateEnv(valid)).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      DB_POOL_MAX: 10,
      TELEMETRY_RETENTION_DAYS: 30,
      TELEMETRY_MAINTENANCE_LOCK_TIMEOUT_MS: 5000,
      TELEMETRY_PARTITION_MAINTENANCE: true,
    });
  });

  it('coerces numbers and booleans from strings', () => {
    const env = validateEnv({ ...valid, PORT: '8080', TELEMETRY_PARTITION_MAINTENANCE: 'false' });
    expect(env).toMatchObject({ PORT: 8080, TELEMETRY_PARTITION_MAINTENANCE: false });
  });

  it('reports every invalid variable at once', () => {
    expect(() => validateEnv({ PORT: 'abc' })).toThrow(/PORT[\s\S]*DATABASE_URL/);
  });

  it('rejects non-postgres URLs', () => {
    expect(() => validateEnv({ DATABASE_URL: 'http://example.com' })).toThrow(/DATABASE_URL/);
  });
});
