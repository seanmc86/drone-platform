/**
 * Database integration tests against real Postgres (Testcontainers). Scenario IDs: week 2 spec §6.
 */
import { readFileSync } from 'node:fs';
import { type ConfigService } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { type Pool, type PoolClient } from 'pg';
import { type Env } from '../../src/config/env.js';
import { createDatabase, createPool, type Database } from '../../src/db/database.js';
import {
  drones,
  flights,
  refreshTokens,
  sessions,
  telemetryPoints,
  users,
} from '../../src/db/schema/index.js';
import { PartitionMaintenanceService } from '../../src/telemetry/partition-maintenance.service.js';
import { createTestDatabase } from '../support/database.js';

let pool: Pool;
let db: Database;

beforeAll(async () => {
  pool = createPool({
    connectionString: await createTestDatabase(),
    max: 4,
    statementTimeoutMs: 10_000,
  });
  db = createDatabase(pool);
});

afterAll(async () => {
  await pool.end();
});

function maintenance(overrides: Partial<Env> = {}): PartitionMaintenanceService {
  const values: Partial<Env> = {
    TELEMETRY_PARTITION_PREMAKE_DAYS: 2,
    TELEMETRY_RETENTION_DAYS: 30,
    TELEMETRY_MAINTENANCE_LOCK_TIMEOUT_MS: 5_000,
    ...overrides,
  };
  const config = { get: (key: keyof Env) => values[key] } as unknown as ConfigService<Env, true>;
  return new PartitionMaintenanceService(pool, config);
}

async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    // Drizzle wraps driver errors; the Postgres SQLSTATE is on the cause.
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
}

/** First row of an insert/select, failing the test loudly instead of using a non-null assertion. */
function one<T>(rows: T[]): T {
  const row = rows[0];
  if (row === undefined) throw new Error('expected at least one row');
  return row;
}

async function createFlight(email: string) {
  const user = one(
    await db.insert(users).values({ email, passwordHash: 'x', displayName: 'Test' }).returning(),
  );
  const drone = one(
    await db
      .insert(drones)
      .values({ ownerId: user.id, name: 'Drone 1', model: 'PX4 SIH quadx', mavlinkSystemId: 1 })
      .returning(),
  );
  const flight = one(
    await db.insert(flights).values({ droneId: drone.id, startedAt: new Date() }).returning(),
  );
  return { user, drone, flight };
}

function telemetry(flightId: string, ts: Date, seq: number) {
  return { flightId, ts, seq, schemaVersion: 1, latDeg: 47.397743, lonDeg: 8.545594 };
}

async function partitionOf(flightId: string, seq: number): Promise<string | undefined> {
  const result = await db.execute<{ partition: string }>(
    sql`SELECT tableoid::regclass::text AS partition FROM telemetry_points
        WHERE flight_id = ${flightId} AND seq = ${seq}`,
  );
  return result.rows[0]?.partition;
}

/** The hourly tick is private; tests drive it directly. */
function runSafely(service: PartitionMaintenanceService): Promise<void> {
  return (service as unknown as { runSafely: () => Promise<void> }).runSafely();
}

