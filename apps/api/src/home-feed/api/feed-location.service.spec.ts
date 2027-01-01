import { Logger } from '@nestjs/common';
import { createMockPrisma } from '../../../test/helpers/mock-factory';
import { PrismaService } from '../../prisma/prisma.service';
import { FeedLocationService, NEAREST_WILAYA_MAX_KM } from './feed-location.service';

const wilaya = (id: number, nameAr: string, latitude: number | null, longitude: number | null) => ({
  id,
  nameAr,
  governorateId: 1,
  latitude,
  longitude,
  governorate: { nameAr: 'مسقط' },
});
const SEEB = wilaya(7, 'السيب', 23.67, 58.19);
const BAWSHAR = wilaya(8, 'بوشر', 23.55, 58.4);

const PROFILE = { source: 'profile', governorateId: 3, governorateName: 'ظفار', wilayaId: null, wilayaName: null };
const NOWHERE = { source: 'none', governorateId: null, governorateName: null, wilayaId: null, wilayaName: null };

const NEAR_SEEB = { lat: 23.681, lng: 58.202 };
const DUBAI = { lat: 25.2, lng: 55.27 };
const MEMBER = 'u1';
const down = async () => {
  throw new Error('database is down');
};

/** The service over a database with these wilayas, and a member whose profile is in Dhofar. */
function locations(findWilayas: () => Promise<ReturnType<typeof wilaya>[]> = async () => [BAWSHAR, SEEB], findUser?: () => Promise<never>) {
  return new FeedLocationService(
    createMockPrisma<PrismaService>({
      wilaya: { findMany: findWilayas },
      user: { findUnique: findUser ?? (async () => ({ governorateId: 3, governorateRef: { nameAr: 'ظفار' } })) },
    }),
  );
}

describe('where the home is for', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('a picked wilaya comes before the phone', async () => {
    await expect(locations().resolve({ wilayaId: 8, ...NEAR_SEEB, userId: MEMBER })).resolves.toMatchObject({
      source: 'manual',
      wilayaId: 8,
    });
  });

  it('a point is in the wilaya nearest to it, and is kept rounded', async () => {
    await expect(locations().resolve({ ...NEAR_SEEB, userId: MEMBER })).resolves.toEqual({
      source: 'gps',
      governorateId: 1,
      governorateName: 'مسقط',
      wilayaId: 7,
      wilayaName: 'السيب',
      point: { latitude: 23.68, longitude: 58.2 },
    });
  });

  it.each([
    ['a member goes on to the profile', MEMBER, PROFILE],
    ['a guest has no place', null, NOWHERE],
  ])('a point outside the service area: %s, and the answer says it is outside', async (_who, userId, place) => {
    await expect(locations().resolve({ ...DUBAI, userId })).resolves.toEqual({
      ...place,
      outsideServiceArea: true,
      point: { latitude: 25.2, longitude: 55.27 },
    });
  });

  // A degree of latitude is 111.2 km.
  it.each([
    [NEAREST_WILAYA_MAX_KM - 1, undefined],
    [NEAREST_WILAYA_MAX_KM + 1, true],
  ])('%i km from the nearest wilaya: outside is %p', async (km, outsideServiceArea) => {
    const north = { lat: 20 + km / 111.2, lng: 58 };
    const place = await locations(async () => [wilaya(1, 'أ', 20, 58)]).resolve({ ...north, userId: null });
    expect(place.outsideServiceArea).toBe(outsideServiceArea);
  });

  it.each([
    ['the wilayas can not be read', down],
    ['no wilaya has a centre yet', async () => [wilaya(7, 'السيب', null, null)]],
    ['there are no wilayas', async () => []],
  ])('a point that can not be placed because %s is not called outside', async (_why, findWilayas) => {
    const place = await locations(findWilayas).resolve({ ...NEAR_SEEB, userId: null });
    expect(place).toEqual({ ...NOWHERE, point: { latitude: 23.68, longitude: 58.2 } });
  });

  it('a point outside is still said to be, when the profile can not be read', async () => {
    const place = await locations(undefined, down).resolve({ ...DUBAI, userId: MEMBER });
    expect(place).toMatchObject({ source: 'none', outsideServiceArea: true });
  });

  it('nothing sent is not outside', async () => {
    await expect(locations().resolve({ userId: MEMBER })).resolves.toEqual({ ...PROFILE, point: null });
  });
});
