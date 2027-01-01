# Project journal

A running, plain-language record of what's been built each week, what each piece is for, and how it fits into
the whole system. Updated at the end of every week. Design decisions themselves live in [`adr/`](adr/); this
journal explains them in everyday terms and tracks where the project stands.

## The big picture

The platform takes live data from a (simulated) drone, stores it, shows it in real time on web and mobile, warns
people when something goes wrong, and lets them ask questions about past flights in plain English.

```text
 PX4 SITL (simulated drone)
      │  MAVLink over UDP: the drone's native "radio language"
      ▼
 Bridge service ── translates MAVLink into our own clean, versioned telemetry format
      │
      ▼
 NestJS API ──► Postgres (telemetry history, users, flights; pgvector for AI search)
      │   │
      │   └──► SQS queue ──► Worker (alert rules: low battery, geofence, link loss)
      ▼
 WebSocket ──► Web dashboard (Next.js + map)   and   Mobile app (Expo)
      │
 LLM layer: flight summaries and natural-language questions over the data
```

Everything is TypeScript, and every piece runs on a laptop with one command. Later it all runs on AWS,
defined in Terraform, deployed by GitHub Actions.

### Where each piece stands

| Piece                 | What it is                                       | Status (end of week 2)                              |
| --------------------- | ------------------------------------------------ | --------------------------------------------------- |
| Monorepo + tooling    | One repo holding every app, with shared rules    | ✅ Built; CI runs every check on each PR            |
| `packages/shared`     | Data contracts (Zod schemas) every app agrees on | ✅ Auth, drones, errors, health                     |
| `apps/api` (NestJS)   | The backend server                               | ✅ Auth, drones, OpenAPI docs, partition job        |
| Postgres              | The database                                     | ✅ 8 tables incl. partitioned telemetry, migrations |
| PX4 SITL (Docker)     | The simulated drone                              | ✅ Running, telemetry proven                        |
| Bridge service        | MAVLink → our telemetry format                   | Week 3                                              |
| Ingestion + storage   | Receiving and saving telemetry efficiently       | Week 4 (table ready)                                |
| Real-time streaming   | Pushing live data to clients                     | Week 5                                              |
| Web dashboard         | Map, charts, flight replay                       | Week 6                                              |
| Mobile app            | Live flight and history on a phone               | Week 7                                              |
| AWS + CI/CD           | Hosting, deployment pipeline                     | Weeks 8–9 (CI done)                                 |
| Alerts, observability | Warnings, dashboards, runbook                    | Weeks 10–11                                         |
| Load testing          | Finding and fixing the limits                    | Week 12                                             |
| AI layer              | Summaries and natural-language queries           | Week 13                                             |

---

## Week 1: Foundations (monorepo and simulated drone)

**Goal:** have a solid, professional base to build on, and prove the riskiest assumption (that a simulated drone
can stream real telemetry to my laptop) before investing weeks into code that depends on it.

### What was built, and why

**1. The monorepo (pnpm workspaces + Turborepo)**

- _What:_ one Git repository holding the API, web app, mobile app and shared code as separate packages.
- _Why:_ all four parts talk to each other through the same data shapes. In one repo, changing a shape breaks
  the build everywhere it matters, immediately, instead of in production. pnpm installs packages fast and strictly
  (a package can only use what it declares). Turborepo runs tasks (build, test, lint) across packages in the right
  order and skips work that hasn't changed.
- _Fits in:_ it's the container everything else lives in. CI (week 2) will run the same commands I run locally.

**2. Code-quality guardrails (strict TypeScript, ESLint, Prettier, Git hooks)**

- _What:_ the strictest sensible TypeScript settings, a linter that understands types, automatic formatting, and
  hooks that format code and check commit messages before each commit.
- _Why:_ catches whole classes of bugs (e.g. forgetting to `await`, or reading an array item that might not exist)
  before they run. Conventional commit messages (`feat:`, `fix:`, `docs:`) make the history readable for anyone
  reviewing the repo, and that will include interviewers.
- _Fits in:_ every line of code written from now on passes through these checks.

**3. The API skeleton (NestJS)**

- _What:_ the backend server, currently with a single `GET /health` endpoint that reports it's alive, plus
  configuration loading.
- _Why:_ NestJS gives a clear structure (modules, controllers, dependency injection) that scales to auth,
  ingestion, WebSockets and workers without becoming a tangle. The health endpoint is what AWS's load balancer
  will call (week 9) to decide whether the server is fit to receive traffic.
- _Config validation:_ on start-up, the server checks every environment variable (port, database URL, etc.)
  against a Zod schema. If anything is missing or wrong, it refuses to start and lists every problem at once.
  Failing loudly at boot beats failing mysteriously at 3am on the first request that touches the bad value.
- _Fits in:_ every backend feature (auth, ingest, streaming, alerts, AI) becomes a module inside this app.

