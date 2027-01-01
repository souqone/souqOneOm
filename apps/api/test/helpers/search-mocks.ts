import type { PrismaService } from '../../src/prisma/prisma.service';
import { INDEX_TO_DELEGATE, SEARCHABLE_INDEXES, SearchableIndex } from '../../src/search/search-visibility';
import type { PartMakesNormalizer } from '../../src/parts/part-makes.normalizer';
import { createMockPrisma, createTypedMock } from './mock-factory';

/** What Meilisearch returns for a write: an awaitable receipt whose `waitTask` waits until it is applied. */
export function meiliTask(status: 'succeeded' | 'failed' = 'succeeded') {
  return Object.assign(Promise.resolve({ taskUid: 1 }), { waitTask: async () => ({ status }) });
}

/** A Meilisearch client that takes any settings and keeps the documents written to each index. */
export function capturingMeili() {
  const added: Record<string, Record<string, unknown>[]> = {};
  return {
    added,
    createIndex: () => meiliTask(),
    index: (name: string) => ({
      updateSettings: () => meiliTask(),
      addDocuments: (documents: Record<string, unknown>[]) => {
        added[name] = [...(added[name] ?? []), ...documents];
        return meiliTask();
      },
    }),
  };
}

/** A database in which every listing Meilisearch finds is still visible, except the given ids. */
export function prismaWhereVisible(hiddenIds: string[] = []): PrismaService {
  const findMany = async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in.filter((id) => !hiddenIds.includes(id)).map((id) => ({ id }));
  return createMockPrisma<PrismaService>(
    Object.fromEntries(SEARCHABLE_INDEXES.map((index) => [INDEX_TO_DELEGATE[index], { findMany }])),
  );
}

/** No word of the text is the name of a car make. */
export const noKnownMake = createTypedMock<PartMakesNormalizer>({ resolveFilterMake: async () => null });

type AskedRows = { where: Record<string, unknown>; take: number };

/** A database that answers every section with the given rows, and keeps what each section was asked. */
export function sectionsPrisma(rows: object[] = [], total = rows.length) {
  const reads = Object.fromEntries(
    SEARCHABLE_INDEXES.map((index) => [index, jest.fn(async (_asked: AskedRows) => rows)]),
  ) as Record<SearchableIndex, jest.Mock<Promise<object[]>, [AskedRows]>>;
  const prisma = createMockPrisma<PrismaService>(
    Object.fromEntries(
      SEARCHABLE_INDEXES.map((index) => [INDEX_TO_DELEGATE[index], { findMany: reads[index], count: async () => total }]),
    ),
  );
  const asked = (index: SearchableIndex) => reads[index].mock.calls[0][0];
  return { prisma, asked };
}
