import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { bytea, createdAt, id, tstz } from './columns.js';
import { users } from './core.js';

/** One sign-in on one device. Refresh tokens rotate within a session; revoking it ends them all. */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastUsedAt: tstz('last_used_at').notNull().defaultNow(),
    /** Absolute lifetime: the session ends here even if it's in constant use. */
    expiresAt: tstz('expires_at').notNull(),
    revokedAt: tstz('revoked_at'),
    revokedReason: text('revoked_reason'),
    /**
     * Counts rotations of this session's refresh tokens, incremented under the session row lock. Tokens retired by
     * the same rotation share its number, so "most recently used" never depends on clocks or timestamp ties.
     */
    rotationSeq: integer('rotation_seq').notNull().default(0),
    userAgent: text('user_agent'),
    createdIp: text('created_ip'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    /** SHA-256 of the token. The token itself is never stored. */
    tokenHash: bytea('token_hash').notNull().unique('refresh_tokens_token_hash_uq'),
    createdAt: createdAt(),
    /** Idle lifetime: the token must be used (rotated) before this. */
    expiresAt: tstz('expires_at').notNull(),
    /** Set when rotated. Presenting a used token again (outside the grace window) is reuse. */
    usedAt: tstz('used_at'),
    /** The session's `rotationSeq` when this token was retired. Only the latest generation is forgiven on retry. */
    usedGeneration: integer('used_generation'),
  },
  (t) => [
    index('refresh_tokens_session_idx').on(t.sessionId),
    // Rotation retires the session's unused tokens; this keeps that scan independent of the retained history.
    index('refresh_tokens_session_unused_idx')
      .on(t.sessionId)
      .where(sql`${t.usedAt} IS NULL`),
  ],
);

/**
 * Failed-login backoff keyed by a hash of the normalised email, not by user, so unknown emails are throttled
 * identically and lockout can't reveal which emails have accounts.
 */
export const loginAttempts = pgTable(
  'login_attempts',
  {
    emailHash: bytea('email_hash').primaryKey(),
    failedCount: integer('failed_count').notNull().default(0),
    lockedUntil: tstz('locked_until'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [check('login_attempts_failed_count_ck', sql`${t.failedCount} >= 0`)],
);

export const AUTH_EVENT_TYPES = [
  'register',
  'login_success',
  'login_failure',
  'refresh',
  'refresh_reuse',
  'logout',
  'logout_all',
] as const;
export type AuthEventType = (typeof AUTH_EVENT_TYPES)[number];

/** Security audit trail. Never contains passwords or tokens. */
export const authEvents = pgTable(
  'auth_events',
  {
    id: id(),
    type: text('type').$type<AuthEventType>().notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    sessionId: uuid('session_id'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    index('auth_events_user_created_idx').on(t.userId, t.createdAt),
    check(
      'auth_events_type_ck',
      sql.raw(`type IN (${AUTH_EVENT_TYPES.map((v) => `'${v}'`).join(', ')})`),
    ),
  ],
);
