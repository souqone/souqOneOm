import { PrismaService } from '../prisma/prisma.service';
import { FEED_ENTITY_CONFIG, FeedEntityType } from './home-feed.constants';

interface IdPageDelegate {
  findMany(args: {
    where: Record<string, unknown>;
    select: { id: true };
    orderBy: { id: 'asc' };
    take: number;
  }): Promise<{ id: string }[]>;
}

/** The ids of one kind of listing that match, in order, a page at a time. The next page is read once this one is done with. */
export async function* listingIdPages(
  prisma: PrismaService,
  entityType: FeedEntityType,
  where: Record<string, unknown>,
  pageSize: number,
): AsyncGenerator<string[]> {
  const listings = prisma[FEED_ENTITY_CONFIG[entityType].delegate] as unknown as IdPageDelegate;
  let last: string | undefined;
  for (;;) {
    const page = await listings.findMany({
      where: last ? { AND: [where, { id: { gt: last } }] } : where,
      select: { id: true },
      orderBy: { id: 'asc' },
      take: pageSize,
    });
    yield page.map(({ id }) => id);
    if (page.length < pageSize) return;
    last = page[page.length - 1].id;
  }
}
