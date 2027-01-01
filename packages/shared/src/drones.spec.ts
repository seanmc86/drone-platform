import { describe, expect, it } from 'vitest';
import { CreateDroneRequestSchema } from './drones.js';

describe('CreateDroneRequestSchema', () => {
  const valid = { name: ' Survey quad ', model: 'PX4 SIH quadx', mavlinkSystemId: 1 };

  it('trims names and accepts a valid drone', () => {
    expect(CreateDroneRequestSchema.parse(valid).name).toBe('Survey quad');
  });

  it.each(['name', 'model'] as const)('rejects NUL characters in %s', (field) => {
    expect(CreateDroneRequestSchema.safeParse({ ...valid, [field]: 'a\0b' }).success).toBe(false);
    expect(CreateDroneRequestSchema.safeParse({ ...valid, [field]: '\0' }).success).toBe(false);
  });
});
