import { randomBytes } from 'node:crypto';
import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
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

    // Reserve the attempt before checking the password: the count and the lock deadline are written together in a
    // short transaction, serialised per email by a row lock, so a burst of parallel guesses is admitted only up to
    // the limit. Hashing then runs with no database connection held, so slow Argon2 work can't exhaust the pool.
    if (!(await this.reserveAttempt(emailHash))) throw tooManyRequests();

    const [user] = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${input.email}`);
    const valid = user
      ? await verifyPassword(user.passwordHash, input.password)
      : (await verifyPassword(await this.dummyHash, input.password), false);

    if (!user || !valid) {
      // The attempt is already counted.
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

  /**
   * Counts this attempt and, if it is the one that reaches the limit, sets the lock, in one row-locked transaction.
   * Returns false (without counting) while the email is locked. Applies whether or not the account exists, so it
   * can't reveal which emails do. A successful login deletes the row.
   */
  private async reserveAttempt(emailHash: Buffer): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.insert(loginAttempts).values({ emailHash, failedCount: 0 }).onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(loginAttempts)
        .where(eq(loginAttempts.emailHash, emailHash))
        .for('update');
      // Read the clock after the row lock is held, so concurrent reservations see each other's deadlines.
      const now = new Date();
      if (!row || (row.lockedUntil && row.lockedUntil > now)) return false;

      const stale = row.updatedAt.getTime() < now.getTime() - FAILURE_WINDOW_MS;
      const count = (stale ? 0 : row.failedCount) + 1;
      const lockMs = lockDurationMs(count);
      await tx
        .update(loginAttempts)
        .set({
          failedCount: count,
          updatedAt: now,
          lockedUntil: lockMs > 0 ? new Date(now.getTime() + lockMs) : null,
        })
        .where(eq(loginAttempts.emailHash, emailHash));
      return true;
    });
  }

  /**
   * Rotates a refresh token. All work happens under a row lock on the session, taken first, so concurrent
   * refreshes of one session run one at a time (no deadlocks, no lost updates).
   *
   * Reuse rule (ADR-003): presenting an already-used token revokes the whole session, except that the session's
   * most recently used token is forgiven for REUSE_GRACE_MS, because a client that lost the response will retry
   * it. A forgiven retry gets a new token and nothing is deleted: the earlier successor stays valid, so a
   * response that reached the client is never invalidated, and later reuse of any of them is still detected.
   */
  async refresh(refreshToken: string, client: ClientInfo): Promise<AuthResponse> {
    const tokenHash = sha256(refreshToken);

    // Unlocked lookup, only to find which session to lock; everything is re-checked under the lock.
    const [found] = await this.db
      .select({ sessionId: refreshTokens.sessionId })
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash));
    if (!found) throw new UnauthorizedException(INVALID_REFRESH);

    const outcome = await this.db.transaction(async (tx): Promise<RefreshOutcome> => {
      const [row] = await tx
        .select({ session: sessions, user: users })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(eq(sessions.id, found.sessionId))
        .for('update', { of: sessions });
      if (!row) return { kind: 'invalid' };
      const { session, user } = row;
      // Read the clock only after the lock is held: taken earlier, a request that waited could stamp `used_at`
      // older than a rotation that already committed, and "most recently used" would point at the wrong token.
      const now = new Date();

      const sessionDead =
        session.revokedAt !== null ||
        session.expiresAt <= now ||
        session.createdAt < user.passwordChangedAt;
      if (sessionDead) return { kind: 'invalid' };

      const [token] = await tx
        .select()
        .from(refreshTokens)
        .where(
          and(eq(refreshTokens.tokenHash, tokenHash), eq(refreshTokens.sessionId, session.id)),
        );
      if (!token) return { kind: 'invalid' };

      if (token.usedAt) {
        // Forgiven only if this token was retired by the session's latest rotation (an ordinal, not a timestamp,
        // so ties and clock skew can't blur "latest") and the window hasn't passed. Timestamps only time the window.
        const isLatest = token.usedGeneration === session.rotationSeq;
        const sinceUsedMs = Math.max(0, now.getTime() - token.usedAt.getTime());
        if (!isLatest || sinceUsedMs > REUSE_GRACE_MS) {
          // A token that was rotated long ago, or superseded by a later rotation, came back: someone has a
          // copy. End the whole session.
          await this.revokeSession(tx, session.id, 'refresh_token_reuse', now);
          await this.audit(tx, 'refresh_reuse', client, user.id, session.id);
          return { kind: 'reuse' };
        }
        // A forgiven retry is still subject to the token's idle expiry (AUTH-09).
        if (token.expiresAt <= now) return { kind: 'invalid' };
        // Issue another token below and leave the earlier ones as they are.
      } else {
        if (token.expiresAt <= now) return { kind: 'invalid' };
        // Rotating retires this token and every other unused one of the session (a forgiven retry may have
        // issued a sibling) under the next generation number.
        const generation = session.rotationSeq + 1;
        await tx
          .update(sessions)
          .set({ rotationSeq: generation })
          .where(eq(sessions.id, session.id));
        await tx
          .update(refreshTokens)
          .set({ usedAt: now, usedGeneration: generation })
          .where(and(eq(refreshTokens.sessionId, session.id), isNull(refreshTokens.usedAt)));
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
        .select({ sessionId: sessions.id, userId: sessions.userId })
        .from(refreshTokens)
        .innerJoin(sessions, eq(sessions.id, refreshTokens.sessionId))
        .where(eq(refreshTokens.tokenHash, sha256(refreshToken)));
      if (!row) return;
      // Revoke only if still active, in one statement: a session ended a moment ago by reuse detection or
      // logout-all keeps its original time and reason.
      const revoked = await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'logout' })
        .where(and(eq(sessions.id, row.sessionId), isNull(sessions.revokedAt)))
        .returning({ id: sessions.id });
      if (revoked.length) await this.audit(tx, 'logout', client, row.userId, row.sessionId);
    });
  }

  async logoutAll(principal: Principal, client: ClientInfo): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Lock every live session of the user in a fixed order (by id) before touching any. Two sessions calling
      // this at once then queue instead of each holding their own row and waiting for the other's (deadlock).
      const live = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.userId, principal.userId), isNull(sessions.revokedAt)))
        .orderBy(sessions.id)
        .for('update');
      const now = new Date();

      // The caller's own session must still be active. Otherwise a stolen access token of an already revoked
      // session (valid until it expires) could keep revoking the sessions the user signs in to afterwards.
      const [own] = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.id, principal.sessionId), gt(sessions.expiresAt, now)));
      if (!own || !live.some((row) => row.id === principal.sessionId)) {
        throw new UnauthorizedException('Invalid or expired access token');
      }

      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'logout_all' })
        .where(
          inArray(
            sessions.id,
            live.map((row) => row.id),
          ),
        );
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
