import { randomBytes } from 'node:crypto';
import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  type AuthResponse,
  type AuthTokens,
  type LoginRequest,
  type RegisterRequest,
  type User,
} from '@drone/shared';
import { type ClientInfo } from '../common/client-info.js';
import {
  PG_UNIQUE_VIOLATION,
  pgErrorCode,
  tooManyRequests,
  validationError,
} from '../common/errors.js';
import { type Env } from '../config/env.js';
import { type Database, DB } from '../db/database.js';
import {
  type AuthEventType,
  authEvents,
  loginAttempts,
  refreshTokens,
  sessions,
  users,
} from '../db/schema/index.js';
import { AccessTokenService } from './access-token.service.js';
import { type Principal } from './decorators.js';
import { FAILURE_WINDOW_MS, lockDurationMs } from './login-backoff.js';
import { hashPassword, needsRehash, passwordPolicyIssues, verifyPassword } from './password.js';
import { generateRefreshToken, sha256 } from './secrets.js';

/** A client that retried after losing the response may present the just-rotated token within this window. */
export const REUSE_GRACE_MS = 10_000;
const DAY_MS = 86_400_000;

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type UserRow = typeof users.$inferSelect;
type SessionRow = typeof sessions.$inferSelect;

/** Outcome of a refresh attempt, decided inside the transaction and acted on after it commits. */
type RefreshOutcome =
  { kind: 'ok'; response: AuthResponse } | { kind: 'invalid' } | { kind: 'reuse' };

const INVALID_CREDENTIALS = 'Invalid email or password';
const INVALID_REFRESH = 'Invalid or expired refresh token';

