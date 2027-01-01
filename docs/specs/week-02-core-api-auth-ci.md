# Week 2 spec: core API, auth, CI

Status: **implemented 2026-12-08** on branch `feat/week-2-core-api-auth`, awaiting PR review. All scenarios below have passing tests; search the repo for any ID.

Tracker tasks: T007, T008, T009, T010, T011. Every commit for this week carries a `Refs: Txxx` trailer, and every
e2e test name starts with its scenario ID (e.g. `AUTH-07`), so each item here can be found with a repo search.

| ID   | Task                                                | Status                             | Where to look                                              |
| ---- | --------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------- |
| T007 | Drizzle schema: users, drones, flights, telemetry   | Done                               | `apps/api/src/db/schema/`, `apps/api/drizzle/`             |
| T008 | Migrations + seed script                            | Done                               | `apps/api/src/db/migrate.ts`, `apps/api/src/db/seed.ts`    |
| T009 | Auth: register/login, JWT access + refresh rotation | Done                               | `apps/api/src/auth/`, `apps/api/test/e2e/auth.e2e-spec.ts` |
| T010 | OpenAPI generation + shared Zod DTOs                | Done                               | `packages/shared/src/`, `apps/api/openapi.json`            |
| T011 | GitHub Actions CI                                   | Done (first run happens on the PR) | `.github/workflows/ci.yml`                                 |

---

## 1. Decisions

| ID  | Decision                                                                                    | Status                   | Record                         |
| --- | ------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------ |
| A   | API contracts: Zod schemas via NestJS 12 Standard Schema support                            | Approved 2026-12-08      | ADR-002; ADR-001 "Update" note |
| B   | Partition `telemetry_points` by time, from week 2                                           | Approved 2026-12-08 (B1) | ADR-004                        |
| C   | Auth: self-built and hardened vs managed identity provider                                  | Approved 2026-12-08 (C1) | ADR-003                        |
| D   | Libraries: Drizzle 0.45, `pg`, `@node-rs/argon2`, `jose`, custom guard, `@nestjs/throttler` | Approved 2026-12-08      | This spec, ADR-003             |

ADRs are numbered in the order they're written. The brief's "ADR-002 transport" and "ADR-003 WebSocket vs SSE"
become ADR-005 and ADR-006 (tracker T016 and T025 labels to update).

## 2. What Drizzle is, and why

**What it does.** Drizzle is a TypeScript ORM, though "typed SQL toolkit" is closer. It has two parts:

1. **Schema in TypeScript.** Each table is declared as a TypeScript object (`pgTable('users', { id: uuid(...), … })`).
   From that, Drizzle infers the row types, so a query result is fully typed without code generation.
2. **Query builder that looks like SQL.** `db.select().from(users).where(eq(users.email, email))` maps 1:1 to the
   SQL it runs. There's no hidden lazy loading or identity map; what you write is what executes. Raw SQL is available
   for anything the builder can't express.

**drizzle-kit** is the companion CLI. `drizzle-kit generate` compares the TypeScript schema with the last snapshot
and writes a numbered `.sql` migration file, which we commit and review like code. `drizzle-kit migrate` (or our own
migrate script) applies pending files in order and records them in a `__drizzle_migrations` table. We will **not** use
`drizzle-kit push`, which changes the database directly without a migration file.

**Alternatives considered**

| Option         | What it is                                             | Why not (for this project)                                                                         |
| -------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Prisma         | Own schema language, generated client, query engine    | Extra codegen step and DSL; less control over SQL, which matters for partitioning and bulk inserts |
| TypeORM        | Decorator-based entities, Active Record or Data Mapper | Weaker type inference, lazy-loading surprises, slower-moving project                               |
| Kysely         | Type-safe query builder only                           | Excellent, but no schema-to-migration tooling; I'd hand-write every migration                      |
| Raw SQL (`pg`) | No abstraction                                         | Maximum control, but no type safety on results without extra tooling                               |

**Version:** Drizzle 0.45 (latest stable). 1.0 is at release candidate 6; I'll upgrade once it's final.
**Driver:** `pg` (node-postgres), the most widely used Postgres driver for Node, with connection pooling, and well
documented on RDS (TLS, IAM auth).

**What Drizzle won't do for us:** declare partitioned tables. That part of the schema is a hand-written SQL migration
(drizzle-kit supports custom migration files), while the table is still declared in TypeScript for typed queries.

## 3. Data model

