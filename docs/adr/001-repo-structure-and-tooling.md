# ADR-001: Repo structure and tooling

Status: accepted · 2026-12-05

## Context

I'm building a telemetry platform with an API, a web dashboard, a mobile app and shared contracts. I want one
repo where a schema change shows up in every consumer immediately, and a setup a reviewer can clone and run
with a few commands. I'm new to server-side Node, so I'd rather use boring, well-documented tooling than clever
tooling.

## Options

- **Monorepo tooling:** pnpm workspaces + Turborepo; Nx; separate repos per app.
- **Linting:** ESLint with typescript-eslint; oxlint (the Nest 12 scaffold default).
- **Module format:** ESM everywhere; CommonJS for the API.
- **Config validation:** `@nestjs/config` with a Zod `validate` function; `nestjs-zod`; hand-rolled.

## Decision

- **pnpm workspaces + Turborepo.** Strict dependency isolation, fast installs, and Turborepo is just a task
  runner with caching. Nx does more than I need and would be one more thing to explain.
- **ESM everywhere**, TypeScript `module: nodenext`. Nest 12 is ESM-only, and the shared package is consumed by
  Next.js and Expo, which are ESM-first.
- **ESLint (`strictTypeChecked`) + Prettier.** Type-aware rules catch real bugs (floating promises, unsafe
  `any`) and ESLint is the tool reviewers expect to see. oxlint is faster; I'll revisit if lint time hurts.
- **Zod everywhere**, including env validation via `@nestjs/config`'s `validate` hook. The process refuses to
  boot on bad config and reports every invalid variable at once. I'm not adopting `nestjs-zod` yet: it doesn't
  declare Nest 12 support, and I'd rather decide on DTO tooling in week 2 when I need OpenAPI.
- **Vitest** for unit and e2e tests (Nest 12's default), Testcontainers for anything touching Postgres.
- **TypeScript 6.0, pinned to `~6.0`.** TypeScript 7 is released but `typescript-eslint` doesn't support it yet.
- **Conventional commits** enforced by commitlint, with Husky and lint-staged for formatting on commit.
- **Docker Compose** for local infrastructure: Postgres 16 with pgvector (same extension I'll use on RDS) and
  pgAdmin behind a `tools` profile.
- `apps/web` and `apps/mobile` stay empty until weeks 6 and 7; scaffolding them early would only add noise.

## Consequences

- One `pnpm install` and `pnpm dev` gets a new contributor running; CI will run the same Turborepo tasks.
- ESM means `.js` extensions in relative imports and a few tools needing config. I accept that.
- Shared package must be built before dependants typecheck; Turborepo's `^build` dependency handles it.
- I own the (small) Zod/Nest glue code instead of depending on a library that lags Nest releases.
