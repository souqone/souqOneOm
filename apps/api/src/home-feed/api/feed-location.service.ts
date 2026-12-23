import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { haversineKm } from '../ranking/feed-personalization';
import { FeedLocationResponse, LocationSource, NO_LOCATION } from './home-feed.contract';

/** Contract section 9: further than this from every wilaya centre is outside the service area. */
export const NEAREST_WILAYA_MAX_KM = 80;
const WILAYA_CACHE_MS = 60 * 60 * 1000;

interface WilayaPoint {
  id: number;
  nameAr: string;
  governorateId: number;
  governorateNameAr: string;
  latitude: number | null;
  longitude: number | null;
}

export interface ResolvedLocation extends FeedLocationResponse {
  /** The rounded point when the viewer sent one, for the "near you" strip. */
  point: { latitude: number; longitude: number } | null;
}

export interface LocationInput {
  wilayaId?: number;
  lat?: number;
  lng?: number;
  userId: string | null;
}

/** Contract: the server rounds the point to 2 decimals (about 1 km) whatever it receives. */
export function roundPoint(lat: number, lng: number): { latitude: number; longitude: number } {
  return { latitude: Math.round(lat * 100) / 100, longitude: Math.round(lng * 100) / 100 };
}

/** The wilaya with the nearest centre, however far, or null when no wilaya has a centre. Pure, for tests. */
export function nearestWilaya(
  wilayas: readonly WilayaPoint[],
  { latitude, longitude }: { latitude: number; longitude: number },
): { wilaya: WilayaPoint; distanceKm: number } | null {
  let best: { wilaya: WilayaPoint; distanceKm: number } | null = null;
  for (const w of wilayas) {
    if (w.latitude === null || w.longitude === null) continue;
    const km = haversineKm(latitude, longitude, w.latitude, w.longitude);
    if (!best || km < best.distanceKm) best = { wilaya: w, distanceKm: km };
  }
  return best;
}

/**
 * Works out where the home is for (contract section 4, D15): the wilaya the
 * user picked in the header, then their GPS point, then their profile
 * governorate, else none. Until the wilaya centres are filled by their data
 * migration, a GPS point finds no wilaya and the next step is used, but the
 * point itself still feeds the "near you" strip. A point outside the service
 * area goes on to the next step too, and the answer says so.
 */
@Injectable()
export class FeedLocationService {
  private readonly logger = new Logger(FeedLocationService.name);
  private wilayas: WilayaPoint[] | null = null;
  private loadedAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  private async allWilayas(): Promise<WilayaPoint[]> {
    if (this.wilayas && Date.now() - this.loadedAt < WILAYA_CACHE_MS) return this.wilayas;
    const rows = await this.prisma.wilaya.findMany({
      where: { isActive: true },
      select: {
        id: true,
        nameAr: true,
        governorateId: true,
        latitude: true,
        longitude: true,
        governorate: { select: { nameAr: true } },
      },
    });
    this.wilayas = rows.map((r) => ({
      id: r.id,
      nameAr: r.nameAr,
      governorateId: r.governorateId,
      governorateNameAr: r.governorate.nameAr,
      latitude: r.latitude,
      longitude: r.longitude,
    }));
    this.loadedAt = Date.now();
    return this.wilayas;
  }

  private fromWilaya(w: WilayaPoint, source: LocationSource, point: ResolvedLocation['point']): ResolvedLocation {
    return {
      source,
      governorateId: w.governorateId,
      governorateName: w.governorateNameAr,
      wilayaId: w.id,
      wilayaName: w.nameAr,
      point,
    };
  }

  async resolve(input: LocationInput): Promise<ResolvedLocation> {
    const point =
      typeof input.lat === 'number' && typeof input.lng === 'number' ? roundPoint(input.lat, input.lng) : null;
    // Kept out of the try, so a profile that can't be read doesn't hide it.
    let outside: Pick<FeedLocationResponse, 'outsideServiceArea'> = {};
    try {
      const wilayas = await this.allWilayas();

      if (input.wilayaId !== undefined) {
        const w = wilayas.find((x) => x.id === input.wilayaId);
        if (w) return this.fromWilaya(w, 'manual', point);
      }

      if (point) {
        const nearest = nearestWilaya(wilayas, point);
        if (nearest && nearest.distanceKm <= NEAREST_WILAYA_MAX_KM) return this.fromWilaya(nearest.wilaya, 'gps', point);
        if (nearest) outside = { outsideServiceArea: true };
      }

      if (input.userId) {
        const user = await this.prisma.user.findUnique({
          where: { id: input.userId },
          select: { governorateId: true, governorateRef: { select: { nameAr: true } } },
        });
        if (user?.governorateId) {
          return {
            source: 'profile',
            governorateId: user.governorateId,
            governorateName: user.governorateRef?.nameAr ?? null,
            wilayaId: null,
            wilayaName: null,
            ...outside,
            point,
          };
        }
      }
    } catch (err) {
      this.logger.warn(`home location lookup failed: ${(err as Error).message}`);
    }
    return { ...NO_LOCATION, ...outside, point };
  }
}
