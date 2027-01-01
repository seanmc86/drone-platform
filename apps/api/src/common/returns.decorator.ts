import { applyDecorators, HttpCode, SerializeOptions } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { STATUS_CODES } from 'node:http';
import { ErrorResponseSchema } from '@drone/shared';
import { z } from 'zod';

/**
 * Declares a route's success response once, for both runtime and docs (ADR-002):
 * - SerializeOptions: the response is validated against the schema and unknown fields are stripped, so internal
 *   fields (e.g. password_hash) can't leak.
 * - ApiResponse: the same schema documents the response in OpenAPI.
 */
export function Returns(status: number, schema: z.ZodType, description?: string) {
  // Nest's serializer validates each element of an array response against the schema, so a top-level array
  // schema would reject valid responses. Wrap lists in an object (`{ items: [...] }`), as DroneListSchema does.
  if (schema instanceof z.ZodArray) {
    throw new TypeError(
      '@Returns() needs an object schema: wrap lists, e.g. z.object({ items: z.array(...) })',
    );
  }
  return applyDecorators(
    HttpCode(status),
    SerializeOptions({ schema }),
    ApiResponse({ status, standardSchema: schema, description: description ?? 'Success' }),
  );
}

/** Documents the error responses a route can return, all in the shared ErrorResponse shape. */
export function Errors(...statuses: number[]) {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        standardSchema: ErrorResponseSchema,
        description: STATUS_CODES[status] ?? 'Error',
      }),
    ),
  );
}
