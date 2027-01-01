import { describe, expect, it } from 'vitest';
import { AuthResponseSchema, RegisterRequestSchema } from './auth.js';
import { CreateDroneRequestSchema } from './drones.js';
import { boundedText, codePointLength } from './text.js';

describe('codePointLength', () => {
  it('counts an emoji as one', () => {
    expect(codePointLength('😀')).toBe(1);
    expect('😀'.length).toBe(2);
  });
});

describe('boundedText', () => {
  const password = boundedText(15, 128);

  it('reports exactly one issue for a too-short ASCII value, worded with the real limit', () => {
    const result = password.safeParse('x'.repeat(14));
    expect(result.error?.issues.map((i) => i.message)).toEqual(['Must be at least 15 characters']);
  });

  it('reports exactly one issue for a value far over the loose bound, worded with the real limit', () => {
    const result = password.safeParse('x'.repeat(300));
    expect(result.error?.issues.map((i) => i.message)).toEqual(['Must be at most 128 characters']);
  });

  it('reports one issue between the real and loose upper bounds', () => {
    const result = password.safeParse('x'.repeat(200));
    expect(result.error?.issues.map((i) => i.message)).toEqual(['Must be at most 128 characters']);
  });

  it('reports one issue for too few emoji', () => {
    const result = password.safeParse('😀'.repeat(8)); // 16 UTF-16 units passes the loose bound
    expect(result.error?.issues.map((i) => i.message)).toEqual(['Must be at least 15 characters']);
  });
});

describe('names are limited in code points, as the OpenAPI maxLength states', () => {
  const drone = { name: 'x', model: 'x', mavlinkSystemId: 1 };

  it.each(['name', 'model'] as const)('drone %s: 100 emoji accepted, 101 rejected', (field) => {
    const parse = (value: string) =>
      CreateDroneRequestSchema.safeParse({ ...drone, [field]: value }).success;
    expect(parse('😀'.repeat(100))).toBe(true);
    expect(parse('😀'.repeat(101))).toBe(false);
  });

  it('display name: 51 emoji accepted, 101 rejected', () => {
    const parse = (displayName: string) =>
      RegisterRequestSchema.safeParse({
        email: 'a@b.co',
        password: 'x'.repeat(15),
        displayName,
      }).success;
    expect(parse('😀'.repeat(51))).toBe(true);
    expect(parse('😀'.repeat(100))).toBe(true);
    expect(parse('😀'.repeat(101))).toBe(false);
  });
});

describe('AuthResponseSchema', () => {
  const response = (refreshToken: string) => ({
    user: {
      id: '7b0f7c1e-3f55-4c3c-9d0e-0b5d5d5d5d5d',
      email: 'a@b.co',
      displayName: 'A',
      role: 'user',
      createdAt: '2027-01-01T00:00:00.000Z',
    },
    tokens: {
      tokenType: 'Bearer',
      accessToken: 'a.b.c',
      accessTokenExpiresAt: '2027-01-01T00:15:00.000Z',
      refreshToken,
      refreshTokenExpiresAt: '2027-01-08T00:00:00.000Z',
    },
  });

  it('only accepts refresh tokens the refresh endpoint would accept', () => {
    expect(AuthResponseSchema.safeParse(response('t'.repeat(43))).success).toBe(true);
    expect(AuthResponseSchema.safeParse(response('')).success).toBe(false);
    expect(AuthResponseSchema.safeParse(response('t'.repeat(201))).success).toBe(false);
  });
});
