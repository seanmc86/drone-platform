# Instructions for code review

Full guidelines: `docs/engineering/review-guidelines.md`. The essentials:

## How to review

- Check a claim against the code before making it. If CI ran the relevant path and passed, a claim that it "may
  fail" needs strong evidence.
- For each finding, give a concrete input or sequence and the wrong result.
- Prioritise security, data loss and crashes, then correctness, then maintainability.
- Look hardest at: concurrency and lock order, out-of-order or replayed requests, Unicode and line-ending edge cases,
  data that grows without cleanup, error handling for database pools and background jobs, middleware order, tokens
  that outlive the user they name, and one user reaching another user's data.

## Things that are intentional, so don't flag them

- Relative imports end in `.js` (ESM).
- Commit trailers `Refs: Txxx` and test names starting with scenario IDs (for example `AUTH-07`) trace code to specs.
- Decisions recorded in `docs/adr/`, including self-built auth (ADR-003) and the partitioned telemetry table created
  by hand-written SQL outside `drizzle-kit` (ADR-004). Known gaps an ADR lists are not defects.
- `apps/api/openapi.json`, `pnpm-lock.yaml` and Drizzle snapshot files are generated.
- Formatting is handled by Prettier and ESLint; don't comment on style.
