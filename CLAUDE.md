# Drone Telemetry Platform: agent context

Read this first. It is the shared context for any Claude session (VS Code, CLI, Desktop) working on this repo.

- **Brief (local only, gitignored):** `drone-platform-project-brief.md`: goals, fixed decisions, open decisions, 14-week plan, how I want you to work.
- **Tracker (local only, gitignored):** `drone-platform-tracker.xlsx` (sheet `Tasks`, IDs T001…). Task IDs in commits and notes refer to it.
- **Journal:** `docs/journal.md`: plain-language weekly write-up (what was built, why, how it fits, project status).
  Add a section at the end of every week, and update the "Where each piece stands" table.
- **Private presentation notes (local only, gitignored):** `private/presenting-this-project.md`: pitch, talking
  points, likely interview questions, and a "prove it to yourself" list. Add a section at the end of every week.
- **Decisions:** `docs/adr/`. Check before re-opening a decision that's already been made.

## Working agreement (summary of the brief)

- Plan each week first; wait for my OK on anything with real trade-offs. Be critical of weak choices.
- Strict TypeScript, tests for non-trivial logic, Testcontainers for data, small conventional commits.
- ADR (in my voice, short) for every significant decision. Never commit secrets. Flag anything that costs money.

## Toolchain and commands

- Node 26 via nvm (`.nvmrc`), pnpm 12, Turborepo. ESM everywhere (`.js` extensions in relative imports).
- TypeScript pinned `~6.0` (typescript-eslint doesn't support TS 7 yet). NestJS 12, Zod 4, Vitest.
- `pnpm lint | typecheck | test | build` from the root; `pnpm --filter @drone/api test:e2e`.
- `docker compose up -d postgres`, `--profile tools` for pgAdmin, `--profile sim` for PX4 SITL.
- `pnpm sitl:probe [port] [seconds]` counts MAVLink frames arriving from SITL.
