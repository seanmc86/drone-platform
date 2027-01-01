# Drone Telemetry Platform: agent context

Read this first. It is the shared context for any Claude session (VS Code, CLI, Desktop) working on this repo.

- **Brief (local only, gitignored):** `drone-platform-project-brief.md`: goals, fixed decisions, open decisions, 14-week plan, how I want you to work.
- **Tracker (local only, gitignored):** `drone-platform-tracker.xlsx` (sheet `Tasks`, IDs T001…). Task IDs in commits and notes refer to it.
- **Journal:** `docs/journal.md`: plain-language weekly write-up (what was built, why, how it fits, project status).
  Add a section at the end of every week, and update the "Where each piece stands" table.
- **Private presentation notes (local only, gitignored):** `private/presenting-this-project.md`: pitch, talking
  points, likely interview questions, and a "prove it to yourself" list. Add a section at the end of every week.
- **Decisions:** `docs/adr/`. Check before re-opening a decision that's already been made.
- **Review guidelines:** `docs/engineering/review-guidelines.md`: adversarial checklist, independent review before a PR,
  how to review and respond to review. Tool-neutral: the same rules apply to Claude, Copilot and humans.
- **Weekly specs:** `docs/specs/week-NN-*.md`, written and reviewed **before** implementation: tasks with tracker IDs,
  decisions (open or approved), data model, e2e scenario IDs.

## Branches and pull requests

- Never commit to `main` directly; everything lands through a pull request with green CI.
- Keep PRs narrow and focused on one concern (e.g. "database layer", "auth", "OpenAPI"), not one branch per
  week. Each PR must pass every check on its own, so the suite is verified step by step and a human can
  reasonably review it. Stack PRs when one depends on another, and say so in the description.
- PR descriptions list the tracker IDs, the scenario IDs covered, and how to verify locally.

## Before opening a pull request

- From week 3 on, every spec has a "failure and abuse cases" section (concurrency, replay, hostile input, lifecycle, failure), with
  scenario IDs and tests like any other scenario.
- Every branch gets a review from a **new subagent** (fresh context: it sees only the diff, the spec and the checklist
  in `docs/engineering/review-guidelines.md`) before its PR is opened. Report it in the PR description under
  "Pre-PR review": reviewer, commit SHA, findings, how each was resolved. A change after the review means re-run it.
- Push and open PRs without asking, unless something blocks on my decision. Don't open PRs as drafts. Copilot
  reviews the PR; a new agent triages its comments, fixes or rebuts each, and replies in the thread before resolving.
- This is guidance, not enforced by a hook.

## Traceability (so claims are verifiable by searching the repo)

- Never report a task as done unless the repo shows it: the spec's status table is updated and the work is committed.
- Every commit carries a `Refs: Txxx` trailer. Every e2e/integration test name starts with its scenario ID from the
  spec (e.g. `AUTH-07`), so `grep -r AUTH-07` finds both the spec line and the test.
- ADRs are numbered in the order written. When a decision changes, add a dated "Update" section to the original
  ADR (initial assumption → what changed) and cross-reference the new ADR; never silently rewrite history.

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
