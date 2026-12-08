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

## Update 2026-12-08: Zod and NestJS (see ADR-002)

**What I assumed on 2026-12-05.** Using Zod for request validation and OpenAPI in NestJS needs a third-party bridge.
The usual one, `nestjs-zod`, declares support only up to NestJS 11. My concern was being stuck between three bad
options in week 2: pin NestJS to an older major version, force-install a library outside its declared support, or
write and maintain my own bridge (validation pipe, OpenAPI conversion, response serialisation). I expected the
third, and wrote "I own the (small) Zod/Nest glue code" above.

**What I found on 2026-12-08.** NestJS 12 supports [Standard Schema](https://standardschema.dev), a shared interface
that Zod 4 implements, natively:

- `@Body({ schema })`, `@Query({ schema })` and friends, validated by the built-in `StandardSchemaValidationPipe`.
- `@SerializeOptions({ schema })` with `StandardSchemaSerializerInterceptor` for responses.
- `@nestjs/swagger` 12 converts these schemas to OpenAPI through Zod's `~standard.jsonSchema` hook. Evidence so far:
  I read the converter in `@nestjs/swagger` 12.1.3's source, and Zod 4.6.7 produces OpenAPI 3.0 schemas through that
  hook. End-to-end proof is the DOC-01 test in the week 2 spec.

**What changed.** The gap no longer exists. No bridge library and no glue code for API contracts: the framework does
it. The only Zod/Nest glue I still own is the ~20-line env validation hook in `apps/api/src/config/env.ts`. ADR-002
records the resulting decision. The last consequence above is therefore much smaller than I expected.

**Lesson.** I made the original call from the library's declared peer dependencies, which was right as a warning
sign. Checking what the new framework version itself shipped before planning around the gap would have saved a
detour.
