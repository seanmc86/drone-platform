import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

/** Where a request came from, for the audit log and session records. */
export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

interface RequestLike {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

export const Client = createParamDecorator((_data: unknown, ctx: ExecutionContext): ClientInfo => {
  const req = ctx.switchToHttp().getRequest<RequestLike>();
  const ua = req.headers['user-agent'];
  return {
    // req.ip honours "trust proxy" (TRUST_PROXY), so behind the ALB it's the real client address.
    ip: req.ip ?? null,
    userAgent: typeof ua === 'string' ? ua.slice(0, 512) : null,
  };
});
