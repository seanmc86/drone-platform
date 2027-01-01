/**
 * Auth end-to-end scenarios (week 2 spec §6). The whole app runs in-process against real Postgres; every
 * response is checked against the shared contracts in @drone/shared.
 */
import { createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { AuthResponseSchema, UserSchema } from '@drone/shared';
import { createLocalJWKSet, jwtVerify, SignJWT } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';
import {
  expectError,
  login,
  refresh,
  registerUser,
  STRONG_PASSWORD,
  uniqueEmail,
} from '../support/http.js';

let t: TestApp;
let db: pg.Client;

beforeAll(async () => {
  // A high per-IP limit here; AUTH-14 tests the limiter in its own file.
  t = await bootTestApp({ AUTH_RATE_LIMIT_PER_MINUTE: '10000' });
  db = new pg.Client({ connectionString: t.databaseUrl });
  await db.connect();
});

afterAll(async () => {
  await db.end();
  await t.close();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Moves the app's clock (Date only, so sockets and timers keep working). */
function travel(ms: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ms);
}

async function authEvents(userId: string): Promise<string[]> {
  const res = await db.query<{ type: string }>(
    'SELECT type FROM auth_events WHERE user_id = $1 ORDER BY created_at, id',
    [userId],
  );
  return res.rows.map((r) => r.type);
}

describe('registration', () => {
  it('AUTH-22 a NUL character in the display name is a 400, not a 500', async () => {
    const res = await request(t.server)
      .post('/auth/register')
      .send({ email: uniqueEmail(), password: STRONG_PASSWORD, displayName: 'a\0b' });
    expect(res.status).toBe(400);
    expectError(res.body, 400);
  });

  it('AUTH-01 register returns 201 with tokens and no password data', async () => {
    const email = uniqueEmail();
    const res = await request(t.server)
      .post('/auth/register')
      .send({ email: `  ${email.toUpperCase()} `, password: STRONG_PASSWORD, displayName: 'Ada' })
      .expect(201);

    const body = AuthResponseSchema.parse(res.body);
    expect(body.user.email).toBe(email); // trimmed and lower-cased
    expect(body.tokens.tokenType).toBe('Bearer');
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
    expect(await authEvents(body.user.id)).toEqual(['register']);
  });

  it('AUTH-02 registering an existing email in a different case returns 409', async () => {
    const { user } = await registerUser(t.server);
    const res = await request(t.server)
      .post('/auth/register')
      .send({ email: user.email.toUpperCase(), password: STRONG_PASSWORD, displayName: 'Copy' })
      .expect(409);
    expectError(res.body, 409);
  });

  it.each([
    ['too short', 'short-pass-1', /at least 15|>=15/i],
    ['common', '1qaz2wsx3edc4rfv', /too common/i],
    ['contains the email name', 'marigold-flight-plan-2026', /must not contain/i],
  ])('AUTH-03 rejects a %s password with a field-level 400', async (_label, password, message) => {
    const res = await request(t.server)
      .post('/auth/register')
      .send({ email: uniqueEmail('marigold'), password, displayName: 'Mari' })
      .expect(400);
    const error = expectError(res.body, 400);
    expect(error.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'password' })]),
    );
    expect(error.issues?.map((i) => i.message).join(' ')).toMatch(message);
  });
});

