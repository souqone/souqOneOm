import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MEILI_CLIENT } from './meili.provider';
import { buildSynonymsMap } from './synonyms';
import { SearchQueryDto } from './dto/search-query.dto';
import {
  OWNER_VISIBILITY_REGISTRY,
  VisibilityPrismaDelegateName,
} from '../common/constants/owner-visibility.registry';

// Meilisearch is ESM-only — client injected via provider, typed as any
type MeiliClient = any;

// ── Index names ──
export const INDEXES = {
  LISTINGS: 'listings',
  PARTS: 'parts',
  SERVICES: 'services',
  JOBS: 'jobs',
  BUSES: 'buses',
  EQUIPMENT: 'equipment',
  OPERATORS: 'operators',
} as const;

export type IndexName = (typeof INDEXES)[keyof typeof INDEXES];

export function getOwnerRelationForDelegate(delegate: VisibilityPrismaDelegateName): 'user' | 'seller' {
  const config = OWNER_VISIBILITY_REGISTRY.find((c) => c.prismaDelegate === delegate);
  if (!config) {
    throw new Error(`Owner relation not found in OWNER_VISIBILITY_REGISTRY for delegate "${delegate}"`);
  }
  return config.ownerRelation;
}

export const INDEX_TO_DELEGATE: Record<string, VisibilityPrismaDelegateName> = {
  listings: 'listing',
  parts: 'sparePart',
  services: 'carService',
  jobs: 'driverJob',
  buses: 'busListing',
  equipment: 'equipmentListing',
  operators: 'operatorListing',
};

/**
 * Escape a user-supplied value for use inside a double-quoted Meilisearch filter string.
 * Meilisearch filter syntax: inside "...", a backslash escapes the next character,
 * so backslash and double quote must be escaped. The value can never close the quotes.
 */
export function escapeMeiliFilterValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Category filter attribute per index (only indexes that have one). */
const CATEGORY_ATTRIBUTE: Partial<Record<IndexName, string>> = {
  parts: 'partCategory',
  services: 'serviceType',
};

/**
 * Visibility rules shared by reindexAll() and the drift check (single source of truth).
 * softDelete: model has deletedAt; moderation: model has hiddenByModeration.
 */
const VISIBILITY_FLAGS: Record<IndexName, { softDelete: boolean; moderation: boolean }> = {
  listings: { softDelete: false, moderation: true },
  parts: { softDelete: true, moderation: true },
  services: { softDelete: true, moderation: true },
  jobs: { softDelete: false, moderation: false },
  buses: { softDelete: true, moderation: true },
  equipment: { softDelete: true, moderation: true },
  operators: { softDelete: false, moderation: true },
};

/** Prisma `where` for rows that must be visible in the given search index. */
export function buildVisibleWhere(indexName: IndexName): Record<string, unknown> {
  const flags = VISIBILITY_FLAGS[indexName];
  return {
    status: 'ACTIVE',
    ...(flags.softDelete ? { deletedAt: null } : {}),
    hiddenByOwnerStatus: false,
    ...(flags.moderation ? { hiddenByModeration: false } : {}),
    [getOwnerRelationForDelegate(INDEX_TO_DELEGATE[indexName])]: { status: 'ACTIVE' },
  };
}

// ── Index configuration per entity ──
interface IndexConfig {
  searchableAttributes: string[];
  filterableAttributes: string[];
  sortableAttributes: string[];
  displayedAttributes?: string[];
}

