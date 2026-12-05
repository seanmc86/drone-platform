import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

const valid = { DATABASE_URL: 'postgres://drone:drone@localhost:5432/drone' };

describe('validateEnv', () => {
  it('applies defaults', () => {
    expect(validateEnv(valid)).toMatchObject({ NODE_ENV: 'development', PORT: 3000 });
  });

  it('coerces PORT from string', () => {
    expect(validateEnv({ ...valid, PORT: '8080' }).PORT).toBe(8080);
  });

  it('reports every invalid variable at once', () => {
    expect(() => validateEnv({ PORT: 'abc' })).toThrow(/PORT[\s\S]*DATABASE_URL/);
  });

  it('rejects non-postgres URLs', () => {
    expect(() => validateEnv({ DATABASE_URL: 'http://example.com' })).toThrow(/DATABASE_URL/);
  });
});
