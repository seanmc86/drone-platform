# Review guidelines

For everyone who writes or reviews code here: the maintainer, Claude, Copilot, and anyone else. The rules are
tool-neutral on purpose. `CLAUDE.md` and `.github/copilot-instructions.md` point here.

## Why this exists

The week 2 pull requests were written spec-first, with tests for every scenario, and still drew about 25 valid review
findings across pull requests #3 to #10: token-rotation races, Unicode length counting, middleware order, a missing pool error handler. Tests written
from a spec prove the spec; they don't find what the spec left out. Checking your own work has blind spots that match
the ones you wrote the code with. So:

1. Specs list failure and abuse cases, not only the happy path.
2. Every branch gets an independent review before its pull request is opened.
3. Reviewers verify a claim before asserting it.

## Before opening a pull request (author)

1. **Write the failure and abuse cases first.** Each weekly spec (from week 3 on) has a section for them, with scenario IDs
   like any other scenario. Use the checklist below to find them.
2. **Run an independent review, every time.** A fresh-context reviewer (a separate agent or person that sees only the
   diff, the spec and this checklist, never the author's reasoning) reviews the branch's diff against the checklist
   below and reports findings (for Claude: a new subagent each time, never a reused one). Size doesn't matter; a
   one-line fix gets one too. The author fixes or rebuts each finding
   with evidence, and re-runs the review if the code changes materially.
3. **Open the PR and let the automated reviewer (Copilot) run.** Don't hold the PR back as a draft for it. A new
   reviewer session, not the author's, triages Copilot's comments, fixes or rebuts each one, and replies in the
   comment thread before resolving it.
4. **Report it** in the PR description under "Pre-PR review": the reviewer, the commit SHA reviewed, what was found and
   how each finding was resolved; fill in the Copilot line once it has run. A change made after a review means it must
   be re-run. Push and open the PR as ready (not draft) without asking; ask only when something needs the
   maintainer's decision.
5. **Keep risky logic in small PRs.** Authentication, rotation, locking and similar code gets its own PR, apart from
   plumbing.

## Adversarial checklist

For each new endpoint, module or job, ask:

- **Concurrency.** What if two of these run at once, including for the same user, token or row? Where are the locks, and
  in what order are they taken? Is a check-then-act sequence done in one atomic statement or under a lock?
- **Sequence.** What if calls arrive out of order, or a step is replayed late (A, B, C, then A again)?
- **Hostile input.** Unicode beyond the BMP (emoji), NUL characters, CRLF, very long or empty values, case differences,
  repeated separators. Lengths are counted in Unicode code points (what JSON Schema's `maxLength` counts): not UTF-16 units, and not grapheme
  clusters. Will the database accept what validation accepted?
- **Lifecycle.** What eventually deletes this data? Every table, counter and buffer that grows needs an owner for its
  cleanup, or a written decision to defer it.
- **Failure.** What happens when a dependency restarts or errors: the database pool (an `error` event with no listener
  crashes the process), a lock wait, a partial batch? Does one failing step block the steps after it?
- **Framework behaviour.** Anything you believe about a library (default keys, middleware order, header handling) is
  checked by a test or by reading its source, not by memory.
- **Spec against test.** Does each test prove the whole claim of its scenario, or only the easy part of it?
- **Environment.** Line endings (CRLF, BOM, trailing blanks in files loaded from disk), time zones, locales, platforms
  (CI runs Linux; developers may not).
- **Defaults and edges.** What lands in a default or catch-all (default partitions, fallback branches), and who looks?
- **Identity that outlives its record.** A token, session or cache entry can outlive the user or session it names
  (stateless tokens are valid until they expire). What happens when a write using it hits a foreign key or an
  authorization check?
- **Ownership and enumeration.** Can user A read or change user B's resource? Do responses, status codes or timing
  reveal whether an account or id exists?
- **Heavy operations.** DDL and maintenance jobs: bounded lock waits (`lock_timeout`), no long transactions, safe to
  run while live traffic continues, and safe to run twice.
- **Resources and limits.** Body sizes, page sizes, unbounded queries, rate limits, retries. Are retries idempotent?
- **Secrets and leakage.** Passwords, tokens or personal data in logs, error messages and responses.
- **Clock.** Expiry, skew and UTC. Is `now` read once, and at the right moment (after a lock is held, not before)?
- **Standards.** HTTP and other specs often allow more than the common case (case-insensitive schemes, repeated spaces).

## Reviewing a pull request (reviewer, human or automated)

- **Verify before asserting.** Read the code the claim depends on. If CI exercised the path and passed, a claim that
  it "may fail" needs evidence that outweighs a green run.
- **Say how it fails.** Give a concrete input or sequence and the wrong result. Skip style preferences that Prettier
  and ESLint already settle.
- **Respect recorded decisions.** Things in `docs/adr/` are deliberate. Raise an ADR's consequences if they're worse
  than it says, but don't re-open the decision as a defect. Known gaps an ADR names are not findings.
- **Project conventions that look odd but are intended:**
  - Relative imports end in `.js` (ESM).
  - Commit messages carry a `Refs: Txxx` trailer, and test names start with a scenario ID from the spec.
  - The partitioned telemetry table is created by a hand-written SQL migration and is kept out of `drizzle-kit`'s diff
    (ADR-004).
  - `apps/api/openapi.json` is generated and committed; CI fails if it's stale.
  - `pnpm-lock.yaml` and Drizzle snapshot files are generated.
- **Prioritise.** Security, data loss and crashes first, then correctness, then maintainability.

## Responding to review comments (author)

Check each comment against the code. For every one, either fix it, or reply with the reason and the evidence for
disagreeing. Don't dismiss a comment silently. When a comment is wrong in a way that will recur, add the lesson to
this document.

## Pre-PR review section (copy into the PR description)

```
### Pre-PR review
- Reviewed commit: <sha>
- Independent review (fresh context, against the checklist): <reviewer, findings, how resolved>
- Automated (Copilot) review: <findings, how resolved; filled in after it runs>
```

## Lessons added from review

| Date       | Source          | Lesson                                                                                                                        |
| ---------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 2027-01-01 | Copilot, PR #10 | Claimed the blocked esbuild install script would break `db:check`; CI had passed those very steps. Check the green run first. |
