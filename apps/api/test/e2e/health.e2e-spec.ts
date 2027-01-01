import { HealthResponseSchema } from '@drone/shared';
import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';
import { expectError } from '../support/http.js';

const ORIGIN = 'http://localhost:3000';
let t: TestApp;

beforeAll(async () => {
  t = await bootTestApp({ CORS_ORIGINS: ORIGIN });
});

afterAll(async () => {
  await t.close();
});

describe('health', () => {
  it('HLTH-01 GET /health returns 200 matching the shared contract', async () => {
    const res = await request(t.server).get('/health').expect(200);
    expect(HealthResponseSchema.parse(res.body).status).toBe('ok');
  });

  it('HLTH-02 responses carry security headers (helmet)', async () => {
    const res = await request(t.server).get('/health').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('HLTH-03 CORS headers are set even when the body parser rejects the request', async () => {
    const res = await request(t.server)
      .post('/health')
      .set('Origin', ORIGIN)
      .send({ padding: 'x'.repeat(200_000) })
      .expect(413);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expectError(res.body, 413);
  });

  it('HLTH-04 outside production the CSP does not force https (Safari on localhost)', async () => {
    const res = await request(t.server).get('/health').expect(200);
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
});
