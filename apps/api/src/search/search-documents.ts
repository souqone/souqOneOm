import { Prisma } from '@prisma/client';
import { EntityType } from '../common/constants/entity-types.constants';
import { SearchableIndex } from './search-visibility';
import { operatorSearchTerms } from './search-text';

/**
 * ONE registry of search documents (D-452): the worker, reindexAll and the
 * PostgreSQL fallback all build documents here, so they cannot drift.
 * Field names mirror the INPUT the mobile card mappers read
 * (souqoneapp src/utils/mappers.ts), so the app needs no adapters.
 *
 * `ownerId` (blocked owners, isOwn) and `searchTerms` (words to match an operator by) are
 * stored for the server only: stripServerOnlyFields removes them before any response.
 */

/** Outbox action that asks SearchSyncWorker to rebuild a document. */
const SEARCH_SYNC_UPSERT = 'UPSERT';

/** The existing outbox row shape, for callers that must re-sync a document. */
export function searchSyncOutboxData(entityType: EntityType, entityId: string) {
  return { data: { entityType, entityId, action: SEARCH_SYNC_UPSERT } };
}

const FIRST_IMAGE = {
  images: { take: 1, orderBy: { order: 'asc' as const }, select: { url: true } },
  _count: { select: { images: true } },
};
const LOCATION_REFS = {
  governorateRef: { select: { id: true, nameAr: true } },
  wilayaRef: { select: { id: true, nameAr: true } },
};
const OWNER_VERIFIED = { select: { isVerified: true } };

const LISTING_INCLUDE = { ...FIRST_IMAGE, ...LOCATION_REFS, seller: OWNER_VERIFIED } satisfies Prisma.ListingInclude;
const PART_INCLUDE = { ...FIRST_IMAGE, ...LOCATION_REFS, seller: OWNER_VERIFIED } satisfies Prisma.SparePartInclude;
const SERVICE_INCLUDE = { ...FIRST_IMAGE, ...LOCATION_REFS, user: OWNER_VERIFIED } satisfies Prisma.CarServiceInclude;
const BUS_INCLUDE = { ...FIRST_IMAGE, ...LOCATION_REFS, user: OWNER_VERIFIED } satisfies Prisma.BusListingInclude;
const EQUIPMENT_INCLUDE = {
  ...FIRST_IMAGE,
  ...LOCATION_REFS,
  user: OWNER_VERIFIED,
} satisfies Prisma.EquipmentListingInclude;
const OPERATOR_INCLUDE = {
  ...LOCATION_REFS,
  user: { select: { displayName: true, avatarUrl: true, isVerified: true } },
} satisfies Prisma.OperatorListingInclude;

/** Prisma `include` per searchable index (the relations the builders read). */
export const SEARCH_DOCUMENT_INCLUDE = {
  listings: LISTING_INCLUDE,
  parts: PART_INCLUDE,
  services: SERVICE_INCLUDE,
  buses: BUS_INCLUDE,
  equipment: EQUIPMENT_INCLUDE,
  operators: OPERATOR_INCLUDE,
} as const satisfies Record<SearchableIndex, object>;

type ListingRow = Prisma.ListingGetPayload<{ include: typeof LISTING_INCLUDE }>;
type PartRow = Prisma.SparePartGetPayload<{ include: typeof PART_INCLUDE }>;
type ServiceRow = Prisma.CarServiceGetPayload<{ include: typeof SERVICE_INCLUDE }>;
type BusRow = Prisma.BusListingGetPayload<{ include: typeof BUS_INCLUDE }>;
type EquipmentRow = Prisma.EquipmentListingGetPayload<{ include: typeof EQUIPMENT_INCLUDE }>;
type OperatorRow = Prisma.OperatorListingGetPayload<{ include: typeof OPERATOR_INCLUDE }>;

export type SearchDocument = Record<string, unknown>;

type LocatedRow = {
  governorateId: number | null;
  wilayaId: number | null;
  governorateRef?: { id: number; nameAr: string } | null;
  wilayaRef?: { id: number; nameAr: string } | null;
};
type ImagedRow = { images?: { url: string }[]; _count?: { images: number } };

