import { DroneListSchema, DroneSchema } from '@drone/shared';
import pg from 'pg';
import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';
import { expectError, registerUser } from '../support/http.js';

let t: TestApp;

beforeAll(async () => {
  t = await bootTestApp({ AUTH_RATE_LIMIT_PER_MINUTE: '10000' });
});

afterAll(async () => {
  await t.close();
});

const drone = { name: 'Survey quad', model: 'PX4 SIH quadx', mavlinkSystemId: 1 };

describe('drones', () => {
  it('DRN-01 users only ever see their own drones', async () => {
    const alice = await registerUser(t.server);
    const bob = await registerUser(t.server);
    const asAlice = (r: request.Test) =>
      r.set('Authorization', `Bearer ${alice.tokens.accessToken}`);
    const asBob = (r: request.Test) => r.set('Authorization', `Bearer ${bob.tokens.accessToken}`);

    const created = await asAlice(request(t.server).post('/drones').send(drone)).expect(201);
    expect(DroneSchema.parse(created.body)).toMatchObject(drone);

    const aliceList = DroneListSchema.parse((await asAlice(request(t.server).get('/drones'))).body);
    const bobList = DroneListSchema.parse((await asBob(request(t.server).get('/drones'))).body);
    expect(aliceList.items.map((d) => d.name)).toEqual(['Survey quad']);
    expect(bobList.items).toEqual([]);
  });

  it.each([0, 300])('DRN-02 rejects MAVLink system ID %i with a field-level 400', async (id) => {
    const { tokens } = await registerUser(t.server);
    const res = await request(t.server)
      .post('/drones')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ ...drone, mavlinkSystemId: id })
      .expect(400);
    expect(expectError(res.body, 400).issues?.[0]?.path).toBe('mavlinkSystemId');
  });

  it('DRN-03 a duplicate drone name for the same owner returns 409', async () => {
    const { tokens } = await registerUser(t.server);
    const create = () =>
      request(t.server)
        .post('/drones')
        .set('Authorization', `Bearer ${tokens.accessToken}`)
        .send(drone);
    await create().expect(201);
    expectError((await create().expect(409)).body, 409);
  });

  it('DRN-04 drones require authentication', async () => {
    expectError((await request(t.server).get('/drones').expect(401)).body, 401);
    expectError((await request(t.server).post('/drones').send(drone).expect(401)).body, 401);
  });

  it.each(['name', 'model'] as const)(
    'DRN-05 a NUL character in %s is a 400, not a 500',
    async (field) => {
      const { tokens } = await registerUser(t.server);
      const res = await request(t.server)
        .post('/drones')
        .set('Authorization', `Bearer ${tokens.accessToken}`)
        .send({ ...drone, [field]: 'a\0b' });
      expect(res.status).toBe(400);
      expectError(res.body, 400);
    },
  );

  it('DRN-06 a valid token for a deleted user gets 401 on create, not a 500', async () => {
    const { user, tokens } = await registerUser(t.server);
    const db = new pg.Client({ connectionString: t.databaseUrl });
    await db.connect();
    await db.query('DELETE FROM users WHERE id = $1', [user.id]);
    await db.end();

    const res = await request(t.server)
      .post('/drones')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send(drone);
    expect(res.status).toBe(401);
    expectError(res.body, 401);
  });
});
