import { describe, expect, it } from 'vitest';
import { LoginRequestSchema, RegisterRequestSchema } from './auth.js';

describe('RegisterRequestSchema', () => {
  const valid = { email: 'Pilot@Example.COM ', password: 'x'.repeat(15), displayName: ' Ada ' };

  it('normalises email and trims display name', () => {
    expect(RegisterRequestSchema.parse(valid)).toEqual({
      email: 'pilot@example.com',
      password: 'x'.repeat(15),
      displayName: 'Ada',
    });
  });

  it('enforces 15–128 character passwords', () => {
    expect(RegisterRequestSchema.safeParse({ ...valid, password: 'x'.repeat(14) }).success).toBe(
      false,
    );
    expect(RegisterRequestSchema.safeParse({ ...valid, password: 'x'.repeat(129) }).success).toBe(
      false,
    );
  });

  it('rejects invalid emails', () => {
    expect(RegisterRequestSchema.safeParse({ ...valid, email: 'not-an-email' }).success).toBe(
      false,
    );
  });
});

describe('LoginRequestSchema', () => {
  it("doesn't re-apply the password policy at login", () => {
    expect(LoginRequestSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(true);
  });
});
