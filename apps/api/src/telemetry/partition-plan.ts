/**
 * Pure planning logic for telemetry_points daily partitions (ADR-004). No I/O, so it's unit-tested directly.
 */
export const PARENT_TABLE = 'telemetry_points';
const PARTITION_PREFIX = `${PARENT_TABLE}_p`;
const NAME_PATTERN = /^telemetry_points_p(\d{4})(\d{2})(\d{2})$/;
const DAY_MS = 86_400_000;

export interface PartitionToCreate {
  name: string;
  /** Inclusive lower bound, UTC midnight. */
  from: Date;
  /** Exclusive upper bound, next UTC midnight. */
  to: Date;
}

export interface PartitionPlan {
  create: PartitionToCreate[];
  drop: string[];
}

export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function partitionName(day: Date): string {
  const y = String(day.getUTCFullYear());
  const m = String(day.getUTCMonth() + 1).padStart(2, '0');
  const d = String(day.getUTCDate()).padStart(2, '0');
  return `${PARTITION_PREFIX}${y}${m}${d}`;
}

/** Returns the UTC day a partition covers, or null for names we don't manage (e.g. the DEFAULT partition). */
export function parsePartitionDay(name: string): Date | null {
  const match = NAME_PATTERN.exec(name);
  if (!match) return null;
  const [, y, m, d] = match;
  return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
}

/** Data older than this instant is past retention: the start of the oldest kept UTC day. */
export function retentionCutoff(now: Date, retentionDays: number): Date {
  return new Date(startOfUtcDay(now).getTime() - retentionDays * DAY_MS);
}

/**
 * Partitions for today through today + premakeDays that don't exist yet, and managed partitions whose whole day
 * is older than the retention window. With retentionDays = 30 on 2026-12-31, the oldest kept day is 2026-12-01.
 */
export function planPartitions(opts: {
  now: Date;
  existing: readonly string[];
  premakeDays: number;
  retentionDays: number;
}): PartitionPlan {
  const today = startOfUtcDay(opts.now);
  const existing = new Set(opts.existing);

  const create: PartitionToCreate[] = [];
  for (let i = 0; i <= opts.premakeDays; i++) {
    const from = new Date(today.getTime() + i * DAY_MS);
    const name = partitionName(from);
    if (!existing.has(name)) {
      create.push({ name, from, to: new Date(from.getTime() + DAY_MS) });
    }
  }

  const oldestKept = retentionCutoff(opts.now, opts.retentionDays);
  const drop = opts.existing
    .filter((name) => {
      const day = parsePartitionDay(name);
      return day !== null && day < oldestKept;
    })
    .sort();

  return { create, drop };
}
