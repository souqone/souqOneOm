import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ListingStatus, ListingType } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  assertOwnerCanEdit,
  assertOwnerCanSetDealType,
  assertOwnerTransition,
  OwnerStatusSection,
} from './owner-status-policy';
import { OwnerStatusCommandDto } from './owner-status-command.dto';

const SECTIONS: readonly OwnerStatusSection[] = ['cars', 'buses', 'equipment', 'parts', 'services'];
const DEAL_TYPES: readonly (ListingType | null)[] = [...Object.values(ListingType), null];
const STATUSES = Object.values(ListingStatus);

/** Every allowed move, written out as `section dealType from>to`; "*" means any deal type. */
const ALLOWED = [
  'cars * ACTIVE>ARCHIVED',
  'cars * ARCHIVED>ACTIVE',
  'cars * DRAFT>ACTIVE',
  'cars SALE ACTIVE>SOLD',
  'buses * ACTIVE>ARCHIVED',
  'buses * ARCHIVED>ACTIVE',
  'buses * DRAFT>ACTIVE',
  'buses SALE ACTIVE>SOLD',
  'buses RENTAL ACTIVE>RENTED',
  'buses RENTAL RENTED>ACTIVE',
  'equipment * ACTIVE>ARCHIVED',
  'equipment * ARCHIVED>ACTIVE',
  'equipment * DRAFT>ACTIVE',
  'equipment SALE ACTIVE>SOLD',
  'equipment RENTAL ACTIVE>RENTED',
  'equipment RENTAL RENTED>ACTIVE',
  'parts * ACTIVE>ARCHIVED',
  'parts * ARCHIVED>ACTIVE',
  'parts SALE ACTIVE>SOLD',
  'services * ACTIVE>ARCHIVED',
  'services * ARCHIVED>ACTIVE',
];

const CASES = SECTIONS.flatMap((section) =>
  DEAL_TYPES.flatMap((dealType) =>
    STATUSES.flatMap((from) =>
      STATUSES.map((to) => ({
        section,
        dealType,
        from,
        to,
        allowed:
          ALLOWED.includes(`${section} * ${from}>${to}`) ||
          ALLOWED.includes(`${section} ${dealType} ${from}>${to}`),
      })),
    ),
  ),
);

describe('assertOwnerTransition', () => {
  it.each(CASES.filter((c) => c.allowed))(
    'allows $section $dealType $from -> $to',
    ({ section, dealType, from, to }) => {
      expect(() => assertOwnerTransition(section, from, to, dealType)).not.toThrow();
    },
  );

  it.each(CASES.filter((c) => !c.allowed))(
    'refuses $section $dealType $from -> $to',
    ({ section, dealType, from, to }) => {
      expect(() => assertOwnerTransition(section, from, to, dealType)).toThrow(BadRequestException);
    },
  );

  it('answers with the same code in every section', () => {
    for (const section of SECTIONS) {
      expect(() => assertOwnerTransition(section, 'SOLD', 'ACTIVE', 'SALE')).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'INVALID_STATUS_TRANSITION' }),
        }),
      );
    }
  });
});

describe('assertOwnerCanEdit', () => {
  it.each(['SOLD', 'SUSPENDED'] as const)('refuses a %s listing', (status) => {
    expect(() => assertOwnerCanEdit(status)).toThrow(
      new ForbiddenException('لا يمكن تعديل إعلان موقوف أو مباع'),
    );
  });

  it.each(STATUSES.filter((status) => status !== 'SOLD' && status !== 'SUSPENDED'))(
    'allows a %s listing',
    (status) => {
      expect(() => assertOwnerCanEdit(status)).not.toThrow();
    },
  );
});

describe('assertOwnerCanSetDealType', () => {
  it('refuses another deal type while the listing is rented', () => {
    expect(() => assertOwnerCanSetDealType({ status: 'RENTED', dealType: 'RENTAL' }, 'SALE')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ fieldErrors: [{ field: 'dealType', code: 'INVALID_CHOICE' }] }),
      }),
    );
  });

  it.each([
    ['the same deal type is sent again', 'RENTED', 'RENTAL'],
    ['the edit leaves the deal type out', 'RENTED', undefined],
    ['the listing is not rented', 'ACTIVE', 'SALE'],
  ] as const)('allows the edit when %s', (_when, status, requested) => {
    expect(() => assertOwnerCanSetDealType({ status, dealType: 'RENTAL' }, requested)).not.toThrow();
  });
});

describe('OwnerStatusCommandDto', () => {
  const errorsFor = async (body: object) =>
    (await validate(plainToInstance(OwnerStatusCommandDto, body))).map((error) => error.property);

  it('accepts the version the client read', async () => {
    await expect(errorsFor({ version: 1 })).resolves.toEqual([]);
  });

  it.each([{}, { version: 0 }, { version: 1.5 }, { version: '2' }, { version: null }])(
    'rejects %j',
    async (body) => {
      await expect(errorsFor(body)).resolves.toEqual(['version']);
    },
  );
});
