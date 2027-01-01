import { readFileSync } from 'node:fs';
import { type Algorithm, hash, type Options, parseOptions, verify } from '@node-rs/argon2';
import { type ValidationIssue } from '@drone/shared';

/**
 * Argon2id at OWASP's recommended minimum: 19 MiB memory, 2 iterations, parallelism 1.
 * `2 as Algorithm` is Algorithm.Argon2id: the library exports a const enum, which isolatedModules can't read
 * at runtime, so we use its value with a type-only import.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- see comment above
const ARGON2ID = 2 as Algorithm;
export const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const satisfies Options;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/** False (never throws) for a wrong password or a malformed stored hash. */
export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

/** True when a stored hash was made with different parameters, so it should be upgraded on next login. */
export function needsRehash(storedHash: string): boolean {
  try {
    const p = parseOptions(storedHash);
    return (
      p.algorithm !== ARGON2_OPTIONS.algorithm ||
      p.memoryCost !== ARGON2_OPTIONS.memoryCost ||
      p.timeCost !== ARGON2_OPTIONS.timeCost ||
      p.parallelism !== ARGON2_OPTIONS.parallelism
    );
  } catch {
    return true;
  }
}

let commonPasswords: Set<string> | undefined;

/** One entry per line; '#' lines are comments. Accepts LF and CRLF, whatever the checkout's line endings. */
export function parseBlocklist(text: string): Set<string> {
  return new Set(text.split(/\r?\n/).filter((line) => line && !line.startsWith('#')));
}

function loadCommonPasswords(): Set<string> {
  commonPasswords ??= parseBlocklist(
    readFileSync(new URL('./common-passwords.txt', import.meta.url), 'utf8'),
  );
  return commonPasswords;
}

/**
 * Server-side password checks beyond length (which the request schema enforces): NIST SP 800-63B asks for
 * rejecting commonly used, expected or compromised values and context-specific words.
 */
export function passwordPolicyIssues(
  password: string,
  context: { email: string; displayName: string },
): ValidationIssue[] {
  // `s`: '.' also matches newlines; `u`: one emoji is one character, not two surrogate halves.
  if (/^(.)\1+$/su.test(password)) {
    return [{ path: 'password', message: 'The password must not be a single repeated character.' }];
  }
  const lower = password.toLowerCase();
  if (loadCommonPasswords().has(lower)) {
    return [
      { path: 'password', message: 'This password is too common. Choose a less predictable one.' },
    ];
  }
  // Words from the email's local part and the display name (e.g. "ada.lovelace" -> "ada", "lovelace"),
  // plus the site's own name. Words under 4 characters are ignored to avoid false positives.
  const contextWords = [context.email.split('@')[0] ?? '', context.displayName, 'drone', 'platform']
    .flatMap((w) => w.toLowerCase().split(/[^a-z0-9]+/))
    .filter((w) => w.length >= 4);
  const compact = lower.replace(/[^a-z0-9]+/g, '');
  if (contextWords.some((w) => compact.includes(w))) {
    return [
      {
        path: 'password',
        message: 'The password must not contain your name, email or the site name.',
      },
    ];
  }
  return [];
}