describe('login', () => {
  it('AUTH-04 login returns tokens whose access token verifies against the JWKS endpoint', async () => {
    const { user, password } = await registerUser(t.server);
    const res = await login(t.server, user.email, password);
    expect(res.status).toBe(200);
    const { tokens } = AuthResponseSchema.parse(res.body);

    const jwks = await request(t.server).get('/.well-known/jwks.json').expect(200);
    const { payload, protectedHeader } = await jwtVerify(
      tokens.accessToken,
      createLocalJWKSet(jwks.body as Parameters<typeof createLocalJWKSet>[0]),
      { issuer: 'drone-platform-api', audience: 'drone-platform', algorithms: ['EdDSA'] },
    );
    expect(protectedHeader.alg).toBe('EdDSA');
    expect(payload.sub).toBe(user.id);
    expect(Number(payload.exp) - Number(payload.iat)).toBe(900);
  });

  it('AUTH-05 wrong password and unknown email get identical 401 responses', async () => {
    const { user } = await registerUser(t.server);
    const wrongPassword = await login(t.server, user.email, 'not the right password at all');
    const unknownEmail = await login(
      t.server,
      uniqueEmail('nobody'),
      'not the right password at all',
    );
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(expectError(wrongPassword.body, 401).message).toBe('Invalid email or password');
  });

  it('AUTH-06 five failures lock the email (429), identically for unknown emails', async () => {
    const { user, password } = await registerUser(t.server);
    const sequence = async (email: string, finalPassword: string) => {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        statuses.push((await login(t.server, email, 'wrong password attempt')).status);
      }
      const final = await login(t.server, email, finalPassword);
      statuses.push(final.status);
      return { statuses, finalBody: final.body as unknown };
    };

    const known = await sequence(user.email, password); // correct password on the 6th try
    const unknown = await sequence(uniqueEmail('ghost'), password);
    expect(known.statuses).toEqual([401, 401, 401, 401, 401, 429]);
    expect(unknown.statuses).toEqual(known.statuses);
    expect(unknown.finalBody).toEqual(known.finalBody);

    // After the 1-minute lock, the correct password works again and clears the counter.
    travel(61_000);
    expect((await login(t.server, user.email, password)).status).toBe(200);
  });
});

