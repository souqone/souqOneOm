import { readFileSync } from 'fs';
import { join } from 'path';
import { NotFoundException, ValidationPipe } from '@nestjs/common';
import { LocationsService } from '../locations.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NearestWilayaQueryDto } from '../dto/nearest-wilaya-query.dto';
import { createAppValidationPipe } from '../../common/pipes/validation-field-errors';
import {
  findNearestWilaya,
  haversineKm,
  insideOmanBounds,
  NEAREST_WILAYA_MAX_KM,
  roundPoint,
  WilayaCentre,
} from '../nearest-wilaya';
import { WILAYA_CENTROIDS } from '../wilaya-centroids';

// The real centre points, shaped like the rows the service reads.
const CENTRES: WilayaCentre[] = WILAYA_CENTROIDS.map((c, i) => ({
  id: i + 1,
  nameAr: c.wilayaNameEn,
  governorateId: 100,
  governorateNameAr: c.governorateNameEn,
  latitude: c.latitude,
  longitude: c.longitude,
}));

function nearestName(lat: number, lng: number): string | null {
  return findNearestWilaya(CENTRES, lat, lng)?.wilayaName ?? null;
}

describe('findNearestWilaya (contract section 9)', () => {
  it('finds the wilaya around well-known points', () => {
    expect(nearestName(23.67, 58.19)).toBe('Al Seeb'); // Seeb
    expect(nearestName(17.02, 54.09)).toBe('Salalah');
    expect(nearestName(22.93, 57.53)).toBe('Nizwa');
    expect(nearestName(24.35, 56.71)).toBe('Sohar');
    expect(nearestName(26.18, 56.25)).toBe('Khasab');
    expect(nearestName(19.66, 57.7)).toBe('Duqm');
  });

  it('returns the response shape with the distance to one decimal', () => {
    const hit = findNearestWilaya(CENTRES, 23.6, 58.2);
    expect(hit).toEqual({
      governorateId: 100,
      governorateName: 'Muscat',
      wilayaId: expect.any(Number),
      wilayaName: 'Al Seeb',
      distanceKm: expect.any(Number),
    });
    expect(Number.isInteger(hit!.distanceKm * 10)).toBe(true);
  });

  it('rounds the point to 2 decimals before measuring', () => {
    const a = findNearestWilaya(CENTRES, 23.584999, 58.384999);
    const b = findNearestWilaya(CENTRES, 23.58, 58.38);
    expect(a).toEqual(b);
    expect(roundPoint(23.584999, 58.385001)).toEqual({ latitude: 23.58, longitude: 58.39 });
  });

  it('is outside the service area in Dubai, Riyadh, Yemen and out at sea', () => {
    expect(nearestName(25.2, 55.27)).toBeNull(); // Dubai: inside the box, over 80 km
    expect(nearestName(24.71, 46.67)).toBeNull(); // Riyadh
    expect(nearestName(15.35, 44.21)).toBeNull(); // Sanaa
    expect(nearestName(15.9, 54.5)).toBeNull(); // sea south of Dhofar, outside the box
  });

  it('is outside the service area past 80 km from every centre', () => {
    const one: WilayaCentre[] = [{ ...CENTRES[0], latitude: 20, longitude: 55 }];
    // 0.7 degrees of latitude is about 78 km; 0.75 is about 83 km.
    expect(findNearestWilaya(one, 20.7, 55)).not.toBeNull();
    expect(findNearestWilaya(one, 20.75, 55)).toBeNull();
    expect(haversineKm(20, 55, 20.75, 55)).toBeGreaterThan(NEAREST_WILAYA_MAX_KM);
  });

  it('skips wilayas that have no centre yet', () => {
    const rows: WilayaCentre[] = [
      { ...CENTRES[0], id: 1, latitude: null, longitude: null },
      { ...CENTRES[0], id: 2, nameAr: 'far', latitude: 23.9, longitude: 58.5 },
    ];
    expect(findNearestWilaya(rows, 23.6, 58.5)?.wilayaId).toBe(2);
    expect(findNearestWilaya([{ ...CENTRES[0], latitude: null, longitude: null }], 23.6, 58.5)).toBeNull();
  });

  it('puts every centre inside the service area', () => {
    for (const c of WILAYA_CENTROIDS) {
      expect(insideOmanBounds(c.latitude, c.longitude)).toBe(true);
      expect(findNearestWilaya(CENTRES, c.latitude, c.longitude)).not.toBeNull();
    }
  });
});