/** Location ids (filters) + Arabic names (card). */
function location(row: LocatedRow): SearchDocument {
  return {
    governorateId: row.governorateId,
    wilayaId: row.wilayaId,
    governorateRef: row.governorateRef ?? null,
    wilayaRef: row.wilayaRef ?? null,
  };
}

/** First image (card) + total count (badge); imageUrl kept for older clients. */
function media(row: ImagedRow): SearchDocument {
  const first = row.images?.[0]?.url ?? null;
  return {
    images: first ? [{ url: first }] : [],
    imageUrl: first,
    _count: { images: row._count?.images ?? 0 },
  };
}

function buildListing(l: ListingRow): SearchDocument {
  return {
    id: l.id, title: l.title, slug: l.slug, description: l.description,
    make: l.make, model: l.model, year: l.year, mileage: l.mileage,
    fuelType: l.fuelType, transmission: l.transmission, condition: l.condition, dealType: l.dealType,
    price: l.price, dailyPrice: l.dailyPrice, monthlyPrice: l.monthlyPrice, currency: l.currency,
    isPriceNegotiable: l.isPriceNegotiable, withDriver: l.withDriver,
    isPremium: l.isPremium, status: l.status, viewCount: l.viewCount, createdAt: l.createdAt,
    ...location(l), ...media(l),
    seller: { isVerified: l.seller?.isVerified ?? false },
    ownerId: l.sellerId,
  };
}

function buildPart(p: PartRow): SearchDocument {
  return {
    id: p.id, title: p.title, slug: p.slug, description: p.description,
    partCategory: p.partCategory, dealType: p.dealType, condition: p.condition, partNumber: p.partNumber,
    compatibleMakes: p.compatibleMakes, compatibleModels: p.compatibleModels ?? [],
    yearFrom: p.yearFrom, yearTo: p.yearTo,
    price: p.price, currency: p.currency, isPriceNegotiable: p.isPriceNegotiable,
    isOriginal: p.isOriginal, hasWarranty: p.hasWarranty ?? false, warrantyDuration: p.warrantyDuration ?? null,
    quantity: p.quantity ?? null, compatibleVehicleTypes: p.compatibleVehicleTypes ?? [],
    status: p.status, createdAt: p.createdAt,
    ...location(p), ...media(p),
    seller: { isVerified: p.seller?.isVerified ?? false },
    ownerId: p.sellerId,
  };
}

function buildService(s: ServiceRow): SearchDocument {
  return {
    id: s.id, title: s.title, slug: s.slug, description: s.description,
    serviceType: s.serviceType, providerName: s.providerName, providerType: s.providerType,
    priceFrom: s.priceFrom, priceTo: s.priceTo, currency: s.currency, isHomeService: s.isHomeService,
    workingHoursOpen: s.workingHoursOpen, workingHoursClose: s.workingHoursClose, workingDays: s.workingDays,
    status: s.status, createdAt: s.createdAt,
    ...location(s), ...media(s),
    user: { isVerified: s.user?.isVerified ?? false },
    ownerId: s.userId,
  };
}

function buildBus(b: BusRow): SearchDocument {
  return {
    id: b.id, title: b.title, slug: b.slug, description: b.description,
    dealType: b.dealType, hasContract: b.hasContract, busType: b.busType, make: b.make, model: b.model, year: b.year,
    condition: b.condition, mileage: b.mileage, transmission: b.transmission, capacity: b.capacity,
    price: b.price, dailyPrice: b.dailyPrice, monthlyPrice: b.monthlyPrice, currency: b.currency,
    isPriceNegotiable: b.isPriceNegotiable, withDriver: b.withDriver,
    isPremium: b.isPremium, status: b.status, viewCount: b.viewCount, createdAt: b.createdAt,
    ...location(b), ...media(b),
    user: { isVerified: b.user?.isVerified ?? false },
    ownerId: b.userId,
  };
}