Conventions: UUIDv7 primary keys generated in the app (time-ordered, so B-tree inserts stay sequential and IDs are
safe to expose, unlike sequential integers). All timestamps are `timestamptz`, stored in UTC. Constraints
(foreign keys, `CHECK`, `UNIQUE`) live in the database, not just in application code. Units go in column names
(`_m`, `_mps`, `_v`, `_pct`, `_deg`).

### 3.1 Tables

**`users`**: people who sign in.

| Column                     | Type         | Notes                                                                   |
| -------------------------- | ------------ | ----------------------------------------------------------------------- |
| `id`                       | uuid PK      | UUIDv7                                                                  |
| `email`                    | text, unique | Normalised (trimmed, lower-cased) before storage                        |
| `password_hash`            | text         | Argon2id PHC string (algorithm, parameters, salt and hash in one value) |
| `display_name`             | text         |                                                                         |
| `role`                     | text         | `CHECK (role IN ('user','admin'))`, default `user`                      |
| `password_changed_at`      | timestamptz  | Sessions created before this are invalid                                |
| `created_at`, `updated_at` | timestamptz  |                                                                         |

**`drones`**: aircraft owned by a user.

| Column                     | Type                                 | Notes                                                               |
| -------------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| `id`                       | uuid PK                              |                                                                     |
| `owner_id`                 | uuid FK → users, `ON DELETE CASCADE` | Deleting a user deletes their data (right to erasure)               |
| `name`                     | text                                 | Unique per owner                                                    |
| `model`                    | text                                 | e.g. `PX4 SIH quadx`                                                |
| `mavlink_system_id`        | smallint                             | `CHECK 1–255`; the bridge uses it to map MAVLink traffic to a drone |
| `created_at`, `updated_at` | timestamptz                          |                                                                     |

Device API keys (week 4, T017) will be a separate `drone_api_keys` table, so keys can be rotated without touching
the drone.

**`flights`**: one takeoff-to-landing session.

| Column       | Type                                  | Notes                                                |
| ------------ | ------------------------------------- | ---------------------------------------------------- |
| `id`         | uuid PK                               |                                                      |
| `drone_id`   | uuid FK → drones, `ON DELETE CASCADE` |                                                      |
| `status`     | text                                  | `CHECK (status IN ('active','completed','aborted'))` |
| `started_at` | timestamptz                           |                                                      |
| `ended_at`   | timestamptz?                          | `CHECK (ended_at IS NULL OR ended_at >= started_at)` |
| `created_at` | timestamptz                           |                                                      |

Index `(drone_id, started_at DESC)` for "latest flights for this drone". Summary columns (distance, max altitude, LLM
summary) are added by later migrations when the features that fill them exist.

**`telemetry_points`**: one row per telemetry sample. This is the high-volume table.

| Column                               | Type              | Notes                                                      |
| ------------------------------------ | ----------------- | ---------------------------------------------------------- |
| `flight_id`                          | uuid FK → flights | See note on the foreign key below                          |
| `seq`                                | bigint            | Per-flight sequence number assigned by the bridge          |
| `ts`                                 | timestamptz       | When the drone measured it (partition key)                 |
| `received_at`                        | timestamptz       | When the API stored it; `ts` vs `received_at` = ingest lag |
| `schema_version`                     | smallint          | Version of the shared telemetry schema (week 3)            |
| `lat_deg`, `lon_deg`                 | double precision  | WGS84                                                      |
| `alt_msl_m`, `alt_rel_m`             | real              | Above sea level / above home                               |
| `heading_deg`                        | real              |                                                            |
| `ground_speed_mps`, `climb_rate_mps` | real              |                                                            |
| `roll_deg`, `pitch_deg`, `yaw_deg`   | real              |                                                            |
| `battery_voltage_v`                  | real              |                                                            |
| `battery_remaining_pct`              | smallint          | `CHECK 0–100`, nullable (unknown)                          |
| `gps_fix_type`, `satellites`         | smallint          |                                                            |
| `armed`                              | boolean           |                                                            |
| `flight_mode`                        | text              | e.g. `MISSION`, `RTL`                                      |

Primary key `(flight_id, ts, seq)`, which doubles as the idempotency key (§3.2) and the index for "this flight between
these times". A BRIN index on `ts` serves cross-flight time-range scans at a tiny fraction of a B-tree's size.

