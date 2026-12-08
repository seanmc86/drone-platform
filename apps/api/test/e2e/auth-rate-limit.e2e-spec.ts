import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';
import { expectError, uniqueEmail } from '../support/http.js';

let t: TestApp;

beforeAll(async () => {
  t = await bootTestApp({ AUTH_RATE_LIMIT_PER_MINUTE: '3' });
});

afterAll(async () => {
  await t.close();
});

describe('rate limiting', () => {
  it('AUTH-14 more than N auth requests per minute from one IP returns 429', async () => {
    const attempt = () =>
      request(t.server)
        .post('/auth/login')
        .send({ email: uniqueEmail(), password: 'irrelevant password' });

    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await attempt()).status);
    expect(statuses).toEqual([401, 401, 401, 429]);

    const limited = await attempt();
    expect(expectError(limited.body, 429).message).toBe('Too many attempts. Try again later.');

    // Non-auth routes aren't throttled.
    await request(t.server).get('/health').expect(200);
  });
});
