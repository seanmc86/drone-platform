import { z } from 'zod';
import { boundedText } from './text.js';

/** Trimmed and lower-cased before validation, so " A@B.com " and "a@b.com" are the same account. */
export const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/**
 * NIST SP 800-63B (rev. 4): at least 15 characters when a password is the only factor, no composition rules.
 * The server additionally rejects common and context-specific passwords.
 */
export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 128;

export const NewPasswordSchema = boundedText(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH);

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  password: NewPasswordSchema,
  displayName: boundedText(1, 100, { trim: true }),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

/** Login doesn't re-apply the password policy: it only needs to be a plausible string. */
export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: boundedText(1, PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

/** Opaque token. One constraint for both directions, so any token we return is one the refresh endpoint accepts. */
export const RefreshTokenSchema = z.string().min(1).max(200);

export const RefreshTokenRequestSchema = z.object({
  refreshToken: RefreshTokenSchema,
});
export type RefreshTokenRequest = z.infer<typeof RefreshTokenRequestSchema>;

export const UserRoleSchema = z.enum(['user', 'admin']);

export const UserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  displayName: z.string(),
  role: UserRoleSchema,
  createdAt: z.iso.datetime(),
});
export type User = z.infer<typeof UserSchema>;

export const AuthTokensSchema = z.object({
  tokenType: z.literal('Bearer'),
  accessToken: z.string(),
  accessTokenExpiresAt: z.iso.datetime(),
  /** Opaque. Store it securely (httpOnly cookie on web, secure storage on mobile); it rotates on every use. */
  refreshToken: RefreshTokenSchema,
  refreshTokenExpiresAt: z.iso.datetime(),
});
export type AuthTokens = z.infer<typeof AuthTokensSchema>;

export const AuthResponseSchema = z.object({
  user: UserSchema,
  tokens: AuthTokensSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

/** Claims in an access token, as verified by the API (ADR-003). */
export const AccessTokenClaimsSchema = z.object({
  sub: z.uuid(),
  sid: z.uuid(),
  role: UserRoleSchema,
});
export type AccessTokenClaims = z.infer<typeof AccessTokenClaimsSchema>;
