import { createHash, randomBytes } from 'node:crypto';

/** 256 bits of randomness, URL-safe. Opaque: it carries no data, so it can only be checked against the DB. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * SHA-256 for high-entropy secrets (refresh tokens) and lookup keys (normalised emails). A fast hash is right
 * here: a 256-bit random token can't be brute-forced. Slow hashes (Argon2) are for low-entropy passwords.
 */
export function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}
