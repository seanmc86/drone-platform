import { z } from 'zod';
import { boundedText } from './text.js';

export const CreateDroneRequestSchema = z.object({
  name: boundedText(1, 100, { trim: true }),
  model: boundedText(1, 100, { trim: true }),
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
