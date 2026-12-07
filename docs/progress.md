# Progress log

## Week 1: Monorepo and SITL (done 2026-12-07)

**Done:** T001–T006.

- pnpm + Turborepo monorepo, strict TS, ESLint/Prettier, Husky + lint-staged + commitlint.
- NestJS 12 API: `GET /health` (contract in `packages/shared`), Zod-validated env that fails fast at boot.
- Docker Compose: Postgres 16 + pgvector (healthy, `vector` 0.8.7), pgAdmin (`tools` profile).
- PX4 SITL: official `px4io/px4-sitl:v1.18.0` image (SIH physics, headless, no Gazebo), `sim` profile.
  Confirmed with a raw UDP probe: ~400 MAVLink v2 frames/s on udp/14540 and ~350/s on udp/14550, zero CRC
  failures, valid GLOBAL_POSITION_INT (home 47.3977, 8.5456) and SYS_STATUS (16.2 V, 100%).
- ADR-001: repo structure and tooling.

**Findings worth keeping**

- On Docker Desktop (macOS) the PX4 image rewrites its MAVLink target to `host.docker.internal`, so the host
  just listens: no port mapping is needed for telemetry.
- PX4 needs a TTY in Docker, or its shell spins on stdin EOF and writes megabytes of `pxh>` prompts to the log.
- SIH physics is simpler than Gazebo but plenty for a telemetry platform, and far lighter to run and load test.

**Open**

- GitHub repo not yet created or pushed.

## Week 2: Core API, auth, CI (next)

T007–T011. Decisions to raise: DTO/OpenAPI tooling for Nest 12 (`nestjs-zod` lags Nest 12), refresh-token
storage and rotation strategy.
