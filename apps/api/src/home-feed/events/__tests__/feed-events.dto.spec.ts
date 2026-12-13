import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { createAppValidationPipe } from '../../../common/pipes/validation-field-errors';
import { FeedEventsBatchDto } from '../feed-events.dto';

const pipe = createAppValidationPipe();
const meta: ArgumentMetadata = { type: 'body', metatype: FeedEventsBatchDto };
const at = '2026-12-13T07:59:00.000Z';
const impression = {
  id: 'evt_00000001',
  type: 'impression',
  at,
  entityType: 'CAR',
  entityId: 'car-1',
  source: 'home',
  sessionId: 'hs_1',
  position: 3,
};

const run = (body: unknown) => pipe.transform(body, meta) as Promise<FeedEventsBatchDto>;

describe('POST /events body', () => {
  it('takes the contract example', async () => {
    const body = await run({
      events: [
        impression,
        { type: 'open_detail', at, entityType: 'SERVICE', entityId: 's-1', source: 'search' },
        { type: 'dwell', at, entityType: 'CAR', entityId: 'car-1', dwellMs: 31000 },
        { type: 'search', at, section: 'cars', query: 'كامري 2020' },
        { type: 'filter_apply', at, section: 'cars', filters: { make: 'Toyota' } },
      ],
    });
    expect(body).toBeInstanceOf(FeedEventsBatchDto);
    expect(body.events).toHaveLength(5);
  });

  it.each([
    ['an empty batch', { events: [] }],
    ['more than 50 events', { events: Array.from({ length: 51 }, () => impression) }],
    ['an unknown type', { events: [{ ...impression, type: 'like' }] }],
    ['an unknown entity type', { events: [{ ...impression, entityType: 'LISTING' }] }],
    ['an impression without a session', { events: [{ ...impression, sessionId: undefined }] }],
    ['an impression without a position', { events: [{ ...impression, position: undefined }] }],
    ['an unknown source', { events: [{ ...impression, source: 'push' }] }],
    ['a time that is not ISO', { events: [{ ...impression, at: 'yesterday' }] }],
    ['a bad event id', { events: [{ ...impression, id: 'a b' }] }],
    [
      'a search over 100 characters',
      { events: [{ type: 'search', at, section: 'cars', query: 'x'.repeat(101) }] },
    ],
    ['a search without a section', { events: [{ type: 'search', at, query: 'x' }] }],
    [
      'a dwell without dwellMs',
      { events: [{ type: 'dwell', at, entityType: 'CAR', entityId: 'c' }] },
    ],
    ['an unknown field', { events: [{ ...impression, userId: 'someone' }] }],
  ])('refuses %s with 400', async (_name, body) => {
    await expect(run(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
