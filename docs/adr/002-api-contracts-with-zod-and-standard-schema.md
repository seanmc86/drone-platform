# ADR-002: API contracts with Zod and NestJS Standard Schema support

Status: accepted · 2026-12-08 · Tracker: T010 · Related: ADR-001 (update of 2026-12-08)

## Context

The API, web app, mobile app and telemetry bridge all exchange the same data shapes. I want one definition per shape
that gives me compile-time types, runtime validation of requests and responses, and OpenAPI documentation from which
I can generate a typed client. The shared package already uses Zod (ADR-001).

In ADR-001 I assumed this needed a third-party Zod/NestJS bridge that didn't support NestJS 12 yet. That turned out to
be wrong: NestJS 12 supports Standard Schema natively (details in ADR-001's update).

## Options

1. **Class-based DTOs** (`class-validator` + `@nestjs/swagger` decorators): the classic NestJS approach. Each shape is
   defined twice, as a Zod schema for clients and as a decorated class for the API, and the two can drift.
2. **`nestjs-zod`**: popular bridge library, but it declares support only up to NestJS 11.
3. **Own bridge**: a custom pipe, decorators and OpenAPI conversion. It works, but it's code I'd have to maintain.
4. **NestJS 12 native Standard Schema support**: `@Body({ schema })`, `StandardSchemaValidationPipe`,
   `@SerializeOptions({ schema })`, and `@nestjs/swagger` 12 generating OpenAPI from the same schemas.

## Decision

Option 4. Zod schemas in `packages/shared` are the single source of truth for every request and response.

- Requests are validated by the global `StandardSchemaValidationPipe`.
- Responses go through the schema serializer, so fields that aren't in the response schema (password hashes,
  internal flags) can't leak by accident.
- OpenAPI is generated from the same schemas and committed as `apps/api/openapi.json`. CI fails if it's stale, so
  every API change appears as a reviewable diff.
- API contracts are deliberately separate from database rows (no deriving API schemas from Drizzle tables). The API
  shape and the storage shape change for different reasons.

## Consequences

- One definition per shape, with no duplication and no third-party bridge to wait on.
- Clients (web in week 6, mobile in week 7) get a typed client generated from `openapi.json`, plus the same Zod
  schemas for form validation.
- I depend on a new NestJS feature. If I hit a gap (e.g. an OpenAPI edge case), `@nestjs/swagger` accepts a custom
  `standardSchemaConverter`, so the fallback is local and small.
- Response validation costs a little CPU per request. If week 12 shows it matters on hot paths (it shouldn't for
  JSON APIs; telemetry ingest is batched), it can be turned off per route.
