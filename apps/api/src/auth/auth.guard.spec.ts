import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { type AccessTokenService } from './access-token.service.js';
import { AuthGuard, bearerToken } from './auth.guard.js';
import { IS_PUBLIC_KEY, type Principal, ROLES_KEY } from './decorators.js';

/* eslint-disable @typescript-eslint/no-extraneous-class -- empty classes stand in for controllers as metadata targets */
class PublicController {}
class AdminController {}
class PlainController {}
/* eslint-enable @typescript-eslint/no-extraneous-class */
Reflect.defineMetadata(IS_PUBLIC_KEY, true, PublicController);
Reflect.defineMetadata(ROLES_KEY, ['admin'], AdminController);

function context(cls: object, authorization?: string) {
  const request: { headers: Record<string, string>; principal?: Principal } = {
    headers: authorization ? { authorization } : {},
  };
  const ctx = {
    getHandler: () => () => undefined,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { ctx, request };
}

const tokens = {
  verify: (token: string) =>
    token === 'user-token'
      ? Promise.resolve({ sub: 'u1', sid: 's1', role: 'user' })
      : Promise.reject(new Error('bad token')),
} as unknown as AccessTokenService;

const guard = new AuthGuard(new Reflector(), tokens);

describe('AuthGuard', () => {
  it('lets @Public() routes through without a token', async () => {
    expect(await guard.canActivate(context(PublicController).ctx)).toBe(true);
  });

  it('requires a token everywhere else (secure by default)', async () => {
    await expect(guard.canActivate(context(PlainController).ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('attaches the principal for a valid token', async () => {
    const { ctx, request } = context(PlainController, 'Bearer user-token');
    expect(await guard.canActivate(ctx)).toBe(true);
    expect(request.principal).toEqual({ userId: 'u1', sessionId: 's1', role: 'user' });
  });

  it('gives the same 401 for any invalid token', async () => {
    await expect(
      guard.canActivate(context(PlainController, 'Bearer other-token').ctx),
    ).rejects.toThrow('Invalid or expired access token');
  });

  it('returns 403 when the role is not allowed', async () => {
    await expect(
      guard.canActivate(context(AdminController, 'Bearer user-token').ctx),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('bearerToken', () => {
  it.each([
    ['Bearer abc.def-ghi_jkl', 'abc.def-ghi_jkl'],
    ['bearer abc', 'abc'],
    ['BEARER   abc', 'abc'],
    ['Bearer', undefined],
    ['Bearer a b', undefined],
    ['Basic abc', undefined],
  ])('%s -> %s', (header, expected) => {
    expect(bearerToken(header)).toBe(expected);
  });

  it('ignores missing and repeated headers', () => {
    expect(bearerToken(undefined)).toBeUndefined();
    expect(bearerToken(['Bearer a', 'Bearer b'])).toBeUndefined();
  });
});
