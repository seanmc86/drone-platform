import { hash } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import {
  ARGON2_OPTIONS,
  hashPassword,
  needsRehash,
  parseBlocklist,
  passwordPolicyIssues,
  verifyPassword,
} from './password.js';

const context = { email: 'ada.lovelace@example.com', displayName: 'Ada Lovelace' };

describe('hashPassword / verifyPassword', () => {
  it('produces an Argon2id hash with the OWASP parameters that verifies', async () => {
    const stored = await hashPassword('correct horse battery staple');
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(stored, 'wrong horse battery staple')).toBe(false);
  });

  it('returns false instead of throwing for a malformed stored hash', async () => {
    expect(await verifyPassword('not-a-hash', 'anything')).toBe(false);
  });
});

describe('needsRehash', () => {
  it('is false for current parameters and true for weaker ones', async () => {
    expect(needsRehash(await hashPassword('x'.repeat(20)))).toBe(false);
    const weak = await hash('x'.repeat(20), { ...ARGON2_OPTIONS, memoryCost: 4096, timeCost: 1 });
    expect(needsRehash(weak)).toBe(true);
    expect(needsRehash('garbage')).toBe(true);
  });
});

describe('passwordPolicyIssues', () => {
  it('accepts a long, unrelated passphrase', () => {
    expect(passwordPolicyIssues('purple tractor sings at dawn', context)).toEqual([]);
  });

  it('rejects common passwords case-insensitively', () => {
    expect(passwordPolicyIssues('1QAZ2WSX3EDC4RFV', context)[0]?.message).toMatch(/too common/);
  });

  it.each(['lovelace-rocks-2026!', 'Platform engineer forever', 'best drone pilot ever!!'])(
    'rejects context-specific words: %s',
    (password) => {
      expect(passwordPolicyIssues(password, context)[0]?.message).toMatch(/must not contain/);
    },
  );

  it('rejects a single repeated character', () => {
    expect(passwordPolicyIssues('z'.repeat(20), context)[0]?.message).toMatch(/repeated/);
  });

  it('also rejects repeated newlines and repeated emoji', () => {
    expect(passwordPolicyIssues('\n'.repeat(20), context)[0]?.message).toMatch(/repeated/);
    expect(passwordPolicyIssues('😀'.repeat(20), context)[0]?.message).toMatch(/repeated/);
    expect(passwordPolicyIssues('😀😁'.repeat(10), context)).toEqual([]);
  });
});

describe('parseBlocklist', () => {
  it('gives the same entries for LF and CRLF files and skips comments and blanks', () => {
    const lf = '# comment\npassword\n\nqwerty\n';
    const crlf = lf.replaceAll('\n', '\r\n');
    expect([...parseBlocklist(crlf)]).toEqual(['password', 'qwerty']);
    expect(parseBlocklist(crlf)).toEqual(parseBlocklist(lf));
  });
});
