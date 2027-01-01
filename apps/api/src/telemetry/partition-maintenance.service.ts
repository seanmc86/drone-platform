import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, type PoolClient } from 'pg';
import { type Env } from '../config/env.js';
import { PG_POOL } from '../db/database.js';
import { PARENT_TABLE, planPartitions, retentionCutoff } from './partition-plan.js';

/** Arbitrary constant: the Postgres advisory lock that makes this job single-flight across API instances. */
const ADVISORY_LOCK_KEY = 0x7e1e_0001;
const HOURLY_MS = 3_600_000;
const DEFAULT_PARTITION = `${PARENT_TABLE}_default`;
/** Expired DEFAULT rows are deleted in small batches so one run never holds locks or bloats the WAL for long. */
const PRUNE_BATCH_ROWS = 10_000;
const PRUNE_MAX_BATCHES = 100;

export interface MaintenanceResult {
  skipped: boolean;
  created: string[];
  dropped: string[];
  /** Steps that failed, as "name: reason". The remaining steps still ran. */
  failed: string[];
  /** Rows past retention deleted from the DEFAULT partition. */
  prunedFromDefault: number;
  /** True if DEFAULT still has rows afterwards: something wasn't routed to a daily partition and needs a look. */
  defaultHasRows: boolean;
}

const emptyResult = (skipped: boolean): MaintenanceResult => ({
  skipped,
  created: [],
  dropped: [],
  failed: [],
  prunedFromDefault: 0,
  defaultHasRows: false,
});

/**
 * Creates upcoming daily partitions, drops expired ones and prunes expired rows from the DEFAULT partition
 * (ADR-004). Runs at startup and hourly. Each step succeeds or fails on its own.
 */
