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
import { PARENT_TABLE, planPartitions, type PartitionPlan } from './partition-plan.js';

/** Arbitrary constant: the Postgres advisory lock that makes this job single-flight across API instances. */
const ADVISORY_LOCK_KEY = 0x7e1e_0001;
const HOURLY_MS = 3_600_000;

export interface MaintenanceResult {
  skipped: boolean;
  created: string[];
  dropped: string[];
}

/** Creates upcoming daily partitions and drops expired ones (ADR-004). Runs at startup and hourly. */
@Injectable()
export class PartitionMaintenanceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PartitionMaintenanceService.name);
  private timer: NodeJS.Timeout | undefined;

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

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** Never throws: a failed run is logged, and the DEFAULT partition catches rows meanwhile. */
  private async runSafely(): Promise<void> {
    try {
      const result = await this.run();
      if (result.created.length || result.dropped.length) {
        this.logger.log(
          `Partitions created: [${result.created.join(', ')}], dropped: [${result.dropped.join(', ')}]`,
        );
      }
    } catch (error) {
      this.logger.error('Telemetry partition maintenance failed', error);
    }
  }

  async run(now: Date = new Date()): Promise<MaintenanceResult> {
    const client = await this.pool.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [ADVISORY_LOCK_KEY],
      );
      if (!rows[0]?.locked) return { skipped: true, created: [], dropped: [] };
      try {
        const plan = planPartitions({
          now,
          existing: await this.listPartitions(client),
          premakeDays: this.config.get('TELEMETRY_PARTITION_PREMAKE_DAYS', { infer: true }),
          retentionDays: this.config.get('TELEMETRY_RETENTION_DAYS', { infer: true }),
        });
        await this.apply(client, plan);
        return { skipped: false, created: plan.create.map((p) => p.name), dropped: plan.drop };
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
      }
    } finally {
      client.release();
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

  private async apply(client: PoolClient, plan: PartitionPlan): Promise<void> {
    // Names and bounds come from planPartitions (fixed prefix + digits, ISO timestamps), never from user input.
    for (const p of plan.create) {
      await client.query(
        `CREATE TABLE IF NOT EXISTS "${p.name}" PARTITION OF "${PARENT_TABLE}"
           FOR VALUES FROM ('${p.from.toISOString()}') TO ('${p.to.toISOString()}')`,
      );
    }
    for (const name of plan.drop) {
      await client.query(`DROP TABLE IF EXISTS "${name}"`);
    }
  }
}
