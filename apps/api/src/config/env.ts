import { z } from 'zod';

const intFromEnv = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: intFromEnv(1, 65535, 3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'log', 'debug', 'verbose']).default('log'),
  /** Set when running behind a load balancer (ALB) so client IPs come from X-Forwarded-For. */
  TRUST_PROXY: z.stringbool().default(false),
  /** Comma-separated list of allowed browser origins. Empty means no cross-origin access. */
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DB_POOL_MAX: intFromEnv(1, 100, 10),
  DB_STATEMENT_TIMEOUT_MS: intFromEnv(100, 600_000, 10_000),

  TELEMETRY_PARTITION_MAINTENANCE: z.stringbool().default(true),
  TELEMETRY_PARTITION_PREMAKE_DAYS: intFromEnv(1, 60, 7),
  TELEMETRY_RETENTION_DAYS: intFromEnv(1, 3650, 30),
  /** How long partition DDL waits for a table lock before giving up, so it never queues other queries behind it. */
  TELEMETRY_MAINTENANCE_LOCK_TIMEOUT_MS: intFromEnv(100, 60_000, 5_000),
});

export type Env = z.infer<typeof envSchema>;

/** Fails fast at boot with a readable list of every invalid variable. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}
