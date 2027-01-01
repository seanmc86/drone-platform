/**
 * Request validation, response stripping and error normalisation, through real HTTP. Uses the test-only
 * ProbeController so these guarantees are checked independently of whichever product routes exist.
 */
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { bootTestApp, type TestApp } from '../support/app.js';
import { expectError } from '../support/http.js';
import { ProbeController } from '../support/probe.controller.js';

let t: TestApp;

beforeAll(async () => {
  t = await bootTestApp({}, [ProbeController]);
});

afterAll(async () => {
  await t.close();
});

describe('request validation (ADR-002)', () => {
  it('PIPE-01 a valid request is transformed: numeric strings coerced, text trimmed', async () => {
    const res = await request(t.server)
      .post('/__probe/validate')
      .send({ count: '5', name: '  Ada  ', nested: { items: [{ id: 1 }] } })
      .expect(200);
    expect(res.body).toEqual({ count: 5, name: 'Ada' });
  });

  it('PIPE-02 an invalid nested field is a 400 with a dotted path through keys and array indexes', async () => {
    const res = await request(t.server)
      .post('/__probe/validate')
      .send({ count: 1, name: 'x', nested: { items: [{ id: 1 }, { id: 'two' }] } })
      .expect(400);
    const error = expectError(res.body, 400);
    expect(error.message).toBe('Validation failed');
    expect(error.issues?.map((i) => i.path)).toEqual(['nested.items.1.id']);
  });

  it('PIPE-03 several problems are all reported, and a body that is not an object has an empty path', async () => {
    const many = await request(t.server).post('/__probe/validate').send({ count: 'x', name: '' });
    const paths = expectError(many.body, 400)
      .issues?.map((i) => i.path)
      .sort();
    expect(paths).toEqual(['count', 'name', 'nested']);

    const root = await request(t.server).post('/__probe/validate').send([]).expect(400);
    expect(expectError(root.body, 400).issues?.map((i) => i.path)).toEqual(['']);
  });
});

describe('response serialisation', () => {
  it('RET-01 fields the response schema does not declare never reach the client', async () => {
    const res = await request(t.server).get('/__probe/leak').expect(200);
    expect(res.text).not.toContain('must-not-leak');
    expect(res.text).not.toContain('passwordHash');
    expect(JSON.parse(res.text)).toEqual({ count: 1, name: 'visible' });
  });
});

describe('error normalisation', () => {
  it('ERR-01 HTTP exceptions with string and array messages use the ErrorResponse shape', async () => {
    const str = await request(t.server).get('/__probe/http-string').expect(400);
    expect(expectError(str.body, 400).message).toBe('plain message');

    const arr = await request(t.server).get('/__probe/http-array').expect(400);
    expect(expectError(arr.body, 400).message).toBe('first problem; second problem');
  });

  it('ERR-02 an unexpected error is a generic 500: details are logged, never returned', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(t.server).get('/__probe/boom').expect(500);
      expect(expectError(res.body, 500).message).toBe('Internal server error');
      expect(res.text).not.toContain('hunter2');
      expect(logged.mock.calls.flat().join(' ')).toContain('hunter2');
    } finally {
      logged.mockRestore();
    }
  });

  it('ERR-03 an unknown route is a 404 in the same shape', async () => {
    const res = await request(t.server).get('/__probe/nope').expect(404);
    expectError(res.body, 404);
  });
});