describe('refresh tokens', () => {
  it('AUTH-07 refresh rotates: new pair returned, old token marked used', async () => {
    const { tokens } = await registerUser(t.server);
    const res = await refresh(t.server, tokens.refreshToken);
    expect(res.status).toBe(200);
    const rotated = AuthResponseSchema.parse(res.body).tokens;
    expect(rotated.refreshToken).not.toBe(tokens.refreshToken);
    expect(rotated.accessToken).not.toBe(tokens.accessToken);

    const used = await db.query<{ used: boolean }>(
      `SELECT used_at IS NOT NULL AS used FROM refresh_tokens
        WHERE token_hash = sha256(convert_to($1, 'UTF8'))`,
      [tokens.refreshToken],
    );
    expect(used.rows[0]?.used).toBe(true);
  });

  it('AUTH-08 reusing a rotated token outside the grace window revokes the whole session', async () => {
    const { user, tokens: original } = await registerUser(t.server);
    const second = AuthResponseSchema.parse(
      (await refresh(t.server, original.refreshToken)).body,
    ).tokens;

    travel(11_000); // past the 10 s grace window
    const reuse = await refresh(t.server, original.refreshToken);
    expect(reuse.status).toBe(401);
    expectError(reuse.body, 401);

    // The legitimate newest token is dead too: the attacker and the user both have to sign in again.
    expect((await refresh(t.server, second.refreshToken)).status).toBe(401);
    const session = await db.query<{ revoked_reason: string }>(
      'SELECT revoked_reason FROM sessions WHERE user_id = $1',
      [user.id],
    );
    expect(session.rows[0]?.revoked_reason).toBe('refresh_token_reuse');
    expect(await authEvents(user.id)).toContain('refresh_reuse');
  });

  it('AUTH-15 a retry within the grace window gets a fresh token and supersedes nothing', async () => {
    const { user, tokens: original } = await registerUser(t.server);
    const lost = AuthResponseSchema.parse(
      (await refresh(t.server, original.refreshToken)).body,
    ).tokens; // pretend this response never reached the client

    const retry = await refresh(t.server, original.refreshToken);
    expect(retry.status).toBe(200);
    const fresh = AuthResponseSchema.parse(retry.body).tokens;

    // Both successors work: a response that did reach the client is never invalidated by a retry.
    expect((await refresh(t.server, lost.refreshToken)).status).toBe(200);
    // ...but rotating one retires its sibling, which is then only forgiven inside the grace window.
    travel(11_000);
    expect((await refresh(t.server, fresh.refreshToken)).status).toBe(401);
    expect(await authEvents(user.id)).toContain('refresh_reuse');
  });

  it('AUTH-16 concurrent refreshes never deadlock or fail, and every success leaves a usable session', async () => {
    const { tokens } = await registerUser(t.server);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => refresh(t.server, tokens.refreshToken)),
    );
    expect(results.map((r) => r.status)).toEqual(Array.from({ length: 6 }, () => 200));

    // Any of the tokens handed out still works (each response could have arrived last).
    const issued = results.map((r) => AuthResponseSchema.parse(r.body).tokens.refreshToken);
    expect(new Set(issued).size).toBe(6);
    expect((await refresh(t.server, issued[3] ?? '')).status).toBe(200);
  });

  it('AUTH-16 a retry of the previous token racing the current token never returns a server error (it may end the session: indistinguishable from a replay)', async () => {
    const { tokens: original } = await registerUser(t.server);
    const current = AuthResponseSchema.parse(
      (await refresh(t.server, original.refreshToken)).body,
    ).tokens;

    const results = await Promise.all([
      refresh(t.server, original.refreshToken),
      refresh(t.server, current.refreshToken),
      refresh(t.server, original.refreshToken),
      refresh(t.server, current.refreshToken),
    ]);
    for (const r of results) expect([200, 401]).toContain(r.status);
  });

  it('AUTH-17 replaying an older ancestor inside the grace window revokes the session', async () => {
    const { user, tokens: t0 } = await registerUser(t.server);
    const t1 = AuthResponseSchema.parse((await refresh(t.server, t0.refreshToken)).body).tokens;
    const t2 = AuthResponseSchema.parse((await refresh(t.server, t1.refreshToken)).body).tokens;

    // T0 is within 10 s but is no longer the most recently used token: that is reuse, not a lost response.
    expect((await refresh(t.server, t0.refreshToken)).status).toBe(401);
    expect((await refresh(t.server, t2.refreshToken)).status).toBe(401);
    const session = await db.query<{ revoked_reason: string }>(
      'SELECT revoked_reason FROM sessions WHERE user_id = $1',
      [user.id],
    );
    expect(session.rows[0]?.revoked_reason).toBe('refresh_token_reuse');
  });

  it('AUTH-17 a grace retry keeps the history: a superseded token, used late, still revokes the session', async () => {
    const { tokens: a } = await registerUser(t.server);
    const b = AuthResponseSchema.parse((await refresh(t.server, a.refreshToken)).body).tokens;
    // Someone replays A inside the window and gets C; B (held by the real client) must not be deleted.
    const c = AuthResponseSchema.parse((await refresh(t.server, a.refreshToken)).body).tokens;
    const d = AuthResponseSchema.parse((await refresh(t.server, c.refreshToken)).body).tokens;

    travel(11_000);
    // B was retired when C rotated. Presenting it now is reuse, so the session (and D) must die.
    expect((await refresh(t.server, b.refreshToken)).status).toBe(401);
    expect((await refresh(t.server, d.refreshToken)).status).toBe(401);
  });

  it('AUTH-17 a frozen or backwards clock cannot blur which token is the latest', async () => {
    const at = Date.now() + 60_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    // Same millisecond for all three rotations: a timestamp comparison would tie.
    vi.setSystemTime(at);
    const { tokens: t0 } = await registerUser(t.server);
    const t1 = AuthResponseSchema.parse((await refresh(t.server, t0.refreshToken)).body).tokens;
    // A second instance with a clock 5 s behind performs the next rotation.
    vi.setSystemTime(at - 5_000);
    const t2 = AuthResponseSchema.parse((await refresh(t.server, t1.refreshToken)).body).tokens;

    vi.setSystemTime(at);
    expect((await refresh(t.server, t0.refreshToken)).status).toBe(401); // older ancestor: reuse
    expect((await refresh(t.server, t2.refreshToken)).status).toBe(401); // and the session is gone
  });

  it('AUTH-17 a legitimate retry of the latest token survives a clock that moved backwards', async () => {
    const at = Date.now() + 60_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
    const { tokens: t0 } = await registerUser(t.server);
    await refresh(t.server, t0.refreshToken); // the response is lost
    vi.setSystemTime(at - 3_000); // another instance, slightly behind
    expect((await refresh(t.server, t0.refreshToken)).status).toBe(200);
  });

  it('AUTH-09 a forgiven retry is still subject to the token idle expiry', async () => {
    const { tokens } = await registerUser(t.server);
    const idleMs = 7 * 86_400_000;
    travel(idleMs - 1_000); // one second before the token expires
    expect((await refresh(t.server, tokens.refreshToken)).status).toBe(200);
    travel(6_000); // now 5 s past the token's expiry, but only 6 s after it was rotated: inside the grace window
    const retry = await refresh(t.server, tokens.refreshToken);
    expect(retry.status).toBe(401);
    expect(expectError(retry.body, 401).message).toBe('Invalid or expired refresh token');
  });

  it('AUTH-09 a sibling that expired before its successor rotated gets no grace', async () => {
    const DAY = 86_400_000;
    const { tokens: a } = await registerUser(t.server);
    travel(6 * DAY);
    const b = AuthResponseSchema.parse((await refresh(t.server, a.refreshToken)).body).tokens; // expires day 13
    travel(5_000);
    const c = AuthResponseSchema.parse((await refresh(t.server, a.refreshToken)).body).tokens; // grace retry, 5 s later
    travel(7 * DAY - 3_000); // day 13 plus 2 s: b has expired, c (5 s later) has not
    expect((await refresh(t.server, c.refreshToken)).status).toBe(200); // rotating c retires b too
    const expired = await refresh(t.server, b.refreshToken); // b is "used" now, inside the grace window
    expect(expired.status).toBe(401);
    expect(expectError(expired.body, 401).message).toBe('Invalid or expired refresh token');
  });

  it('AUTH-24 a password change after the session began ends its refresh tokens', async () => {
    const { user, tokens } = await registerUser(t.server);
    await db.query(
      "UPDATE users SET password_changed_at = now() + interval '1 second' WHERE id = $1",
      [user.id],
    );
    const res = await refresh(t.server, tokens.refreshToken);
    expect(res.status).toBe(401);
    expectError(res.body, 401);
  });

  it('AUTH-09 unknown and expired refresh tokens return 401', async () => {
    expect((await refresh(t.server, 'definitely-not-a-real-token')).status).toBe(401);

    const { tokens } = await registerUser(t.server);
    travel(8 * 86_400_000); // past the 7-day idle expiry
    const expired = await refresh(t.server, tokens.refreshToken);
    expect(expired.status).toBe(401);
    expect(expectError(expired.body, 401).message).toBe('Invalid or expired refresh token');
  });
});

