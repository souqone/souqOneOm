import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { findNearestWilaya, NearestWilayaResult, WilayaCentre } from './nearest-wilaya';

/** Wilaya centres change only by migration, so an hour in memory is plenty. */
const WILAYA_CENTRES_CACHE_MS = 60 * 60 * 1000;

@Injectable()
export class LocationsService {
  private centres: WilayaCentre[] | null = null;
  private centresLoadedAt = 0;

  constructor(private prisma: PrismaService) {}

  async getGovernorates() {
    return this.prisma.governorate.findMany({
      where: { isActive: true },
      orderBy: { id: 'asc' },
    });
  }

  async getWilayas(governorateId: number) {
    return this.prisma.wilaya.findMany({
      where: { 
        governorateId,
        isActive: true,
      },
      orderBy: { id: 'asc' },
    });
  }

  /**
   * Contract section 9: the nearest active wilaya to a GPS point, or 404
   * OUTSIDE_SERVICE_AREA when the point is outside Oman or more than 80 km
   * from every wilaya centre.
   */
  async nearestWilaya(lat: number, lng: number): Promise<NearestWilayaResult> {
    const hit = findNearestWilaya(await this.wilayaCentres(), lat, lng);
    if (!hit) {
      throw new NotFoundException({
        code: 'OUTSIDE_SERVICE_AREA',
        message: 'الموقع خارج منطقة الخدمة',
      });
    }
    return hit;
  }

  private async wilayaCentres(): Promise<WilayaCentre[]> {
    if (this.centres && Date.now() - this.centresLoadedAt < WILAYA_CENTRES_CACHE_MS) return this.centres;
    const rows = await this.prisma.wilaya.findMany({
      where: { isActive: true, latitude: { not: null }, longitude: { not: null }, governorate: { isActive: true } },
      select: {
        id: true,
        nameAr: true,
        governorateId: true,
        latitude: true,
        longitude: true,
        governorate: { select: { nameAr: true } },
      },
    });
    this.centres = rows.map((r) => ({
      id: r.id,
      nameAr: r.nameAr,
      governorateId: r.governorateId,
      governorateNameAr: r.governorate.nameAr,
      latitude: r.latitude,
      longitude: r.longitude,
    }));
    this.centresLoadedAt = Date.now();
    return this.centres;
  }
}
