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
}

export function createPool(opts: PoolOptions): Pool {
  return new Pool({
    connectionString: opts.connectionString,
    max: opts.max,
    // Postgres cancels any statement running longer than this, so one bad query can't hold a connection forever.
    statement_timeout: opts.statementTimeoutMs,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'drone-api',
  });
}

export function createDatabase(pool: Pool): Database {
  return drizzle(pool, { schema });
}
