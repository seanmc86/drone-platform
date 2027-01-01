import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';
import { expectError, uniqueEmail } from '../support/http.js';

let t: TestApp;

// A fresh app per test: the limiter's counters live in the app, keyed by IP.
beforeEach(async () => {
  t = await bootTestApp({ AUTH_RATE_LIMIT_PER_MINUTE: '3' });
});

afterEach(async () => {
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

  it('AUTH-14 the budget is shared by every /auth endpoint, including requests with invalid tokens', async () => {
    const statuses = [
      (await request(t.server).post('/auth/login').send({ email: uniqueEmail(), password: 'x' }))
        .status,
      (await request(t.server).post('/auth/register').send({ email: 'nope' })).status,
      (await request(t.server).get('/auth/me').set('Authorization', 'Bearer not.a.jwt')).status,
      (await request(t.server).post('/auth/refresh').send({ refreshToken: 'unknown' })).status,
      (await request(t.server).post('/auth/logout-all').set('Authorization', 'Bearer bad')).status,
    ];
    // login 401, register 400, me 401 (the guard runs after the limiter), then the budget of 3 is spent.
    expect(statuses).toEqual([401, 400, 401, 429, 429]);
  });
});