describe('logout', () => {
  it('AUTH-10 logout ends that session only', async () => {
    const { user, password } = await registerUser(t.server);
    const a = AuthResponseSchema.parse((await login(t.server, user.email, password)).body).tokens;
    const b = AuthResponseSchema.parse((await login(t.server, user.email, password)).body).tokens;

    await request(t.server).post('/auth/logout').send({ refreshToken: a.refreshToken }).expect(204);
    expect((await refresh(t.server, a.refreshToken)).status).toBe(401);
    expect((await refresh(t.server, b.refreshToken)).status).toBe(200);

    // Unknown tokens get the same 204, so logout can't be used to probe tokens.
    await request(t.server).post('/auth/logout').send({ refreshToken: 'unknown' }).expect(204);
  });

  it('AUTH-11 logout-all ends every session for the user', async () => {
    const { user, password } = await registerUser(t.server);
    const a = AuthResponseSchema.parse((await login(t.server, user.email, password)).body).tokens;
    const b = AuthResponseSchema.parse((await login(t.server, user.email, password)).body).tokens;

    await request(t.server)
      .post('/auth/logout-all')
      .set('Authorization', `Bearer ${a.accessToken}`)
      .expect(204);
    expect((await refresh(t.server, a.refreshToken)).status).toBe(401);
    expect((await refresh(t.server, b.refreshToken)).status).toBe(401);
    expect(await authEvents(user.id)).toContain('logout_all');
  });
});

