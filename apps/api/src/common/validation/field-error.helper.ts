import { BadRequestException } from '@nestjs/common';

export type ValidationFieldErrorCode =
  | 'REQUIRED'
  | 'OUT_OF_RANGE'
  | 'INVALID_CHOICE'
  | 'INVALID_FORMAT'
  | 'TOO_SHORT'
  | 'TOO_LONG';

export function throwFieldValidationError(
  field: string,
  code: ValidationFieldErrorCode,
  message: string,
): never {
  throw new BadRequestException({
    statusCode: 400,
    message,
    error: 'Bad Request',
    fieldErrors: [{ field, code }],
  });
}
