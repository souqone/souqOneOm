import { readFileSync } from 'fs';
import { join } from 'path';
import { WILAYA_CENTROIDS } from '../wilaya-centroids';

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

  it('puts every centre in Oman', () => {
    for (const { latitude, longitude } of WILAYA_CENTROIDS) {
      expect(latitude).toBeGreaterThan(16.6);
      expect(latitude).toBeLessThan(26.5);
      expect(longitude).toBeGreaterThan(51.9);
      expect(longitude).toBeLessThan(59.9);
    }
  });

  it('names a source for every row', () => {
    for (const c of WILAYA_CENTROIDS) expect(c.source).toMatch(/^https:\/\//);
  });
});
