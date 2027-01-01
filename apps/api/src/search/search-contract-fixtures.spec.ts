import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SearchService } from './search.service';
import { INDEX_TO_DELEGATE, SEARCHABLE_INDEXES, SearchableIndex } from './search-visibility';
import { createMockPrisma } from '../../test/helpers/mock-factory';
import { capturingMeili, noKnownMake } from '../../test/helpers/search-mocks';
import { PrismaService } from '../prisma/prisma.service';
import { operatorLiveOf } from '../../test/helpers/operator-live';

/**
 * Contract fixtures for the mobile app (F6).
 *
 * For each searchable vertical, one realistic database row goes through the real code path:
 * reindex (builder) -> Meilisearch hit -> search() response, and the PostgreSQL fallback path.
 * Both must give the same JSON, and that JSON must match the committed file in
 * apps/api/contract-fixtures/search-hits/<index>.json. The mobile CI reads these files, so a
 * field renamed or removed here fails this spec first and the mobile tests next.
 *
 * After an intended change, rewrite the files with:
 *   UPDATE_CONTRACT_FIXTURES=1 npx jest src/search/search-contract-fixtures.spec.ts
 */

const FIXTURES_DIR = join(__dirname, '..', '..', 'contract-fixtures', 'search-hits');
const UPDATE = process.env.UPDATE_CONTRACT_FIXTURES === '1';
const OWNER_ID = 'owner-1';

const dec = (v: string) => new Prisma.Decimal(v);
const CREATED = new Date('2026-12-01T10:00:00Z');
const LOCATION = {
  governorateId: 3,
  wilayaId: 31,
  governorateRef: { id: 3, nameAr: 'مسقط' },
  wilayaRef: { id: 31, nameAr: 'بوشر' },
};
const MEDIA = { images: [{ url: 'https://img.example/first.jpg' }], _count: { images: 4 } };
const BASE = {
  slug: 'slug',
  description: 'وصف الإعلان',
  currency: 'OMR',
  createdAt: CREATED,
  viewCount: 12,
  status: 'ACTIVE',
  hiddenByOwnerStatus: false,
  hiddenByModeration: false,
  deletedAt: null,
};

/** One realistic row per vertical, shaped like SEARCH_DOCUMENT_INCLUDE loads it. */
const ROWS: Record<SearchableIndex, Record<string, unknown>> = {
  listings: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'car-1', title: 'تويوتا كامري 2020', sellerId: OWNER_ID,
    seller: { isVerified: true }, make: 'Toyota', model: 'Camry', year: 2020, mileage: 85000,
    fuelType: 'PETROL', transmission: 'AUTOMATIC', condition: 'USED', dealType: 'SALE',
    price: dec('4500'), dailyPrice: null, monthlyPrice: null, isPriceNegotiable: true, withDriver: false,
    isPremium: false,
  },
  parts: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'part-1', title: 'مضخة ماء كامري', sellerId: OWNER_ID,
    seller: { isVerified: false }, partCategory: 'ENGINE', dealType: 'SALE', condition: 'NEW', partNumber: 'PN-16100',
    compatibleMakes: ['Toyota'], compatibleModels: ['Camry'], yearFrom: 2015, yearTo: 2020,
    price: dec('40'), isPriceNegotiable: false, isOriginal: true, hasWarranty: true,
    warrantyDuration: '6 أشهر', quantity: 2, compatibleVehicleTypes: ['CAR'],
  },
  services: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'service-1', title: 'غسيل سيارات متنقل', userId: OWNER_ID,
    user: { isVerified: true }, serviceType: 'WASH', providerName: 'مغسلة النور', providerType: 'COMPANY',
    priceFrom: dec('5'), priceTo: dec('15'), isHomeService: true,
    workingHoursOpen: '08:00', workingHoursClose: '22:00', workingDays: ['SAT', 'SUN', 'MON'],
  },
  buses: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'bus-1', title: 'تويوتا كوستر 30 راكب', userId: OWNER_ID,
    user: { isVerified: false }, dealType: 'RENTAL', hasContract: false, busType: 'COASTER', make: 'Toyota',
    model: 'Coaster', year: 2018, condition: 'USED', mileage: 120000, transmission: 'MANUAL', capacity: 30,
    price: null, dailyPrice: dec('60'), monthlyPrice: dec('1200'), isPriceNegotiable: false,
    withDriver: true, isPremium: true,
  },
  equipment: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'equipment-1', title: 'شيول كاتربيلر 950', userId: OWNER_ID,
    user: { isVerified: true }, equipmentType: 'LOADER', dealType: 'SALE', make: 'CAT',
    model: '950', year: 2012, condition: 'USED', hoursUsed: 8000, price: dec('25000'), dailyPrice: null,
    monthlyPrice: null, budgetMin: null, budgetMax: null, isPriceNegotiable: true, withOperator: false,
    isPremium: false,
  },
  operators: {
    ...BASE, ...LOCATION, id: 'operator-1', title: 'سائق معدات ثقيلة', userId: OWNER_ID,
    operatorType: 'DRIVER', specializations: ['حفر'], equipmentTypes: ['EXCAVATOR'], certifications: ['رخصة رافعة'], whatsappEnabled: true, experienceYears: 7, dailyRate: dec('25'), hourlyRate: null,
    isPriceNegotiable: false, profileImageUrl: 'https://img.example/profile.jpg', isAvailableForWork: true,
    user: { displayName: 'علي', avatarUrl: 'https://img.example/avatar.jpg', isVerified: true },
  },
};

