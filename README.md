# Drone Telemetry Platform

Real-time telemetry platform: a simulated PX4 drone streams MAVLink into a TypeScript backend that stores,
streams and alerts on flight data. Work in progress; see `docs/adr/` for design decisions.

## Layout

| Path              | Purpose                         |
| ----------------- | ------------------------------- |
| `apps/api`        | NestJS API                      |
| `apps/web`        | Next.js dashboard (week 6)      |
| `apps/mobile`     | Expo app (week 7)               |
| `packages/shared` | Zod schemas and shared types    |
| `docs/adr`        | Architecture decision records   |
| `docs/specs`      | Weekly specs and test scenarios |
| `docs/journal.md` | Plain-language weekly journal   |

## Getting started

Requires Node 22+ (`.nvmrc` pins 26) and pnpm 12.

```sh
pnpm install
docker compose up -d postgres
cp apps/api/.env.example apps/api/.env
pnpm --filter @drone/api keys:generate     # paste the output into apps/api/.env
pnpm --filter @drone/api db:migrate
SEED_DEMO_PASSWORD='choose-a-long-passphrase' pnpm --filter @drone/api db:seed   # demo@example.com
pnpm dev                                   # API on http://localhost:3000, docs on /docs
```

## Tests

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm build   # unit tests, no Docker needed
pnpm --filter @drone/api test:int                        # database integration tests (Testcontainers)
pnpm --filter @drone/api test:e2e                        # whole API over HTTP against real Postgres
pnpm --filter @drone/api openapi:check                   # committed openapi.json is up to date
pnpm --filter @drone/api db:check                        # committed migrations match the schema
```

Integration and e2e tests need Docker running; each test file gets its own freshly migrated database.
Test names start with scenario IDs from `docs/specs/` (e.g. `AUTH-08`), so a search finds both.

## Local infrastructure

```sh
docker compose up -d postgres                 # Postgres 16 + pgvector on :5432
docker compose --profile tools up -d pgadmin  # pgAdmin on http://localhost:5050
docker compose --profile sim up -d sitl       # PX4 SITL (SIH quadcopter), headless
pnpm sitl:probe 14540 10                      # count MAVLink messages arriving on udp/14540
```

PX4 sends MAVLink to the host on udp/14550 (GCS link, e.g. QGroundControl) and udp/14540 (offboard/API link).
