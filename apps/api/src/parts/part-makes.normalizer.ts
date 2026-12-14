import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const BRAND_CACHE_TTL_MS = 10 * 60 * 1000;

interface BrandRow {
  id: string;
  name: string;
  nameAr: string | null;
  slug: string;
}

interface BrandIndex {
  expiresAt: number;
  byId: Map<string, string>;
  bySlugLower: Map<string, string>;
  byNameLower: Map<string, string>;
  byNameAr: Map<string, string>;
}

@Injectable()
export class PartMakesNormalizer {
  private cache: BrandIndex | null = null;
  private inFlight: Promise<BrandIndex> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private async getIndex(): Promise<BrandIndex> {
    if (this.cache && Date.now() < this.cache.expiresAt) {
      return this.cache;
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    this.inFlight = this.prisma.brand
      .findMany({
        select: { id: true, name: true, nameAr: true, slug: true },
      })
      .then((brands: BrandRow[]) => {
        const byId = new Map<string, string>();
        const bySlugLower = new Map<string, string>();
        const byNameLower = new Map<string, string>();
        const byNameAr = new Map<string, string>();

        for (const brand of brands) {
          byId.set(brand.id, brand.name);
          bySlugLower.set(brand.slug.trim().toLowerCase(), brand.name);
          byNameLower.set(brand.name.trim().toLowerCase(), brand.name);
          const trimmedAr = brand.nameAr?.trim() ?? '';
          if (trimmedAr) {
            byNameAr.set(trimmedAr, brand.name);
          }
        }

        const index: BrandIndex = {
          expiresAt: Date.now() + BRAND_CACHE_TTL_MS,
          byId,
          bySlugLower,
          byNameLower,
          byNameAr,
        };
        this.cache = index;
        return index;
      })
      .finally(() => {
        this.inFlight = null;
      });

    return this.inFlight;
  }

  private lookupWithIndex(raw: string, index: BrandIndex): string | null {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) {
      return null;
    }

    const lower = trimmed.toLowerCase();
    if (lower === 'all') {
      return 'all';
    }

    return (
      index.byId.get(trimmed) ??
      index.bySlugLower.get(lower) ??
      index.byNameLower.get(lower) ??
      index.byNameAr.get(trimmed) ??
      null
    );
  }

  private resolveWithIndex(raw: string, index: BrandIndex): string {
    const matched = this.lookupWithIndex(raw, index);
    if (!matched) {
      this.throwInvalidMake();
    }
    return matched;
  }

  private throwInvalidMake(): never {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      message: ['Invalid brand in compatibleMakes'],
      error: 'Bad Request',
      fieldErrors: [{ field: 'compatibleMakes', code: 'INVALID_CHOICE' }],
    });
  }

  async normalize(values: string[]): Promise<string[]> {
    if (!Array.isArray(values) || values.length === 0) {
      return [];
    }

    const index = await this.getIndex();
    const seen = new Set<string>();
    const result: string[] = [];

    for (const raw of values) {
      const resolved = this.resolveWithIndex(raw, index);
      if (!seen.has(resolved)) {
        seen.add(resolved);
        result.push(resolved);
      }
    }

    if (seen.has('all')) {
      return ['all'];
    }

    return result;
  }

  async resolveFilterMake(value: string): Promise<string | null> {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) {
      return null;
    }
    const index = await this.getIndex();
    return this.lookupWithIndex(trimmed, index);
  }
}
