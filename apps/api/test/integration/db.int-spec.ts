/**
 * Database integration tests against real Postgres (Testcontainers). Scenario IDs: week 2 spec §6.
 */
import { type ConfigService } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import { type Pool } from 'pg';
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
    expect(applied.rows[0]?.count).toBe(2);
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
    await maintenance().run();
    const { user, drone, flight } = await createFlight('cascade@example.com');
    await db.insert(telemetryPoints).values(telemetry(flight.id, new Date(), 1));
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
    await maintenance().run();
    const { flight } = await createFlight('partition@example.com');
    const now = new Date();
    await db.insert(telemetryPoints).values(telemetry(flight.id, now, 1));
    await db
      .insert(telemetryPoints)
      .values(telemetry(flight.id, new Date('2001-01-01T00:00:00Z'), 2));

    const day = now.toISOString().slice(0, 10).replaceAll('-', '');
    expect(await partitionOf(flight.id, 1)).toBe(`telemetry_points_p${day}`);
    expect(await partitionOf(flight.id, 2)).toBe('telemetry_points_default');
  });

  it('DB-05 the same (flight_id, ts, seq) inserted twice with ON CONFLICT DO NOTHING stores one row', async () => {
    await maintenance().run();
    const { flight } = await createFlight('idempotent@example.com');
    const row = telemetry(flight.id, new Date(), 42);
    await db.insert(telemetryPoints).values(row).onConflictDoNothing();
    await db.insert(telemetryPoints).values(row).onConflictDoNothing();
    const rows = await db
      .select()
      .from(telemetryPoints)
      .where(eq(telemetryPoints.flightId, flight.id));
    expect(rows).toHaveLength(1);
  });

  describe('DB-06 partition maintenance', () => {
    it('creates partitions ahead and drops ones past retention', async () => {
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

    it('is single-flight across instances: skips while another holds the advisory lock', async () => {
      const other = await pool.connect();
      try {
        await other.query('SELECT pg_advisory_lock($1)', [0x7e1e_0001]);
        const result = await maintenance().run();
        expect(result).toEqual({ skipped: true, created: [], dropped: [] });
      } finally {
        await other.query('SELECT pg_advisory_unlock($1)', [0x7e1e_0001]);
        other.release();
      }
    });
  });
});
