import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

export type Database = NodePgDatabase<typeof schema>;

/** Injection tokens. */
export const PG_POOL = Symbol('PG_POOL');
export const DB = Symbol('DB');

export interface PoolOptions {
  connectionString: string;
  max: number;
  statementTimeoutMs: number;
  /** Called when the pool reports an error on an idle connection (e.g. Postgres restarted). */
  onError?: (error: Error) => void;
}

export function createPool(opts: PoolOptions): Pool {
  const pool = new Pool({
    connectionString: opts.connectionString,
    max: opts.max,
    // Postgres cancels any statement running longer than this, so one bad query can't hold a connection forever.
    statement_timeout: opts.statementTimeoutMs,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'drone-api',
  });
  // An idle client that loses its connection makes the pool emit 'error'. With no listener Node throws it and the
  // whole process exits. The pool discards the broken client itself, so logging is all that's needed.
  pool.on('error', (error) => {
    (opts.onError ?? ((e) => process.stderr.write(`Database pool error: ${e.message}\n`)))(error);
  });
  return pool;
}

export function createDatabase(pool: Pool): Database {
  return drizzle(pool, { schema });
}
