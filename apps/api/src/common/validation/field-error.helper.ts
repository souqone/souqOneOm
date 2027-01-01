import { BadRequestException } from '@nestjs/common';
import type { FieldErrorCode } from '../pipes/validation-field-errors';

/**
 * A 400 that names the field at fault; `errorCode` is the stable code of the whole response.
 * `message` is written for that field, and `messageField` says so: a client shows the sentence
 * under it and nowhere else.
 */
export function throwFieldValidationError(
  field: string,
  code: FieldErrorCode,
  message: string,
  errorCode?: string,
): never {
  throw new BadRequestException({
    statusCode: 400,
    message,
    error: 'Bad Request',
    ...(errorCode ? { code: errorCode } : {}),
    fieldErrors: [{ field, code }],
    messageField: field,
  });
}
