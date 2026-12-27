import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { OperatorLiveService } from '../operators/operator-live.service';
import { MEILI_CLIENT } from './meili.provider';
import { CatalogName, buildSynonymsMap, longNameRewriter, wordsOfNames } from './synonyms';
import { SearchQueryDto, SEARCH_VIEW_SECTIONS } from './dto/search-query.dto';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { busMakerNamed, namesOfBusMaker } from '../buses/bus-makers';
import { PartMakesNormalizer } from '../parts/part-makes.normalizer';
import { assertSectionDealType, DealTypeSection } from '../common/options';
import {
  SEARCH_DOCUMENT_INCLUDE,
  SearchDocument,
  buildSearchDocument,
  serializeSearchDocument,
  stripServerOnlyFields,
} from './search-documents';
import {
  ACTIVE_FILTER,
  INDEXES,
  INDEX_TO_DELEGATE,
  IndexName,
  SEARCHABLE_INDEXES,
  SearchableIndex,
  buildVisibleWhere,
  getOwnerFieldForIndex,
} from './search-visibility';
import { findVisibleIds } from './search-source';
import {
  columnsTextWhere,
  operatorsTextWhere,
  partsTextWhere,
  searchWords,
  sectionTextWhere,
  withExactNumbers,
} from './search-text';
import { Condition, dealPriceGroups, isSortedByDealPrice, meiliPriceFilter, searchedPrice } from './search-price';
import { readGroupsInTurn } from '../common/utils/list-price.util';

// Re-exported: many modules and specs import these from the search service.
export { INDEXES } from './search-visibility';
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
  indexUid: SearchableIndex;
  hits: Record<string, unknown>[];
  estimatedTotalHits?: number;
  processingTimeMs?: number;
}

/** One page of one index, as the client gets it. */
interface IndexPage {
  entityType: SearchableIndex;
  items: SearchDocument[];
  total: number;
  processingTimeMs: number;
}

const slowest = (pages: IndexPage[]) => Math.max(0, ...pages.map(({ processingTimeMs }) => processingTimeMs));

/** "All" as sections: default and max items per section. */
export const SECTION_LIMIT_DEFAULT = 6;
export const SECTION_LIMIT_MAX = 20;
const LEGACY_LIMIT_DEFAULT = 20;

/** Longest wait for one index write during a full reindex. */
const REINDEX_TASK_TIMEOUT_MS = 60_000;

const CONFIGURE_RETRY_MS = 30_000;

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

/**
 * Searchable attributes are top-level fields only: when the settings change, Meilisearch rereads
 * those in the documents it already has, but not a nested one such as `user.displayName`.
 */
export const INDEX_CONFIGS: Record<IndexName, IndexConfig> = {
  listings: {
    searchableAttributes: ['title', 'description', 'make', 'model'],
    filterableAttributes: ['price', 'dailyPrice', 'monthlyPrice', 'make', 'model', 'year', 'fuelType', 'transmission', 'condition', 'governorateId', 'wilayaId', 'dealType', 'status', 'isPremium', 'ownerId'],
    sortableAttributes: ['price', 'createdAt', 'year', 'mileage', 'viewCount'],
  },
  parts: {
    searchableAttributes: ['title', 'partNumber', 'compatibleMakes', 'compatibleModels', 'description'],
    filterableAttributes: ['price', 'partCategory', 'dealType', 'condition', 'compatibleMakes', 'governorateId', 'wilayaId', 'status', 'isOriginal', 'hasWarranty', 'compatibleVehicleTypes', 'ownerId'],
    sortableAttributes: ['price', 'createdAt'],
  },
  services: {
    searchableAttributes: ['title', 'description', 'providerName'],
    filterableAttributes: ['serviceType', 'providerType', 'governorateId', 'wilayaId', 'status', 'isHomeService', 'priceFrom', 'ownerId'],
    sortableAttributes: ['priceFrom', 'createdAt'],
  },
  jobs: {
    searchableAttributes: ['title', 'description'],
    filterableAttributes: ['jobType', 'employmentType', 'governorateId', 'wilayaId', 'status', 'salary'],
    sortableAttributes: ['salary', 'createdAt', 'viewCount', 'experienceYears'],
  },
  buses: {
    searchableAttributes: ['title', 'description', 'make', 'model'],
    filterableAttributes: ['price', 'dailyPrice', 'monthlyPrice', 'dealType', 'busType', 'make', 'governorateId', 'wilayaId', 'status', 'capacity', 'isPremium', 'ownerId'],
    sortableAttributes: ['price', 'createdAt', 'viewCount', 'capacity'],
  },
  equipment: {
    searchableAttributes: ['title', 'description', 'make', 'model'],
    filterableAttributes: ['price', 'dailyPrice', 'monthlyPrice', 'budgetMin', 'budgetMax', 'equipmentType', 'dealType', 'make', 'condition', 'governorateId', 'wilayaId', 'status', 'isPremium', 'ownerId'],
    sortableAttributes: ['price', 'dailyPrice', 'createdAt', 'viewCount'],
  },
  operators: {
    searchableAttributes: ['title', 'searchTerms', 'description'],
    filterableAttributes: ['operatorType', 'governorateId', 'wilayaId', 'status', 'dailyRate', 'hourlyRate', 'isAvailableForWork', 'ownerId'],
    sortableAttributes: ['dailyRate', 'hourlyRate', 'createdAt', 'viewCount', 'isAvailableForWork'],
  },
};