**4. The shared package (`packages/shared`)**

- _What:_ Zod schemas describing the shape of data that crosses boundaries. Today: just the health response.
- _Why:_ one definition gives both a TypeScript type (checked at compile time) and a validator (checked at
  runtime). The API, web, mobile and bridge will all import the same definitions, so they can't drift apart.
- _Fits in:_ this grows into the versioned telemetry schema (week 3) and the API contracts (week 2).

**5. Local infrastructure (Docker Compose: Postgres + pgAdmin)**

- _What:_ a file that starts the database (and an optional admin UI) in containers with one command.
- _Why:_ anyone can clone the repo and get an identical database in seconds, with nothing installed on their
  machine. I chose Postgres 16 with the pgvector extension because that's what will run on AWS RDS, so local
  and cloud behave the same.
- _Fits in:_ week 2 adds the tables (users, drones, flights, telemetry); week 4 makes the telemetry table
  time-partitioned for fast writes and queries.

**6. The simulated drone (PX4 SITL) and the MAVLink probe**

- _What:_ PX4 is the real open-source autopilot software that flies actual drones. "SITL" (software in the loop)
  runs that same software on a computer with a physics simulation instead of real motors. It talks MAVLink, the
  standard binary protocol drones use to report telemetry and receive commands, over UDP.
- _What I did:_ ran the official PX4 image headless in Docker and wrote a small probe that listens on UDP, decodes
  the raw MAVLink bytes, checks their checksums and prints what arrives.
- _Result:_ ~400 messages per second, zero corrupted, with real values: position, attitude, battery (16.2 V,
  100%).
- _Why this mattered:_ it was the riskiest assumption in the whole plan. If the simulator couldn't run on my Mac,
  weeks 3–14 would need a different data source. Proving it in week 1 de-risked everything downstream.
- _Fits in:_ in week 3 the bridge service replaces the probe: same data, translated into our own format and
  sent to the API.

**7. ADR-001: repo structure and tooling**

- _What:_ a one-page Architecture Decision Record explaining the tooling choices, the alternatives, and the
  trade-offs.
- _Why:_ shows reasoning, not just results. Interviewers can read why, for example, I chose ESLint over the faster
  oxlint, or why I didn't adopt a popular Zod/NestJS library.

### How week 1 fits together

The repo, guardrails and shared package are the skeleton every later week hangs off. The API and database are
the two ends that telemetry will eventually flow between, and the simulator is the source of that telemetry. The
only missing link is the bridge (week 3) and the ingestion pipeline (week 4) that connect drone → API → database.

### Things learned

- On Docker Desktop for Mac, the PX4 container sends telemetry straight to the host machine, so no port mapping
  is needed.
- PX4 expects an interactive terminal. Without one, it fills its logs with megabytes of shell prompts.
- I chose PX4's built-in "SIH" physics over the Gazebo 3D simulator: less realistic, but light enough to run many
  drones at once for load testing in week 12.

### Project status (end of week 1)

- **Schedule:** on track. Week 1 complete (T001–T006); 6 of 66 tracker tasks done.
- **Biggest risk retired:** the simulator works on this machine and streams real telemetry.
- **Not done yet:** create the GitHub repo and push (manual).
- **Next (week 2):** database tables and migrations, sign-in with JWT and refresh-token rotation, OpenAPI docs,
  and a CI pipeline on GitHub Actions.
- **Decisions coming up:** how to generate OpenAPI/DTOs on NestJS 12 (the usual library lags behind), and how to
  store refresh tokens safely.
- **Cost so far:** $0. Everything runs locally.

---

## Week 2: Core API, auth and CI

**Goal:** give the API a real database, a secure way for people to sign in, documented contracts that the web and
mobile apps can rely on, and a CI pipeline that checks all of it automatically. Detailed design:
[`specs/week-02-core-api-auth-ci.md`](specs/week-02-core-api-auth-ci.md). Decisions: ADR-002, ADR-003, ADR-004.

### What was built, and why

**1. The database schema and migrations (Drizzle)**

- _What:_ eight tables: users, drones, flights, telemetry points, and four for sign-in (sessions, refresh tokens,
  login attempts, audit events). Tables are declared in TypeScript, and every change becomes a numbered SQL
  migration file that is committed and reviewed like code.
- _Why:_ the database is the system of record, so its rules (unique emails, valid MAVLink IDs, a flight can't end
  before it starts) are enforced in the database itself, not just in the app. Reviewed migration files mean nobody
  changes a production schema by accident.
- _Fits in:_ the bridge (week 3) creates flights; ingestion (week 4) fills `telemetry_points`.

**2. Telemetry stored by day (partitioning)**

- _What:_ `telemetry_points` is split into one physical table per day. A background job creates the next week's
  tables and deletes days older than 30. A catch-all table holds anything that arrives for a day that doesn't exist
  yet.