describe('LocationsService.nearestWilaya', () => {
  const rows = [
    {
      id: 31,
      nameAr: 'السيب',
      governorateId: 3,
      latitude: 23.68,
      longitude: 58.18,
      governorate: { nameAr: 'مسقط' },
    },
  ];

  function makeService() {
    const findMany = jest.fn().mockResolvedValue(rows);
    const prisma = { wilaya: { findMany }, governorate: { findMany: jest.fn() } };
    return { service: new LocationsService(prisma as unknown as PrismaService), findMany };
  }

  it('returns the contract shape in Arabic names', async () => {
    const { service } = makeService();
    await expect(service.nearestWilaya(23.67, 58.19)).resolves.toEqual({
      governorateId: 3,
      governorateName: 'مسقط',
      wilayaId: 31,
      wilayaName: 'السيب',
      distanceKm: expect.any(Number),
    });
  });

  it('throws 404 OUTSIDE_SERVICE_AREA outside the area', async () => {
    const { service } = makeService();
    const err = await service.nearestWilaya(25.2, 55.27).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).getResponse()).toMatchObject({ code: 'OUTSIDE_SERVICE_AREA' });
  });

  it('reads only active wilayas with a centre, and caches them', async () => {
    const { service, findMany } = makeService();
    await service.nearestWilaya(23.67, 58.19);
    await service.nearestWilaya(23.6, 58.2);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual({
      isActive: true,
      latitude: { not: null },
      longitude: { not: null },
      governorate: { isActive: true },
    });
  });
});

describe('NearestWilayaQueryDto', () => {
  const pipe: ValidationPipe = createAppValidationPipe();
  const meta = { type: 'query' as const, metatype: NearestWilayaQueryDto, data: '' };

  it('turns the query strings into numbers', async () => {
    await expect(pipe.transform({ lat: '23.58', lng: '58.38' }, meta)).resolves.toEqual({ lat: 23.58, lng: 58.38 });
  });

  it.each([
    [{}],
    [{ lat: '23.5' }],
    [{ lat: 'abc', lng: '58' }],
    [{ lat: '91', lng: '58' }],
    [{ lat: '23', lng: '181' }],
    [{ lat: '23', lng: '58', extra: '1' }],
  ])('rejects %j with 400', async (q) => {
    await expect(pipe.transform(q, meta)).rejects.toMatchObject({ status: 400 });
  });
});

describe('wilaya centre data', () => {
  const root = join(__dirname, '..', '..', '..');
  const migration = readFileSync(
    join(root, 'prisma', 'migrations', '20261213160000_fill_wilaya_centroids', 'migration.sql'),
    'utf8',
  );
  const seed = readFileSync(join(root, 'prisma', 'seed-locations.ts'), 'utf8');

  it('has one row per wilaya, with no repeats', () => {
    const keys = WILAYA_CENTROIDS.map((c) => `${c.governorateNameEn}|${c.wilayaNameEn}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe(61);
  });

  it('writes exactly the same rows in the migration', () => {
    const sqlRows = [...migration.matchAll(/\('((?:[^']|'')+)', '((?:[^']|'')+)', ([\d.]+)::double precision, ([\d.]+)::double precision\)/g)].map(
      (m) => ({
        governorateNameEn: m[1].replace(/''/g, "'"),
        wilayaNameEn: m[2].replace(/''/g, "'"),
        latitude: Number(m[3]),
        longitude: Number(m[4]),
      }),
    );
    expect(sqlRows).toEqual(WILAYA_CENTROIDS.map(({ source: _source, ...rest }) => rest));
    expect(migration).toContain('AND w."latitude" IS NULL');
  });

  it('uses only governorate and wilaya names from the locations seed', () => {
    const seedNames = new Set(
      [...seed.matchAll(/nameEn: '((?:[^'\\]|\\.)+)'/g)].map((m) => m[1].replace(/\\'/g, "'")),
    );
    for (const c of WILAYA_CENTROIDS) {
      expect(seedNames).toContain(c.governorateNameEn);
      expect(seedNames).toContain(c.wilayaNameEn);
    }
  });

  it('names a source for every row', () => {
    for (const c of WILAYA_CENTROIDS) expect(c.source).toMatch(/^https:\/\//);
  });
});
