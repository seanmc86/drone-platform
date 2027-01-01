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

  it('counts code points, not UTF-16 units, at both bounds', () => {
    const parse = (password: string) =>
      RegisterRequestSchema.safeParse({ ...valid, password }).success;
    expect(parse('😀'.repeat(15))).toBe(true); // 15 code points, 30 units
    expect(parse('😀'.repeat(14))).toBe(false); // 14 code points, 28 units
    expect(parse('😀'.repeat(128))).toBe(true); // 128 code points, 256 units
    expect(parse('😀'.repeat(129))).toBe(false);
    expect(parse('x'.repeat(128))).toBe(true);
  });

  it('rejects a NUL character in the display name', () => {
    expect(RegisterRequestSchema.safeParse({ ...valid, displayName: 'a\0b' }).success).toBe(false);
  });

  it('rejects invalid emails', () => {
    expect(RegisterRequestSchema.safeParse({ ...valid, email: 'not-an-email' }).success).toBe(
      false,
    );
  });
});

describe('LoginRequestSchema', () => {
  const parse = (password: string) =>
    LoginRequestSchema.safeParse({ email: 'a@b.co', password }).success;

  it('caps password length in code points and requires at least one', () => {
    expect(parse('')).toBe(false);
    expect(parse('😀')).toBe(true);
    expect(parse('😀'.repeat(128))).toBe(true);
    expect(parse('😀'.repeat(129))).toBe(false);
  });

  it("doesn't re-apply the password policy at login", () => {
    expect(LoginRequestSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(true);
  });
});
