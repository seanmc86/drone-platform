import { z } from 'zod';
import { boundedText } from './text.js';

/** Postgres text can't store NUL (U+0000): it would surface as a 500 at insert time, so reject it up front. */
const noNul = (value: string) => !value.includes('\0');
const label = () =>
  boundedText(1, 100, { trim: true }).refine(noNul, { error: 'Must not contain NUL characters' });

export const CreateDroneRequestSchema = z.object({
  name: label(),
  model: label(),
  /** MAVLink system ID (1–255), used to map incoming telemetry to this drone. */
  mavlinkSystemId: z.int().min(1).max(255),
});
export type CreateDroneRequest = z.infer<typeof CreateDroneRequestSchema>;

export const DroneSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  model: z.string(),
  mavlinkSystemId: z.int(),
  createdAt: z.iso.datetime(),
});
export type Drone = z.infer<typeof DroneSchema>;

export const DroneListSchema = z.object({ items: z.array(DroneSchema) });
export type DroneList = z.infer<typeof DroneListSchema>;
