import { describe, expect, it } from 'vitest';
import {
  parsePartitionDay,
  partitionName,
  planPartitions,
  retentionCutoff,
} from './partition-plan.js';

const at = (iso: string) => new Date(iso);

describe('partitionName / parsePartitionDay', () => {
  it('round-trips a UTC day', () => {
    const name = partitionName(at('2026-01-05T00:00:00Z'));
    expect(name).toBe('telemetry_points_p20260105');
    expect(parsePartitionDay(name)?.toISOString()).toBe('2026-01-05T00:00:00.000Z');
  });

  it('ignores names it does not manage', () => {
    expect(parsePartitionDay('telemetry_points_default')).toBeNull();
    expect(parsePartitionDay('telemetry_points_p2026010')).toBeNull();
  });
});

describe('planPartitions', () => {
  it('creates today plus premakeDays, using UTC day boundaries regardless of time of day', () => {
    const plan = planPartitions({
      now: at('2026-12-08T23:59:59Z'),
      existing: [],
      premakeDays: 2,
      retentionDays: 30,
    });
    expect(plan.create.map((p) => p.name)).toEqual([
      'telemetry_points_p20261208',
      'telemetry_points_p20261209',
      'telemetry_points_p20261210',
    ]);
    expect(plan.create[0]?.from.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(plan.create[0]?.to.toISOString()).toBe('2026-12-09T00:00:00.000Z');
    expect(plan.drop).toEqual([]);
  });

  it('skips partitions that already exist', () => {
    const plan = planPartitions({
      now: at('2026-12-08T10:00:00Z'),
      existing: ['telemetry_points_p20261208', 'telemetry_points_p20261209'],
      premakeDays: 2,
      retentionDays: 30,
    });
    expect(plan.create.map((p) => p.name)).toEqual(['telemetry_points_p20261210']);
  });

  it('drops only managed partitions older than the retention window', () => {
    const plan = planPartitions({
      now: at('2026-12-31T12:00:00Z'),
      existing: [
        'telemetry_points_default',
        'telemetry_points_p20261130', // older than 30 days: drop
        'telemetry_points_p20261201', // exactly the oldest kept day: keep
        'telemetry_points_p20261231',
      ],
      premakeDays: 0,
      retentionDays: 30,
    });
    expect(plan.drop).toEqual(['telemetry_points_p20261130']);
    expect(plan.create).toEqual([]);
  });

  it('crosses month and year boundaries', () => {
    const plan = planPartitions({
      now: at('2026-12-31T00:00:00Z'),
      existing: [],
      premakeDays: 1,
      retentionDays: 30,
    });
    expect(plan.create.map((p) => p.name)).toEqual([
      'telemetry_points_p20261231',
      'telemetry_points_p20270101',
    ]);
  });
});

describe('retentionCutoff', () => {
  it('is the start of the oldest kept UTC day, whatever the time of day', () => {
    expect(retentionCutoff(at('2026-12-31T23:59:59Z'), 30).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(retentionCutoff(at('2026-12-31T00:00:00Z'), 30).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });
});