describe('database', () => {
  it('DB-01 migrations apply cleanly to an empty database', async () => {
    const tables = await db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining([
        'auth_events',
        'drones',
        'flights',
        'login_attempts',
        'refresh_tokens',
        'sessions',
        'telemetry_points_default',
        'users',
      ]),
    );
    const partitioned = await db.execute<{ relkind: string }>(
      sql`SELECT relkind FROM pg_class WHERE relname = 'telemetry_points'`,
    );
    expect(partitioned.rows[0]?.relkind).toBe('p'); // 'p' = partitioned table
    const applied = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`,
    );
    const journal = JSON.parse(
      readFileSync(new URL('../../drizzle/meta/_journal.json', import.meta.url), 'utf8'),
    ) as { entries: unknown[] };
    expect(applied.rows[0]?.count).toBe(journal.entries.length);
  });

  it('DB-02 unique email is case-insensitive', async () => {
    await db
      .insert(users)
      .values({ email: 'case@example.com', passwordHash: 'x', displayName: 'A' });
    const code = await pgErrorCode(
      db.insert(users).values({ email: 'CASE@example.com', passwordHash: 'x', displayName: 'B' }),
    );
    expect(code).toBe('23505'); // unique_violation
  });

  it('DB-03 deleting a user cascades to drones, flights, telemetry and sessions', async () => {
    const now = new Date(); // one clock read, so a run that straddles UTC midnight can't disagree with itself
    await maintenance().run(now);
    const { user, drone, flight } = await createFlight('cascade@example.com');
    await db.insert(telemetryPoints).values(telemetry(flight.id, now, 1));
    const session = one(
      await db
        .insert(sessions)
        .values({ userId: user.id, expiresAt: new Date(Date.now() + 86_400_000) })
        .returning(),
    );
    await db.insert(refreshTokens).values({
      sessionId: session.id,
      tokenHash: Buffer.alloc(32, 1),
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    await db.delete(users).where(eq(users.id, user.id));

    expect(await db.select().from(drones).where(eq(drones.id, drone.id))).toHaveLength(0);
    expect(await db.select().from(flights).where(eq(flights.id, flight.id))).toHaveLength(0);
    expect(
      await db.select().from(telemetryPoints).where(eq(telemetryPoints.flightId, flight.id)),
    ).toHaveLength(0);
    expect(await db.select().from(sessions).where(eq(sessions.userId, user.id))).toHaveLength(0);
    expect(
      await db.select().from(refreshTokens).where(eq(refreshTokens.sessionId, session.id)),
    ).toHaveLength(0);
  });

  it('DB-04 telemetry lands in its daily partition, or DEFAULT when no partition exists', async () => {
    const now = new Date();
    await maintenance().run(now);
    const { flight } = await createFlight('partition@example.com');
    await db.insert(telemetryPoints).values(telemetry(flight.id, now, 1));
    await db
      .insert(telemetryPoints)
      .values(telemetry(flight.id, new Date('2001-01-01T00:00:00Z'), 2));

    const day = now.toISOString().slice(0, 10).replaceAll('-', '');
    expect(await partitionOf(flight.id, 1)).toBe(`telemetry_points_p${day}`);
    expect(await partitionOf(flight.id, 2)).toBe('telemetry_points_default');
  });

  it('DB-05 the same (flight_id, ts, seq) inserted twice with ON CONFLICT DO NOTHING stores one row', async () => {
    const now = new Date();
    await maintenance().run(now);
    const { flight } = await createFlight('idempotent@example.com');
    const row = telemetry(flight.id, now, 42);
    await db.insert(telemetryPoints).values(row).onConflictDoNothing();
    await db.insert(telemetryPoints).values(row).onConflictDoNothing();
    const rows = await db
      .select()
      .from(telemetryPoints)
      .where(eq(telemetryPoints.flightId, flight.id));
    expect(rows).toHaveLength(1);
  });

  it('DB-08 the TypeScript telemetry columns match the migrated table', async () => {
    // drizzle-kit can't see this partitioned table (ADR-004), so this is the only check that its declaration
    // and the hand-written migration agree.
    const declared = getTableConfig(telemetryPoints).columns.map((c) => ({
      name: c.name,
      type: c.getSQLType(),
      nullable: !c.notNull,
    }));
    const actual = await db.execute<{ name: string; type: string; nullable: boolean }>(
      sql`SELECT column_name AS name, data_type AS type, is_nullable = 'YES' AS nullable
          FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'telemetry_points'`,
    );
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    expect(declared.toSorted(byName)).toEqual(actual.rows.toSorted(byName));
  });

  it('DB-09 an idle connection lost to a database restart is logged and does not crash the process', async () => {
    const errors: Error[] = [];
    const local = createPool({
      connectionString: await createTestDatabase(),
      max: 2,
      statementTimeoutMs: 10_000,
      onError: (error) => {
        errors.push(error);
      },
    });
    try {
      const { rows } = await local.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      // Kill that now-idle backend from outside, as a Postgres restart or failover would.
      await pool.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid]);
      // The pool emits 'error' asynchronously; without a listener this would throw and end the test run.
      await vi.waitFor(() => {
        expect(errors.length).toBeGreaterThan(0);
      });
      await expect(local.query('SELECT 1 AS ok')).resolves.toMatchObject({ rows: [{ ok: 1 }] });
    } finally {
      await local.end();
    }
  });

  describe('DB-06 partition maintenance', () => {
    it('DB-06 creates partitions ahead and drops ones past retention', async () => {
      // Pretend the job last ran 40 days ago, leaving old partitions behind.
      const old = await maintenance().run(new Date(Date.now() - 40 * 86_400_000));
      expect(old.created).toHaveLength(3);

      const result = await maintenance().run();
      expect(result.skipped).toBe(false);
      expect(result.dropped).toEqual(old.created);
      const names = await db.execute<{ name: string }>(
        sql`SELECT c.relname AS name FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
            WHERE p.relname = 'telemetry_points'`,
      );
      const existing = names.rows.map((r) => r.name);
      for (const name of old.created) expect(existing).not.toContain(name);
      expect(existing).toContain('telemetry_points_default');
    });

    it('DB-10 one failing step does not block the rest, and is reported', async () => {
      // A row already in DEFAULT for day +4 makes Postgres refuse to create that day's partition.
      const now = new Date();
      const blocked = new Date(now.getTime() + 4 * 86_400_000);
      const { flight } = await createFlight('default-block@example.com');
      await db.insert(telemetryPoints).values(telemetry(flight.id, blocked, 900));
      try {
        const result = await maintenance({ TELEMETRY_PARTITION_PREMAKE_DAYS: 5 }).run(now);

        const day = (offset: number) =>
          `telemetry_points_p${new Date(now.getTime() + offset * 86_400_000)
            .toISOString()
            .slice(0, 10)
            .replaceAll('-', '')}`;
        expect(result.failed).toHaveLength(1);
        expect(result.failed[0]).toContain(day(4));
        expect(result.created).toEqual(expect.arrayContaining([day(3), day(5)]));
        expect(result.created).not.toContain(day(4));
        expect(result.defaultHasRows).toBe(true);
      } finally {
        await db.delete(telemetryPoints).where(eq(telemetryPoints.flightId, flight.id));
      }
    });

    it('DB-11 gives up waiting for a table lock and does not leak the timeout into the pool', async () => {
      const holder = await pool.connect();
      try {
        // A reader holding the table keeps partition DDL waiting for its exclusive lock on DEFAULT.
        await holder.query('BEGIN');
        await holder.query('SELECT count(*) FROM telemetry_points');
        const started = Date.now();
        const result = await maintenance({
          TELEMETRY_PARTITION_PREMAKE_DAYS: 9,
          TELEMETRY_MAINTENANCE_LOCK_TIMEOUT_MS: 200,
        }).run();

        expect(result.failed.length).toBeGreaterThan(0);
        expect(result.failed[0]).toMatch(/lock timeout/i);
        expect(Date.now() - started).toBeLessThan(5_000);
      } finally {
        await holder.query('ROLLBACK');
        holder.release();
      }
      // SET LOCAL ended with its transaction: connections handed back to the pool have no timeout.
      const { rows } = await pool.query<{ lock_timeout: string }>('SHOW lock_timeout');
      expect(rows[0]?.lock_timeout).toBe('0');
    });

    it('DB-12 deletes rows past retention from DEFAULT and keeps newer ones', async () => {
      const now = new Date();
      const { flight } = await createFlight('prune@example.com');
      await db
        .insert(telemetryPoints)
        .values([
          telemetry(flight.id, new Date('2001-01-01T00:00:00Z'), 1),
          telemetry(flight.id, new Date(now.getTime() + 30 * 86_400_000), 2),
        ]);
      try {
        const result = await maintenance().run(now);

        expect(result.prunedFromDefault).toBeGreaterThanOrEqual(1);
        expect(await partitionOf(flight.id, 1)).toBeUndefined();
        expect(await partitionOf(flight.id, 2)).toBe('telemetry_points_default');
        expect(result.defaultHasRows).toBe(true);
      } finally {
        await db.delete(telemetryPoints).where(eq(telemetryPoints.flightId, flight.id));
      }
    });

    it('DB-06 is single-flight across instances: skips while another holds the advisory lock', async () => {
      const other = await pool.connect();
      try {
        await other.query('SELECT pg_advisory_lock($1)', [0x7e1e_0001]);
        const result = await maintenance().run();
        expect(result).toMatchObject({ skipped: true, created: [], dropped: [], failed: [] });
      } finally {
        await other.query('SELECT pg_advisory_unlock($1)', [0x7e1e_0001]);
        other.release();
      }
    });

    it('DB-15 a connection error while the job holds its client is logged, not fatal', async () => {
      const realConnect = pool.connect.bind(pool) as unknown as () => Promise<PoolClient>;
      const connectWithFailure = async (): Promise<PoolClient> => {
        const client = await realConnect();
        const query = client.query.bind(client);
        let first = true;
        client.query = ((...args: unknown[]) => {
          if (first) {
            first = false;
            // Without a listener on the client, emitting 'error' throws (as it would crash a real process).
            client.emit('error', new Error('connection lost'));
          }
          return (query as (...a: unknown[]) => unknown)(...args);
        }) as typeof client.query;
        return client;
      };
      const patched = pool as unknown as { connect: () => Promise<PoolClient> };
      const original = patched.connect;
      patched.connect = connectWithFailure;
      try {
        await expect(maintenance().run()).resolves.toBeDefined();
      } finally {
        patched.connect = original;
      }
    });

    it('DB-16 a run still in progress at the next tick stays tracked for shutdown', async () => {
      const service = maintenance();
      let finish: () => void = () => undefined;
      const run = vi.spyOn(service, 'run').mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = () => {
              resolve({
                skipped: false,
                created: [],
                dropped: [],
                failed: [],
                prunedFromDefault: 0,
                defaultHasRows: false,
              });
            };
          }),
      );
      const first = runSafely(service);
      const second = runSafely(service); // the next hourly tick
      expect(run).toHaveBeenCalledTimes(1);
      expect(second).toBe(first);

      let stopped = false;
      const shutdown = service.onApplicationShutdown().then(() => {
        stopped = true;
      });
      await Promise.resolve();
      expect(stopped).toBe(false); // still waiting for the original run
      finish();
      await shutdown;
      expect(stopped).toBe(true);
    });
  });
});
