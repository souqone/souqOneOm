import { Injectable } from '@nestjs/common';
import { ListingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type MyListingSection = 'cars' | 'buses' | 'equipment' | 'parts' | 'services' | 'operators';

export interface SectionCounts {
  total: number;
  statuses: Record<ListingStatus, number>;
}

interface StatusGroup {
  status: ListingStatus;
  _count: { _all: number };
}

function sectionCounts(groups: StatusGroup[]): SectionCounts {
  const statuses = Object.fromEntries(Object.values(ListingStatus).map((status) => [status, 0])) as Record<
    ListingStatus,
    number
  >;
  let total = 0;
  for (const group of groups) {
    statuses[group.status] = group._count._all;
    total += group._count._all;
  }
  return { total, statuses };
}

/**
 * How many listings the owner has in each section and status. Each section counts exactly the rows
 * its "my listings" endpoint lists, so a chip never disagrees with the list behind it.
 */
@Injectable()
export class MyListingCountsService {
  constructor(private readonly prisma: PrismaService) {}

  async counts(userId: string) {
    const groupByStatus = { by: ['status' as const], _count: { _all: true as const } };
    const [cars, buses, equipment, parts, services, operators] = await Promise.all([
      this.prisma.listing.groupBy({ ...groupByStatus, where: { sellerId: userId } }),
      this.prisma.busListing.groupBy({ ...groupByStatus, where: { userId, deletedAt: null } }),
      this.prisma.equipmentListing.groupBy({ ...groupByStatus, where: { userId, deletedAt: null } }),
      this.prisma.sparePart.groupBy({ ...groupByStatus, where: { sellerId: userId, deletedAt: null } }),
      this.prisma.carService.groupBy({ ...groupByStatus, where: { userId, deletedAt: null } }),
      this.prisma.operatorListing.groupBy({ ...groupByStatus, where: { userId } }),
    ]);

    const sections: Record<MyListingSection, SectionCounts> = {
      cars: sectionCounts(cars),
      buses: sectionCounts(buses),
      equipment: sectionCounts(equipment),
      parts: sectionCounts(parts),
      services: sectionCounts(services),
      operators: sectionCounts(operators),
    };
    const total = Object.values(sections).reduce((sum, section) => sum + section.total, 0);
    return { total, sections };
  }
}
