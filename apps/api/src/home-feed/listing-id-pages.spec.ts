import { createMockPrisma } from '../../test/helpers/mock-factory';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { PrismaService } from '../prisma/prisma.service';
import { FEED_ENTITY_CONFIG } from './home-feed.constants';
import { listingIdPages } from './listing-id-pages';

const WHERE = { status: 'ACTIVE' };

interface PageArgs {
  where: { AND?: [unknown, { id: { gt: string } }] };
  take: number;
}

/** A table with these ids, read the way the database would. */
async function readPages(ids: string[], pageSize: number) {
  const findMany = jest.fn(async ({ where, take }: PageArgs) => {
    const after = where.AND?.[1].id.gt ?? '';
    return ids.filter((id) => id > after).slice(0, take).map((id) => ({ id }));
  });
  const { delegate } = FEED_ENTITY_CONFIG[ENTITY_TYPES.SPARE_PART];
  const prisma = createMockPrisma<PrismaService>({ [delegate]: { findMany } });
  const pages: string[][] = [];
  for await (const page of listingIdPages(prisma, ENTITY_TYPES.SPARE_PART, WHERE, pageSize)) pages.push(page);
  return { pages, findMany };
}

describe('listingIdPages', () => {
  it('goes on after the last id of a full page, with the same rule, until a page is short', async () => {
    const { pages, findMany } = await readPages(['a', 'b', 'c', 'd', 'e'], 2);
    expect(pages).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
    expect(findMany.mock.calls.map(([{ where }]) => where)).toEqual([
      WHERE,
      { AND: [WHERE, { id: { gt: 'b' } }] },
      { AND: [WHERE, { id: { gt: 'd' } }] },
    ]);
  });

  it('ends when the last page is exactly full, and on an empty table', async () => {
    expect((await readPages(['a', 'b'], 2)).pages.flat()).toEqual(['a', 'b']);
    expect((await readPages([], 2)).pages.flat()).toEqual([]);
  });
});