@Injectable()
export class AuthService {
  private readonly refreshIdleMs: number;
  private readonly sessionAbsoluteMs: number;
  /** Verified against when the email is unknown, so both paths cost one Argon2 verification. */
  private readonly dummyHash: Promise<string>;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly accessTokens: AccessTokenService,
    config: ConfigService<Env, true>,
  ) {
    this.refreshIdleMs = config.get('REFRESH_IDLE_DAYS', { infer: true }) * DAY_MS;
    this.sessionAbsoluteMs = config.get('SESSION_ABSOLUTE_DAYS', { infer: true }) * DAY_MS;
    this.dummyHash = hashPassword(randomBytes(32).toString('base64url'));
  }

  async register(input: RegisterRequest, client: ClientInfo): Promise<AuthResponse> {
    const issues = passwordPolicyIssues(input.password, input);
    if (issues.length) throw validationError(issues);

    const passwordHash = await hashPassword(input.password);
    const now = new Date();
    try {
      return await this.db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({ email: input.email, passwordHash, displayName: input.displayName })
          .returning();
        if (!user) throw new Error('insert returned no user');
        const response = await this.startSession(tx, user, client, now);
        await this.audit(tx, 'register', client, user.id, null);
        return response;
      });
    } catch (error) {
      // Known gap (ADR-003): without email verification, registration reveals that an email is taken.
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  async login(input: LoginRequest, client: ClientInfo): Promise<AuthResponse> {
    const now = new Date();
    const emailHash = sha256(input.email);

    // Per-email backoff applies whether or not the account exists, so it can't reveal which emails do.
    const [attempt] = await this.db
      .select()
      .from(loginAttempts)
      .where(eq(loginAttempts.emailHash, emailHash));
    if (attempt?.lockedUntil && attempt.lockedUntil > now) throw tooManyRequests();

    const [user] = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${input.email}`);
    const valid = user
      ? await verifyPassword(user.passwordHash, input.password)
      : (await verifyPassword(await this.dummyHash, input.password), false);

    if (!user || !valid) {
      await this.recordFailure(emailHash, now);
      await this.audit(this.db, 'login_failure', client, user?.id ?? null, null);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    return this.db.transaction(async (tx) => {
      await tx.delete(loginAttempts).where(eq(loginAttempts.emailHash, emailHash));
      if (needsRehash(user.passwordHash)) {
        await tx
          .update(users)
          .set({ passwordHash: await hashPassword(input.password) })
          .where(eq(users.id, user.id));
      }
      const response = await this.startSession(tx, user, client, now);
      await this.audit(tx, 'login_success', client, user.id, null);
      return response;
    });
  }

  async refresh(refreshToken: string, client: ClientInfo): Promise<AuthResponse> {
    const now = new Date();
    const outcome = await this.db.transaction(async (tx): Promise<RefreshOutcome> => {
      const [row] = await tx
        .select({ token: refreshTokens, session: sessions, user: users })
        .from(refreshTokens)
        .innerJoin(sessions, eq(sessions.id, refreshTokens.sessionId))
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(eq(refreshTokens.tokenHash, sha256(refreshToken)))
        .for('update');
      if (!row) return { kind: 'invalid' };
      const { token, session, user } = row;

      const sessionDead =
        session.revokedAt !== null ||
        session.expiresAt <= now ||
        session.createdAt < user.passwordChangedAt;
      if (sessionDead) return { kind: 'invalid' };

      if (token.usedAt) {
        if (now.getTime() - token.usedAt.getTime() > REUSE_GRACE_MS) {
          // A rotated token came back: someone has a copy. End the whole session (ADR-003).
          await this.revokeSession(tx, session.id, 'refresh_token_reuse', now);
          await this.audit(tx, 'refresh_reuse', client, user.id, session.id);
          return { kind: 'reuse' };
        }
        // Retry within the grace window: replace whatever was issued in its place with a fresh token.
        await tx
          .delete(refreshTokens)
          .where(and(eq(refreshTokens.sessionId, session.id), isNull(refreshTokens.usedAt)));
      } else {
        if (token.expiresAt <= now) return { kind: 'invalid' };
        await tx.update(refreshTokens).set({ usedAt: now }).where(eq(refreshTokens.id, token.id));
      }

      await tx.update(sessions).set({ lastUsedAt: now }).where(eq(sessions.id, session.id));
      const tokens = await this.issueTokens(tx, user, session, now);
      await this.audit(tx, 'refresh', client, user.id, session.id);
      return { kind: 'ok', response: { user: toUserDto(user), tokens } };
    });

    // Thrown after commit, so a reuse revocation is persisted rather than rolled back with the error.
    if (outcome.kind !== 'ok') throw new UnauthorizedException(INVALID_REFRESH);
    return outcome.response;
  }

  /** Always succeeds (204), so it can't be used to test whether a token is valid. */
  async logout(refreshToken: string, client: ClientInfo): Promise<void> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ sessionId: sessions.id, userId: sessions.userId, revokedAt: sessions.revokedAt })
        .from(refreshTokens)
        .innerJoin(sessions, eq(sessions.id, refreshTokens.sessionId))
        .where(eq(refreshTokens.tokenHash, sha256(refreshToken)));
      if (!row || row.revokedAt) return;
      await this.revokeSession(tx, row.sessionId, 'logout', now);
      await this.audit(tx, 'logout', client, row.userId, row.sessionId);
    });
  }

  async logoutAll(principal: Principal, client: ClientInfo): Promise<void> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'logout_all' })
        .where(and(eq(sessions.userId, principal.userId), isNull(sessions.revokedAt)));
      await this.audit(tx, 'logout_all', client, principal.userId, principal.sessionId);
    });
  }

  async me(principal: Principal): Promise<User> {
    const [user] = await this.db.select().from(users).where(eq(users.id, principal.userId));
    // A valid token for a deleted user: treat as unauthenticated.
    if (!user) throw new UnauthorizedException('Invalid or expired access token');
    return toUserDto(user);
  }

  private async startSession(
    tx: Tx,
    user: UserRow,
    client: ClientInfo,
    now: Date,
  ): Promise<AuthResponse> {
    const [session] = await tx
      .insert(sessions)
      .values({
        userId: user.id,
        expiresAt: new Date(now.getTime() + this.sessionAbsoluteMs),
        userAgent: client.userAgent,
        createdIp: client.ip,
      })
      .returning();
    if (!session) throw new Error('insert returned no session');
    return { user: toUserDto(user), tokens: await this.issueTokens(tx, user, session, now) };
  }

  /** New access token plus a new refresh token whose idle expiry never outlives the session. */
  private async issueTokens(
    tx: Tx,
    user: UserRow,
    session: SessionRow,
    now: Date,
  ): Promise<AuthTokens> {
    const refreshToken = generateRefreshToken();
    const refreshExpiresAt = new Date(
      Math.min(now.getTime() + this.refreshIdleMs, session.expiresAt.getTime()),
    );
    await tx.insert(refreshTokens).values({
      sessionId: session.id,
      tokenHash: sha256(refreshToken),
      expiresAt: refreshExpiresAt,
    });
    const access = await this.accessTokens.sign(
      { sub: user.id, sid: session.id, role: user.role },
      now,
    );
    return {
      tokenType: 'Bearer',
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  private async recordFailure(emailHash: Buffer, now: Date): Promise<void> {
    const windowStart = new Date(now.getTime() - FAILURE_WINDOW_MS);
    const [row] = await this.db
      .insert(loginAttempts)
      .values({ emailHash, failedCount: 1, updatedAt: now })
      .onConflictDoUpdate({
        target: loginAttempts.emailHash,
        set: {
          // Forget failures older than the window, otherwise count up.
          failedCount: sql`CASE WHEN ${loginAttempts.updatedAt} < ${windowStart.toISOString()}
                                THEN 1 ELSE ${loginAttempts.failedCount} + 1 END`,
          updatedAt: now,
        },
      })
      .returning({ failedCount: loginAttempts.failedCount });
    const lockMs = lockDurationMs(row?.failedCount ?? 1);
    if (lockMs > 0) {
      await this.db
        .update(loginAttempts)
        .set({ lockedUntil: new Date(now.getTime() + lockMs) })
        .where(eq(loginAttempts.emailHash, emailHash));
    }
  }

  private async revokeSession(tx: Tx, sessionId: string, reason: string, now: Date) {
    await tx
      .update(sessions)
      .set({ revokedAt: now, revokedReason: reason })
      .where(eq(sessions.id, sessionId));
  }

  private async audit(
    db: Database | Tx,
    type: AuthEventType,
    client: ClientInfo,
    userId: string | null,
    sessionId: string | null,
  ) {
    await db.insert(authEvents).values({
      type,
      userId,
      sessionId,
      ip: client.ip,
      userAgent: client.userAgent,
    });
  }
}

export function toUserDto(user: UserRow): User {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}
