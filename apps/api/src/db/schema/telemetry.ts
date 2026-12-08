/**
 * telemetry_points is PARTITIONED BY RANGE (ts), which drizzle-kit can't declare. The table is created by the
 * hand-written migration `drizzle/0001_telemetry_points_partitioned.sql`, and this file is deliberately left out of
 * drizzle.config.ts so drizzle-kit never tries to diff it. This declaration exists only for typed queries.
 * See ADR-004.
 */
import {
  bigint,
  boolean,
  doublePrecision,
  pgTable,
  real,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { tstz } from './columns.js';

export const telemetryPoints = pgTable('telemetry_points', {
  flightId: uuid('flight_id').notNull(),
  seq: bigint('seq', { mode: 'number' }).notNull(),
  ts: tstz('ts').notNull(),
  receivedAt: tstz('received_at').notNull().defaultNow(),
  schemaVersion: smallint('schema_version').notNull(),
  latDeg: doublePrecision('lat_deg'),
  lonDeg: doublePrecision('lon_deg'),
  altMslM: real('alt_msl_m'),
  altRelM: real('alt_rel_m'),
  headingDeg: real('heading_deg'),
  groundSpeedMps: real('ground_speed_mps'),
  climbRateMps: real('climb_rate_mps'),
  rollDeg: real('roll_deg'),
  pitchDeg: real('pitch_deg'),
  yawDeg: real('yaw_deg'),
  batteryVoltageV: real('battery_voltage_v'),
  batteryRemainingPct: smallint('battery_remaining_pct'),
  gpsFixType: smallint('gps_fix_type'),
  satellites: smallint('satellites'),
  armed: boolean('armed'),
  flightMode: text('flight_mode'),
});
