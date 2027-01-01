import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  // telemetry.ts is intentionally excluded: its partitioned table is a hand-written migration (ADR-004).
  schema: ['./src/db/schema/core.ts', './src/db/schema/auth.ts'],
  out: './drizzle',
  strict: true,
  verbose: true,
});