const INDEX_CONFIGS: Record<IndexName, IndexConfig> = {
  listings: {
    searchableAttributes: ['title', 'description', 'make', 'model'],
    filterableAttributes: ['price', 'make', 'model', 'year', 'fuelType', 'transmission', 'condition', 'governorateId', 'wilayaId', 'listingType', 'status', 'isPremium'],
    sortableAttributes: ['price', 'createdAt', 'year', 'mileage', 'viewCount'],
  },
  parts: {
    searchableAttributes: ['title', 'description', 'partNumber', 'compatibleMakes'],
    filterableAttributes: ['price', 'partCategory', 'condition', 'governorateId', 'wilayaId', 'status', 'isOriginal', 'hasWarranty', 'compatibleVehicleTypes'],
    sortableAttributes: ['price', 'createdAt'],
  },
  services: {
    searchableAttributes: ['title', 'description', 'providerName'],
    filterableAttributes: ['serviceType', 'providerType', 'governorateId', 'wilayaId', 'status', 'isHomeService', 'priceFrom'],
    sortableAttributes: ['priceFrom', 'createdAt'],
  },
  jobs: {
    searchableAttributes: ['title', 'description'],
    filterableAttributes: ['jobType', 'employmentType', 'governorateId', 'wilayaId', 'status', 'salary'],
    sortableAttributes: ['salary', 'createdAt', 'viewCount', 'experienceYears'],
  },
  buses: {
    searchableAttributes: ['title', 'description', 'make', 'model'],
    filterableAttributes: ['price', 'busListingType', 'busType', 'make', 'governorateId', 'wilayaId', 'status', 'capacity', 'isPremium'],
    sortableAttributes: ['price', 'createdAt', 'viewCount', 'capacity'],
  },
  equipment: {
    searchableAttributes: ['title', 'description', 'make', 'model'],
    filterableAttributes: ['price', 'dailyPrice', 'equipmentType', 'listingType', 'condition', 'governorateId', 'wilayaId', 'status', 'isPremium'],
    sortableAttributes: ['price', 'dailyPrice', 'createdAt', 'viewCount'],
  },
  operators: {
    searchableAttributes: ['title', 'description'],
    filterableAttributes: ['operatorType', 'governorateId', 'wilayaId', 'status', 'dailyRate', 'hourlyRate'],
    sortableAttributes: ['dailyRate', 'hourlyRate', 'createdAt', 'viewCount'],
  },
};

