import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { type ValidationIssue } from '@drone/shared';

/** 400 with field-level issues, in the ErrorResponse shape from @drone/shared. */
export function validationError(issues: ValidationIssue[]): BadRequestException {
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    error: 'Bad Request',
    message: 'Validation failed',
    issues,
  });
}

export function tooManyRequests(): HttpException {
  return new HttpException('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
}

/** SQLSTATE of a Postgres error, whether raised directly by pg or wrapped by Drizzle. */
export function pgErrorCode(error: unknown): string | undefined {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.cause?.code ?? e?.code;
  return typeof code === 'string' ? code : undefined;
}

export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';
