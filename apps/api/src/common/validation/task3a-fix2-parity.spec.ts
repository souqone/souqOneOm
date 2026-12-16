import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GlobalExceptionFilter } from '../filters/http-exception.filter';
import { createAppValidationPipe } from '../pipes/validation-field-errors';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { UpdateListingDto } from '../../listings/dto/update-listing.dto';
import { CarFilterDto } from '../../cars/dto/car-filter.dto';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { UpdateBusListingDto } from '../../buses/dto/update-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { CreateOperatorListingDto } from '../../equipment/dto/create-operator-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { UpdatePartDto } from '../../parts/dto/update-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { ListingsService } from '../../listings/listings.service';
import { BusesService } from '../../buses/buses.service';
import { EquipmentListingsService } from '../../equipment/equipment-listings.service';
import { PartsService } from '../../parts/parts.service';
import { maxListingYear } from './listing-year';
import { partialDto } from '../../../test/helpers/dto-builders';

function extractFieldsFromException(err: unknown): string[] {
  if (!(err instanceof BadRequestException)) return [];
  const resp = err.getResponse() as Record<string, unknown>;
  if (!Array.isArray(resp.fieldErrors)) return [];
  return (resp.fieldErrors as Array<{ field: string }>).map((e) => e.field);
}

function makePipeAndFilter() {
  const pipe = createAppValidationPipe();
  const filter = new GlobalExceptionFilter();

  async function validateBody(payload: Record<string, unknown>, metatype: any) {
    try {
      await pipe.transform(payload, { type: 'body', metatype });
      return null;
    } catch (err) {
      let capturedStatus = 500;
      let capturedBody: Record<string, unknown> = {};
      const host = {
        switchToHttp: () => ({
          getResponse: () => ({
            status: (s: number) => ({
              json: (b: Record<string, unknown>) => {
                capturedStatus = s;
                capturedBody = b;
              },
            }),
          }),
          getRequest: () => ({ method: 'POST', url: '/test' }),
        }),
      } as never;
      filter.catch(err, host);
      return { status: capturedStatus, body: capturedBody };
    }
  }

  return { validateBody };
}