@Injectable()
export class SearchService implements OnModuleInit {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @Inject(MEILI_CLIENT) private readonly meili: MeiliClient,
    private readonly prisma: PrismaService,
  ) {}

  // ══════════════════════════════════════════
  // Module initialization — configure all indexes
  // ══════════════════════════════════════════
  async onModuleInit() {
    if (!this.meili) {
      this.logger.warn('Meilisearch client is null — search features disabled');
      return;
    }
    try {
      // Health check
      const health = await this.meili.health();
      this.logger.log(`Meilisearch is ${health.status}`);

      await this.configureAllIndexes();
    } catch (err) {
      this.logger.warn(`Meilisearch not available — search features disabled. Error: ${(err as Error).message}`);
    }
  }

  /**
   * Create indexes and configure attributes, synonyms, ranking, typo tolerance.
   */
  private async configureAllIndexes() {
    const synonyms = buildSynonymsMap();

    for (const [indexName, config] of Object.entries(INDEX_CONFIGS)) {
      try {
        // Create or get index
        await this.meili.createIndex(indexName, { primaryKey: 'id' });

        const index = this.meili.index(indexName);

        // Configure attributes
        await index.updateSearchableAttributes(config.searchableAttributes);
        await index.updateFilterableAttributes(config.filterableAttributes);
        await index.updateSortableAttributes(config.sortableAttributes);

        // Ranking rules — boost premium/featured listings by putting them first
        await index.updateRankingRules([
          'words',
          'typo',
          'proximity',
          'attribute',
          'sort',
          'exactness',
        ]);

        // Typo tolerance
        await index.updateTypoTolerance({
          enabled: true,
          minWordSizeForTypos: { oneTypo: 3, twoTypos: 6 },
        });

        // Synonyms (shared across all indexes)
        await index.updateSynonyms(synonyms);

        this.logger.log(`✅ Index "${indexName}" configured`);
      } catch (err) {
        this.logger.error(`Failed to configure index "${indexName}": ${(err as Error).message}`);
      }
    }
  }

  // ══════════════════════════════════════════
  // Document sync — index / remove documents
  // ══════════════════════════════════════════

  /**
   * Add or update a document in an index. Fire-and-forget.
   */
  async indexDocument(indexName: IndexName, document: Record<string, any>): Promise<void> {
    if (!this.meili) return;
    try {
      const index = this.meili.index(indexName);
      await index.addDocuments([this.serializeDocument(document)]);
    } catch (err) {
      this.logger.error(`Failed to index document in "${indexName}": ${(err as Error).message}`);
    }
  }

  /**
   * Remove a document from an index by ID. Fire-and-forget.
   */
  async removeDocument(indexName: IndexName, docId: string): Promise<void> {
    if (!this.meili) return;
    try {
      const index = this.meili.index(indexName);
      await index.deleteDocument(docId);
    } catch (err) {
      this.logger.error(`Failed to remove document from "${indexName}": ${(err as Error).message}`);
    }
  }

  /**
   * Strict variant for the sync worker: rethrows so the Bull job fails and is retried.
   * A disabled client (null) is a no-op, same as indexDocument.
   */
  async indexDocumentOrThrow(indexName: IndexName, document: Record<string, unknown>): Promise<void> {
    if (!this.meili) return;
    await this.meili.index(indexName).addDocuments([this.serializeDocument(document)]);
  }

  /**
   * Strict variant for the sync worker: rethrows so the Bull job fails and is retried.
   * Deleting an id that is not in the index is not an error (Meilisearch enqueues a task that succeeds).
   */
  async removeDocumentOrThrow(indexName: IndexName, docId: string): Promise<void> {
    if (!this.meili) return;
    await this.meili.index(indexName).deleteDocument(docId);
  }

  // ══════════════════════════════════════════
  // Search — multi-index or single-index
  // ══════════════════════════════════════════

  async search(dto: SearchQueryDto) {
    if (!this.meili) {
      return {
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0, processingTimeMs: 0 },
      };
    }
    const { q = '', entityType, page = 1, limit = 20, sortBy } = dto;
    const offset = (page - 1) * limit;

    // Determine which indexes to search.
    // A category only exists on parts/services: without an entityType, search only those indexes.
    const targetIndexes = entityType
      ? [entityType]
      : dto.category
        ? (Object.keys(CATEGORY_ATTRIBUTE) as IndexName[])
        : Object.values(INDEXES);

    if (targetIndexes.length === 1) {
      // Single-index search
      const indexName = targetIndexes[0];
      const filters = this.buildFilters(dto, indexName);
      const sort = this.buildSort(sortBy, indexName);
      const searchParams: Record<string, any> = {
        limit,
        offset,
        filter: filters.length > 0 ? filters.join(' AND ') : undefined,
        sort: sort.length > 0 ? sort : undefined,
        attributesToHighlight: ['title', 'description'],
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>',
      };
      return this.searchSingleIndex(indexName, q, dto, searchParams, page, limit);
    }

    // Multi-index search
    return this.searchMultiIndex(targetIndexes, q, dto, page, limit);
  }

  private async searchSingleIndex(
    indexName: string,
    q: string,
    dto: SearchQueryDto,
    params: Record<string, any>,
    page: number,
    limit: number,
  ) {
    if (!this.meili) {
      return this.fallbackSearch(indexName, q, dto, page, limit);
    }

    try {
      const index = this.meili.index(indexName);
      const result = await index.search(q, params);

      return {
        items: (result.hits as any[]).map((hit: any) => ({
          ...hit,
          _entityType: indexName,
        })),
        meta: {
          total: result.estimatedTotalHits ?? 0,
          page,
          limit,
          totalPages: Math.ceil((result.estimatedTotalHits ?? 0) / limit),
          processingTimeMs: result.processingTimeMs,
        },
      };
    } catch (err) {
      this.logger.warn(`Meilisearch failed for single index, falling back to PostgreSQL: ${(err as Error).message}`);
      return this.fallbackSearch(indexName, q, dto, page, limit);
    }
  }

  private async searchMultiIndex(
    indexNames: string[],
    q: string,
    dto: SearchQueryDto,
    page: number,
    limit: number,
  ) {
    if (!this.meili) {
      let allItems: any[] = [];
      let total = 0;
      for (const indexName of indexNames) {
        const fb = await this.fallbackSearch(indexName, q, dto, page, limit);
        allItems = allItems.concat(fb.items);
        total += fb.meta.total;
      }
      return {
        items: allItems.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()).slice(0, limit),
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
          processingTimeMs: 0,
        },
      };
    }

    try {
      // Use Meilisearch multi-search API with per-index filters and sorting
      const queries = indexNames.map(indexUid => {
        const filters = this.buildFilters(dto, indexUid);
        const sort = this.buildSort(dto.sortBy, indexUid);
        return {
          indexUid,
          q,
          limit,
          offset: (page - 1) * limit,
          filter: filters.length > 0 ? filters.join(' AND ') : undefined,
          sort: sort.length > 0 ? sort : undefined,
          attributesToHighlight: ['title', 'description'],
          highlightPreTag: '<mark>',
          highlightPostTag: '</mark>',
        };
      });

      const multiResult = await this.meili.multiSearch({ queries });

      // Merge results
      let allHits: any[] = [];
      let totalEstimate = 0;
      let maxProcessingTime = 0;

      for (const result of multiResult.results) {
        const hits = (result.hits as any[]).map((hit: any) => ({
          ...hit,
          _entityType: result.indexUid,
        }));
        allHits = allHits.concat(hits);
        totalEstimate += result.estimatedTotalHits ?? 0;
        maxProcessingTime = Math.max(maxProcessingTime, result.processingTimeMs ?? 0);
      }

      // Sort merged results by relevance (already sorted per-index by Meilisearch)
      allHits = allHits.slice(0, limit);

      return {
        items: allHits,
        meta: {
          total: totalEstimate,
          page,
          limit,
          totalPages: Math.ceil(totalEstimate / limit),
          processingTimeMs: maxProcessingTime,
        },
      };
    } catch (err) {
      this.logger.warn(`Meilisearch failed for multi index, falling back to PostgreSQL: ${(err as Error).message}`);
      let allItems: any[] = [];
      let total = 0;
      for (const indexName of indexNames) {
        const fb = await this.fallbackSearch(indexName, q, dto, page, limit);
        allItems = allItems.concat(fb.items);
        total += fb.meta.total;
      }
      return {
        items: allItems.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()).slice(0, limit),
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
          processingTimeMs: 0,
        },
      };
    }
  }

  private async fallbackSearch(indexName: string, q: string, dto: SearchQueryDto, page: number, limit: number) {
    const offset = (page - 1) * limit;
    let items = [];
    let total = 0;
    
    // Map index name to Prisma model
    const modelMap: Record<string, any> = {
      listings: this.prisma.listing,
      parts: this.prisma.sparePart,
      services: this.prisma.carService,
      jobs: this.prisma.driverJob,
      buses: this.prisma.busListing,
      equipment: this.prisma.equipmentListing,
      operators: this.prisma.operatorListing,
    };
    
    const model = modelMap[indexName];
    if (model) {
      const delegateName = INDEX_TO_DELEGATE[indexName];
      if (!delegateName) {
        throw new Error(`Prisma delegate mapping not found for index "${indexName}"`);
      }
      const ownerRelation = getOwnerRelationForDelegate(delegateName);

      const where: Record<string, any> = {
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        ...(delegateName !== 'driverJob' ? { hiddenByModeration: false } : {}),
      };
      if (q && q.trim()) {
        const words = q.trim().split(/\s+/).filter(Boolean);
        const hasMakeModel = (indexName === 'listings' || indexName === 'equipment' || indexName === 'buses');

        // Match every keyword across title, description, or make/model
        where.AND = words.map(w => ({
          OR: [
            { title: { contains: w, mode: 'insensitive' } },
            { description: { contains: w, mode: 'insensitive' } },
            ...(hasMakeModel ? [
              { make: { contains: w, mode: 'insensitive' } },
              { model: { contains: w, mode: 'insensitive' } },
            ] : []),
          ],
        }));
      }

      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
        { [ownerRelation]: { status: 'ACTIVE' } },
      ];
      if (dto.governorateId !== undefined) {
        where.governorateId = dto.governorateId;
      }
      if (dto.wilayaId !== undefined) {
        where.wilayaId = dto.wilayaId;
      }
      if (dto.minPrice !== undefined || dto.maxPrice !== undefined) {
        const priceFilter: Record<string, any> = {};
        if (dto.minPrice !== undefined) priceFilter.gte = dto.minPrice;
        if (dto.maxPrice !== undefined) priceFilter.lte = dto.maxPrice;

        if (indexName === 'services') {
          where.priceFrom = priceFilter;
        } else if (indexName === 'jobs') {
          where.salary = priceFilter;
        } else if (indexName === 'operators') {
          where.dailyRate = priceFilter;
        } else {
          where.price = priceFilter;
        }
      }
      if (dto.condition && (indexName === 'listings' || indexName === 'parts' || indexName === 'equipment')) {
        where.condition = dto.condition;
      }
      if (dto.make && (indexName === 'listings' || indexName === 'equipment' || indexName === 'buses')) {
        where.make = { contains: dto.make, mode: 'insensitive' };
      }
      if (dto.category && indexName === 'parts') {
        where.partCategory = dto.category;
      }
      if (dto.category && indexName === 'services') {
        where.serviceType = dto.category;
      }
      
      const supportsImages = ['listings', 'parts', 'services', 'buses', 'equipment'].includes(indexName);
      const queryOptions: any = {
        where,
        take: limit,
        skip: offset,
        orderBy: { createdAt: 'desc' },
      };
      if (supportsImages) {
        queryOptions.include = { images: { take: 1, orderBy: { order: 'asc' } } };
      }

      try {
        const [data, count] = await Promise.all([
          model.findMany(queryOptions),
          model.count({ where })
        ]);
        items = data.map((d: any) => ({
          ...d,
          _entityType: indexName,
          imageUrl: d.images?.[0]?.url || d.imageUrl || null,
        }));
        total = count;
      } catch (err) {
        this.logger.error(`Fallback search failed for ${indexName}: ${(err as Error).message}`);
      }
    }
    
    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        processingTimeMs: 0,
      }
    };
  }

  // ══════════════════════════════════════════
  // Autocomplete — lightweight suggestions
  // ══════════════════════════════════════════

  async autocomplete(q: string, limit: number = 8) {
    if (!q || !q.trim()) return [];

    if (this.meili) {
      try {
        const queries = Object.values(INDEXES).map(indexUid => ({
          indexUid,
          q,
          limit: Math.ceil(limit / Object.values(INDEXES).length) + 1,
          attributesToRetrieve: ['id', 'title'],
          attributesToHighlight: ['title'],
          highlightPreTag: '<mark>',
          highlightPostTag: '</mark>',
        }));

        const multiResult = await this.meili.multiSearch({ queries });

        const suggestions: { id: string; title: string; highlighted: string; entityType: string }[] = [];

        for (const result of multiResult.results) {
          for (const hit of result.hits as any[]) {
            suggestions.push({
              id: hit.id as string,
              title: hit.title as string,
              highlighted: (hit._formatted?.title as string) || (hit.title as string),
              entityType: result.indexUid,
            });
          }
        }

        // Deduplicate by title and limit
        const seen = new Set<string>();
        const unique = suggestions.filter(s => {
          const key = s.title.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        if (unique.length > 0) {
          return unique.slice(0, limit);
        }
      } catch (err) {
        this.logger.warn(`Meilisearch autocomplete failed, falling back to PostgreSQL: ${(err as Error).message}`);
      }
    }

    // Graceful fallback to PostgreSQL — never throws 500
    try {
      return await this.fallbackAutocomplete(q, limit);
    } catch (err) {
      this.logger.error(`Fallback autocomplete failed: ${(err as Error).message}`);
      return [];
    }
  }

  private async fallbackAutocomplete(q: string, limit: number) {
    const trimmed = q.trim();
    const words = trimmed.split(/\s+/).filter(Boolean);
    const searchConditions = words.map(w => ({
      title: { contains: w, mode: 'insensitive' as const },
    }));

    const listingOwnerRel = getOwnerRelationForDelegate('listing');
    const partOwnerRel = getOwnerRelationForDelegate('sparePart');
    const serviceOwnerRel = getOwnerRelationForDelegate('carService');

    const [listings, parts, services] = await Promise.all([
      this.prisma.listing.findMany({
        where: {
          status: 'ACTIVE',
          hiddenByOwnerStatus: false,
          hiddenByModeration: false,
          [listingOwnerRel]: { status: 'ACTIVE' },
          AND: searchConditions,
        },
        select: { id: true, title: true },
        take: limit,
      }),
      this.prisma.sparePart.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          hiddenByOwnerStatus: false,
          hiddenByModeration: false,
          [partOwnerRel]: { status: 'ACTIVE' },
          AND: searchConditions,
        },
        select: { id: true, title: true },
        take: limit,
      }),
      this.prisma.carService.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          hiddenByOwnerStatus: false,
          hiddenByModeration: false,
          [serviceOwnerRel]: { status: 'ACTIVE' },
          AND: searchConditions,
        },
        select: { id: true, title: true },
        take: limit,
      }),
    ]);

    const suggestions: { id: string; title: string; highlighted: string; entityType: string }[] = [
      ...listings.map(l => ({ id: l.id, title: l.title, highlighted: l.title, entityType: 'listings' })),
      ...parts.map(p => ({ id: p.id, title: p.title, highlighted: p.title, entityType: 'parts' })),
      ...services.map(s => ({ id: s.id, title: s.title, highlighted: s.title, entityType: 'services' })),
    ];

    const seen = new Set<string>();
    return suggestions.filter(s => {
      const key = s.title.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, limit);
  }

  // ══════════════════════════════════════════
  // Full Reindex — sync all data from PostgreSQL
  // ══════════════════════════════════════════

  async reindexAll(): Promise<{ message: string; counts: Record<string, number> }> {
    const counts: Record<string, number> = {};

    // ── Listings ──
    const listings = await this.prisma.listing.findMany({
      where: buildVisibleWhere(INDEXES.LISTINGS),
      include: { images: { take: 1, orderBy: { order: 'asc' } } },
    });
    const listingDocs = listings.map(l => this.serializeDocument({
      id: l.id,
      title: l.title,
      slug: l.slug,
      description: l.description,
      make: l.make,
      model: l.model,
      year: l.year,
      price: Number(l.price),
      currency: l.currency,
      mileage: l.mileage,
      fuelType: l.fuelType,
      transmission: l.transmission,
      condition: l.condition,
      listingType: l.listingType,
      governorateId: l.governorateId,
      wilayaId: l.wilayaId,
      isPremium: l.isPremium,
      status: l.status,
      viewCount: l.viewCount,
      imageUrl: l.images[0]?.url || null,
      createdAt: l.createdAt.getTime(),
    }));
    if (listingDocs.length > 0) {
      await this.meili.index(INDEXES.LISTINGS).addDocuments(listingDocs);
    }
    counts.listings = listingDocs.length;

    // ── Parts ──
    const parts = await this.prisma.sparePart.findMany({
      where: buildVisibleWhere(INDEXES.PARTS),
      include: { images: { take: 1, orderBy: { order: 'asc' } } },
    });
    const partDocs = parts.map(p => this.serializeDocument({
      id: p.id,
      title: p.title,
      slug: p.slug,
      description: p.description,
      partCategory: p.partCategory,
      condition: p.condition,
      partNumber: p.partNumber,
      compatibleMakes: p.compatibleMakes,
      price: Number(p.price),
      currency: p.currency,
      isOriginal: p.isOriginal,
      hasWarranty: p.hasWarranty ?? false,
      warrantyDuration: p.warrantyDuration ?? null,
      quantity: p.quantity ?? null,
      compatibleVehicleTypes: p.compatibleVehicleTypes ?? [],
      governorateId: p.governorateId,
      wilayaId: p.wilayaId,
      status: p.status,
      imageUrl: p.images[0]?.url || null,
      createdAt: p.createdAt.getTime(),
    }));
    if (partDocs.length > 0) {
      await this.meili.index(INDEXES.PARTS).addDocuments(partDocs);
    }
    counts.parts = partDocs.length;

    // ── Services ──
    const services = await this.prisma.carService.findMany({
      where: buildVisibleWhere(INDEXES.SERVICES),
      include: { images: { take: 1, orderBy: { order: 'asc' } } },
    });
    const serviceDocs = services.map(s => this.serializeDocument({
      id: s.id,
      title: s.title,
      slug: s.slug,
      description: s.description,
      serviceType: s.serviceType,
      providerName: s.providerName,
      providerType: s.providerType,
      priceFrom: s.priceFrom ? Number(s.priceFrom) : null,
      currency: s.currency,
      governorateId: s.governorateId,
      wilayaId: s.wilayaId,
      isHomeService: s.isHomeService,
      status: s.status,
      imageUrl: s.images[0]?.url || null,
      createdAt: s.createdAt.getTime(),
    }));
    if (serviceDocs.length > 0) {
      await this.meili.index(INDEXES.SERVICES).addDocuments(serviceDocs);
    }
    counts.services = serviceDocs.length;

    // ── Jobs ──
    const jobs = await this.prisma.driverJob.findMany({
      where: buildVisibleWhere(INDEXES.JOBS),
    });
    const jobDocs = jobs.map(j => this.serializeDocument({
      id: j.id,
      title: j.title,
      slug: j.slug,
      description: j.description,
      jobType: j.jobType,
      employmentType: j.employmentType,
      salary: j.salary ? Number(j.salary) : null,
      salaryPeriod: j.salaryPeriod,
      currency: j.currency,
      governorateId: j.governorateId,
      wilayaId: j.wilayaId,
      status: j.status,
      viewCount: j.viewCount,
      createdAt: j.createdAt.getTime(),
    }));
    if (jobDocs.length > 0) {
      await this.meili.index(INDEXES.JOBS).addDocuments(jobDocs);
    }
    counts.jobs = jobDocs.length;

    // ── Buses ──
    const buses = await this.prisma.busListing.findMany({
      where: buildVisibleWhere(INDEXES.BUSES),
      include: { images: { take: 1, orderBy: { order: 'asc' } } },
    });
    const busDocs = buses.map(b => this.serializeDocument({
      id: b.id,
      title: b.title,
      slug: b.slug,
      description: b.description,
      busListingType: b.busListingType,
      busType: b.busType,
      make: b.make,
      model: b.model,
      year: b.year,
      capacity: b.capacity,
      price: b.price ? Number(b.price) : null,
      currency: b.currency,
      isPremium: b.isPremium,
      governorateId: b.governorateId,
      wilayaId: b.wilayaId,
      status: b.status,
      viewCount: b.viewCount,
      imageUrl: b.images[0]?.url || null,
      createdAt: b.createdAt.getTime(),
    }));
    if (busDocs.length > 0) {
      await this.meili.index(INDEXES.BUSES).addDocuments(busDocs);
    }
    counts.buses = busDocs.length;

    // ── Equipment ──
    const equipment = await this.prisma.equipmentListing.findMany({
      where: buildVisibleWhere(INDEXES.EQUIPMENT),
      include: { images: { take: 1, orderBy: { order: 'asc' } } },
    });
    const equipmentDocs = equipment.map(e => this.serializeDocument({
      id: e.id,
      title: e.title,
      slug: e.slug,
      description: e.description,
      equipmentType: e.equipmentType,
      listingType: e.listingType,
      make: e.make,
      model: e.model,
      condition: e.condition,
      price: e.price ? Number(e.price) : null,
      dailyPrice: e.dailyPrice ? Number(e.dailyPrice) : null,
      currency: e.currency,
      isPremium: e.isPremium,
      governorateId: e.governorateId,
      wilayaId: e.wilayaId,
      status: e.status,
      viewCount: e.viewCount,
      imageUrl: e.images[0]?.url || null,
      createdAt: e.createdAt.getTime(),
    }));
    if (equipmentDocs.length > 0) {
      await this.meili.index(INDEXES.EQUIPMENT).addDocuments(equipmentDocs);
    }
    counts.equipment = equipmentDocs.length;

    // ── Operators ──
    const operators = await this.prisma.operatorListing.findMany({
      where: buildVisibleWhere(INDEXES.OPERATORS),
    });
    const operatorDocs = operators.map(o => this.serializeDocument({
      id: o.id,
      title: o.title,
      slug: o.slug,
      description: o.description,
      operatorType: o.operatorType,
      dailyRate: o.dailyRate ? Number(o.dailyRate) : null,
      hourlyRate: o.hourlyRate ? Number(o.hourlyRate) : null,
      currency: o.currency,
      governorateId: o.governorateId,
      wilayaId: o.wilayaId,
      status: o.status,
      viewCount: o.viewCount,
      createdAt: o.createdAt.getTime(),
    }));
    if (operatorDocs.length > 0) {
      await this.meili.index(INDEXES.OPERATORS).addDocuments(operatorDocs);
    }
    counts.operators = operatorDocs.length;

    this.logger.log(`🔄 Reindex complete: ${JSON.stringify(counts)}`);
    return { message: 'Reindex complete', counts };
  }

  // ══════════════════════════════════════════
  // Private helpers
  // ══════════════════════════════════════════

  /**
   * Convert Prisma Decimal and Date fields to serializable values.
   */
  private serializeDocument(doc: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(doc)) {
      if (value === undefined || value === null) {
        result[key] = null;
      } else if (typeof value === 'object' && 'toNumber' in (value as any)) {
        // Prisma Decimal
        result[key] = (value as any).toNumber();
      } else if (value instanceof Date) {
        result[key] = value.getTime();
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  /**
   * Build Meilisearch filter expressions from DTO, optionally tailored to a specific index.
   */
  private buildFilters(dto: SearchQueryDto, indexName?: string): string[] {
    const filters: string[] = [];
    const config = indexName ? INDEX_CONFIGS[indexName as IndexName] : null;

    if (dto.minPrice !== undefined) {
      if (!config || config.filterableAttributes.includes('price')) {
        filters.push(`price >= ${dto.minPrice}`);
      } else if (config.filterableAttributes.includes('priceFrom')) {
        filters.push(`priceFrom >= ${dto.minPrice}`);
      } else if (config.filterableAttributes.includes('salary')) {
        filters.push(`salary >= ${dto.minPrice}`);
      } else if (config.filterableAttributes.includes('dailyRate')) {
        filters.push(`dailyRate >= ${dto.minPrice}`);
      }
    }
    if (dto.maxPrice !== undefined) {
      if (!config || config.filterableAttributes.includes('price')) {
        filters.push(`price <= ${dto.maxPrice}`);
      } else if (config.filterableAttributes.includes('priceFrom')) {
        filters.push(`priceFrom <= ${dto.maxPrice}`);
      } else if (config.filterableAttributes.includes('salary')) {
        filters.push(`salary <= ${dto.maxPrice}`);
      } else if (config.filterableAttributes.includes('dailyRate')) {
        filters.push(`dailyRate <= ${dto.maxPrice}`);
      }
    }
    if (dto.category) {
      const categoryAttr = indexName ? CATEGORY_ATTRIBUTE[indexName as IndexName] : undefined;
      if (categoryAttr && config?.filterableAttributes.includes(categoryAttr)) {
        filters.push(`${categoryAttr} = "${escapeMeiliFilterValue(dto.category)}"`);
      }
    }
    if (dto.governorateId !== undefined) {
      if (!config || config.filterableAttributes.includes('governorateId')) {
        filters.push(`governorateId = ${dto.governorateId}`);
      }
    }
    if (dto.wilayaId !== undefined) {
      if (!config || config.filterableAttributes.includes('wilayaId')) {
        filters.push(`wilayaId = ${dto.wilayaId}`);
      }
    }
    if (dto.make) {
      if (!config || config.filterableAttributes.includes('make')) {
        filters.push(`make = "${escapeMeiliFilterValue(dto.make)}"`);
      }
    }
    if (dto.condition) {
      if (!config || config.filterableAttributes.includes('condition')) {
        filters.push(`condition = "${escapeMeiliFilterValue(dto.condition)}"`);
      }
    }
    if (dto.listingType) {
      if (!config || config.filterableAttributes.includes('listingType')) {
        filters.push(`listingType = "${dto.listingType}"`);
      }
    }

    // Only show active listings
    if (!config || config.filterableAttributes.includes('status')) {
      filters.push(`status = "ACTIVE"`);
    }

    return filters;
  }

  /**
   * Build Meilisearch sort array from sortBy param.
   */
  private buildSort(sortBy?: string, entityType?: string): string[] {
    const direction = sortBy === 'price:desc' ? 'desc' : 'asc';
    switch (sortBy) {
      case 'price:asc':
      case 'price:desc':
        return this.getPriceSortField(entityType, direction);
      case 'createdAt:desc':
      case 'newest':
      default:
        return ['createdAt:desc'];
    }
  }

  /**
   * Get the correct price field for sorting based on entity type.
   */
  private getPriceSortField(entityType?: string, direction: 'asc' | 'desc' = 'asc'): string[] {
    switch (entityType) {
      case 'services':
        return [`priceFrom:${direction}`];
      case 'jobs':
        return [`salary:${direction}`];
      case 'operators':
        return [`dailyRate:${direction}`];
      default:
        return [`price:${direction}`];
    }
  }
}