const operatorLive = operatorLiveOf({ [OWNER_ID]: { isOnline: true, averageRating: 4.8, reviewCount: 12 } });

function prismaWith(index: SearchableIndex, row: Record<string, unknown>) {
  const empty = () => ({ findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) });
  const mock: Record<string, unknown> = {};
  for (const i of SEARCHABLE_INDEXES) mock[INDEX_TO_DELEGATE[i]] = empty();
  mock.driverJob = empty();
  mock[INDEX_TO_DELEGATE[index]] = {
    findMany: jest.fn().mockResolvedValue([row]),
    count: jest.fn().mockResolvedValue(1),
  };
  mock.user = { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) };
  return mock;
}

/** The document reindex writes to Meilisearch for this row. */
async function indexedDocument(index: SearchableIndex): Promise<Record<string, unknown>> {
  const meili = capturingMeili();
  await new SearchService(meili, prismaWith(index, ROWS[index]) as never, {} as never, operatorLive).reindexAll();
  expect(meili.added[index]).toHaveLength(1);
  return meili.added[index][0];
}

type SearchItems = { items: Record<string, unknown>[] };

/** search() response item when Meilisearch answers with the indexed document. */
async function viaMeili(index: SearchableIndex, viewerId?: string) {
  const doc = await indexedDocument(index);
  const meili = {
    index: () => ({
      search: jest.fn().mockResolvedValue({ hits: [doc], estimatedTotalHits: 1, processingTimeMs: 1 }),
    }),
  };
  const service = new SearchService(meili, prismaWith(index, ROWS[index]) as never, {} as never, operatorLive);
  const result = (await service.search({ q: 'x', entityType: index } as never, viewerId)) as SearchItems;
  expect(result.items).toHaveLength(1);
  return result.items[0];
}

/** search() response item when Meilisearch is down and PostgreSQL answers. */
async function viaFallback(index: SearchableIndex, viewerId?: string) {
  const meili = { index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }) };
  const service = new SearchService(meili, createMockPrisma<PrismaService>(prismaWith(index, ROWS[index])), noKnownMake, operatorLive);
  const result = (await service.search({ q: 'x', entityType: index } as never, viewerId)) as SearchItems;
  expect(result.items).toHaveLength(1);
  return result.items[0];
}

describe('F6 search contract fixtures for the mobile app', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([...SEARCHABLE_INDEXES])('%s: committed fixture matches the real search response', async (index) => {
    const guest = await viaMeili(index);
    const owner = await viaMeili(index, OWNER_ID);

    expect(JSON.stringify(await viaFallback(index))).toBe(JSON.stringify(guest));
    expect(JSON.stringify(await viaFallback(index, OWNER_ID))).toBe(JSON.stringify(owner));
    expect(guest.isOwn).toBe(false);
    expect(owner.isOwn).toBe(true);

    const expected = `${JSON.stringify({ guest, owner }, null, 2)}\n`;
    const file = join(FIXTURES_DIR, `${index}.json`);
    if (UPDATE) writeFileSync(file, expected);
    expect(readFileSync(file, 'utf8')).toBe(expected);
  });

  it('the fixtures folder holds exactly one file per searchable vertical', () => {
    const files = readdirSync(FIXTURES_DIR).sort();
    expect(files).toEqual(SEARCHABLE_INDEXES.map((index) => `${index}.json`).sort());
  });
});
