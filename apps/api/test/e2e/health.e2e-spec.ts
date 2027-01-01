import { HealthResponseSchema } from '@drone/shared';
import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';

let t: TestApp;

beforeAll(async () => {
  t = await bootTestApp();
});

afterAll(async () => {
  await t.close();
});

describe('health', () => {
  it('HLTH-01 GET /health returns 200 matching the shared contract', async () => {
    const res = await request(t.server).get('/health').expect(200);
    expect(HealthResponseSchema.parse(res.body).status).toBe('ok');
  });
});
