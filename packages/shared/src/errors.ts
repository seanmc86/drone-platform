import { z } from 'zod';

export const ValidationIssueSchema = z.object({
  /** Dot-separated path to the offending field, e.g. "password" or "items.0.name". Empty for the whole body. */
  path: z.string(),
  message: z.string(),
});
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;

/** Shape of every error response from the API. */
export const ErrorResponseSchema = z.object({
  statusCode: z.int(),
  error: z.string(),
  message: z.string(),
  /** Present on 400 validation errors. */
  issues: z.array(ValidationIssueSchema).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
