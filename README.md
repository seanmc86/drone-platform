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
