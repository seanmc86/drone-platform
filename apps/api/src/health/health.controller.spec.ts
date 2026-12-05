import { HealthResponseSchema } from '@drone/shared';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  it('returns a payload matching the shared contract', () => {
    const body = new HealthController().check();
    expect(HealthResponseSchema.parse(body).status).toBe('ok');
  });
});
