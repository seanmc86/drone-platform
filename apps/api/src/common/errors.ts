import { BadRequestException, HttpStatus } from '@nestjs/common';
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
