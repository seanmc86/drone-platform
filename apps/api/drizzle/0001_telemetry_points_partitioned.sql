-- Hand-written: drizzle-kit can't declare partitioned tables. See ADR-004.
-- Typed query definition lives in src/db/schema/telemetry.ts (excluded from drizzle-kit's diff).
-- Daily partitions are created and dropped by the partition maintenance job, not by migrations.
CREATE TABLE "telemetry_points" (
	"flight_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"schema_version" smallint NOT NULL,
	"lat_deg" double precision,
	"lon_deg" double precision,
	"alt_msl_m" real,
	"alt_rel_m" real,
	"heading_deg" real,
	"ground_speed_mps" real,
	"climb_rate_mps" real,
	"roll_deg" real,
	"pitch_deg" real,
	"yaw_deg" real,
	"battery_voltage_v" real,
	"battery_remaining_pct" smallint,
	"gps_fix_type" smallint,
	"satellites" smallint,
	"armed" boolean,
	"flight_mode" text,
	-- Unique constraints on a partitioned table must include the partition key (ts).
	-- This is also the idempotency key: a retried sample has the same (flight_id, ts, seq).
	CONSTRAINT "telemetry_points_pk" PRIMARY KEY ("flight_id", "ts", "seq"),
	CONSTRAINT "telemetry_points_battery_remaining_pct_ck" CHECK ("battery_remaining_pct" BETWEEN 0 AND 100),
	CONSTRAINT "telemetry_points_flight_id_flights_id_fk" FOREIGN KEY ("flight_id") REFERENCES "public"."flights"("id") ON DELETE cascade
) PARTITION BY RANGE ("ts");
--> statement-breakpoint
-- BRIN: tiny index that works because each partition is appended in time order.
CREATE INDEX "telemetry_points_ts_brin" ON "telemetry_points" USING brin ("ts");
--> statement-breakpoint
-- Safety net for rows whose day has no partition yet. Should always be empty (alarm in week 11).
CREATE TABLE "telemetry_points_default" PARTITION OF "telemetry_points" DEFAULT;