- _Why:_ telemetry is the high-volume data. Deleting a whole day is instant, instead of a slow `DELETE` that
  bloats the table, and queries only read the days they need. Retried telemetry can't be stored twice: the key
  `(flight, timestamp, sequence)` makes duplicates harmless.
- _Fits in:_ week 4's ingest pipeline writes here; week 12's load test will show how it holds up.

**3. Sign-in (auth)**

- _What:_ register, log in, stay logged in, log out (one device or all). Passwords are stored with Argon2id (a
  deliberately slow hash). Logging in gives a short-lived **access token** (15 minutes) and a long-lived
  **refresh token** that gets swapped for a new one every time it's used.
- _Why it's built this way:_ if a refresh token is stolen and used, the real user's next refresh presents the old,
  already-swapped token. The server spots that, assumes theft, and ends that whole session's refresh tokens, so no
  new access tokens can be issued (an access token already issued keeps working for up to 15 minutes, and a retry
  of the most recent swap within 10 seconds is forgiven, because a client may simply have lost the response). Access tokens
  are signed with a private key, and anyone can check them with the public key at `/.well-known/jwks.json`, so
  other services can verify users without being able to impersonate them. Repeated wrong passwords slow down
  that email address, identically whether or not the account exists, so attackers can't use it to discover who
  has an account.
- _Secure by default:_ every endpoint requires a valid token unless explicitly marked public, so forgetting to
  protect a new endpoint fails safe.
- _Fits in:_ the web app (week 6) and mobile app (week 7) sign in here; the WebSocket gateway (week 5) checks the
  same tokens.

**4. Contracts and API documentation (Zod + OpenAPI)**

- _What:_ every request and response shape is a Zod schema in `packages/shared`. The API checks incoming
  requests against it, checks outgoing responses against it (stripping anything not declared, so internal fields
  like password hashes can't leak), and generates OpenAPI documentation from it, browsable at `/docs`.
- _Why:_ one definition instead of three that drift apart. The generated `openapi.json` is committed, so every
  API change shows up as a readable diff in review.
- _Fits in:_ week 6 generates a typed client for the web app from `openapi.json`.

**5. Tests that run against a real database**

- _What:_ tests in three layers (at the end of week 2: 66 unit across the API and shared package, 18 integration, 55 e2e; the suites grow, so run the test commands for the current count). Unit tests check pure logic. Integration tests check the database rules.
  End-to-end tests start the whole API and act like a client over HTTP. Database and e2e tests start a throwaway
  Postgres in Docker (Testcontainers), and every test file gets its own fresh copy.
- _Why:_ the e2e scenarios were written in plain language in the spec first, reviewed, then turned into tests named
  after their IDs. To check the tests actually protect us, I broke the code on purpose (for example, removing the
  issuer check on tokens). One break went unnoticed at first, which showed a missing test; that test now exists.
- _Fits in:_ every future feature follows the same pattern: scenarios in the spec, tests named after them.

**6. CI pipeline (GitHub Actions)**

- _What:_ on every pull request: formatting, lint, type checks, unit tests, build, migration and OpenAPI drift
  checks, database integration tests and e2e tests. It also checks commit messages.
- _Why:_ a change can't be merged unless all of that passes, which matters even more when some code is AI-assisted.
- _Fits in:_ week 9 extends it to deploy to AWS.

### How week 2 fits together

A client signs in through the auth endpoints and receives tokens. Every other request carries the access token,
which the global guard checks before the request reaches any code. Requests and responses are checked against the
shared contracts, and data lands in Postgres under database-enforced rules. The telemetry table is ready and waiting
for the bridge (week 3) and ingestion (week 4).

### Things learned

- NestJS 12 validates Zod schemas natively, which removed the need for a third-party library I had planned around
  (ADR-001's update records the original assumption and what changed).
- Postgres requires unique keys on a partitioned table to include the partition column. That shaped the telemetry
  idempotency key.
- Throwing an error inside a database transaction rolls back everything in it, including a security revocation
  you wanted to keep. The refresh logic decides inside the transaction and throws after it commits.
- Mutation testing (breaking code on purpose) is a quick way to find tests that look thorough but don't check
  what matters.

### Project status (end of week 2)

- **Schedule:** on track. Week 2 complete (T007–T011); 11 of 66 tracker tasks done.
- **Not done yet:** review and merge the week 2 pull requests; turn on branch protection on `main` once the first
  CI run exists.
- **Next (week 3):** spike `node-mavlink` vs MAVSDK-JS, build the bridge service that turns MAVLink into our own
  versioned telemetry format, script missions in the simulator, and decide how the bridge talks to the API (ADR-005).
- **Cost so far:** $0. Everything runs locally; GitHub Actions is free for public repos.
