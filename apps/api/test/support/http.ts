import { ErrorResponseSchema } from '@drone/shared';

/** Asserts an error response matches the shared contract and returns it. */
export function expectError(body: unknown, statusCode: number) {
  const parsed = ErrorResponseSchema.parse(body);
  if (parsed.statusCode !== statusCode) {
    throw new Error(`expected statusCode ${String(statusCode)}, got ${JSON.stringify(parsed)}`);
  }
  return parsed;
}