describe('logout of a revoked session', () => {
  it('AUTH-23 logout does not overwrite the reason a session was revoked for', async () => {
    const { user, tokens: original } = await registerUser(t.server);
    const second = AuthResponseSchema.parse(
      (await refresh(t.server, original.refreshToken)).body,
    ).tokens;
    travel(11_000);
    expect((await refresh(t.server, original.refreshToken)).status).toBe(401); // reuse: session revoked

    const before = await db.query<{ revoked_at: Date; revoked_reason: string }>(
      'SELECT revoked_at, revoked_reason FROM sessions WHERE user_id = $1',
      [user.id],
    );
    await request(t.server)
      .post('/auth/logout')
      .send({ refreshToken: second.refreshToken })
      .expect(204);
    const after = await db.query<{ revoked_at: Date; revoked_reason: string }>(
      'SELECT revoked_at, revoked_reason FROM sessions WHERE user_id = $1',
      [user.id],
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(before.rows[0]?.revoked_reason).toBe('refresh_token_reuse');
    expect(await authEvents(user.id)).not.toContain('logout');
  });
});

describe('logout-all from a dead session', () => {
  it('AUTH-18 an access token from a revoked session cannot revoke sessions created later', async () => {
    const { user, password } = await registerUser(t.server);
    const stolen = AuthResponseSchema.parse(
      (await login(t.server, user.email, password)).body,
    ).tokens;
    await request(t.server)
      .post('/auth/logout')
      .send({ refreshToken: stolen.refreshToken })
      .expect(204);

    const recovered = AuthResponseSchema.parse(
      (await login(t.server, user.email, password)).body,
    ).tokens;
    const res = await request(t.server)
      .post('/auth/logout-all')
      .set('Authorization', `Bearer ${stolen.accessToken}`);
    expect(res.status).toBe(401);
    expect((await refresh(t.server, recovered.refreshToken)).status).toBe(200);
  });
});

describe('protected routes', () => {
  it('AUTH-12 rejects missing, malformed, expired, foreign-key and alg:none tokens with 401', async () => {
    const { user, tokens } = await registerUser(t.server);
    const claims = { sid: randomUUID(), role: 'user' };

    const foreignKey = generateKeyPairSync('ed25519').privateKey;
    const signedByOtherKey = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt' })
      .setSubject(user.id)
      .setIssuer('drone-platform-api')
      .setAudience('drone-platform')
      .setIssuedAt()
      .setExpirationTime('5m')
      .setJti(randomUUID())
      .sign(foreignKey);

    const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const algNone = `${b64({ alg: 'none', typ: 'at+jwt' })}.${b64({
      ...claims,
      sub: user.id,
      iss: 'drone-platform-api',
      aud: 'drone-platform',
      iat: now,
      exp: now + 300,
      jti: randomUUID(),
    })}.`;

    // Signed with the app's real key but with one wrong claim: proves each claim is actually checked.
    const realKey = createPrivateKey(process.env.JWT_PRIVATE_KEY ?? '');
    const withRealKey = (opts: { iss?: string; aud?: string; typ?: string }) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'EdDSA', typ: opts.typ ?? 'at+jwt' })
        .setSubject(user.id)
        .setIssuer(opts.iss ?? 'drone-platform-api')
        .setAudience(opts.aud ?? 'drone-platform')
        .setIssuedAt()
        .setExpirationTime('5m')
        .setJti(randomUUID())
        .sign(realKey);
    // Sanity check: the helper's defaults produce a token the API accepts.
    await request(t.server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${await withRealKey({})}`)
      .expect(200);

    const cases: [string, string | undefined][] = [
      ['missing', undefined],
      ['malformed', 'Bearer not.a.jwt'],
      ['wrong scheme', `Basic ${tokens.accessToken}`],
      ['other key', `Bearer ${signedByOtherKey}`],
      ['alg none', `Bearer ${algNone}`],
      ['wrong issuer', `Bearer ${await withRealKey({ iss: 'https://evil.example' })}`],
      ['wrong audience', `Bearer ${await withRealKey({ aud: 'another-api' })}`],
      ['wrong type (ID token)', `Bearer ${await withRealKey({ typ: 'JWT' })}`],
    ];
    for (const [label, header] of cases) {
      const req = request(t.server).get('/auth/me');
      const res = await (header ? req.set('Authorization', header) : req);
      expect({ label, status: res.status }).toEqual({ label, status: 401 });
      expectError(res.body, 401);
    }

    travel(16 * 60_000); // past the 15-minute access token lifetime (plus 30 s tolerance)
    const expired = await request(t.server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`);
    expect(expired.status).toBe(401);
  });

  it('AUTH-13 GET /auth/me returns the caller and nobody else', async () => {
    const alice = await registerUser(t.server, { displayName: 'Alice' });
    const bob = await registerUser(t.server, { displayName: 'Bob' });

    const meA = await request(t.server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${alice.tokens.accessToken}`)
      .expect(200);
    const meB = await request(t.server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${bob.tokens.accessToken}`)
      .expect(200);
    expect(UserSchema.parse(meA.body).id).toBe(alice.user.id);
    expect(UserSchema.parse(meB.body).id).toBe(bob.user.id);
  });

  it('AUTH-20 the Bearer scheme is case-insensitive and tolerates repeated spaces', async () => {
    const { tokens } = await registerUser(t.server);
    for (const header of [
      `bearer ${tokens.accessToken}`,
      `BEARER ${tokens.accessToken}`,
      `Bearer   ${tokens.accessToken}`,
    ]) {
      const res = await request(t.server).get('/auth/me').set('Authorization', header);
      expect({ header: header.slice(0, 9), status: res.status }).toEqual({
        header: header.slice(0, 9),
        status: 200,
      });
    }
  });
});

