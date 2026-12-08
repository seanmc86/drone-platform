import { type Server } from 'node:http';
import { type AuthResponse, AuthResponseSchema, ErrorResponseSchema } from '@drone/shared';
import request from 'supertest';

/** Passes NIST length and isn't in the common-password list or related to the test emails. */
export const STRONG_PASSWORD = 'correct horse battery staple 42';

let counter = 0;
/** Unique email per call, so tests in a file never collide. */
export function uniqueEmail(prefix = 'pilot'): string {
  counter += 1;
  return `${prefix}.${String(Date.now())}.${String(counter)}@example.com`;
}

export async function registerUser(
  server: Server,
  overrides: Partial<{ email: string; password: string; displayName: string }> = {},
): Promise<AuthResponse & { password: string }> {
  const body = {
    email: uniqueEmail(),
    password: STRONG_PASSWORD,
    displayName: 'Test Pilot',
    ...overrides,
  };
  const res = await request(server).post('/auth/register').send(body).expect(201);
  return { ...AuthResponseSchema.parse(res.body), password: body.password };
}

export async function login(server: Server, email: string, password: string) {
  return request(server).post('/auth/login').send({ email, password });
}

export async function refresh(server: Server, refreshToken: string) {
  return request(server).post('/auth/refresh').send({ refreshToken });
}

/** Asserts an error response matches the shared contract and returns it. */
export function expectError(body: unknown, statusCode: number) {
  const parsed = ErrorResponseSchema.parse(body);
  if (parsed.statusCode !== statusCode) {
    throw new Error(`expected statusCode ${String(statusCode)}, got ${JSON.stringify(parsed)}`);
  }
  return parsed;
}