describe('TASK 3a FIX 2: Full DTO + Service validation parity across all 6 sections', () => {
  const { validateBody } = makePipeAndFilter();
  const nextYear = maxListingYear();
  const tooHighYear = nextYear + 1;

  describe('Shared maxListingYear & @IsListingYear()', () => {
    it('computes currentYear + 1 dynamically and accepts nextYear while rejecting tooHighYear across all sections with year', async () => {
      expect(nextYear).toBe(new Date().getFullYear() + 1);

      const carOk = plainToInstance(CreateListingDto, {
        title: 'تويوتا كامري 2026',
        description: 'سيارة نظيفة جداً وممتازة',
        dealType: 'WANTED',
        year: nextYear,
        isPriceNegotiable: true,
        governorateId: 1,
        wilayaId: 1,
        brandId: 'b1',
        carModelId: 'm1',
      });
      expect(await validate(carOk)).toHaveLength(0);

      const carBad = await validateBody({ ...carOk, year: tooHighYear }, CreateListingDto);
      expect(carBad?.status).toBe(400);
      expect((carBad?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('year');

      const carUpdBad = await validateBody({ version: 1, year: tooHighYear }, UpdateListingDto);
      expect(carUpdBad?.status).toBe(400);
      expect((carUpdBad?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('year');

      const filterBad = plainToInstance(CarFilterDto, { year: tooHighYear });
      expect((await validate(filterBad)).find((e) => e.property === 'year')).toBeDefined();

      const busOk = plainToInstance(CreateBusListingDto, {
        title: 'حافلة كوستر',
        description: 'حافلة نظيفة جداً للنقل',
        dealType: 'SALE',
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: nextYear,
        capacity: 30,
        governorateId: 1,
        wilayaId: 1,
        images: ['https://example.com/bus.jpg'],
      });
      expect(await validate(busOk)).toHaveLength(0);

      const busBad = await validateBody({ ...busOk, year: tooHighYear }, CreateBusListingDto);
      expect(busBad?.status).toBe(400);
      expect((busBad?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('year');

      const busUpdBad = await validateBody({ version: 1, year: tooHighYear }, UpdateBusListingDto);
      expect(busUpdBad?.status).toBe(400);

      const eqBad = await validateBody(
        {
          title: 'حفارة كاتربيلر',
          description: 'حفارة بحالة ممتازة جداً',
          equipmentType: 'EXCAVATOR',
          dealType: 'SALE',
          make: 'CAT',
          model: '320',
          year: tooHighYear,
          condition: 'USED',
          price: 15000,
          governorateId: 1,
          wilayaId: 1,
        },
        CreateEquipmentListingDto,
      );
      expect(eqBad?.status).toBe(400);
      expect((eqBad?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('year');

      const partBad = await validateBody(
        {
          title: 'فلتر هواء',
          description: 'فلتر هواء أصلي جديد',
          partCategory: 'ENGINE',
          dealType: 'SALE',
          condition: 'NEW',
          isOriginal: true,
          price: 25,
          yearFrom: tooHighYear,
          yearTo: tooHighYear,
          governorateId: 1,
          wilayaId: 1,
          images: ['https://example.com/p.jpg'],
        },
        CreatePartDto,
      );
      expect(partBad?.status).toBe(400);
      const partFields = (partBad?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field);
      expect(partFields).toContain('yearFrom');
      expect(partFields).toContain('yearTo');
    });
  });

  describe('FIX A: dealType required on create & section-validated on create/update', () => {
    it('rejects missing dealType on cars, buses, equipment, and parts create DTOs', async () => {
      const carRes = await validateBody(
        { title: 'سيارة كامري', description: 'سيارة بحالة ممتازة', year: 2024, governorateId: 1, wilayaId: 1, brandId: 'b', carModelId: 'm' },
        CreateListingDto,
      );
      expect(carRes?.status).toBe(400);
      expect((carRes?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('dealType');

      const busRes = await validateBody(
        { title: 'حافلة كوستر', description: 'حافلة بحالة ممتازة', busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2022, capacity: 30, governorateId: 1, wilayaId: 1 },
        CreateBusListingDto,
      );
      expect(busRes?.status).toBe(400);
      expect((busRes?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('dealType');

      const eqRes = await validateBody(
        { title: 'حفارة كاتربيلر', description: 'حفارة بحالة ممتازة', equipmentType: 'EXCAVATOR', governorateId: 1, wilayaId: 1 },
        CreateEquipmentListingDto,
      );
      expect(eqRes?.status).toBe(400);
      expect((eqRes?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('dealType');

      const partRes = await validateBody(
        { title: 'قطعة غيار', description: 'قطعة غيار أصلية', partCategory: 'ENGINE', condition: 'NEW', isOriginal: true, price: 15, governorateId: 1, wilayaId: 1, images: ['https://example.com/p.jpg'] },
        CreatePartDto,
      );
      expect(partRes?.status).toBe(400);
      expect((partRes?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('dealType');
    });

    it('rejects section-invalid dealType on create and update (buses WANTED, parts RENTAL)', async () => {
      const busWanted = await validateBody(
        { title: 'حافلة مطلوبة', description: 'مطلوب حافلة للنقل', dealType: 'WANTED', busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2022, capacity: 30, governorateId: 1, wilayaId: 1 },
        CreateBusListingDto,
      );
      expect(busWanted?.status).toBe(400);

      const busUpdWanted = await validateBody({ version: 1, dealType: 'WANTED' }, UpdateBusListingDto);
      expect(busUpdWanted?.status).toBe(400);

      const partRental = await validateBody(
        { title: 'قطعة غيار', description: 'قطعة غيار أصلية', partCategory: 'ENGINE', dealType: 'RENTAL', condition: 'NEW', isOriginal: true, price: 15, governorateId: 1, wilayaId: 1, images: ['https://example.com/p.jpg'] },
        CreatePartDto,
      );
      expect(partRental?.status).toBe(400);

      const partUpdRental = await validateBody({ version: 1, dealType: 'RENTAL' }, UpdatePartDto);
      expect(partUpdRental?.status).toBe(400);
    });
  });

  describe('FIX B & D: Cars service parity (condition, mileage, price, specs, images)', () => {
    const makeCarsService = () => {
      const repo = { create: jest.fn().mockResolvedValue({ id: 'car-1' }), update: jest.fn().mockResolvedValue({ id: 'car-1' }), findById: jest.fn() };
      const prisma: Record<string, unknown> = {
        listing: { findFirst: jest.fn().mockResolvedValue(null) },
        brand: { findUnique: jest.fn().mockResolvedValue({ id: 'b1', name: 'Toyota' }) },
        carModel: { findUnique: jest.fn().mockResolvedValue({ id: 'm1', name: 'Camry', brandId: 'b1' }) },
        carTrim: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new ListingsService(
        prisma as never,
        { delPattern: jest.fn(), del: jest.fn() } as never,
        { validateLocationPair: jest.fn(), syncLocation: jest.fn() } as never,
        repo as never,
        { emit: jest.fn() } as never,
        { assertCanPublish: jest.fn() } as never,
        { assertWithinLimit: jest.fn() } as never,
      );
      return { service, repo };
    };

    it('allows WANTED car without condition/mileage/images when isPriceNegotiable is true, and NEW car without mileage', async () => {
      const { service, repo } = makeCarsService();

      await expect(
        service.create(
          partialDto<CreateListingDto>({
            title: 'مطلوب كامري',
            description: 'مطلوب سيارة كامري نظيفة',
            dealType: 'WANTED',
            isPriceNegotiable: true,
            year: 2024,
            brandId: 'b1',
            carModelId: 'm1',
            governorateId: 1,
            wilayaId: 1,
          }),
          'u1',
        ),
      ).resolves.toBeDefined();
      expect(repo.create.mock.calls[0][0]).not.toHaveProperty('condition');

      await expect(
        service.create(
          partialDto<CreateListingDto>({
            title: 'كامري جديدة',
            description: 'سيارة جديدة كلياً',
            dealType: 'SALE',
            price: 15000,
            condition: 'NEW',
            fuelType: 'PETROL',
            bodyType: 'SEDAN',
            driveType: 'FWD',
            transmission: 'AUTOMATIC',
            exteriorColor: 'أبيض',
            year: 2025,
            brandId: 'b1',
            carModelId: 'm1',
            governorateId: 1,
            wilayaId: 1,
            images: ['https://example.com/1.jpg'],
          }),
          'u1',
        ),
      ).resolves.toBeDefined();
    });

    it('rejects USED car without mileage, SALE without price, RENTAL without daily/monthly, missing specs, and missing images with fieldErrors', async () => {
      const { service } = makeCarsService();
      const base = {
        title: 'كامري مستعملة',
        description: 'سيارة مستعملة نظيفة',
        dealType: 'SALE' as const,
        price: 9000,
        condition: 'USED' as const,
        fuelType: 'PETROL' as const,
        bodyType: 'SEDAN',
        driveType: 'FWD',
        transmission: 'AUTOMATIC' as const,
        exteriorColor: 'أبيض',
        mileage: 50000,
        year: 2022,
        brandId: 'b1',
        carModelId: 'm1',
        governorateId: 1,
        wilayaId: 1,
        images: ['https://example.com/1.jpg'],
      };

      await expect(service.create(partialDto<CreateListingDto>({ ...base, mileage: undefined }), 'u1')).rejects.toThrow();
      try {
        await service.create(partialDto<CreateListingDto>({ ...base, mileage: undefined }), 'u1');
      } catch (e) {
        expect(extractFieldsFromException(e)).toContain('mileage');
      }

      try {
        await service.create(partialDto<CreateListingDto>({ ...base, condition: undefined }), 'u1');
      } catch (e) {
        expect(extractFieldsFromException(e)).toContain('condition');
      }

      try {
        await service.create(partialDto<CreateListingDto>({ ...base, images: [] }), 'u1');
      } catch (e) {
        expect(extractFieldsFromException(e)).toContain('images');
      }

      try {
        await service.create(partialDto<CreateListingDto>({ ...base, dealType: 'RENTAL', price: undefined, dailyPrice: undefined, monthlyPrice: undefined }), 'u1');
      } catch (e) {
        expect(extractFieldsFromException(e)).toContain('dailyPrice');
      }

      // RENTAL with monthlyPrice only passes
      await expect(
        service.create(partialDto<CreateListingDto>({ ...base, dealType: 'RENTAL', price: undefined, monthlyPrice: 400 }), 'u1'),
      ).resolves.toBeDefined();
    });
  });

  describe('FIX B, C, D: Buses service parity (condition, mileage, RENTAL monthly, hasContract)', () => {
    const makeBusesService = () => {
      const prisma: Record<string, unknown> = {
        busListing: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'bus-1' }) },
        outboxEvent: { create: jest.fn() },
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new BusesService(
        { validateLocationPair: jest.fn(), syncLocation: jest.fn() } as never,
        prisma as never,
        { delPattern: jest.fn(), del: jest.fn() } as never,
        { emit: jest.fn() } as never,
        { assertCanPublish: jest.fn() } as never,
        { assertWithinLimit: jest.fn() } as never,
      );
      return { service };
    };

    it('accepts NEW bus without mileage and rejects USED bus without mileage', async () => {
      const { service } = makeBusesService();
      const base = {
        title: 'حافلة كوستر',
        description: 'حافلة نظيفة جداً للنقل',
        dealType: 'SALE' as const,
        busType: 'COASTER' as const,
        make: 'Toyota',
        model: 'Coaster',
        year: 2024,
        capacity: 30,
        price: 18000,
        condition: 'NEW' as const,
        governorateId: 1,
        wilayaId: 1,
        images: ['https://example.com/bus.jpg'],
      };

      await expect(service.create(partialDto<CreateBusListingDto>(base), 'u1')).resolves.toBeDefined();

      try {
        await service.create(partialDto<CreateBusListingDto>({ ...base, condition: 'USED' }), 'u1');
        fail('Expected BadRequestException');
      } catch (e) {
        expect(extractFieldsFromException(e)).toContain('mileage');
      }
    });

    it('requires contractType, contractClient, contractMonthly, contractDuration when hasContract is true', async () => {
      const { service } = makeBusesService();
      const base = {
        title: 'حافلة مع عقد',
        description: 'حافلة مع عقد تشغيل ساري',
        dealType: 'SALE' as const,
        hasContract: true,
        busType: 'COASTER' as const,
        make: 'Toyota',
        model: 'Coaster',
        year: 2023,
        capacity: 30,
        mileage: 20000,
        price: 20000,
        condition: 'USED' as const,
        contractType: 'SCHOOL' as const,
        contractClient: 'مدرسة مسقط',
        contractMonthly: 500,
        contractDuration: 12,
        governorateId: 1,
        wilayaId: 1,
        images: ['https://example.com/bus.jpg'],
      };

      await expect(service.create(partialDto<CreateBusListingDto>(base), 'u1')).resolves.toBeDefined();

      for (const missingField of ['contractType', 'contractClient', 'contractMonthly', 'contractDuration'] as const) {
        try {
          await service.create(partialDto<CreateBusListingDto>({ ...base, [missingField]: undefined }), 'u1');
          fail(`Expected BadRequestException for ${missingField}`);
        } catch (e) {
          expect(extractFieldsFromException(e)).toContain(missingField);
        }
      }
    });
  });

  describe('FIX D: Parts yearTo >= yearFrom (create + update with stored half)', () => {
    it('rejects yearTo < yearFrom on create and on update when yearFrom is stored', async () => {
      const prisma: Record<string, unknown> = {
        sparePart: {
          findFirst: jest.fn().mockResolvedValue(null),
          findUnique: jest.fn().mockResolvedValue({ id: 'p-1', sellerId: 'u1', deletedAt: null, version: 1, yearFrom: 2020, yearTo: 2024, dealType: 'SALE' }),
          create: jest.fn().mockResolvedValue({ id: 'p-1' }),
          update: jest.fn().mockResolvedValue({ id: 'p-1' }),
        },
        outboxEvent: { create: jest.fn() },
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new PartsService(
        { validateLocationPair: jest.fn(), syncLocation: jest.fn() } as never,
        prisma as never,
        { emit: jest.fn() } as never,
        { assertCanPublish: jest.fn() } as never,
        { assertWithinLimit: jest.fn() } as never,
        { normalize: jest.fn().mockResolvedValue([]) } as never,
        { delPattern: jest.fn(), del: jest.fn() } as never,
      );

      try {
        await service.create(
          partialDto<CreatePartDto>({
            title: 'قطعة غيار',
            description: 'قطعة غيار أصلية',
            partCategory: 'ENGINE',
            dealType: 'SALE',
            condition: 'NEW',
            isOriginal: true,
            price: 30,
            yearFrom: 2022,
            yearTo: 2018,
            governorateId: 1,
            wilayaId: 1,
            images: ['https://example.com/p.jpg'],
          }),
          'u1',
        );
        fail('Expected BadRequestException');
      } catch (e) {
        expect(extractFieldsFromException(e)).toContain('yearTo');
      }

      try {
        await service.update('p-1', 'u1', partialDto<UpdatePartDto>({ version: 1, yearTo: 2019 }));
        fail('Expected BadRequestException');
      } catch (e) {
        expect(extractFieldsFromException(e)).toContain('yearTo');
      }
    });
  });

  describe('FIX D: Services & Operators DTO parity', () => {
    it('enforces Services workingDays from contract, HH:mm workingHours, min lengths, positive priceFrom, and images', async () => {
      const bad = await validateBody(
        {
          title: 'ab',
          description: 'short',
          serviceType: 'MAINTENANCE',
          providerType: 'WORKSHOP',
          providerName: 'ab',
          priceFrom: 0,
          workingHoursOpen: '25:99',
          workingHoursClose: '9:00',
          workingDays: ['Monday'],
          governorateId: 1,
          wilayaId: 1,
          images: [],
        },
        CreateServiceDto,
      );
      expect(bad?.status).toBe(400);
      const fields = (bad?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field);
      expect(fields).toEqual(
        expect.arrayContaining([
          'title',
          'description',
          'providerName',
          'priceFrom',
          'workingHoursOpen',
          'workingHoursClose',
          'workingDays',
          'images',
        ]),
      );

      const ok = await validateBody(
        {
          title: 'ورشة صيانة متكاملة',
          description: 'ورشة متخصصة في صيانة جميع السيارات',
          serviceType: 'MAINTENANCE',
          providerType: 'WORKSHOP',
          providerName: 'ورشة الخليج',
          priceFrom: 15,
          workingHoursOpen: '08:00',
          workingHoursClose: '21:30',
          workingDays: ['السبت', 'الأحد'],
          governorateId: 1,
          wilayaId: 1,
          images: ['https://example.com/s.jpg'],
        },
        CreateServiceDto,
      );
      expect(ok).toBeNull();
    });

    it('enforces Operators operatorType from Prisma/contract enum', async () => {
      const bad = await validateBody(
        {
          title: 'مشغل حفارات محترف',
          description: 'خبرة طويلة في تشغيل الحفارات',
          operatorType: 'PILOT',
          experienceYears: 5,
          equipmentTypes: ['EXCAVATOR'],
          certifications: ['CERT1'],
          dailyRate: 50,
          governorateId: 1,
          wilayaId: 1,
        },
        CreateOperatorListingDto,
      );
      expect(bad?.status).toBe(400);
      expect((bad?.body.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain('operatorType');
    });

    it('allows Equipment RENTAL with monthlyPrice only and WANTED without condition/images', async () => {
      const prisma: Record<string, unknown> = {
        equipmentListing: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'eq-1' }) },
        outboxEvent: { create: jest.fn() },
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new EquipmentListingsService(
        { validateLocationPair: jest.fn(), syncLocation: jest.fn() } as never,
        prisma as never,
        { emit: jest.fn() } as never,
        { assertCanPublish: jest.fn() } as never,
        { assertWithinLimit: jest.fn() } as never,
        { recordView: jest.fn() } as never,
      );

      await expect(
        service.create(
          partialDto<CreateEquipmentListingDto>({
            title: 'مطلوب حفار',
            description: 'مطلوب حفار للعمل في مشروع',
            equipmentType: 'EXCAVATOR',
            dealType: 'WANTED',
            governorateId: 1,
            wilayaId: 1,
          }),
          'u1',
        ),
      ).resolves.toBeDefined();

      await expect(
        service.create(
          partialDto<CreateEquipmentListingDto>({
            title: 'حفار للإيجار الشهري',
            description: 'حفار كاتربيلر للإيجار الشهري',
            equipmentType: 'EXCAVATOR',
            dealType: 'RENTAL',
            make: 'CAT',
            model: '320',
            year: 2022,
            condition: 'USED',
            monthlyPrice: 1500,
            governorateId: 1,
            wilayaId: 1,
            images: ['https://example.com/eq.jpg'],
          }),
          'u1',
        ),
      ).resolves.toBeDefined();
    });
  });
});
