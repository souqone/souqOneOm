import type { PrismaService } from '../../src/prisma/prisma.service';
import { INDEX_TO_DELEGATE, SEARCHABLE_INDEXES } from '../../src/search/search-visibility';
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
