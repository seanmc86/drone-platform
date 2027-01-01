import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import { type UserRole } from '../db/schema/index.js';

export const IS_PUBLIC_KEY = 'auth:isPublic';
export const ROLES_KEY = 'auth:roles';

/** The authenticated caller, attached to the request by AuthGuard. */
export interface Principal {
  userId: string;
  sessionId: string;
  role: UserRole;
}

export interface AuthenticatedRequest {
  principal?: Principal;
}

/** Opts a route (or controller) out of the global AuthGuard. Everything else requires a valid access token. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Restricts a route to callers with one of these roles (checked by AuthGuard after authentication). */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/** Injects the authenticated caller into a handler parameter. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Principal => {
    const principal = ctx.switchToHttp().getRequest<AuthenticatedRequest>().principal;
    if (!principal) throw new Error('CurrentUser used on a route without AuthGuard');
    return principal;
  },
);