@Injectable()
export class PartitionMaintenanceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PartitionMaintenanceService.name);
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | undefined;
  private stopping = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get('TELEMETRY_PARTITION_MAINTENANCE', { infer: true })) return;
    await this.runSafely();
    this.timer = setInterval(() => void this.runSafely(), HOURLY_MS);
    this.timer.unref();
  }

  /** Stops the schedule and waits for a run in progress, so the pool isn't closed underneath it. */
  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    await this.inFlight;
  }

  private runSafely(): Promise<void> {
    if (this.stopping) return Promise.resolve();
    // A pass still running at the next tick keeps its slot: starting another would lose track of it, and
    // shutdown would stop waiting for the original.
    if (this.inFlight) return this.inFlight;
    const run: Promise<void> = this.runAndLog().finally(() => {
      if (this.inFlight === run) this.inFlight = undefined;
    });
    this.inFlight = run;
    return run;
  }

  /** Never throws: a failed run is logged, and the DEFAULT partition catches rows meanwhile. */
  private async runAndLog(): Promise<void> {
    try {
      const result = await this.run();
      if (result.created.length || result.dropped.length) {
        this.logger.log(
          `Partitions created: [${result.created.join(', ')}], dropped: [${result.dropped.join(', ')}]`,
        );
      }
      if (result.prunedFromDefault) {
        this.logger.warn(
          `Deleted ${String(result.prunedFromDefault)} expired rows from ${DEFAULT_PARTITION}`,
        );
      }
      for (const failure of result.failed)
        this.logger.error(`Partition maintenance step failed: ${failure}`);
      if (result.defaultHasRows) {
        this.logger.warn(
          `${DEFAULT_PARTITION} holds rows: telemetry is missing its daily partition`,
        );
      }
    } catch (error) {
      this.logger.error('Telemetry partition maintenance failed', error);
    }
  }

  async run(now: Date = new Date()): Promise<MaintenanceResult> {
    const client = await this.pool.connect();
    // The pool's own 'error' listener only covers idle clients. While this one is checked out, a lost connection
    // would emit an unhandled 'error' and crash the process, so listen for the checkout's lifetime.
    let destroyClient = false;
    const onClientError = (error: Error): void => {
      destroyClient = true;
      this.logger.error('Database connection lost during partition maintenance', error);
    };
    client.on('error', onClientError);
    // Also set if the unlock fails: the connection may still own the session-level lock, so it must not go back
    // to the pool.
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [ADVISORY_LOCK_KEY],
      );
      if (!rows[0]?.locked) return emptyResult(true);
      try {
        const retentionDays = this.config.get('TELEMETRY_RETENTION_DAYS', { infer: true });
        const plan = planPartitions({
          now,
          existing: await this.listPartitions(client),
          premakeDays: this.config.get('TELEMETRY_PARTITION_PREMAKE_DAYS', { infer: true }),
          retentionDays,
        });
        const result = emptyResult(false);

        // Names and bounds come from planPartitions (fixed prefix + digits, ISO timestamps), never from user input.
        for (const p of plan.create) {
          const sql = `CREATE TABLE IF NOT EXISTS "${p.name}" PARTITION OF "${PARENT_TABLE}"
             FOR VALUES FROM ('${p.from.toISOString()}') TO ('${p.to.toISOString()}')`;
          if (await this.ddl(client, p.name, sql, result.failed)) result.created.push(p.name);
        }
        for (const name of plan.drop) {
          if (await this.ddl(client, name, `DROP TABLE IF EXISTS "${name}"`, result.failed)) {
            result.dropped.push(name);
          }
        }
        await this.pruneDefault(client, retentionCutoff(now, retentionDays), result);
        return result;
      } finally {
        try {
          await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
        } catch {
          destroyClient = true;
        }
      }
    } finally {
      client.off('error', onClientError);
      client.release(destroyClient);
    }
  }

  /**
   * Runs one DDL statement in its own transaction with a bounded lock wait. Partition DDL needs strong locks on
   * telemetry_points, and a waiting request for them makes later queries queue behind it. SET LOCAL ends with the
   * transaction, so the timeout never leaks into the shared pool. A failure is recorded and the run carries on.
   */
  private async ddl(
    client: PoolClient,
    name: string,
    sql: string,
    failed: string[],
  ): Promise<boolean> {
    const lockTimeoutMs = this.config.get('TELEMETRY_MAINTENANCE_LOCK_TIMEOUT_MS', { infer: true });
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL lock_timeout = ${String(Math.trunc(lockTimeoutMs))}`);
      await client.query(sql);
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /**
   * Retention drops whole daily partitions, which never touches DEFAULT. Rows there that are already past retention
   * are deleted in bounded batches. Anything newer stays, and is reported, because it means routing went wrong.
   */
  private async pruneDefault(
    client: PoolClient,
    cutoff: Date,
    result: MaintenanceResult,
  ): Promise<void> {
    try {
      for (let i = 0; i < PRUNE_MAX_BATCHES; i++) {
        const { rowCount } = await client.query(
          `DELETE FROM "${DEFAULT_PARTITION}"
            WHERE ctid = ANY (ARRAY(SELECT ctid FROM "${DEFAULT_PARTITION}" WHERE ts < $1 LIMIT ${String(PRUNE_BATCH_ROWS)}))`,
          [cutoff],
        );
        result.prunedFromDefault += rowCount ?? 0;
        if ((rowCount ?? 0) < PRUNE_BATCH_ROWS) break;
      }
      const { rows } = await client.query<{ has: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM "${DEFAULT_PARTITION}") AS has`,
      );
      result.defaultHasRows = rows[0]?.has ?? false;
    } catch (error) {
      result.failed.push(
        `${DEFAULT_PARTITION} prune: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async listPartitions(client: PoolClient): Promise<string[]> {
    const { rows } = await client.query<{ name: string }>(
      `SELECT child.relname AS name
         FROM pg_inherits
         JOIN pg_class parent ON parent.oid = pg_inherits.inhparent
         JOIN pg_class child ON child.oid = pg_inherits.inhrelid
        WHERE parent.relname = $1`,
      [PARENT_TABLE],
    );
    return rows.map((r) => r.name);
  }
}
