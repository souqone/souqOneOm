import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MEILI_CLIENT } from './meili.provider';
import { buildSynonymsMap } from './synonyms';
import { SearchQueryDto, SEARCH_VIEW_SECTIONS } from './dto/search-query.dto';
import {
  ACTIVE_FILTER,
  INDEXES,
  INDEX_TO_DELEGATE,
  IndexName,
  SEARCHABLE_INDEXES,
  SearchableIndex,
  buildVisibleWhere,
} from './search-visibility';

// Re-exported: many modules and specs import these from the search service.
export { INDEXES, INDEX_TO_DELEGATE, getOwnerRelationForDelegate } from './search-visibility';
export type { IndexName } from './search-visibility';

// Meilisearch is ESM-only — client injected via provider, typed as any
type MeiliClient = any;

/** Minimal Prisma delegate shape used by the generic fallback paths. */
type SearchDelegate = {
  findMany(args: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  count(args: { where: Record<string, unknown> }): Promise<number>;
};

/** One index result of a Meilisearch multi-search. */
interface MeiliIndexResult {
  indexUid: string;
  hits: Record<string, unknown>[];
  estimatedTotalHits?: number;
  processingTimeMs?: number;
}

/** "All" as sections: default and max items per section. */
export const SECTION_LIMIT_DEFAULT = 6;
export const SECTION_LIMIT_MAX = 20;
const LEGACY_LIMIT_DEFAULT = 20;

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
/** Price column per index, first match wins (filter, sort and fallback all read FILTER_SUPPORT). */
const PRICE_FIELD_PRIORITY = ['price', 'priceFrom', 'salary', 'dailyRate'] as const;

export interface FilterSupport {
  priceField: string | null;
  condition: boolean;
  listingType: boolean;
  make: boolean;
  category: string | null;
}

/** ONE filter capability table, derived from INDEX_CONFIGS. */
export const FILTER_SUPPORT: Record<IndexName, FilterSupport> = Object.fromEntries(
  (Object.entries(INDEX_CONFIGS) as [IndexName, IndexConfig][]).map(([indexName, config]) => {
    const has = (attr: string) => config.filterableAttributes.includes(attr);
    const categoryAttr = CATEGORY_ATTRIBUTE[indexName];
    return [
      indexName,
      {
        priceField: PRICE_FIELD_PRIORITY.find(has) ?? null,
        condition: has('condition'),
        listingType: has('listingType'),
        make: has('make'),
        category: categoryAttr && has(categoryAttr) ? categoryAttr : null,
      },
    ];
  }),
) as Record<IndexName, FilterSupport>;

/** True when the index supports every filter set in the request (used to build "all"). */
export function supportsRequestedFilters(indexName: IndexName, dto: SearchQueryDto): boolean {
  const s = FILTER_SUPPORT[indexName];
  if ((dto.minPrice !== undefined || dto.maxPrice !== undefined) && !s.priceField) return false;
  if (dto.condition && !s.condition) return false;
  if (dto.listingType && !s.listingType) return false;
  if (dto.make && !s.make) return false;
  if (dto.category && !s.category) return false;
  return true;
}

/** Fields a fallback (PostgreSQL) hit may return: the Meilisearch document fields. */
const SEARCH_DOC_FIELDS: Record<SearchableIndex, readonly string[]> = {
  listings: ['id', 'title', 'slug', 'description', 'make', 'model', 'year', 'price', 'currency', 'mileage', 'fuelType',
    'transmission', 'condition', 'listingType', 'governorateId', 'wilayaId', 'isPremium', 'status', 'viewCount', 'createdAt'],
  parts: ['id', 'title', 'slug', 'description', 'partCategory', 'condition', 'partNumber', 'compatibleMakes', 'price',
    'currency', 'isOriginal', 'hasWarranty', 'warrantyDuration', 'quantity', 'compatibleVehicleTypes', 'governorateId',
    'wilayaId', 'status', 'createdAt'],
  services: ['id', 'title', 'slug', 'description', 'serviceType', 'providerName', 'providerType', 'priceFrom', 'currency',
    'governorateId', 'wilayaId', 'isHomeService', 'status', 'createdAt'],
  buses: ['id', 'title', 'slug', 'description', 'busListingType', 'busType', 'make', 'model', 'year', 'condition',
    'capacity', 'price', 'currency', 'isPremium', 'governorateId', 'wilayaId', 'status', 'viewCount', 'createdAt'],
  equipment: ['id', 'title', 'slug', 'description', 'equipmentType', 'listingType', 'make', 'model', 'condition', 'price',
    'dailyPrice', 'currency', 'isPremium', 'governorateId', 'wilayaId', 'status', 'viewCount', 'createdAt'],
  operators: ['id', 'title', 'slug', 'description', 'operatorType', 'dailyRate', 'hourlyRate', 'currency', 'governorateId',
    'wilayaId', 'status', 'viewCount', 'profileImageUrl', 'createdAt'],
};

/** Text columns matched by the PostgreSQL fallback (same as before D-452). */
const FALLBACK_TEXT_FIELDS: Record<SearchableIndex, readonly string[]> = {
  listings: ['title', 'description', 'make', 'model'],
  parts: ['title', 'description'],
  services: ['title', 'description'],
  buses: ['title', 'description', 'make', 'model'],
  equipment: ['title', 'description', 'make', 'model'],
  operators: ['title', 'description'],
};

/** Indexes whose rows have an `images` relation. */
const INDEXES_WITH_IMAGES: readonly SearchableIndex[] = ['listings', 'parts', 'services', 'buses', 'equipment'];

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
    const { q = '', entityType, page = 1, sortBy } = dto;
    const asSections = !entityType && dto.view === SEARCH_VIEW_SECTIONS;

    // A single index is searched as requested; "all" keeps only the indexes that support every filter set.
    const targetIndexes: SearchableIndex[] = entityType
      ? [entityType]
      : SEARCHABLE_INDEXES.filter((indexName) => supportsRequestedFilters(indexName, dto));

    if (asSections) {
      const sectionLimit = Math.min(dto.limit ?? SECTION_LIMIT_DEFAULT, SECTION_LIMIT_MAX);
      return this.searchSections(targetIndexes, q, dto, sectionLimit);
    }

    const limit = dto.limit ?? LEGACY_LIMIT_DEFAULT;
    if (!this.meili || targetIndexes.length === 0) {
      return {
        items: [],
        meta: { total: 0, page, limit, totalPages: 0, processingTimeMs: 0 },
      };
    }
    const offset = (page - 1) * limit;

    if (targetIndexes.length === 1) {
      // Single-index search
      const indexName = targetIndexes[0];
      const filters = this.buildFilters(dto, indexName);
      const sort = this.buildSort(sortBy, indexName);
      const searchParams: Record<string, any> = {
        limit,
        offset,
        filter: filters.join(' AND '),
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

  /** Meilisearch multi-search query for one index (shared by legacy "all" and sections). */
  private buildIndexQuery(indexUid: SearchableIndex, q: string, dto: SearchQueryDto, limit: number, offset: number) {
    const filters = this.buildFilters(dto, indexUid);
    const sort = this.buildSort(dto.sortBy, indexUid);
    return {
      indexUid,
      q,
      limit,
      offset,
      filter: filters.join(' AND '),
      sort: sort.length > 0 ? sort : undefined,
      attributesToHighlight: ['title', 'description'],
      highlightPreTag: '<mark>',
      highlightPostTag: '</mark>',
    };
  }

  /**
   * "All" as sections: one section per searchable index that survived the filter table,
   * each with its own limit and its own total. Per-vertical paging uses entityType + page.
   */
  private async searchSections(indexNames: SearchableIndex[], q: string, dto: SearchQueryDto, limit: number) {
    if (!this.meili || indexNames.length === 0) {
      return { sections: [], meta: { processingTimeMs: 0 } };
    }
    try {
      const queries = indexNames.map((indexUid) => this.buildIndexQuery(indexUid, q, dto, limit, 0));
      const multiResult = await this.meili.multiSearch({ queries });
      let maxProcessingTime = 0;
      const sections = (multiResult.results as MeiliIndexResult[]).map((result) => {
        maxProcessingTime = Math.max(maxProcessingTime, result.processingTimeMs ?? 0);
        return {
          entityType: result.indexUid as SearchableIndex,
          items: result.hits.map((hit) => ({ ...hit, _entityType: result.indexUid })),
          total: result.estimatedTotalHits ?? 0,
        };
      });
      return { sections, meta: { processingTimeMs: maxProcessingTime } };
    } catch (err) {
      this.logger.warn(`Meilisearch failed for sections, falling back to PostgreSQL: ${(err as Error).message}`);
      const sections = [];
      for (const indexName of indexNames) {
        const fb = await this.fallbackSearch(indexName, q, dto, 1, limit);
        sections.push({ entityType: indexName, items: fb.items, total: fb.meta.total });
      }
      return { sections, meta: { processingTimeMs: 0 } };
    }
  }

  private async searchSingleIndex(
    indexName: SearchableIndex,
    q: string,
    dto: SearchQueryDto,
    params: Record<string, any>,
    page: number,
    limit: number,
  ) {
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
    indexNames: SearchableIndex[],
    q: string,
    dto: SearchQueryDto,
    page: number,
    limit: number,
  ) {
    try {
      // Use Meilisearch multi-search API with per-index filters and sorting
      const queries = indexNames.map((indexUid) => this.buildIndexQuery(indexUid, q, dto, limit, (page - 1) * limit));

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

      // Legacy flat "all": hits concatenated per index, then cut (known gap, replaced by view=sections).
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
      let allItems: Record<string, unknown>[] = [];
      let total = 0;
      for (const indexName of indexNames) {
        const fb = await this.fallbackSearch(indexName, q, dto, page, limit);
        allItems = allItems.concat(fb.items);
        total += fb.meta.total;
      }
      return {
        items: allItems
          .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
          .slice(0, limit),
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

  private delegateFor(indexName: IndexName): SearchDelegate {
    return (this.prisma as unknown as Record<string, SearchDelegate>)[INDEX_TO_DELEGATE[indexName]];
  }

  /** PostgreSQL `where` = the shared visibility rule + text + the filters this index supports. */
  private buildFallbackWhere(indexName: SearchableIndex, q: string, dto: SearchQueryDto): Record<string, unknown> {
    const s = FILTER_SUPPORT[indexName];
    const words = q.trim().split(/\s+/).filter(Boolean);
    const where: Record<string, unknown> = {
      ...buildVisibleWhere(indexName),
      AND: words.map((w) => ({
        OR: FALLBACK_TEXT_FIELDS[indexName].map((field) => ({ [field]: { contains: w, mode: 'insensitive' } })),
      })),
    };
    if (dto.governorateId !== undefined) where.governorateId = dto.governorateId;
    if (dto.wilayaId !== undefined) where.wilayaId = dto.wilayaId;
    if (s.priceField && (dto.minPrice !== undefined || dto.maxPrice !== undefined)) {
      where[s.priceField] = {
        ...(dto.minPrice !== undefined ? { gte: dto.minPrice } : {}),
        ...(dto.maxPrice !== undefined ? { lte: dto.maxPrice } : {}),
      };
    }
    if (dto.condition && s.condition) where.condition = dto.condition;
    if (dto.listingType && s.listingType) where.listingType = dto.listingType;
    if (dto.make && s.make) where.make = { contains: dto.make, mode: 'insensitive' };
    if (dto.category && s.category) where[s.category] = dto.category;
    return where;
  }

  /** Only the whitelisted Meilisearch document fields: never the raw row. */
  private pickSearchFields(indexName: SearchableIndex, row: Record<string, unknown>): Record<string, unknown> {
    const picked: Record<string, unknown> = {};
    for (const field of SEARCH_DOC_FIELDS[indexName]) picked[field] = row[field];
    if (INDEXES_WITH_IMAGES.includes(indexName)) {
      const images = row.images as { url?: string }[] | undefined;
      picked.imageUrl = images?.[0]?.url ?? null;
    }
    return this.serializeDocument(picked);
  }

  private async fallbackSearch(indexName: SearchableIndex, q: string, dto: SearchQueryDto, page: number, limit: number) {
    const offset = (page - 1) * limit;
    let items: Record<string, unknown>[] = [];
    let total = 0;
    const model = this.delegateFor(indexName);
    const where = this.buildFallbackWhere(indexName, q, dto);

    try {
      const [data, count] = await Promise.all([
        model.findMany({
          where,
          take: limit,
          skip: offset,
          orderBy: { createdAt: 'desc' },
          ...(INDEXES_WITH_IMAGES.includes(indexName)
            ? { include: { images: { take: 1, orderBy: { order: 'asc' } } } }
            : {}),
        }),
        model.count({ where }),
      ]);
      items = data.map((row) => ({ ...this.pickSearchFields(indexName, row), _entityType: indexName }));
      total = count;
    } catch (err) {
      this.logger.error(`Fallback search failed for ${indexName}: ${(err as Error).message}`);
    }

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        processingTimeMs: 0,
      },
    };
  }

  // ══════════════════════════════════════════
  // Autocomplete — lightweight suggestions
  // ══════════════════════════════════════════

  async autocomplete(q: string, limit: number = 8) {
    if (!q || !q.trim()) return [];

    if (this.meili) {
      try {
        const queries = SEARCHABLE_INDEXES.map((indexUid) => ({
          indexUid,
          q,
          limit: Math.ceil(limit / SEARCHABLE_INDEXES.length) + 1,
          filter: ACTIVE_FILTER,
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

        const unique = this.dedupeSuggestions(suggestions);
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

  private dedupeSuggestions<T extends { title: string }>(suggestions: T[]): T[] {
    const seen = new Set<string>();
    return suggestions.filter((s) => {
      const key = s.title.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private async fallbackAutocomplete(q: string, limit: number) {
    const words = q.trim().split(/\s+/).filter(Boolean);
    const titleConditions = words.map((w) => ({ title: { contains: w, mode: 'insensitive' as const } }));

    const perIndex = await Promise.all(
      SEARCHABLE_INDEXES.map(async (indexName) => {
        const rows = await this.delegateFor(indexName).findMany({
          where: { ...buildVisibleWhere(indexName), AND: titleConditions },
          select: { id: true, title: true },
          take: limit,
        });
        return rows.map((r) => ({
          id: String(r.id),
          title: String(r.title),
          highlighted: String(r.title),
          entityType: indexName,
        }));
      }),
    );

    return this.dedupeSuggestions(perIndex.flat()).slice(0, limit);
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
   * Build Meilisearch filter expressions for one index from FILTER_SUPPORT.
   * Unsupported filters are skipped here; "all" already dropped such indexes.
   */
  private buildFilters(dto: SearchQueryDto, indexName: IndexName): string[] {
    const s = FILTER_SUPPORT[indexName];
    const filters: string[] = [];

    if (s.priceField && dto.minPrice !== undefined) filters.push(`${s.priceField} >= ${dto.minPrice}`);
    if (s.priceField && dto.maxPrice !== undefined) filters.push(`${s.priceField} <= ${dto.maxPrice}`);
    if (dto.category && s.category) filters.push(`${s.category} = "${escapeMeiliFilterValue(dto.category)}"`);
    if (dto.governorateId !== undefined) filters.push(`governorateId = ${dto.governorateId}`);
    if (dto.wilayaId !== undefined) filters.push(`wilayaId = ${dto.wilayaId}`);
    if (dto.make && s.make) filters.push(`make = "${escapeMeiliFilterValue(dto.make)}"`);
    if (dto.condition && s.condition) filters.push(`condition = "${escapeMeiliFilterValue(dto.condition)}"`);
    if (dto.listingType && s.listingType) filters.push(`listingType = "${escapeMeiliFilterValue(dto.listingType)}"`);

    // Only show active listings (second line of defence after the worker).
    filters.push(ACTIVE_FILTER);
    return filters;
  }

  /**
   * Build Meilisearch sort array from sortBy param.
   */
  private buildSort(sortBy?: string, entityType?: IndexName): string[] {
    const direction = sortBy === 'price:desc' ? 'desc' : 'asc';
    switch (sortBy) {
      case 'price:asc':
      case 'price:desc': {
        const priceField = entityType ? FILTER_SUPPORT[entityType].priceField : 'price';
        return priceField ? [`${priceField}:${direction}`] : [];
      }
      case 'createdAt:desc':
      case 'newest':
      default:
        return ['createdAt:desc'];
    }
  }
}
