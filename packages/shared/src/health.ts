import { z } from 'zod';

/** Response contract for GET /health. Shared so clients and tests use the same shape. */
export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  uptimeSeconds: z.number().nonnegative(),
  version: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
