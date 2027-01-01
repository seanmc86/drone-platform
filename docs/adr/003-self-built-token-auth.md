# ADR-003: Self-built token auth with refresh-token rotation

Status: accepted · 2026-12-08 · Tracker: T009 · Spec: `docs/specs/week-02-core-api-auth-ci.md` §4

## Context

The API needs sign-in for web and mobile users. I've used Auth0 before, configured by hand. In a real product I'd
default to a managed identity provider (Auth0, Cognito, Clerk): they handle MFA, email verification, password reset
and breached-password detection, and they carry the security risk. This project exists to show backend skill, and I
want to understand what those providers do under the hood.

## Options

1. **Self-built, hardened** to the standard of a managed provider for the features in scope.
2. **Amazon Cognito**: fits the AWS story, free tier, MFA and reset included; less to show and harder to run locally.
3. **Auth0**: familiar to me; same trade-offs as Cognito, outside AWS.

## Decision

Option 1, built to these rules:

- **Passwords:** Argon2id (OWASP parameters: 19 MiB, 2 iterations, parallelism 1), upgraded on login when parameters
  change. NIST SP 800-63B policy: minimum length 15, no composition rules, common-password reject list.
- **Access tokens:** JWT signed with **EdDSA (Ed25519)**, 15 minutes, `kid` header, public key at
  `/.well-known/jwks.json`. Verification pins the algorithm and checks issuer, audience and expiry. I chose asymmetric
  keys so only the auth module can mint tokens, while anything else (WebSocket gateway, worker, a future identity
  provider) can verify with the public key.
- **Refresh tokens:** 256-bit opaque random values. Only a SHA-256 hash is stored. They're rotated on every use and
  belong to a session with a 7-day idle and 30-day absolute lifetime. **Reuse of a rotated token revokes the whole
  session.** A 10-second grace window covers clients retrying after a lost response, the same idea as Auth0's
  "reuse interval".
- **Brute force:** per-IP rate limit plus per-email exponential backoff stored by email hash, so unknown emails behave
  identically and lockout can't reveal which emails have accounts. Login failures are indistinguishable in body and
  timing.
- **Secure by default:** one global guard requires a valid token on every route; `@Public()` opts out. No Passport:
  with a single login method it adds indirection and hides the verification logic.
- **Audit:** an `auth_events` table. Passwords and tokens are never logged.

## Consequences

- **Known gaps** (what a managed provider would add): MFA, email verification (so registration reveals whether an
  email is taken), password reset, social login, anomaly detection. These are out of scope for this project.
- An access token stays valid for up to 15 minutes after logout, because verification is stateless. Long-lived
  WebSocket connections re-check the session (week 5).
- **Moving to Cognito or Auth0 later** is mostly configuration. Protected routes only trust a JWKS URL, issuer and
  audience. I'd point those at the provider, delete the auth module, and map the provider's `sub` to our users table.
- **Key rotation:** publish the new public key alongside the old one in the JWKS, switch signing to the new `kid`,
  and remove the old key after 15 minutes (one access-token lifetime). Not automated yet.
- Rate-limit counters are in memory per instance. If week 5 introduces Redis, they move there.

## Update 2027-01-01: refresh rotation after review

The first version let any used token inside the 10-second window through, and deleted the unused successor when a
retry arrived. Review found that this let a replayed older token (T0 after T0 → T1 → T2) obtain a valid token
instead of revoking the session, that deleting history meant a later reuse of the deleted token went unnoticed, and
that two concurrent refreshes could deadlock or invalidate a token that had just been returned.

What changed: refresh locks the session row first and does everything under that lock. The grace window applies
only to the session's most recently used token. A retry issues another token and deletes nothing; rotating a token
marks its unused siblings used. The per-email login backoff is now serialised with a Postgres advisory lock (try-lock,
so a flood against one email can't hold every pooled connection), and `logout-all` requires the caller's session to
be active (locking all the user's live sessions in id order, so concurrent calls can't deadlock). A second login
attempt for the same email while one is in flight gets a 429. The rate limiter runs before the auth guard and shares one budget across `/auth` endpoints.

Not done yet: a scheduled cleanup of stale `login_attempts` rows and expired sessions with their token history. Both
grow without bound today; it is its own small change.
