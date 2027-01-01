import request from 'supertest';
import { getApp, getPrisma } from '../setup';
import { seedSearchedPrices } from './search-prices';

/** The page «view all» opens for each section of «all». */
const SECTION_LISTS = {
  listings: '/api/listings',
  parts: '/api/parts',
  services: '/api/services',
  buses: '/api/buses',
  equipment: '/api/equipment',
  operators: '/api/operators',
} as const;
type Section = keyof typeof SECTION_LISTS;
const SECTIONS = Object.keys(SECTION_LISTS) as Section[];
/** What the app sends the page of the cars for «used». */
const USED_CARS = 'USED,LIKE_NEW,GOOD,FAIR,POOR';
const PAGE = { limit: 20 };

interface Read {
  titles: string[];
  total: number;
}
interface Ad {
  id: string;
  title: string;
}

let governorateId: number;

async function get(path: string, query: object) {
  const { body } = await request(getApp().getHttpServer()).get(path).query(query).expect(200);
  return body;
}

const read = (items: Ad[], total: number): Read => ({ titles: items.map(({ title }) => title), total });

async function readAll(query: object): Promise<Partial<Record<Section, Read>>> {
  const { sections } = await get('/api/search', { view: 'sections', ...PAGE, ...query });
  return Object.fromEntries(
    sections.map((section: { entityType: Section; items: Ad[]; total: number }) => [
      section.entityType,
      read(section.items, section.total),
    ]),
  );
}

async function readList(section: Section, query: object): Promise<Read> {
  const { items, meta } = await get(SECTION_LISTS[section], { ...PAGE, ...query });
  return read(items, meta.total);
}

async function readLists(sections: Section[], query: (section: Section) => object) {
  return Object.fromEntries(await Promise.all(sections.map(async (s) => [s, await readList(s, query(s))])));
}

/**
 * Ads of the six sections with dates apart. The ads that hold «Priced» only in their description are the newest,
 * so an order by how well a text matches would not be the order by date.
 */
export async function seedMixedSections(): Promise<void> {
  await seedSearchedPrices();
  const prisma = getPrisma();
  const [muscat, dhofar] = await prisma.governorate.findMany({ orderBy: { id: 'asc' }, take: 2 });
  governorateId = muscat.id;
  const tables = [
    prisma.listing,
    prisma.busListing,
    prisma.equipmentListing,
    prisma.sparePart,
    prisma.carService,
    prisma.operatorListing,
  ] as unknown as {
    findMany(args: object): Promise<Ad[]>;
    update(args: object): Promise<unknown>;
    updateMany(args: object): Promise<unknown>;
  }[];
  for (const table of tables) {
    const ads = await table.findMany({ select: { id: true, title: true }, orderBy: { title: 'asc' } });
    const named = (ad: Ad) => (ad.title.includes('Priced') ? 0 : 1);
    const oldestFirst = [...ads].sort((a, b) => named(a) - named(b));
    for (const [minute, { id }] of oldestFirst.entries()) {
      await table.update({ where: { id }, data: { createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)) } });
    }
    await table.updateMany({ where: { title: { in: ['sale 9000', 'Priced 40', 'Priced from 60'] } }, data: { governorateId: muscat.id } });
    await table.updateMany({ where: { title: { in: ['part 15', 'service from 5', 'operator 20 a day'] } }, data: { governorateId: dhofar.id } });
  }
  await prisma.listing.updateMany({ where: { title: 'sale 300' }, data: { condition: 'LIKE_NEW' } });
  await prisma.listing.updateMany({ where: { title: 'sale 9000' }, data: { condition: 'NEW' } });
  await prisma.sparePart.updateMany({ where: { title: 'Priced 90' }, data: { condition: 'REFURBISHED' } });
}

/** «All» must show, for each section, the first ads of its page and the count of that page (seedMixedSections). */
export function itReadsAllAsTheSectionListsDo() {
  it('with nothing typed', async () => {
    const all = await readAll({});

    expect(all).toEqual(await readLists(SECTIONS, () => ({})));
    expect(SECTIONS.every((section) => all[section]!.total > 0)).toBe(true);
  });

  it('with a typed text, newest first and not the best match first', async () => {
    const all = await readAll({ q: 'priced' });

    expect(all).toEqual(await readLists(SECTIONS, () => ({ search: 'priced' })));
    expect(all.parts!.titles[0]).toBe('part 15');
    expect(all.operators!.titles[all.operators!.titles.length - 1]).toBe('Priced 10 but busy');
  });

  it('in one governorate', async () => {
    const found = await readAll({ governorateId });
    const listed = await readLists(SECTIONS, () => ({ governorateId }));

    expect(found).toEqual(listed);
    expect(found.parts).toEqual({ titles: ['Priced 40'], total: 1 });
  });

  it('for used ads: cars of every condition but new, as their page reads it, and no services or operators', async () => {
    const found = await readAll({ condition: 'USED' });

    const sections: Section[] = ['listings', 'parts', 'buses', 'equipment'];
    expect(found).toEqual(
      await readLists(sections, (s) => (s === 'listings' ? { conditions: USED_CARS } : { condition: 'USED' })),
    );
    expect(found.listings!.titles).toContain('sale 300');
    expect(found.listings!.titles).not.toContain('sale 9000');
    expect(found.buses!.total).toBeGreaterThan(0);
  });

  it('for a condition only parts have: the other sections are empty and nothing fails', async () => {
    const found = await readAll({ condition: 'REFURBISHED' });

    expect(found.parts).toEqual({ titles: ['Priced 90'], total: 1 });
    expect([found.listings, found.buses, found.equipment].map((section) => section!.total)).toEqual([0, 0, 0]);
  });
}
