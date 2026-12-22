import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_INT } from '../validation/column-limits';

/**
 * One rule per kind of query parameter, shared by every list and search DTO: a value the server
 * cannot use is refused with 400, never ignored and never passed on to the database.
 */

export const QUERY_TEXT_MAX_LENGTH = 200;

export function QueryText(maxLength = QUERY_TEXT_MAX_LENGTH): PropertyDecorator {
  return applyDecorators(IsOptional(), IsString(), MaxLength(maxLength));
}

export function QueryInt(min: number, max = MAX_INT): PropertyDecorator {
  return applyDecorators(IsOptional(), Type(() => Number), IsInt(), Min(min), Max(max));
}

export function QueryNumber(min: number, max = Number.MAX_SAFE_INTEGER): PropertyDecorator {
  return applyDecorators(IsOptional(), Type(() => Number), IsNumber(), Min(min), Max(max));
}

export function QueryYear(): PropertyDecorator {
  return QueryInt(1900, 2100);
}

export function QueryBoolean(): PropertyDecorator {
  const parse = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);
  return applyDecorators(IsOptional(), Transform(parse), IsBoolean());
}

export function QueryChoice(values: readonly string[], message?: string): PropertyDecorator {
  return applyDecorators(IsOptional(), IsIn(values, { message }));
}

/** Several choices: `a,b` or a repeated key. */
export function QueryChoices(values: readonly string[], message?: string): PropertyDecorator {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => splitList(value)),
    IsArray(),
    IsIn(values, { each: true, message }),
  );
}

function splitList(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  const entries = Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(',') : null;
  return entries ? entries.map((entry) => entry.trim()).filter(Boolean) : value;
}
