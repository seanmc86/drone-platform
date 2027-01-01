import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type UserRole } from '../db/schema/index.js';
import { AccessTokenService } from './access-token.service.js';
import { type AuthenticatedRequest, IS_PUBLIC_KEY, ROLES_KEY } from './decorators.js';

interface RequestWithHeaders extends AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Registered globally (APP_GUARD), so every route requires a valid access token unless marked @Public().
 * Forgetting to protect a new endpoint therefore fails safe. Verification is stateless (ADR-003).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<RequestWithHeaders>();
    const token = bearerToken(request.headers.authorization);
    if (!token) throw new UnauthorizedException('Missing bearer token');

    try {
      const claims = await this.tokens.verify(token);
      request.principal = { userId: claims.sub, sessionId: claims.sid, role: claims.role };
    } catch {
      // One message for every failure: don't tell an attacker which check failed.
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets);
    if (roles && !roles.includes(request.principal.role)) {
      throw new ForbiddenException('Insufficient role');
    }
    return true;
  }
}

export function bearerToken(header: string | string[] | undefined): string | undefined {
  if (typeof header !== 'string') return undefined;
  // RFC 9110: the scheme is case-insensitive and is separated from the credentials by one or more spaces.
  const match = /^Bearer +([A-Za-z0-9\-_.]+)$/i.exec(header);
  return match?.[1];
}
