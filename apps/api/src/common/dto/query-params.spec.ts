import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MAX_INT } from '../validation/column-limits';
import {
  QUERY_TEXT_MAX_LENGTH,
  QueryBoolean,
  QueryChoice,
  QueryChoices,
  QueryInt,
  QueryNumber,
  QueryText,
} from './query-params';

class SampleQuery {
  @QueryText() text?: string;
  @QueryInt(1) id?: number;
  @QueryNumber(0) price?: number;
  @QueryBoolean() flag?: boolean;
  @QueryChoice(['a', 'b']) choice?: string;
  @QueryChoices(['a', 'b'], 'غير صالح') choices?: string[];
}

const parse = (query: Record<string, unknown>) => plainToInstance(SampleQuery, query);
const refusedParams = (query: Record<string, unknown>) => validateSync(parse(query)).map((error) => error.property);

describe('query parameters', () => {
  it('accepts a query with nothing in it', () => {
    expect(refusedParams({})).toEqual([]);
  });

  it.each<[keyof SampleQuery, unknown, unknown]>([
    ['text', 'تويوتا', 'تويوتا'],
    ['id', '1', 1],
    ['id', String(MAX_INT), MAX_INT],
    ['price', '0', 0],
    ['price', '12.5', 12.5],
    ['flag', 'true', true],
    ['flag', 'false', false],
    ['choice', 'a', 'a'],
    ['choices', 'a, b', ['a', 'b']],
    ['choices', ['a', 'b'], ['a', 'b']],
    ['choices', '', undefined],
  ])('reads %s=%j as %j', (param, sent, read) => {
    expect(refusedParams({ [param]: sent })).toEqual([]);
    expect(parse({ [param]: sent })[param]).toEqual(read);
  });

  it.each<[keyof SampleQuery, unknown]>([
    ['text', 'a'.repeat(QUERY_TEXT_MAX_LENGTH + 1)],
    ['text', ['a', 'b']],
    ['id', '0'],
    ['id', '1.5'],
    ['id', 'abc'],
    ['id', String(MAX_INT + 1)],
    ['price', '-1'],
    ['price', 'abc'],
    ['price', 'Infinity'],
    ['flag', 'maybe'],
    ['choice', 'c'],
    ['choices', 'a,c'],
  ])('refuses %s=%j', (param, sent) => {
    expect(refusedParams({ [param]: sent })).toEqual([param]);
  });

  it('keeps the message a list already had for a wrong choice', () => {
    const [error] = validateSync(parse({ choices: 'c' }));
    expect(error.constraints).toEqual({ isIn: 'غير صالح' });
  });
});
