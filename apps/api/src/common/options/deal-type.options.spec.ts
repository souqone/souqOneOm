import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  DEAL_TYPE_BY_SECTION,
  DealTypeSection,
  assertBusContractAllowed,
  assertSectionDealType,
} from './index';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { QueryBusListingsDto } from '../../buses/dto/query-bus-listings.dto';
import { UpdateBusListingDto } from '../../buses/dto/update-bus-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { QueryPartsDto } from '../../parts/dto/query-parts.dto';
import { SearchService } from '../../search/search.service';
import { extractDtoFieldErrors } from '../pipes/validation-field-errors';
import { createTypedMock } from '../../../test/helpers/mock-factory';
import { OperatorLiveService } from '../../operators/operator-live.service';

describe('FIX 3: dealTypeBySection & bus hasContract validation', () => {
  const ALL_DEAL_TYPES = ['SALE', 'RENTAL', 'WANTED'] as const;

  const ALLOWED_CASES: Array<[DealTypeSection, string]> = [
    ['cars', 'SALE'],
    ['cars', 'RENTAL'],
    ['cars', 'WANTED'],
    ['buses', 'SALE'],
    ['buses', 'RENTAL'],
    ['equipment', 'SALE'],
    ['equipment', 'RENTAL'],
    ['equipment', 'WANTED'],
    ['parts', 'SALE'],
    ['parts', 'WANTED'],
  ];

  const REJECTED_CASES: Array<[DealTypeSection, string]> = [
    ['buses', 'WANTED'],
    ['parts', 'RENTAL'],
    ['cars', 'INVALID'],
    ['equipment', 'INVALID'],
  ];

  it.each(ALLOWED_CASES)('allows %s + %s', (section, dealType) => {
    expect(() => assertSectionDealType(section, dealType)).not.toThrow();
    expect(DEAL_TYPE_BY_SECTION[section]).toContain(dealType);
  });

  it.each(REJECTED_CASES)(
    'rejects %s + %s with 400 fieldErrors [{ field: "dealType", code: "INVALID_CHOICE" }]',
    (section, dealType) => {
      let caught: unknown;
      try {
        assertSectionDealType(section, dealType);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      const res = (caught as BadRequestException).getResponse() as {
        statusCode: number;
        message: string[];
        fieldErrors: Array<{ field: string; code: string }>;
      };
      expect(res.statusCode).toBe(400);
      expect(res.fieldErrors).toEqual([{ field: 'dealType', code: 'INVALID_CHOICE' }]);
      expect(res.message[0]).toBeTruthy();
    },
  );

  describe('Bus hasContract rules', () => {
    it.each([
      ['SALE', true],
      ['SALE', false],
      ['SALE', undefined],
      ['RENTAL', false],
      ['RENTAL', undefined],
    ] as const)('allows bus dealType=%s with hasContract=%s', (dealType, hasContract) => {
      expect(() => assertBusContractAllowed(dealType, hasContract)).not.toThrow();
    });

    it.each(['RENTAL', 'WANTED'] as const)(
      'rejects bus dealType=%s with hasContract=true (400 fieldErrors hasContract)',
      (dealType) => {
        let caught: unknown;
        try {
          assertBusContractAllowed(dealType, true);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(BadRequestException);
        const res = (caught as BadRequestException).getResponse() as {
          statusCode: number;
          fieldErrors: Array<{ field: string; code: string }>;
        };
        expect(res.statusCode).toBe(400);
        expect(res.fieldErrors).toEqual([{ field: 'hasContract', code: 'INVALID_CHOICE' }]);
      },
    );
  });

  describe('DTO ValidationPipe fieldErrors for buses and parts', () => {
    it('rejects bus WANTED in CreateBusListingDto, UpdateBusListingDto, and QueryBusListingsDto', async () => {
      for (const dto of [
        plainToInstance(CreateBusListingDto, { dealType: 'WANTED' }),
        plainToInstance(UpdateBusListingDto, { version: 1, dealType: 'WANTED' }),
      ]) {
        const errors = await validate(dto);
        const fields = extractDtoFieldErrors(errors);
        expect(fields).toContainEqual({ field: 'dealType', code: 'INVALID_CHOICE' });
      }
      const queryErrors = await validate(plainToInstance(QueryBusListingsDto, { dealType: 'WANTED' }));
      expect(queryErrors.find((e) => e.property === 'dealType')?.constraints).toHaveProperty('isIn');
    });

    it('rejects parts RENTAL in CreatePartDto and QueryPartsDto', async () => {
      const createErrors = await validate(plainToInstance(CreatePartDto, { dealType: 'RENTAL' }));
      const fields = extractDtoFieldErrors(createErrors);
      expect(fields).toContainEqual({ field: 'dealType', code: 'INVALID_CHOICE' });

      const queryErrors = await validate(plainToInstance(QueryPartsDto, { dealType: 'RENTAL' }));
      expect(queryErrors.find((e) => e.property === 'dealType')?.constraints).toHaveProperty('isIn');
    });
  });

  describe('SearchService single-section dealType validation', () => {
    it('rejects GET /search?entityType=buses&dealType=WANTED and entityType=parts&dealType=RENTAL with 400', async () => {
      const searchService = new SearchService(null as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());
      await expect(searchService.search({ entityType: 'buses', dealType: 'WANTED' })).rejects.toThrow(
        BadRequestException,
      );
      await expect(searchService.search({ entityType: 'parts', dealType: 'RENTAL' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('allows all valid pairs in SearchService without throwing', async () => {
      const searchService = new SearchService(null as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());
      for (const dt of ALL_DEAL_TYPES) {
        if (DEAL_TYPE_BY_SECTION.buses.includes(dt)) {
          await expect(searchService.search({ entityType: 'buses', dealType: dt })).resolves.toBeDefined();
        }
        if (DEAL_TYPE_BY_SECTION.parts.includes(dt)) {
          await expect(searchService.search({ entityType: 'parts', dealType: dt })).resolves.toBeDefined();
        }
      }
    });
  });
});