const RANKING_RULES = ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'];

/**
 * Known names are never taken for misspelled ones. Meilisearch 1.12 measures a word in bytes, two for
 * an Arabic letter, so it would forgive two letters in «كيا» and answer with «سيارة».
 */
const typoToleranceExcept = (knownWords: string[]) => ({
  enabled: true,
  minWordSizeForTypos: { oneTypo: 3, twoTypos: 6 },
  disableOnWords: knownWords,
});

/** Price column per index, first match wins. A section of DEAL_PRICES reads the price of each deal type instead. */
const PRICE_FIELD_PRIORITY = ['price', 'priceFrom', 'salary', 'dailyRate'] as const;

type MakeFilterMode = 'make' | 'compatibleMakes' | null;

interface FilterSupport {
  priceField: string | null;
  condition: boolean;
  dealType: boolean;
  make: MakeFilterMode;
  category: string | null;
  availableNow: boolean;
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
        dealType: has('dealType'),
        make: has('make') ? 'make' : has('compatibleMakes') ? 'compatibleMakes' : null,
        category: categoryAttr && has(categoryAttr) ? categoryAttr : null,
        availableNow: has('isAvailableForWork'),
      },
    ];
  }),
) as Record<IndexName, FilterSupport>;

/** True when the index supports every filter set in the request (used to build "all"). */
export function supportsRequestedFilters(indexName: IndexName, dto: SearchQueryDto): boolean {
  const s = FILTER_SUPPORT[indexName];
  if ((dto.minPrice !== undefined || dto.maxPrice !== undefined) && !s.priceField) return false;
  if (dto.condition && !s.condition) return false;
  if (dto.dealType && !s.dealType) return false;
  if (dto.make && !s.make) return false;
  if (dto.category && !s.category) return false;
  if (dto.availableNow && !s.availableNow) return false;
  return true;
}

/**
 * Most listings one text can narrow a section list to (Meilisearch's own default ceiling). When more
 * than this many active ads of one section hold the text, the list and its total stop here: the
 * SEARCH_TEXT_CUT log line says it happened, and pagination.maxTotalHits is the setting to raise.
 */
export const MATCHING_IDS_LIMIT = 1000;

/** Who is searching: block filter + isOwn (anonymous: none). */
interface ViewerContext {
  viewerId?: string;
  blockedOwnerIds: string[];
}

/** The make of a search, as the indexes that name it in their own way know it. */
interface ResolvedMakes {
  /** The parts' word for it, or null when they have none. */
  part?: string | null;
  /** Both names of a bus maker of the catalog. */
  bus?: string[];
}

/** What was asked for and by whom, whichever engine answers it. */
interface AskedSearch {
  q: string;
  dto: SearchQueryDto;
  page: number;
  limit: number;
  viewer: ViewerContext;
  makes: ResolvedMakes;
}

const busNamesIn = (indexName: IndexName, { bus }: ResolvedMakes) => (indexName === INDEXES.BUSES ? bus : undefined);

