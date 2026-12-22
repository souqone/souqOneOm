import type { PrismaService } from '../prisma/prisma.service';
import { SEARCH_DOCUMENT_INCLUDE } from './search-documents';
import { SearchableIndex, buildVisibleWhere } from './search-visibility';

/** The stored row behind a search document, whatever its visibility; null when it was deleted. */
export function findSearchRow(prisma: PrismaService, index: SearchableIndex, id: string) {
  const where = { id };
  switch (index) {
    case 'listings':
      return prisma.listing.findUnique({ where, include: SEARCH_DOCUMENT_INCLUDE.listings });
    case 'parts':
      return prisma.sparePart.findUnique({ where, include: SEARCH_DOCUMENT_INCLUDE.parts });
    case 'services':
      return prisma.carService.findUnique({ where, include: SEARCH_DOCUMENT_INCLUDE.services });
    case 'buses':
      return prisma.busListing.findUnique({ where, include: SEARCH_DOCUMENT_INCLUDE.buses });
    case 'equipment':
      return prisma.equipmentListing.findUnique({ where, include: SEARCH_DOCUMENT_INCLUDE.equipment });
    case 'operators':
      return prisma.operatorListing.findUnique({ where, include: SEARCH_DOCUMENT_INCLUDE.operators });
  }
}

function findVisibleRowIds(prisma: PrismaService, index: SearchableIndex, ids: string[]) {
  const query = { where: { ...buildVisibleWhere(index), id: { in: ids } }, select: { id: true } };
  switch (index) {
    case 'listings':
      return prisma.listing.findMany(query);
    case 'parts':
      return prisma.sparePart.findMany(query);
    case 'services':
      return prisma.carService.findMany(query);
    case 'buses':
      return prisma.busListing.findMany(query);
    case 'equipment':
      return prisma.equipmentListing.findMany(query);
    case 'operators':
      return prisma.operatorListing.findMany(query);
  }
}

/** Which of these ids the shared visibility rule shows right now. */
export async function findVisibleIds(
  prisma: PrismaService,
  index: SearchableIndex,
  ids: string[],
): Promise<Set<string>> {
  const rows = await findVisibleRowIds(prisma, index, ids);
  return new Set(rows.map((row) => row.id));
}
