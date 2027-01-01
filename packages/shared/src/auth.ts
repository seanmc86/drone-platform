import { z } from 'zod';

/** Trimmed and lower-cased before validation, so " A@B.com " and "a@b.com" are the same account. */
export const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/**
 * NIST SP 800-63B (rev. 4): at least 15 characters when a password is the only factor, no composition rules.
 * The server additionally rejects common and context-specific passwords.
 */
export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 128;

/** Length in Unicode code points, so an emoji counts as 1 (`string.length` counts UTF-16 units, where it is 2). */
export const codePointLength = (value: string): number => Array.from(value).length;

/**
 * Every code point is 1 or 2 UTF-16 units, so the unit-based `min`/`max` below are loose bounds that stay
 * visible in the generated OpenAPI; the refinements enforce the exact code-point limits.
 */
const passwordWithin = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max * 2)
    // JSON Schema's maxLength counts code points, so the document should state the real limit.
    .meta({ maxLength: max })
    .refine((value) => codePointLength(value) >= min, {
      error: `Must be at least ${String(min)} characters`,
    })
    .refine((value) => codePointLength(value) <= max, {
      error: `Must be at most ${String(max)} characters`,
    });

export const NewPasswordSchema = passwordWithin(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH);

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  password: NewPasswordSchema,
  displayName: z.string().trim().min(1).max(100),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

/** Login doesn't re-apply the password policy: it only needs to be a plausible string. */
export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: passwordWithin(1, PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const RefreshTokenRequestSchema = z.object({
  refreshToken: z.string().min(1).max(200),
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
  refreshToken: z.string(),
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
