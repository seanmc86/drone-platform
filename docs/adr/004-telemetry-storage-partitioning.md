# ADR-004: Telemetry stored in a time-partitioned Postgres table

Status: accepted · 2026-12-08 · Tracker: T007 (moved forward from T018) · Spec: `docs/specs/week-02-core-api-auth-ci.md` §3.2

## Context

Telemetry is the platform's high-volume data: several samples per second per drone, append-only, always queried by
time range, and mostly worthless after a few weeks. TimescaleDB would automate time-series storage, but RDS doesn't
support it. The brief already fixes native Postgres partitioning and BRIN indexes; this ADR records when and how.

## Options

1. Partition from the first migration (week 2).
2. Plain table now, convert to partitioned in week 4.
3. Never partition: plain table, BRIN index, batched `DELETE` for retention.

## Decision

Option 1. `telemetry_points` is `PARTITION BY RANGE (ts)` with **daily** partitions from the first migration.

- **Primary key `(flight_id, ts, seq)`.** Postgres requires unique constraints on a partitioned table to include the
  partition key. It's also the idempotency key: a retried sample has the same `ts` and `seq`, so
  `ON CONFLICT DO NOTHING` drops duplicates.
- **BRIN index on `ts`** for cross-flight time scans, at a tiny fraction of a B-tree's size.
- **Maintenance job in the API.** At startup and hourly, it creates partitions 7 days ahead and drops partitions older
  than `TELEMETRY_RETENTION_DAYS` (default 30). It takes a Postgres advisory lock, so several API instances don't race.
- **A `DEFAULT` partition** catches rows with no matching day, so a missed job never loses data. It should stay empty;
  an alarm is added in week 11. Rows in it that are already past retention are deleted by the job in bounded batches,
  and newer rows stay and are logged as a warning, because they mean routing went wrong.
- **Created by a hand-written SQL migration**, because drizzle-kit can't declare partitioned tables. The table is
  still declared in TypeScript for typed queries, but kept out of drizzle-kit's diff.

## Consequences

- Retention is a metadata operation (dropping a partition), not a slow `DELETE` that bloats the table.
- Queries with a time filter read only the relevant days.
- Each maintenance step runs in its own transaction with a bounded lock wait (`TELEMETRY_MAINTENANCE_LOCK_TIMEOUT_MS`,
  default 5 s). One failing step doesn't block the rest, and failures are logged.
- Partition creation is now something that can fail, and it must be monitored. The default partition turns that
  failure into a warning instead of lost data, but a non-empty default partition blocks creating that day's partition
  until its rows are moved.
- At portfolio scale a plain table would have performed fine. The value is in retention and in operating the pattern
  properly. I'll check the numbers in the week 12 load test.
- The foreign key from telemetry to flights costs one index lookup per row. I'm keeping it for integrity; the load
  test will show whether it matters.