describe('concurrent logout-all', () => {
  it('AUTH-21 logout-all from several sessions of one user at once never deadlocks', async () => {
    // A deadlock needs two transactions to interleave, so one round proves little: repeat with fresh users.
    for (let round = 0; round < 10; round++) {
      const { user, password } = await registerUser(t.server);
      const sessions = [];
      for (let i = 0; i < 4; i++) {
        sessions.push(
          AuthResponseSchema.parse((await login(t.server, user.email, password)).body).tokens,
        );
      }
      const results = await Promise.all(
        sessions.flatMap((s) =>
          [0, 1].map(() =>
            request(t.server)
              .post('/auth/logout-all')
              .set('Authorization', `Bearer ${s.accessToken}`),
          ),
        ),
      );
      // Whichever runs first ends every session; the rest see a revoked session and get 401. Never a 500.
      for (const r of results) expect([204, 401]).toContain(r.status);
      expect(results.some((r) => r.status === 204)).toBe(true);
      for (const s of sessions) expect((await refresh(t.server, s.refreshToken)).status).toBe(401);
    }
  });
});

describe('login failure window', () => {
  it('AUTH-25 failures older than the window are forgotten, recent ones are not', async () => {
    const { user } = await registerUser(t.server);
    const state = async () =>
      (
        await db.query<{ failed_count: number; locked_until: Date | null }>(
          `SELECT failed_count, locked_until FROM login_attempts
            WHERE email_hash = sha256(convert_to($1, 'UTF8'))`,
          [user.email],
        )
      ).rows[0];

    for (let i = 0; i < 3; i++) await login(t.server, user.email, 'wrong password attempt');
    expect(await state()).toMatchObject({ failed_count: 3, locked_until: null });

    travel(23 * 3_600_000); // still inside the 24-hour window: the count continues
    await login(t.server, user.email, 'wrong password attempt');
    expect(await state()).toMatchObject({ failed_count: 4, locked_until: null });

    travel(25 * 3_600_000); // past the window since the last failure: start again at 1, no lock
    await login(t.server, user.email, 'wrong password attempt');
    expect(await state()).toMatchObject({ failed_count: 1, locked_until: null });
  });
});

describe('concurrent logins', () => {
  it('AUTH-19 a burst of parallel wrong guesses is admitted only up to the limit, then locked', async () => {
    const { user } = await registerUser(t.server);
    const results = await Promise.all(
      Array.from({ length: 12 }, () => login(t.server, user.email, 'wrong password attempt')),
    );
    // Attempts are reserved one at a time under a row lock: exactly five are evaluated (401), the rest are refused.
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(7);

    const row = await db.query<{ failed_count: number; locked_until: Date | null }>(
      `SELECT failed_count, locked_until FROM login_attempts
        WHERE email_hash = sha256(convert_to($1, 'UTF8'))`,
      [user.email],
    );
    expect(row.rows[0]?.failed_count).toBe(5);
    expect(row.rows[0]?.locked_until).not.toBeNull();
  });
});