The field list mirrors what the SITL probe showed arriving (GLOBAL_POSITION_INT, ATTITUDE, VFR_HUD, SYS_STATUS,
GPS_RAW_INT, HEARTBEAT). It will be finalised with the versioned telemetry schema in week 3. Typed columns (not a
JSON blob) because charts, downsampling and alert rules query these fields directly.

_Foreign key on a hot table:_ every insert checks that the flight exists. With batched inserts that's an index lookup
per row on a small table: cheap, and it keeps orphaned telemetry out. If week 12's load test shows it's a bottleneck,
dropping it is a measured, documented trade-off.

**`sessions`** and **`refresh_tokens`**: see §4.2. **`login_attempts`** and **`auth_events`**: see §4.3.

### 3.2 Decision B: why partition `telemetry_points`?

**What partitioning is.** One logical table, physically stored as many child tables, each holding one time range
(e.g. one day). Queries and inserts target the parent; Postgres routes rows to the right child and skips children
that can't match a query's time range ("partition pruning").

**Is it needed?** Honestly, not for raw performance at portfolio scale. A plain table with good indexes handles
hundreds of millions of rows. It's the established Postgres pattern for high-volume, append-only, time-ordered data
(TimescaleDB is essentially this, automated), and the brief fixes it because we can't use TimescaleDB on RDS. What it
buys us:

1. **Retention is instant and clean.** Dropping a day of telemetry is `DROP TABLE` on one partition: milliseconds, no
   table bloat. The plain-table alternative is `DELETE … WHERE ts < …`, which leaves dead rows for VACUUM to clean up
   and gets slower as the table grows. Load tests in week 12 will generate a lot of throwaway data.
