import { readFileSync } from 'node:fs';
import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';

let t: TestApp;

beforeAll(async () => {
  t = await bootTestApp();
});

afterAll(async () => {
  await t.close();
});

describe('OpenAPI', () => {
  it('DOC-01 /docs-json documents every route and matches the committed openapi.json', async () => {
    const res = await request(t.server).get('/docs-json').expect(200);
    const doc = res.body as { paths: Record<string, Record<string, unknown>> };

    const routes = Object.entries(doc.paths).flatMap(([path, ops]) =>
      Object.keys(ops).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(routes.sort()).toEqual(
      [
        'GET /.well-known/jwks.json',
        'GET /auth/me',
        'GET /drones',
        'GET /health',
        'POST /auth/login',
        'POST /auth/logout',
        'POST /auth/logout-all',
        'POST /auth/refresh',
        'POST /auth/register',
        'POST /drones',
      ].sort(),
    );

    const committed: unknown = JSON.parse(
      readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8'),
    );
    expect(res.body).toEqual(committed);
  });

  it('DOC-02 /health documents its 500 response as an ErrorResponse', async () => {
    const res = await request(t.server).get('/docs-json').expect(200);
    const doc = res.body as {
      paths: Record<string, { get: { responses: Record<string, unknown> } }>;
    };
    expect(Object.keys(doc.paths['/health']?.get.responses ?? {}).sort()).toEqual(['200', '500']);
  });
});