function buildEquipment(e: EquipmentRow): SearchDocument {
  return {
    id: e.id, title: e.title, slug: e.slug, description: e.description,
    equipmentType: e.equipmentType, dealType: e.dealType, make: e.make, model: e.model, year: e.year,
    condition: e.condition, hoursUsed: e.hoursUsed,
    price: e.price, dailyPrice: e.dailyPrice, monthlyPrice: e.monthlyPrice,
    budgetMin: e.budgetMin, budgetMax: e.budgetMax, currency: e.currency, isPriceNegotiable: e.isPriceNegotiable,
    withOperator: e.withOperator,
    isPremium: e.isPremium, status: e.status, viewCount: e.viewCount, createdAt: e.createdAt,
    ...location(e), ...media(e),
    user: { isVerified: e.user?.isVerified ?? false },
    ownerId: e.userId,
  };
}

function buildOperator(o: OperatorRow): SearchDocument {
  return {
    id: o.id, title: o.title, slug: o.slug, description: o.description,
    operatorType: o.operatorType, experienceYears: o.experienceYears,
    equipmentTypes: o.equipmentTypes, certifications: o.certifications, whatsappEnabled: o.whatsappEnabled,
    dailyRate: o.dailyRate, hourlyRate: o.hourlyRate, currency: o.currency, isPriceNegotiable: o.isPriceNegotiable,
    profileImageUrl: o.profileImageUrl, isAvailableForWork: o.isAvailableForWork, status: o.status, viewCount: o.viewCount, createdAt: o.createdAt,
    ...location(o),
    user: {
      displayName: o.user?.displayName ?? null,
      avatarUrl: o.user?.avatarUrl ?? null,
      isVerified: o.user?.isVerified ?? false,
    },
    searchTerms: operatorSearchTerms(o),
    ownerId: o.userId,
  };
}

/** One pure builder per searchable vertical. Rows must be loaded with SEARCH_DOCUMENT_INCLUDE. */
const SEARCH_DOCUMENT_BUILDERS: { [K in SearchableIndex]: (row: never) => SearchDocument } = {
  listings: buildListing as (row: never) => SearchDocument,
  parts: buildPart as (row: never) => SearchDocument,
  services: buildService as (row: never) => SearchDocument,
  buses: buildBus as (row: never) => SearchDocument,
  equipment: buildEquipment as (row: never) => SearchDocument,
  operators: buildOperator as (row: never) => SearchDocument,
};

/** Converts Prisma Decimal and Date values (top level) to JSON numbers; undefined becomes null. */
export function serializeSearchDocument(doc: SearchDocument): SearchDocument {
  const result: SearchDocument = {};
  for (const [key, value] of Object.entries(doc)) {
    if (value === undefined || value === null) {
      result[key] = null;
    } else if (value instanceof Date) {
      result[key] = value.getTime();
    } else if (typeof value === 'object' && 'toNumber' in value && typeof value.toNumber === 'function') {
      result[key] = (value as { toNumber(): number }).toNumber();
    } else {
      result[key] = value;
    }
  }
  return result;
}

/** The single entry point: row (loaded with SEARCH_DOCUMENT_INCLUDE[index]) → serialized document. */
export function buildSearchDocument(index: SearchableIndex, row: object): SearchDocument {
  return serializeSearchDocument(SEARCH_DOCUMENT_BUILDERS[index](row as never));
}

const FORMATTED_ALLOW_LIST = ['title', 'description'] as const;

function sanitizeFormatted(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const key of FORMATTED_ALLOW_LIST) {
    if (source[key] !== undefined) {
      clean[key] = source[key];
    }
  }
  return clean;
}

/** Removes server-only fields (ownerId, searchTerms, Meilisearch meta) and always emits boolean isOwn. */
export function stripServerOnlyFields(hit: SearchDocument, viewerId?: string): SearchDocument {
  const {
    ownerId,
    searchTerms: _searchTerms,
    _formatted,
    _matchesPosition,
    _rankingScore,
    _rankingScoreDetails,
    ...rest
  } = hit;
  const cleanFormatted = sanitizeFormatted(_formatted);
  return {
    ...rest,
    ...(cleanFormatted !== undefined ? { _formatted: cleanFormatted } : {}),
    isOwn: Boolean(viewerId && ownerId === viewerId),
  };
}
