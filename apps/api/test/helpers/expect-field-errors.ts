import { BadRequestException } from '@nestjs/common';

export type FieldErrorSummary = { field: string; code: string };

function isFieldErrorEntry(item: unknown): item is FieldErrorSummary {
  return (
    typeof item === 'object' &&
    item !== null &&
    'field' in item &&
    typeof item.field === 'string' &&
    'code' in item &&
    typeof item.code === 'string'
  );
}

export function extractFieldErrors(err: unknown): FieldErrorSummary[] {
  if (!(err instanceof BadRequestException)) return [];
  const body = err.getResponse();
  if (typeof body !== 'object' || body === null || !('fieldErrors' in body)) return [];
  const raw = body.fieldErrors;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isFieldErrorEntry).map((e) => ({ field: e.field, code: e.code }));
}

export function expectFieldErrors(err: unknown, expected: FieldErrorSummary[]): void {
  expect(err).toBeInstanceOf(BadRequestException);
  expect(extractFieldErrors(err)).toEqual(expected);
}
