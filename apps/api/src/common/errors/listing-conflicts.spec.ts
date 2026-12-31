import type { ArgumentsHost, ConflictException } from '@nestjs/common';
import { GlobalExceptionFilter } from '../filters/http-exception.filter';
import * as conflicts from './listing-conflicts';

const { LISTING_CONFLICT_CODES, ...factories } = conflicts;

/** What a client receives for an exception. */
function answerOf(exception: ConflictException) {
  const json = jest.fn();
  const host = { switchToHttp: () => ({ getResponse: () => ({ status: () => ({ json }) }) }) };
  new GlobalExceptionFilter().catch(exception, host as unknown as ArgumentsHost);
  return json.mock.calls[0][0] as { statusCode: number; code: string; message: string };
}

describe('listing conflicts', () => {
  const answers = Object.values(factories).map((factory) => answerOf(factory()));

  it('answers 409 with one code per cause', () => {
    expect(answers.map((answer) => answer.statusCode)).toEqual(answers.map(() => 409));
    expect(answers.map((answer) => answer.code).sort()).toEqual(Object.values(LISTING_CONFLICT_CODES).sort());
  });

  it('keeps the messages clients already show', () => {
    expect(answerOf(conflicts.duplicateListingConflict()).message).toBe(
      'تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.',
    );
    expect(answerOf(conflicts.staleVersionConflict()).message).toBe(
      'تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.',
    );
  });
});
