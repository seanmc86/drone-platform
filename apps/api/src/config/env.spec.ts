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
      TRUST_PROXY: false,
      CORS_ORIGINS: [],
    });
  });

  it('coerces numbers, booleans and lists from strings', () => {
    const env = validateEnv({
      ...valid,
      PORT: '8080',
      TRUST_PROXY: 'true',
      CORS_ORIGINS: 'http://a.test, http://b.test',
    });
    expect(env).toMatchObject({
      PORT: 8080,
      TRUST_PROXY: true,
      CORS_ORIGINS: ['http://a.test', 'http://b.test'],
    });
  });

  it.each([
    'https://app.example.com/',
    'app.example.com',
    'https://app.example.com/path',
    'ftp://a.test',
  ])('rejects CORS origin %s, which would never match a browser Origin header', (origin) => {
    expect(() => validateEnv({ ...valid, CORS_ORIGINS: `http://ok.test,${origin}` })).toThrow(
      /CORS_ORIGINS/,
    );
  });

  it('accepts origins with ports and https', () => {
    expect(
      validateEnv({ ...valid, CORS_ORIGINS: 'https://app.example.com,http://localhost:3001' })
        .CORS_ORIGINS,
    ).toEqual(['https://app.example.com', 'http://localhost:3001']);
  });

  it('reports every invalid variable at once', () => {
    expect(() => validateEnv({ PORT: 'abc' })).toThrow(/PORT[\s\S]*DATABASE_URL/);
  });

  it('rejects non-postgres URLs', () => {
    expect(() => validateEnv({ DATABASE_URL: 'http://example.com' })).toThrow(/DATABASE_URL/);
  });
});