const ANONYMOUS: ViewerContext = { blockedOwnerIds: [] };

/** Meilisearch filter excluding blocked owners; null when the list is empty (no invalid filter). */
export function buildBlockedOwnersFilter(blockedOwnerIds: readonly string[]): string | null {
  if (blockedOwnerIds.length === 0) return null;
  return `ownerId NOT IN [${blockedOwnerIds.map((id) => `"${escapeMeiliFilterValue(id)}"`).join(', ')}]`;
}

@Injectable()
export class SearchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchService.name);
  private configureRetry?: NodeJS.Timeout;
  /** What Meilisearch is asked for a typed text; follows the catalog, as the synonyms do. */
  private toIndexQuery = longNameRewriter([]);

  constructor(
    @Inject(MEILI_CLIENT) private readonly meili: MeiliClient,
    private readonly prisma: PrismaService,
    private readonly partMakesNormalizer: PartMakesNormalizer,
    private readonly operatorLive: OperatorLiveService,
    @Optional() private readonly userBlocks?: UserBlocksService,
  ) {}

  /** Blocked owners of a logged-in viewer (one query per request); anonymous gets none. */
  private async resolveViewer(viewerId?: string): Promise<ViewerContext> {
    if (!viewerId) return ANONYMOUS;
    const blockedOwnerIds = (await this.userBlocks?.getBlockedIdsByBlocker(viewerId)) ?? [];
    return { viewerId, blockedOwnerIds };
  }

  /**
   * One index result as the client gets it. The index follows a hide, a delete or a sale by a
   * second or two (longer after an outage), so a hit is returned only while its listing is visible.
   */
  private async toVisibleHits(
    result: MeiliIndexResult,
    indexName: SearchableIndex,
    viewer: ViewerContext,
  ): Promise<{ items: SearchDocument[]; total: number }> {
    const found = result.estimatedTotalHits ?? 0;
    if (result.hits.length === 0) return { items: [], total: found };
    const visibleIds = await findVisibleIds(this.prisma, indexName, result.hits.map((hit) => String(hit.id)));
    const visibleHits = result.hits.filter((hit) => visibleIds.has(String(hit.id)));
    return {
      items: await this.toResponseHits(visibleHits, indexName, viewer),
      total: found - (result.hits.length - visibleHits.length),
    };
  }

  /**
   * Operator hits also carry presence and rating, read per request and never indexed.
   * Runs before toResponseHit, which strips the ownerId it needs.
   */
  private async toResponseHits(
    hits: SearchDocument[],
    indexName: string,
    viewer: ViewerContext,
  ): Promise<SearchDocument[]> {
    if (indexName !== INDEXES.OPERATORS) return hits.map((hit) => this.toResponseHit(hit, indexName, viewer));
    const live = await this.operatorLive.read(hits.map((hit) => String(hit.ownerId)));
    return hits.map((hit) => this.toResponseHit({ ...hit, ...live.get(String(hit.ownerId)) }, indexName, viewer));
  }

  /** Response hit: server-only fields stripped, isOwn for the viewer, entity type tag. */
  private toResponseHit(hit: SearchDocument, indexName: string, viewer: ViewerContext): SearchDocument {
    return { ...stripServerOnlyFields(hit, viewer.viewerId), _entityType: indexName };
  }

  // ══════════════════════════════════════════
  // Module initialization — configure all indexes
  // ══════════════════════════════════════════
  async onModuleInit() {
    if (!this.meili) this.logger.warn('Meilisearch client is null — search features disabled');
    await this.configureUntilApplied();
  }

  onModuleDestroy() {
    clearTimeout(this.configureRetry);
  }

  /**
   * A deploy brings its index settings with it, and Meilisearch may be down at that moment:
   * without another try the new code would search with the old settings until the next deploy.
   * Every night they are sent again, for the names that changed in the catalog tables since.
   */
  @Cron('30 3 * * *', { name: 'search-settings', timeZone: 'Africa/Cairo' })
  async configureUntilApplied(): Promise<void> {
    clearTimeout(this.configureRetry);
    if (!this.meili) return;
    try {
      await this.configureIndexes();
      this.logger.log('Search index settings sent');
    } catch (err) {
      this.logger.warn(`Search index settings not sent, trying again: ${(err as Error).message}`);
      this.configureRetry = setTimeout(() => void this.configureUntilApplied(), CONFIGURE_RETRY_MS).unref();
    }
  }

  /** Creates the missing indexes and sends every index its settings. */
  async configureIndexes(): Promise<void> {
    const catalog = await this.catalogNames();
    const synonyms = buildSynonymsMap(catalog);
    this.toIndexQuery = longNameRewriter(catalog);
    const shared = {
      rankingRules: RANKING_RULES,
      typoTolerance: typoToleranceExcept(wordsOfNames(synonyms)),
      synonyms,
    };
    for (const [indexName, attributes] of Object.entries(INDEX_CONFIGS)) {
      await this.meili.createIndex(indexName, { primaryKey: 'id' });
      await this.meili.index(indexName).updateSettings({ ...attributes, ...shared });
    }
  }

  /** The makes and models that have an Arabic name, and the makers of buses. */
  private async catalogNames(): Promise<CatalogName[]> {
    const named = { where: { nameAr: { not: null } }, select: { name: true, nameAr: true } };
    const tables = await Promise.all([
      this.prisma.brand.findMany(named),
      this.prisma.carModel.findMany(named),
      this.prisma.busManufacturer.findMany({ select: named.select }),
    ]);
    return tables.flat();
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
      await index.addDocuments([serializeSearchDocument(document)]);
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
    await this.meili.index(indexName).addDocuments([serializeSearchDocument(document)]);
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

  async search(dto: SearchQueryDto, viewerId?: string) {
    const { q = '', entityType, page = 1 } = dto;
    if (dto.dealType && entityType) {
      const INDEX_TO_DEAL_SECTION: Partial<Record<SearchableIndex, DealTypeSection>> = {
        listings: 'cars',
        buses: 'buses',
        equipment: 'equipment',
        parts: 'parts',
      };
      const dealSection = INDEX_TO_DEAL_SECTION[entityType];
      if (dealSection) {
        assertSectionDealType(dealSection, dto.dealType);
      }
    }
    const viewer = await this.resolveViewer(viewerId);
    const asSections = !entityType && dto.view === SEARCH_VIEW_SECTIONS;

    // A single index is searched as requested; "all" keeps only the indexes that support every filter set.
    let targetIndexes: SearchableIndex[] = entityType
      ? [entityType]
      : SEARCHABLE_INDEXES.filter((indexName) => supportsRequestedFilters(indexName, dto));

    const makes = dto.make ? await this.resolveMakes(dto.make, targetIndexes) : {};
    if (makes.part === null) targetIndexes = targetIndexes.filter((idx) => idx !== INDEXES.PARTS);

    if (asSections) {
      const sectionLimit = Math.min(dto.limit ?? SECTION_LIMIT_DEFAULT, SECTION_LIMIT_MAX);
      return this.searchSections(targetIndexes, { q, dto, page: 1, limit: sectionLimit, viewer, makes });
    }

    const limit = dto.limit ?? LEGACY_LIMIT_DEFAULT;
    if (!this.meili || targetIndexes.length === 0) {
      return {
        items: [],
        meta: { total: 0, page, limit, totalPages: 0, processingTimeMs: 0 },
      };
    }
    const offset = (page - 1) * limit;
    const asked: AskedSearch = { q, dto, page, limit, viewer, makes };

    if (targetIndexes.length === 1) {
      // Single-index search
      const indexName = targetIndexes[0];
      if (isSortedByDealPrice(indexName, dto)) return this.searchByPrice(indexName, asked);
      const filters = this.buildFilters(dto, indexName, viewer, makes);
      const sort = this.buildIndexSort(dto, indexName);
      const searchParams: Record<string, any> = {
        limit,
        offset,
        filter: filters.join(' AND '),
        sort: sort.length > 0 ? sort : undefined,
        attributesToHighlight: ['title', 'description'],
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>',
      };
      return this.searchSingleIndex(indexName, searchParams, asked);
    }

    // Multi-index search
    return this.searchMultiIndex(targetIndexes, asked);
  }

  /** What a make is called in the indexes that do not keep it as it is typed. */
  private async resolveMakes(make: string, indexNames: readonly SearchableIndex[]): Promise<ResolvedMakes> {
    const [part, catalog] = await Promise.all([
      indexNames.includes(INDEXES.PARTS) ? this.partMakesNormalizer.resolveFilterMake(make) : undefined,
      indexNames.includes(INDEXES.BUSES)
        ? this.prisma.busManufacturer.findMany({ select: { id: true, name: true, nameAr: true } })
        : [],
    ]);
    const busMaker = busMakerNamed(catalog, make);
    return { part, bus: busMaker && namesOfBusMaker(busMaker) };
  }

  /** Meilisearch multi-search query for one index (shared by legacy "all" and sections). */
  private buildIndexQuery(indexUid: SearchableIndex, { q, dto, page, limit, viewer, makes }: AskedSearch) {
    const filters = this.buildFilters(dto, indexUid, viewer, makes);
    const sort = this.buildIndexSort(dto, indexUid);
    return {
      indexUid,
      q: this.toIndexQuery(q),
      limit,
      offset: (page - 1) * limit,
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
  private async searchSections(indexNames: SearchableIndex[], asked: AskedSearch) {
    if (!this.meili || indexNames.length === 0) {
      return { sections: [], meta: { processingTimeMs: 0 } };
    }
    try {
      const pages = await this.readIndexes(indexNames, asked);
      return {
        sections: pages.map(({ entityType, items, total }) => ({ entityType, items, total })),
        meta: { processingTimeMs: slowest(pages) },
      };
    } catch (err) {
      this.logger.warn(`Meilisearch failed for sections, falling back to PostgreSQL: ${(err as Error).message}`);
      const sections = [];
      for (const indexName of indexNames) {
        const fb = await this.fallbackSearch(indexName, asked);
        sections.push({ entityType: indexName, items: fb.items, total: fb.meta.total });
      }
      return { sections, meta: { processingTimeMs: 0 } };
    }
  }

  /** One page of each index, in their order: a single request to Meilisearch, apart from the ads sorted by deal price. */
  private async readIndexes(indexNames: SearchableIndex[], asked: AskedSearch): Promise<IndexPage[]> {
    const byPrice = indexNames.filter((indexName) => isSortedByDealPrice(indexName, asked.dto));
    const readInMeili = async (): Promise<IndexPage[]> => {
      const queries = indexNames
        .filter((indexName) => !byPrice.includes(indexName))
        .map((indexName) => this.buildIndexQuery(indexName, asked));
      if (queries.length === 0) return [];
      const { results }: { results: MeiliIndexResult[] } = await this.meili.multiSearch({ queries });
      return Promise.all(
        results.map(async (result) => ({
          entityType: result.indexUid,
          processingTimeMs: result.processingTimeMs ?? 0,
          ...(await this.toVisibleHits(result, result.indexUid, asked.viewer)),
        })),
      );
    };
    const readByPrice = async (entityType: SearchableIndex): Promise<IndexPage> => {
      const { items, meta } = await this.searchByPrice(entityType, asked);
      return { entityType, items, total: meta.total, processingTimeMs: meta.processingTimeMs };
    };
    const read = (await Promise.all([readInMeili(), ...byPrice.map(readByPrice)])).flat();
    const pages = new Map(read.map((page) => [page.entityType, page]));
    return indexNames.flatMap((indexName) => pages.get(indexName) ?? []);
  }

  private async searchSingleIndex(indexName: SearchableIndex, params: Record<string, any>, asked: AskedSearch) {
    const { q, page, limit, viewer } = asked;
    try {
      const index = this.meili.index(indexName);
      const result = await index.search(this.toIndexQuery(q), params);
      const { items, total } = await this.toVisibleHits(result, indexName, viewer);

      return {
        items,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
          processingTimeMs: result.processingTimeMs,
        },
      };
    } catch (err) {
      this.logger.warn(`Meilisearch failed for single index, falling back to PostgreSQL: ${(err as Error).message}`);
      return this.fallbackSearch(indexName, asked);
    }
  }

  private async searchMultiIndex(indexNames: SearchableIndex[], asked: AskedSearch) {
    const { page, limit } = asked;
    try {
      const pages = await this.readIndexes(indexNames, asked);
      const totalEstimate = pages.reduce((sum, { total }) => sum + total, 0);

      return {
        // Legacy flat "all": hits concatenated per index, then cut (known gap, replaced by view=sections).
        items: pages.flatMap(({ items }) => items).slice(0, limit),
        meta: {
          total: totalEstimate,
          page,
          limit,
          totalPages: Math.ceil(totalEstimate / limit),
          processingTimeMs: slowest(pages),
        },
      };
    } catch (err) {
      this.logger.warn(`Meilisearch failed for multi index, falling back to PostgreSQL: ${(err as Error).message}`);
      let allItems: Record<string, unknown>[] = [];
      let total = 0;
      for (const indexName of indexNames) {
        const fb = await this.fallbackSearch(indexName, asked);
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

  /**
   * Ids of the visible listings whose text matches, for the `search` of a section list: the list
   * keeps its own filters, order and paging in PostgreSQL. Null when Meilisearch cannot answer.
   *
   * The list is not ordered by how well the text matches, so a part number one digit away would
   * sit above the right one: such numbers count only when nothing has the number as written.
   */
  async matchingIds(indexName: SearchableIndex, text: string): Promise<string[] | null> {
    if (!this.meili) return null;
    try {
      const exactNumbers = withExactNumbers(text);
      const exactIds = await this.idsMatching(indexName, exactNumbers);
      return exactIds.length > 0 || exactNumbers === text ? exactIds : await this.idsMatching(indexName, text);
    } catch (err) {
      this.logger.warn(`Meilisearch failed for ${indexName} list text, falling back to PostgreSQL: ${String(err)}`);
      return null;
    }
  }

  private async idsMatching(indexName: SearchableIndex, text: string): Promise<string[]> {
    const result: MeiliIndexResult = await this.meili.index(indexName).search(this.toIndexQuery(text), {
      limit: MATCHING_IDS_LIMIT,
      filter: ACTIVE_FILTER,
      attributesToRetrieve: ['id'],
      matchingStrategy: 'all',
    });
    if (result.hits.length === MATCHING_IDS_LIMIT) {
      this.logger.warn(`SEARCH_TEXT_CUT index=${indexName}: a text matches ${MATCHING_IDS_LIMIT} listings or more`);
    }
    return result.hits.map((hit) => String(hit.id));
  }

  private async fallbackTextWhere(indexName: SearchableIndex, q: string): Promise<object> {
    if (searchWords(q).length === 0) return {};
    if (indexName === INDEXES.PARTS) return partsTextWhere(q, this.partMakesNormalizer);
    if (indexName === INDEXES.OPERATORS) return operatorsTextWhere(q);
    return columnsTextWhere(indexName, q);
  }

  /** PostgreSQL `where` = the shared visibility rule + the text and price + the filters this index supports. */
  private buildPostgresWhere(
    indexName: SearchableIndex,
    textAndPrice: Condition[],
    { dto, viewer, makes }: AskedSearch,
  ): Condition {
    const s = FILTER_SUPPORT[indexName];
    const where: Condition = { ...buildVisibleWhere(indexName), AND: textAndPrice };
    if (dto.governorateId !== undefined) where.governorateId = dto.governorateId;
    if (dto.wilayaId !== undefined) where.wilayaId = dto.wilayaId;
    if (dto.condition && s.condition) where.condition = dto.condition;
    if (dto.dealType && s.dealType) where.dealType = dto.dealType;
    if (dto.make && s.make === 'make') {
      const names = busNamesIn(indexName, makes);
      where.make = names ? { in: names, mode: 'insensitive' } : { contains: dto.make, mode: 'insensitive' };
    } else if (dto.make && s.make === 'compatibleMakes' && makes.part) {
      where.compatibleMakes =
        makes.part === 'all' ? { hasSome: ['all'] } : { hasSome: [makes.part, 'all'] };
    }
    if (dto.category && s.category) where[s.category] = dto.category;
    if (dto.availableNow && s.availableNow) where.isAvailableForWork = true;
    if (viewer.blockedOwnerIds.length > 0) {
      where[getOwnerFieldForIndex(indexName)] = { notIn: viewer.blockedOwnerIds };
    }
    return where;
  }

  /** Meilisearch cannot answer: PostgreSQL matches the text too. */
  private async fallbackSearch(indexName: SearchableIndex, asked: AskedSearch) {
    const { q, page, limit } = asked;
    const textWhere = await this.fallbackTextWhere(indexName, q);
    try {
      return await this.searchPostgres(indexName, textWhere, asked);
    } catch (err) {
      this.logger.error(`Fallback search failed for ${indexName}: ${(err as Error).message}`);
      return { items: [], meta: { total: 0, page, limit, totalPages: 0, processingTimeMs: 0 } };
    }
  }

  /**
   * The cheapest or the dearest first, as in the list of the section: Meilisearch says which ads match
   * the text, and PostgreSQL filters them and reads the sales, then the rents by day, then by month.
   */
  private async searchByPrice(indexName: SearchableIndex, asked: AskedSearch) {
    const text = asked.q.trim();
    const textWhere = text
      ? await sectionTextWhere(this, indexName, text, () => this.fallbackTextWhere(indexName, text))
      : {};
    return this.searchPostgres(indexName, textWhere, asked);
  }

  private async searchPostgres(indexName: SearchableIndex, textWhere: object, asked: AskedSearch) {
    const { dto, page, limit, viewer } = asked;
    const model = this.delegateFor(indexName);
    const { dealType, where: priceWhere } = searchedPrice(indexName, FILTER_SUPPORT[indexName].priceField, dto);
    const where = this.buildPostgresWhere(indexName, [{ ...textWhere }, ...priceWhere], {
      ...asked,
      dto: { ...dto, dealType },
    });
    const newest =
      dto.entityType === INDEXES.OPERATORS
        ? [{ isAvailableForWork: 'desc' }, { createdAt: 'desc' }]
        : [{ createdAt: 'desc' }];
    const groups = dealPriceGroups(indexName, dto, { where, dealType }) ?? [{ where, orderBy: newest }];

    const [rows, total] = await readGroupsInTurn(groups, { skip: (page - 1) * limit, take: limit }, {
      count: (group) => model.count({ where: group.where }),
      read: (group, slice) =>
        model.findMany({
          where: group.where,
          ...slice,
          // The id keeps pages stable on ties.
          orderBy: [...group.orderBy, { id: 'desc' }],
          include: SEARCH_DOCUMENT_INCLUDE[indexName],
        }),
    });
    // Same builder as the index: only document fields, never the raw row.
    const documents = rows.map((row) => buildSearchDocument(indexName, row));
    return {
      items: await this.toResponseHits(documents, indexName, viewer),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit), processingTimeMs: 0 },
    };
  }

  // ══════════════════════════════════════════
  // Autocomplete — lightweight suggestions
  // ══════════════════════════════════════════

  async autocomplete(q: string, limit: number = 8, viewerId?: string) {
    if (!q || !q.trim()) return [];
    const viewer = await this.resolveViewer(viewerId);
    const blockedFilter = buildBlockedOwnersFilter(viewer.blockedOwnerIds);

    if (this.meili) {
      try {
        const queries = SEARCHABLE_INDEXES.map((indexUid) => ({
          indexUid,
          q: this.toIndexQuery(q),
          limit: Math.ceil(limit / SEARCHABLE_INDEXES.length) + 1,
          filter: blockedFilter ? `${ACTIVE_FILTER} AND ${blockedFilter}` : ACTIVE_FILTER,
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
      return await this.fallbackAutocomplete(q, limit, viewer);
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

  private async fallbackAutocomplete(q: string, limit: number, viewer: ViewerContext) {
    const words = q.trim().split(/\s+/).filter(Boolean);
    const titleConditions = words.map((w) => ({ title: { contains: w, mode: 'insensitive' as const } }));

    const perIndex = await Promise.all(
      SEARCHABLE_INDEXES.map(async (indexName) => {
        const rows = await this.delegateFor(indexName).findMany({
          where: {
            ...buildVisibleWhere(indexName),
            AND: titleConditions,
            ...(viewer.blockedOwnerIds.length > 0
              ? { [getOwnerFieldForIndex(indexName)]: { notIn: viewer.blockedOwnerIds } }
              : {}),
          },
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

    // Searchable verticals: one shared builder per index (same documents as the worker).
    for (const indexName of SEARCHABLE_INDEXES) {
      const rows = await this.delegateFor(indexName).findMany({
        where: buildVisibleWhere(indexName),
        include: SEARCH_DOCUMENT_INCLUDE[indexName],
      });
      const docs = rows.map((row) => buildSearchDocument(indexName, row));
      if (docs.length > 0) {
        await this.writeDocuments(indexName, docs);
      }
      counts[indexName] = docs.length;
    }

    // ── Jobs ──
    const jobs = await this.prisma.driverJob.findMany({
      where: buildVisibleWhere(INDEXES.JOBS),
    });
    const jobDocs = jobs.map(j => serializeSearchDocument({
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
      await this.writeDocuments(INDEXES.JOBS, jobDocs);
    }
    counts.jobs = jobDocs.length;

    this.logger.log(`🔄 Reindex complete: ${JSON.stringify(counts)}`);
    return { message: 'Reindex complete', counts };
  }

  /** Waits for the write, so the stale check after a reindex sees every document it added. */
  private async writeDocuments(indexName: IndexName, documents: SearchDocument[]): Promise<void> {
    const task = await this.meili.index(indexName).addDocuments(documents).waitTask({ timeout: REINDEX_TASK_TIMEOUT_MS });
    if (task.status !== 'succeeded') {
      throw new Error(`Reindex of "${indexName}" ended with status ${task.status}`);
    }
  }

  // ══════════════════════════════════════════
  // Private helpers
  // ══════════════════════════════════════════

  /**
   * Build Meilisearch filter expressions for one index from FILTER_SUPPORT.
   * Unsupported filters are skipped here; "all" already dropped such indexes.
   */
  private buildFilters(
    dto: SearchQueryDto,
    indexName: IndexName,
    viewer: ViewerContext = ANONYMOUS,
    makes: ResolvedMakes = {},
  ): string[] {
    const s = FILTER_SUPPORT[indexName];
    const filters: string[] = [];

    const price = searchedPrice(indexName, s.priceField, dto);
    filters.push(...price.where.map(meiliPriceFilter));
    if (dto.category && s.category) filters.push(`${s.category} = "${escapeMeiliFilterValue(dto.category)}"`);
    if (dto.governorateId !== undefined) filters.push(`governorateId = ${dto.governorateId}`);
    if (dto.wilayaId !== undefined) filters.push(`wilayaId = ${dto.wilayaId}`);
    if (dto.make && s.make === 'make') {
      const names = busNamesIn(indexName, makes) ?? [dto.make];
      const anyName = names.map((name) => `make = "${escapeMeiliFilterValue(name)}"`).join(' OR ');
      filters.push(names.length > 1 ? `(${anyName})` : anyName);
    } else if (dto.make && s.make === 'compatibleMakes' && makes.part) {
      if (makes.part === 'all') {
        filters.push('compatibleMakes = "all"');
      } else {
        filters.push(
          `(compatibleMakes = "${escapeMeiliFilterValue(makes.part)}" OR compatibleMakes = "all")`,
        );
      }
    }
    if (dto.condition && s.condition) filters.push(`condition = "${escapeMeiliFilterValue(dto.condition)}"`);
    if (price.dealType && s.dealType) filters.push(`dealType = "${escapeMeiliFilterValue(price.dealType)}"`);
    if (dto.availableNow && s.availableNow) filters.push('isAvailableForWork = true');

    const blockedFilter = buildBlockedOwnersFilter(viewer.blockedOwnerIds);
    if (blockedFilter) filters.push(blockedFilter);

    // Only show active listings (second line of defence after the worker).
    filters.push(ACTIVE_FILTER);
    return filters;
  }

  /** A search of the operators index lists the available ones first; a mixed "all" search does not. */
  private buildIndexSort(dto: SearchQueryDto, indexName: IndexName): string[] {
    const requested = this.buildSort(dto.sortBy, indexName);
    return dto.entityType === INDEXES.OPERATORS ? ['isAvailableForWork:desc', ...requested] : requested;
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
