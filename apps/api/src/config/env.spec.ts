import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

const pem = (type: 'ed25519' | 'x25519') =>
  generateKeyPairSync(type as 'ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });

const valid = {
  DATABASE_URL: 'postgres://drone:drone@localhost:5432/drone',
  JWT_PRIVATE_KEY: pem('ed25519'),
};

describe('validateEnv', () => {
  it('applies defaults', () => {
    expect(validateEnv(valid)).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      ACCESS_TOKEN_TTL_SECONDS: 900,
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
    expect(() => validateEnv({ PORT: 'abc' })).toThrow(
      /PORT[\s\S]*DATABASE_URL[\s\S]*JWT_PRIVATE_KEY/,
    );
  });

  it('rejects non-postgres URLs', () => {
    expect(() => validateEnv({ ...valid, DATABASE_URL: 'http://example.com' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('accepts a PEM with escaped newlines, as env files often store it', () => {
    const escaped = valid.JWT_PRIVATE_KEY.replace(/\n/g, '\\n');
    expect(validateEnv({ ...valid, JWT_PRIVATE_KEY: escaped }).JWT_PRIVATE_KEY).toContain('\n');
  });

  it('rejects signing keys that are not Ed25519', () => {
    expect(() => validateEnv({ ...valid, JWT_PRIVATE_KEY: pem('x25519') })).toThrow(
      /JWT_PRIVATE_KEY: must be an Ed25519 private key/,
    );
    expect(() => validateEnv({ ...valid, JWT_PRIVATE_KEY: 'not a key' })).toThrow(
      /JWT_PRIVATE_KEY/,
    );
  });
});