2. **Queries touch only relevant days.** "Telemetry for this flight" or "the last hour" reads one or two partitions.
3. **Smaller indexes per partition**, so the hot (today's) index stays in memory.
4. **BRIN works well** because each partition is append-only in time order.

**Costs.** Someone has to create future partitions and drop old ones. Unique constraints must include the partition
key, so idempotency is enforced on `(flight_id, ts, seq)`, not `(flight_id, seq)`; this is safe because a retried
sample carries the same `ts`. Drizzle can't declare it, so it needs a hand-written migration.

**Options**

| Option | What                                                                 | Trade-off                                                                   |
| ------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| B1     | Partitioned from week 2 (daily partitions)                           | Right shape from the start; partition maintenance must exist from day one   |
| B2     | Plain table now, convert in week 4 (as the tracker had it)           | Simpler this week; the conversion is throwaway work (no real data yet)      |
| B3     | Never partition: plain table, BRIN index, batched `DELETE` retention | Simplest; contradicts the brief; retention gets costly at load-test volumes |

**Recommendation: B1.** The brief has already decided partitioning; the only question is when, and doing it now
avoids rewriting a table. Week 4's T018 then focuses on the batch writer.

**Partition management (B1 detail).**

- Daily partitions: `telemetry_points_p20261208`, etc. Rule of thumb: partitions of millions to tens of millions of
  rows, and a total count in the tens to low hundreds. 30 days' retention gives about 30.
- A maintenance job in the API (on startup and every hour) creates partitions 7 days ahead and drops those past
  retention (`TELEMETRY_RETENTION_DAYS`, default 30). It's plain SQL, unit-tested, and visible in the repo.
  The alternative is the `pg_partman` extension, which RDS supports but which would need a custom local Postgres image.
  I'll revisit if the job grows.
- A `DEFAULT` partition catches rows whose day has no partition, so a missed job doesn't lose data. It should always be
  empty; week 11 adds an alarm if it isn't.

### 3.3 Database management practices this project follows

- **Versioned, reviewed migrations.** Generated SQL is committed and reviewed; no `push`. Migrations are forward-only;
  a mistake is fixed by a new migration.
- **Zero-downtime changes ("expand and contract").** Add the new column or table, deploy code that uses both, backfill,
  then remove the old one in a later migration. This matters from week 9, when deploys happen while the app is live.
- **Migrations run as a separate step**, before the new app version starts, never on app boot (two instances booting at
  once would race).
- **Least-privilege roles (from week 8).** A `migrator` role owns the schema; the app's `api` role can read and write
  rows but can't change the schema. Locally both are the same user for simplicity.
- **Connection pool sized to the database**, plus a statement timeout so one bad query can't hold connections forever.
- **Constraints in the database.** Integrity rules are enforced even if a bug or a manual script bypasses the app.
- **Integration tests against real Postgres** (Testcontainers), never a mock or SQLite: partitioning, constraints and
  `ON CONFLICT` behave differently elsewhere.
- **Backups (from week 8).** RDS automated backups with point-in-time recovery; restoring is part of the runbook (week 11).

### 3.4 Migrations and seed (T008)

- `pnpm --filter @drone/api db:generate` runs drizzle-kit to generate SQL from the schema.
- `pnpm --filter @drone/api db:migrate` applies pending migrations, using a small script with Drizzle's migrator, so
  CI, tests and AWS all use the same path.
- `pnpm --filter @drone/api db:seed` is idempotent. It creates `demo@example.com` (password from `SEED_DEMO_PASSWORD`,
  never hard-coded), two drones and no flights (flights come from the bridge in week 3). It refuses to run when
  `NODE_ENV=production`.

## 4. Auth (T009)

### 4.1 Decision C: build it, or use a managed identity provider?

In production I'd default to a managed identity provider (Auth0, Amazon Cognito, Clerk) unless there's a specific
reason not to. They provide MFA, email verification, password reset, breached-password detection and anomaly
detection, and they carry the security liability. This project's purpose is to show backend competence, so building
the core is defensible **if** it's done to the same standard and the gaps are stated.

| Capability                                            | Auth0 (typical setup)             | This project (proposed)                                         |
| ----------------------------------------------------- | --------------------------------- | --------------------------------------------------------------- |
| Hosted login page                                     | Universal Login                   | No: our own API endpoints, called by our web and mobile apps    |
| Password hashing                                      | bcrypt                            | Argon2id (current OWASP first choice)                           |
| Access tokens                                         | JWT, RS256, JWKS endpoint         | JWT, **EdDSA (Ed25519)**, JWKS endpoint, `kid` for key rotation |
| Refresh token rotation and reuse detection            | Yes (configurable)                | Yes: same model (§4.2)                                          |
| Inactivity and absolute session lifetime              | Yes                               | Yes: 7-day idle, 30-day absolute                                |
| Brute-force protection                                | Yes                               | Per-IP rate limit plus per-account backoff (§4.3)               |
| Breached or common password check                     | Yes (breached password detection) | Local common-password list; HaveIBeenPwned optional later       |
| Revoke all sessions / sign out everywhere             | Yes                               | Yes                                                             |
| Audit log                                             | Yes (logs)                        | `auth_events` table                                             |
| MFA, social login, email verification, password reset | Yes                               | **Not in scope.** Stated as known gaps in the ADR               |

**Swap-ability.** The API only checks tokens against a JWKS endpoint, issuer and audience. Moving to Cognito or Auth0
later would mean changing configuration and removing our auth module, not rewriting every protected route. That's a
strong interview point.

**Options**

| Option | What                          | Trade-off                                                                                                                                             |
| ------ | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1     | Self-built, hardened as below | Shows the skill; we own the security risk and the gaps above                                                                                          |
| C2     | Amazon Cognito                | Fits the AWS story and gives MFA and reset for free (Cognito has a free tier); less backend work to show; local dev needs a cloud user pool or a mock |
| C3     | Auth0                         | You already know it; same trade-offs as C2, outside AWS                                                                                               |

**Recommendation: C1**, with the gaps listed in ADR-003, plus a short section on how I'd move to Cognito in a real
product.

### 4.2 Tokens and sessions

- **Access token:** a JWT signed with **EdDSA (Ed25519)**, valid for **15 minutes**. Claims: `iss`, `aud`, `sub`
  (user ID), `sid` (session ID), `role`, `iat`, `exp`, `jti`. When verifying, the algorithm is pinned to EdDSA and
  issuer and audience are checked; anything else is rejected. The public key is published at
  `GET /.well-known/jwks.json` with a `kid`, so keys can be rotated with overlap.
  _Why asymmetric rather than the HS256 I proposed earlier:_ with a shared secret, any service that verifies tokens
  can also mint them. With a key pair, only the auth module holds the private key, and other services (the WebSocket
  gateway, the week 10 worker, a future IdP swap) verify with the public key.
- **Refresh token:** 256 random bits, base64url, **opaque** (not a JWT). Only its SHA-256 hash is stored. SHA-256 is
  appropriate here because the token is high-entropy; slow hashes like Argon2 are for low-entropy passwords.
- **Session (one per login per device):** a `sessions` row with a 30-day absolute expiry. Each refresh token belongs
  to a session.
- **Rotation:** every `POST /auth/refresh` marks the presented token used and issues a new one in the same session. The
  idle expiry slides by 7 days.
- **Reuse detection:** if an already-used token is presented, someone has a copy (theft or replay). The **whole session
  is revoked** (`revoked_reason = 'refresh_token_reuse'`), forcing a fresh login on every device holding that chain.
  A short grace window (about 10 s) avoids false alarms when a client retries a request whose response was lost,
  but only for the session's **most recently used** token. A retry inside the window gets a new token and nothing is
  deleted; rotating a token retires its unused siblings. Replaying any older ancestor, or any token after the window,
  revokes the session. Refresh runs under a row lock on the session, taken first, so concurrent refreshes can't
  deadlock. That's a deliberate, documented trade-off; Auth0 offers the same "leeway".
- **Logout** revokes the session. **Logout everywhere** revokes all the user's sessions. **A password change** revokes
  all sessions and stamps `password_changed_at`.
- **Known trade-off:** an access token stays valid until it expires (at most 15 minutes) after logout, because routes
  verify it without a database lookup. The WebSocket gateway (week 5) re-checks the session on connect and
  periodically, because those connections are long-lived.
- **Client storage:** the API returns tokens in the response body. Web (week 6): the Next.js server keeps the refresh
  token in an `HttpOnly; Secure; SameSite=Strict` cookie scoped to the refresh path, and the browser's JavaScript never
  sees it. Mobile (week 7): `expo-secure-store` (Keychain/Keystore).

`sessions`: `id` (uuid PK), `user_id` (FK, cascade), `created_at`, `last_used_at`, `expires_at` (absolute),
`revoked_at?`, `revoked_reason?`, `user_agent`, `created_ip`.
`refresh_tokens`: `id` (uuid PK), `session_id` (FK, cascade), `token_hash` (bytea, unique), `created_at`,
`expires_at` (idle), `used_at?`.

### 4.3 Passwords, brute force and enumeration

- **Hashing:** Argon2id at OWASP's recommended minimum (19 MiB memory, 2 iterations, parallelism 1). On a successful
  login, a hash made with older parameters is upgraded.
- **Policy (NIST SP 800-63B):** minimum length 15 (NIST's figure for password-only sign-in), maximum 128, no
  composition rules (no "must contain a symbol"), and a reject list of the 10,000 most common passwords bundled in the
  repo.
- **Rate limits:** `@nestjs/throttler` on `/auth/*`, e.g. 10 requests per minute per IP. Its default store is in
  memory, so per instance; it moves to Redis if week 5 introduces Redis.
- **Per-account backoff:** after 5 consecutive failures for an email address, further attempts for it are refused for
  a period that doubles each time, capped at 15 minutes. The cap bounds each lock, but **not the total lockout**: an attacker who guesses wrongly once
  each time a lock expires keeps the account locked (about four guesses an hour), because a correct password is refused
  while locked. That denial-of-service limitation is accepted until there's a recovery path such as an emailed unlock
  link (with password reset); per-IP limits still apply. Each attempt is counted when it is admitted, in a short
  row-locked transaction, so a burst of parallel guesses is limited to five; hashing then runs with no connection held. It's stored in a `login_attempts` table keyed by a hash of the normalised email, **not** in `users`.
  That way it works across instances, and unknown emails are throttled exactly like real ones, so lockout behaviour
  can't be used to discover which emails have accounts. Same 429 response as the per-IP limit.
- **No account enumeration on login:** the same error and the same response time whether the email exists or not
  (an Argon2 hash is still computed against a dummy hash). Registration does reveal that an email is taken. Hiding
  that properly needs email verification, which is out of scope and listed as a gap.
  `login_attempts`: `email_hash` (bytea PK, SHA-256 of normalised email), `failed_count`, `locked_until?`,
  `updated_at`. Rows are deleted on successful login and expire after 24 hours.

- **Audit:** `auth_events` stores type (`register`, `login_success`, `login_failure`, `refresh`, `refresh_reuse`,
  `logout`, `logout_all`), `user_id?`, `ip`, `user_agent` and `created_at`. Passwords and tokens are never logged.
- **Also:** `helmet` security headers, a CORS allowlist from config, a 100 kB request body limit, and the signing key
  validated at boot (env schema) and loaded from Secrets Manager in AWS.

### 4.4 Endpoints

| Method | Path                      | Auth                           | Purpose                                        |
| ------ | ------------------------- | ------------------------------ | ---------------------------------------------- |
| POST   | `/auth/register`          | public                         | Create user; returns tokens                    |
| POST   | `/auth/login`             | public                         | Returns access + refresh token                 |
| POST   | `/auth/refresh`           | public (refresh token in body) | Rotate                                         |
| POST   | `/auth/logout`            | public (refresh token in body) | Revoke this session                            |
| POST   | `/auth/logout-all`        | bearer                         | Revoke every session for the user              |
| GET    | `/auth/me`                | bearer                         | Current user                                   |
| GET    | `/.well-known/jwks.json`  | public                         | Public signing keys                            |
| GET    | `/drones`, POST `/drones` | bearer                         | Minimal protected resource (user's own drones) |
| GET    | `/health`                 | public                         | Liveness (exists)                              |

JWT library: **`jose`** instead of `@nestjs/jwt`. It handles EdDSA, JWKS and strict claim validation directly, has no
dependencies, and is the reference JOSE implementation for JavaScript.

### 4.5 What "a small auth guard" means (decision D)

In NestJS, a **guard** is a class with one method, `canActivate(context)`, which runs before a route handler and
returns true (continue) or throws (401/403). The proposal:

1. A global `AuthGuard`, registered once for the whole app, so **every route requires a valid access token by
   default**. Forgetting to protect a new endpoint fails safe.
2. A `@Public()` decorator marks the few routes that don't (login, register, health, JWKS). The guard reads that marker
   and skips the check.
3. For everything else, it reads `Authorization: Bearer <token>` and verifies it with `jose` (signature, `alg`
   pinned, `iss`, `aud`, `exp` with 30 s clock tolerance). It attaches `{ userId, sessionId, role }` to the request,
   and a `@CurrentUser()` parameter decorator hands that to handlers.
4. A `@Roles('admin')` decorator plus a check in the same guard for role-restricted routes.

That's about 60 lines with unit tests. **Passport**, the common alternative, wraps the same steps in a "strategy"
abstraction designed for apps juggling many login methods (Google, GitHub, SAML…). With one method, it adds
indirection without adding security, and hides the part interviewers ask about: how the token is actually verified.

## 5. API contracts and OpenAPI (T010)

Decision A, recorded in ADR-002.

- Request and response schemas are Zod schemas in `packages/shared/src/` (e.g. `auth.ts`, `drones.ts`), exported with
  their inferred types.
- Controllers use NestJS 12's native support: `@Body({ schema: LoginRequestSchema })` with the global
  `StandardSchemaValidationPipe` validates input. `@SerializeOptions({ schema })` with the
  `StandardSchemaSerializerInterceptor` validates output, so the API can't leak a field (like `password_hash`) that
  isn't in the response schema.
- `@nestjs/swagger` 12 converts the same schemas to OpenAPI, served at `/docs` (outside production).
- `pnpm --filter @drone/api openapi:generate` writes `apps/api/openapi.json`. CI regenerates it and fails if the
  committed file differs, so API changes show up in review as a readable diff.
- The typed API client is generated from `openapi.json` in week 6, when the web app first needs it.

## 6. Testing: what we test and how

| Layer       | Tool                                    | Runs against                                                              | Example                                                                     |
| ----------- | --------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Unit        | Vitest                                  | Pure functions, no I/O                                                    | Env validation, password policy, rotation decision logic                    |
| Integration | Vitest + **Testcontainers** Postgres    | Real Postgres 16 with migrations applied                                  | Unique email, cascade deletes, partition routing, `ON CONFLICT` idempotency |
| End-to-end  | Vitest + **supertest** + Testcontainers | The whole NestJS app booted in-process, real Postgres, real HTTP requests | Register → login → refresh → reuse detected → session revoked               |

**Today's e2e test** (`apps/api/test/health.e2e-spec.ts`) boots the full app, sends a real `GET /health`, and checks
the response against the shared Zod schema. That's the pattern every e2e test follows: **assert status codes and
validate every response body against the published contract**. This catches the class of regression where code
compiles but the API's actual behaviour or shape drifts.

**Testcontainers** starts a throwaway Postgres container per test run (Docker locally, and on GitHub's Ubuntu runners
in CI), applies the real migrations, and destroys it afterwards. Tests never share state with your dev database.

**What e2e doesn't cover:** browsers and UI (Playwright in week 6), and real network and infrastructure (a smoke test
against the deployed staging environment in week 9).

**Why this suits AI-generated code:** the scenarios below are written in plain language **before** the
implementation, and you review them. Each becomes one test whose name starts with its ID, so `grep -r "AUTH-07"`
finds it. The code isn't done until those tests pass in CI. You review the behaviour list; the tests hold the code to
it.

### E2E scenarios (week 2)

| ID      | Scenario                                                                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AUTH-01 | Register with a valid email and password → 201, tokens returned, response matches schema, no `password_hash` in body                                                                             |
| AUTH-02 | Register with an email that exists (different case) → 409                                                                                                                                        |
| AUTH-03 | Register with a too-short or common password → 400 with a field-level error                                                                                                                      |
| AUTH-04 | Login with correct credentials → 200, access token verifies against the JWKS endpoint                                                                                                            |
| AUTH-05 | Login with a wrong password and with an unknown email → identical 401 body                                                                                                                       |
| AUTH-06 | 5 failed logins → 429; correct password also refused until the lock expires; an unknown email gets the identical sequence of responses                                                           |
| AUTH-07 | Refresh with a valid token → new pair; old refresh token marked used                                                                                                                             |
| AUTH-08 | Reuse an already-rotated refresh token (outside the grace window) → 401 and the session's newest token also stops working                                                                        |
| AUTH-09 | Refresh with an expired or unknown token → 401, including a forgiven retry or a retired sibling whose idle expiry has passed                                                                     |
| AUTH-10 | Logout → that session's refresh token stops working; other sessions unaffected                                                                                                                   |
| AUTH-11 | Logout-all → every session's refresh token stops working                                                                                                                                         |
| AUTH-12 | Protected route without a token, with a malformed token, with an expired token, with a token signed by another key, and with `alg: none` → 401 each                                              |
| AUTH-13 | `GET /auth/me` with a valid token → current user only                                                                                                                                            |
| AUTH-14 | Rate limit: more than N auth requests per minute from one IP, shared across all `/auth` endpoints and counting invalid-token requests → 429                                                      |
| AUTH-15 | Retry of the just-rotated token inside the grace window → 200 with a fresh token; the earlier successor still works (nothing is deleted)                                                         |
| AUTH-16 | Concurrent refreshes of the same token → all 200, no deadlock, every returned token usable. Racing the previous and the current token → no 5xx, but may end the session (it looks like a replay) |
| AUTH-17 | Replaying an older ancestor inside the grace window, or a retired sibling after it → 401 and the session is revoked, also with a frozen or backwards clock                                       |
| AUTH-18 | `logout-all` with the access token of an already revoked session → 401, sessions created later are untouched                                                                                     |
| AUTH-19 | 12 parallel wrong-password logins for one email → exactly five are evaluated (401) and seven refused (429); the lock is set with the count                                                       |
| AUTH-20 | `bearer`, `BEARER` and `Bearer` followed by several spaces are all accepted                                                                                                                      |
| AUTH-21 | `logout-all` called at once from several sessions of one user → no 5xx, no deadlock; every session ends                                                                                          |
| AUTH-22 | A NUL character in the display name at registration → 400 (Postgres text can't store it)                                                                                                         |
| AUTH-23 | Logout with a token of an already revoked session → 204, and the original `revoked_at` and reason are unchanged                                                                                  |
| AUTH-24 | A password change after the session began ends its refresh tokens (401)                                                                                                                          |
| AUTH-25 | Login failures older than the 24-hour window are forgotten; recent ones keep counting, with no lock before five                                                                                  |
| DRN-01  | Create a drone, then list → only the caller's drones (another user's drones never appear)                                                                                                        |
| DRN-02  | Invalid drone body (MAVLink system ID 0 or 300) → 400                                                                                                                                            |
| DRN-03  | A duplicate drone name for the same owner → 409                                                                                                                                                  |
| DRN-04  | Drone routes without a token → 401                                                                                                                                                               |
| DRN-05  | A NUL character in a drone name or model → 400 (Postgres text can't store it)                                                                                                                    |
| DRN-06  | A valid access token whose user was deleted → 401 on create, not 500                                                                                                                             |
| HLTH-01 | `GET /health` → 200 and matches schema (exists today)                                                                                                                                            |
| HLTH-03 | CORS headers are set on a 413 from the body parser, and its body matches `ErrorResponse`                                                                                                         |
| HLTH-04 | Outside production the CSP has no `upgrade-insecure-requests`                                                                                                                                    |
| PIPE-01 | A valid request is transformed by its schema (numeric strings coerced, text trimmed)                                                                                                             |
| PIPE-02 | An invalid nested field → 400 with a dotted issue path through keys and array indexes                                                                                                            |
| PIPE-03 | Several problems are all reported; a body that isn't an object has an empty path                                                                                                                 |
| RET-01  | Response fields the schema doesn't declare never reach the client (raw body checked)                                                                                                             |
| ERR-01  | HTTP exceptions with string and array messages use the `ErrorResponse` shape                                                                                                                     |
| ERR-02  | An unexpected error is a generic 500: details are logged, never returned                                                                                                                         |
| ERR-03  | An unknown route is a 404 in the `ErrorResponse` shape                                                                                                                                           |
| DOC-01  | `GET /docs-json` contains every route above, and the committed `openapi.json` is up to date                                                                                                      |
| DOC-02  | `/health` documents its 500 response                                                                                                                                                             |

Integration tests (Testcontainers, no HTTP): DB-01 migrations apply cleanly to an empty database; DB-02 unique email
is case-insensitive; DB-03 deleting a user cascades to drones, flights, sessions; DB-04 a telemetry row lands in the
correct daily partition, and a row with no matching partition lands in `DEFAULT`; DB-05 inserting the same
`(flight_id, ts, seq)` twice with `ON CONFLICT DO NOTHING` stores one row; DB-06 the partition maintenance job creates
future partitions and drops expired ones; DB-07 the seed script is idempotent;
DB-08 the TypeScript telemetry columns match the migrated table (drizzle-kit can't check this partitioned table); DB-09 a
lost idle connection is logged and doesn't crash the process; DB-10 one failing partition step doesn't block the others
and is reported; DB-11 partition DDL gives up after `TELEMETRY_MAINTENANCE_LOCK_TIMEOUT_MS` and leaks no timeout into
the pool; DB-12 rows past retention are deleted from `DEFAULT`, newer ones stay; DB-13 the seed refuses a password over
the 128-character maximum (counted in code points); DB-14 the seed refuses a common password; DB-15 a connection error on the client the job has checked out is logged and doesn't crash the process; DB-16 a run still in progress at the next tick stays tracked, so shutdown waits for it. DB-08 to DB-16 came from review.

## 7. CI (T011): done, not yet pushed

`.github/workflows/ci.yml`, triggered on pushes to `main` and on pull requests:

- `verify` job: `pnpm install --frozen-lockfile` (fails if the lockfile is stale) → Prettier check → Turborepo `lint`,
  `typecheck`, `test`, `build` → API e2e tests. From this week it also runs the integration tests (Testcontainers works
  on GitHub's Ubuntu runners) and the OpenAPI drift check.
- `commitlint` job (PRs only): every commit message in the PR follows conventional commits.
- Runs cancel when a newer push arrives; the token has read-only permissions; 15-minute timeout. Free on a public
  repo.

**How to review:** read the workflow file (about 50 lines). After pushing, the Actions tab shows the run, and a PR
shows the checks. I'd suggest enabling branch protection on `main` (require the `verify` check) in GitHub settings,
which is a manual step.

## 8. Implementation notes (what changed from the spec, and why)

- **Grace-window retries (AUTH-15, AUTH-17):** the window (10 s) applies only to the session's most recently used
  token. A retry gets a new token and nothing is deleted, so a response that already reached the client stays valid;
  rotating a token marks the session's other unused tokens as used. Replaying an older ancestor, or any token after
  the window, revokes the session. Refresh runs under a row lock on the session (AUTH-16). See the ADR-003 update.
- **Reuse revocation commits before the 401.** The refresh transaction returns an outcome, and the error is thrown
  after commit. Throwing inside the transaction would roll the revocation back.
- **Response serialization strips undeclared fields.** Mutation-tested: adding `passwordHash` to the user DTO
  still passes AUTH-01, because the schema serializer removes it.
- **Mutation testing** of the security paths. Each of these deliberate breakages makes a test fail: no session
  revocation on reuse (AUTH-08), no failure recording (AUTH-06), no issuer, audience or type check (AUTH-12),
  idempotency key with an extra column (DB-05), off-by-one retention boundary (unit test).
- **`db:check` in CI** fails if the Drizzle schema changes without a committed migration. Verified by adding a
  column without a migration (exit 1).
- **Install scripts denied** for transitive dependencies (`allowBuilds` in `pnpm-workspace.yaml`); nothing needed them.
- **Common-password list:** 10,000 most common passwords of 15+ characters from SecLists (MIT), in
  `apps/api/src/auth/common-passwords.txt`.
