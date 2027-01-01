import * as fs from 'fs';
import * as path from 'path';
import { makeSlug } from './catalog-names';

/**
 * Guards the car catalog seed (prisma/seeds/cars_final_v2.json):
 * every model sits under its own brand and every trim under its own model.
 */
interface SeedRow {
  make_en: string;
  make_ar: string;
  origin_country: string;
  model_en: string;
  model_ar: string;
  trim: string | null;
}

const seedPath = path.join(__dirname, '..', '..', 'prisma', 'seeds', 'cars_final_v2.json');
const rootCopyPath = path.join(__dirname, '..', '..', '..', '..', 'cars_final_v2.json');
const rows: SeedRow[] = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
const norm = (s: string) => s.trim().toLowerCase();

// Real trim names that are also the name of another model of the same brand
// (e.g. Mustang GT, Land Cruiser GR, Levante GranSport, MINI Countryman Cooper).
const SHARED_TRIM_NAMES = new Set([
  'gt',
  'gr',
  'gransport',
  'vantage',
  'renegade',
  'sls',
  'cooper',
]);

describe('car catalog seed integrity', () => {
  it('has no empty brand or model names', () => {
    for (const r of rows) {
      expect(r.make_en?.trim()).toBeTruthy();
      expect(r.model_en?.trim()).toBeTruthy();
    }
  });

  it('has no duplicate (brand, model, trim) rows', () => {
    const seen = new Set<string>();
    const dups: string[] = [];
    for (const r of rows) {
      const key = [norm(r.make_en), norm(r.model_en), norm(r.trim ?? '')].join('|');
      if (seen.has(key)) dups.push(key);
      seen.add(key);
    }
    expect(dups).toEqual([]);
  });

  it('uses one Arabic name and one origin per brand', () => {
    const info = new Map<string, Set<string>>();
    for (const r of rows) {
      const k = r.make_en;
      if (!info.has(k)) info.set(k, new Set());
      info.get(k)!.add(`${r.make_ar}|${r.origin_country}`);
    }
    const bad = [...info].filter(([, v]) => v.size > 1).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it('never lists another model of the same brand, or the model itself, as a trim', () => {
    const modelsByBrand = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!modelsByBrand.has(r.make_en)) modelsByBrand.set(r.make_en, new Set());
      modelsByBrand.get(r.make_en)!.add(norm(r.model_en));
    }
    const bad = rows
      .filter(
        (r) =>
          r.trim &&
          modelsByBrand.get(r.make_en)!.has(norm(r.trim)) &&
          (norm(r.trim) === norm(r.model_en) || !SHARED_TRIM_NAMES.has(norm(r.trim))),
      )
      .map((r) => `${r.make_en} / ${r.model_en} / ${r.trim}`);
    expect(bad).toEqual([]);
  });

  it('gives every brand a unique, non-empty slug and every model a non-empty slug', () => {
    const brandBySlug = new Map<string, Set<string>>();
    for (const r of rows) {
      const slug = makeSlug(r.make_en);
      if (!brandBySlug.has(slug)) brandBySlug.set(slug, new Set());
      brandBySlug.get(slug)!.add(r.make_en);
    }
    expect(brandBySlug.has('')).toBe(false);
    expect([...brandBySlug.values()].filter((v) => v.size > 1).map((v) => [...v])).toEqual([]);
    expect(
      rows.filter((r) => !makeSlug(r.model_en)).map((r) => `${r.make_en} / ${r.model_en}`),
    ).toEqual([]);
  });

  it('has no brand names that differ only by case or spacing', () => {
    const byKey = new Map<string, Set<string>>();
    for (const r of rows) {
      const k = norm(r.make_en).replace(/[\s-]/g, '');
      if (!byKey.has(k)) byKey.set(k, new Set());
      byKey.get(k)!.add(r.make_en);
    }
    expect([...byKey.values()].filter((v) => v.size > 1).map((v) => [...v])).toEqual([]);
  });

  it.each([
    ['SWM', 'Swift'],
    ['SWM', 'Vitara'],
    ['Chevrolet', 'Explorer'],
    ['Volvo', 'Marcopolo'],
    ['SAIPA', 'Cerato'],
    ['SAIPA', 'Qashqai'],
    ['Mitsubishi', 'Canter'],
    ['Daihatsu', 'Perodua Viva'],
    ['JAC', 'Aion'],
    ['Geely', 'Maple Leaf 60s'],
    ['Dongfeng', 'Honda M-NV'],
    ['Hummer', 'EV PICKUP'],
  ])('does not list %s %s (model belongs to another brand)', (make, model) => {
    expect(rows.some((r) => r.make_en === make && r.model_en === model)).toBe(false);
  });

  it('puts the RS Q3 trim under Audi Q3, not A3', () => {
    expect(
      rows.some((r) => r.make_en === 'Audi' && r.model_en === 'A3' && r.trim === 'RS Q3'),
    ).toBe(false);
    expect(
      rows.some((r) => r.make_en === 'Audi' && r.model_en === 'Q3' && r.trim === 'RS Q3'),
    ).toBe(true);
  });

  // Real cars that used to sit as trims under rows that are not models
  // (McLaren "Legacy"/"Ultimate", Mercedes "SE-Class", DFSK "Fengon", ...).
  it.each([
    ['McLaren', '570S', null],
    ['McLaren', '12C', null],
    ['McLaren', 'Senna', null],
    ['McLaren', 'F1', null],
    ['Lamborghini', 'Countach LPI 800-4', null],
    ['Lamborghini', 'Sian', 'FKP 37'],
    ['Mercedes-Benz', 'S-Class', 'SE 500'],
    ['DFSK', 'Fengon 580', null],
    ['Venucia', 'VX6', null],
    ['Skywell', 'HT-i', null],
    ['Chevrolet', 'CSV CR8', 'LS3'],
    ['FAW', 'J5P', 'J5P 420'],
    ['Volvo', 'FH', null],
    ['Koenigsegg', 'Gemera', null],
  ])('keeps the real car %s %s %s', (make, model, trim) => {
    expect(
      rows.some(
        (r) => r.make_en === make && r.model_en === model && (trim === null || r.trim === trim),
      ),
    ).toBe(true);
  });

  // Models that used to be trims (e.g. Chery Tiggo -> Tiggo 7 Pro) got their real trims from sources.
  it.each([
    ['Chery', 'Tiggo 7 Pro', 'Flagship'],
    ['Chery', 'Arrizo 6', 'Comfort'],
    ['McLaren', '720S', 'Performance'],
    ['McLaren', 'GT', 'Pioneer'],
    ['DFSK', 'Fengon 580', 'Intelligent'],
    ['Citroen', 'C-Elysee', 'Exclusive'],
  ])('gives %s %s its real trim %s', (make, model, trim) => {
    const ofModel = rows.filter((r) => r.make_en === make && r.model_en === model);
    expect(ofModel.some((r) => r.trim === trim)).toBe(true);
    expect(ofModel.some((r) => r.trim === null)).toBe(false);
  });

  // Toyota: every market's real trims, official spellings, no non-trims (full review, Dec 11).
  const toyota = (model: string) =>
    rows.filter((r) => r.make_en === 'Toyota' && r.model_en === model).map((r) => r.trim);
  const toyotaModels = () =>
    new Set(rows.filter((r) => r.make_en === 'Toyota').map((r) => r.model_en));

  it.each([
    ['Corolla', 'Fielder'],
    ['Corolla', 'AE86'],
    ['Alphard', '2.5L'],
    ['Hilux', 'Adenture'],
    ['Camry', 'E HEV'],
    ['Land Cruiser', 'J70'],
    ['Land Cruiser', 'GR'],
    ['Yaris', 'GR'],
    ['Innova', '2.0G AT'],
    ['LiteAce', 'AT'],
    ['Vellfire', 'Executive'],
  ])('drops Toyota %s %s', (model, trim) => {
    expect(toyota(model)).not.toContain(trim);
  });

  it.each([
    ['Corolla', 'XSE'],
    ['Tacoma', 'TRD Pro'],
    ['Innova', 'ZX'],
    ['Hilux', 'Adventure'],
    ['Sequoia', 'SR5'],
    ['Sequoia', '1794 Edition'],
    ['Vellfire', 'Executive Lounge'],
    ['Prado', 'TXR'],
    ['Hilux', 'GLX-S'],
    ['Aygo X', 'Edge'],
    ['Noah', 'S-Z'],
    ['Land Cruiser 70', 'VXR'],
    ['Land Cruiser', 'GR Sport'],
    // Performance versions are trims of their model, not models of their own.
    ['Yaris', 'GR Yaris'],
    ['Corolla', 'GR Corolla'],
  ])('keeps or adds Toyota %s %s', (model, trim) => {
    expect(toyota(model)).toContain(trim);
  });

  it('uses Toyota official model names', () => {
    const models = toyotaModels();
    for (const m of [
      '4Runner',
      'RAV4',
      'FJ Cruiser',
      '86',
      'Supra',
      'GR86',
      'bZ4X',
      'Corolla Fielder',
      'Land Cruiser FJ',
      'Coaster',
    ]) {
      expect(models).toContain(m);
    }
    for (const m of ['4 Runner', 'RAV 4', 'FJ', 'GT86', 'GR', 'bZ'])
      expect(models).not.toContain(m);
  });

  it('has no Toyota trim written two ways in one model', () => {
    const norm = (t: string) =>
      t
        .toLowerCase()
        .replace(/\+/g, 'plus')
        .replace(/[\s\-/.]/g, '');
    const seen = new Map<string, string>();
    for (const r of rows) {
      if (r.make_en !== 'Toyota' || !r.trim) continue;
      const k = `${r.model_en}|${norm(r.trim)}`;
      const prev = seen.get(k);
      if (prev !== undefined) expect(prev).toBe(r.trim);
      seen.set(k, r.trim);
    }
  });

  it('writes names with plain hyphens and spaces, and Arabic names with Arabic letters', () => {
    const oddDashOrSpace = /[\u2010-\u2015\u00a0\u200b-\u200f]/;
    const persianLetter = /[\u06cc\u06a9]/;
    expect(
      rows
        .filter((r) => oddDashOrSpace.test(`${r.make_en}|${r.model_en}|${r.trim ?? ''}`))
        .map((r) => `${r.make_en} / ${r.model_en}`),
    ).toEqual([]);
    expect(
      rows
        .filter((r) => persianLetter.test(`${r.make_ar}|${r.model_ar}`))
        .map((r) => `${r.make_en} / ${r.model_en}`),
    ).toEqual([]);
  });

  // Second review (Jan 1 2027): spelling slips, trims listed as models, rows that are not models.
  it.each([
    ['Maxus', 'Enuiq 7'],
    ['Wuling', 'Almazi'],
    ['Mitsubishi', 'EclipseCross'],
    ['Mitsubishi', 'Evolution'],
    ['Kia', 'Carnival MPV'],
    ['Peugeot', '2008 GT LINE'],
    ['Volkswagen', 'Golf GTI'],
    ['Volkswagen', 'Golf R'],
    ['Volkswagen', 'Golf 8'],
    ['Lucid', 'Air Pure'],
    ['Rolls-Royce', 'Pininfarina'],
    ['Pagani', 'Grandi Complicazioni'],
    ['Nissan', 'Datsun'],
    ['Maserati', 'Chubasco'],
    ['Alfa Romeo', '145/146/147'],
    ['Maruti Suzuki', 'Swift'],
  ])('does not list %s %s', (make, model) => {
    expect(rows.some((r) => r.make_en === make && r.model_en === model)).toBe(false);
  });

  it.each([
    ['Peugeot', '2008', 'GT'],
    ['Peugeot', '5008', 'GT Line'],
    ['Volkswagen', 'Jetta', 'GLI'],
    ['MG', 'MG RX8', 'Black Edition'],
    ['Lucid', 'Air', 'Sapphire'],
    ['Rolls-Royce', 'Phantom', 'Extended'],
  ])('lists %s %s %s as a trim of its model', (make, model, trim) => {
    expect(rows.some((r) => r.make_en === make && r.model_en === model && r.trim === trim)).toBe(
      true,
    );
  });

  // Gulf trims (yallamotor and drivearabia Oman/KSA/UAE): GTI and R are trims of Golf, GTI's Gulf
  // trims (Package 1 / Package 2, S, SE, Autobahn) stay as "GTI ..."; 2008 and 3008 keep the Gulf
  // trims that sat under "GT LINE" rows.
  it.each([
    ['Volkswagen', 'Golf', 'GTI'],
    ['Volkswagen', 'Golf', 'GTI Package 1'],
    ['Volkswagen', 'Golf', 'GTI Package 2'],
    ['Volkswagen', 'Golf', 'GTI Autobahn'],
    ['Volkswagen', 'Golf', 'GTI Clubsport'],
    ['Volkswagen', 'Golf', 'R'],
    ['Peugeot', '2008', 'Active+'],
    ['Peugeot', '3008', 'Active'],
  ])('keeps the Gulf trim %s %s %s', (make, model, trim) => {
    expect(rows.some((r) => r.make_en === make && r.model_en === model && r.trim === trim)).toBe(
      true,
    );
  });

  it('drops the US-only Golf GTI 380 trims', () => {
    const golf = rows.filter((r) => r.make_en === 'Volkswagen' && r.model_en === 'Golf');
    expect(golf.filter((r) => r.trim?.includes('380'))).toEqual([]);
  });

  // Grandi Complicazioni is Pagani's special-projects division; its cars sit where Pagani puts them.
  it.each([
    ['Imola', null],
    ['Imola', 'Roadster'],
    ['Huayra', 'Codalunga'],
    ['Huayra', 'Tricolore'],
    ['Zonda', 'HP Barchetta'],
  ])('keeps the Pagani car %s %s', (model, trim) => {
    expect(
      rows.some(
        (r) => r.make_en === 'Pagani' && r.model_en === model && (trim === null || r.trim === trim),
      ),
    ).toBe(true);
  });

  it('writes Volvo model names without a space (XC90, S60)', () => {
    const volvo = new Set(rows.filter((r) => r.make_en === 'Volvo').map((r) => r.model_en));
    expect([...volvo].filter((m) => /^[A-Z]+ \d/.test(m))).toEqual([]);
    expect(volvo).toContain('XC90');
  });

  // Checked with sources and kept: they are real names (Delica sold as "Mitsubishi Van" in the US).
  it.each([
    ['Mitsubishi', 'Van'],
    ['BYD', 'F7'],
    ['MG', 'Pilot'],
    ['Alfa Romeo', '147'],
    // No maker source says X70 FL is the plain X70 (the UAE dealer sells it as X70 FL).
    ['Jetour', 'X70 FL'],
  ])('keeps %s %s', (make, model) => {
    expect(rows.some((r) => r.make_en === make && r.model_en === model)).toBe(true);
  });

  it('keeps the repo-root copy identical to the seed file', () => {
    if (!fs.existsSync(rootCopyPath)) return;
    expect(fs.readFileSync(rootCopyPath, 'utf8')).toBe(fs.readFileSync(seedPath, 'utf8'));
  });
});
