# Drone Telemetry Platform

Real-time telemetry platform: a simulated PX4 drone streams MAVLink into a TypeScript backend that stores,
streams and alerts on flight data. Work in progress; see `docs/adr/` for design decisions.

## Layout

| Path              | Purpose                       |
| ----------------- | ----------------------------- |
| `apps/api`        | NestJS API                    |
| `apps/web`        | Next.js dashboard (week 6)    |
| `apps/mobile`     | Expo app (week 7)             |
| `packages/shared` | Zod schemas and shared types  |
| `docs/adr`        | Architecture decision records |

## Getting started

Requires Node 22+ (`.nvmrc` pins 26) and pnpm 12.

```sh
pnpm install
cp apps/api/.env.example apps/api/.env
pnpm dev          # API on http://localhost:3000/health
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Local infrastructure

```sh
docker compose up -d postgres                 # Postgres 16 + pgvector on :5432
docker compose --profile tools up -d pgadmin  # pgAdmin on http://localhost:5050
docker compose --profile sim up -d sitl       # PX4 SITL (SIH quadcopter), headless
pnpm sitl:probe 14540 10                      # count MAVLink messages arriving on udp/14540
```

PX4 sends MAVLink to the host on udp/14550 (GCS link, e.g. QGroundControl) and udp/14540 (offboard/API link).
