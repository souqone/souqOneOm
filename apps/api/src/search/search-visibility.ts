import {
  OWNER_VISIBILITY_REGISTRY,
  VisibilityPrismaDelegateName,
} from '../common/constants/owner-visibility.registry';

/**
 * Single search visibility policy (D-452).
 * One flags table drives both the Prisma `where` (buildVisibleWhere) and the
 * in-memory check (isVisibleForSearch), so the rule is written once.
 */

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

/** Indexes exposed by /search and /search/autocomplete. Jobs are hidden (index kept, not queried). */
export const SEARCHABLE_INDEXES = [
  INDEXES.LISTINGS,
  INDEXES.PARTS,
  INDEXES.SERVICES,
  INDEXES.BUSES,
  INDEXES.EQUIPMENT,
  INDEXES.OPERATORS,
] as const;

export type SearchableIndex = (typeof SEARCHABLE_INDEXES)[number];

export function isSearchableIndex(value: string): value is SearchableIndex {
  return (SEARCHABLE_INDEXES as readonly string[]).includes(value);
}

export const VISIBLE_STATUS = 'ACTIVE';

/** Meilisearch filter: second line of defence on every query. */
export const ACTIVE_FILTER = `status = "${VISIBLE_STATUS}"`;

export const INDEX_TO_DELEGATE: Record<IndexName, VisibilityPrismaDelegateName> = {
  listings: 'listing',
  parts: 'sparePart',
  services: 'carService',
  jobs: 'driverJob',
  buses: 'busListing',
  equipment: 'equipmentListing',
  operators: 'operatorListing',
};

export function getOwnerRelationForDelegate(delegate: VisibilityPrismaDelegateName): 'user' | 'seller' {
  const config = OWNER_VISIBILITY_REGISTRY.find((c) => c.prismaDelegate === delegate);
  if (!config) {
    throw new Error(`Owner relation not found in OWNER_VISIBILITY_REGISTRY for delegate "${delegate}"`);
  }
  return config.ownerRelation;
}

/** Owner id column (`userId` / `sellerId`) for an index. */
export function getOwnerFieldForIndex(indexName: IndexName): 'userId' | 'sellerId' {
  const delegate = INDEX_TO_DELEGATE[indexName];
  const config = OWNER_VISIBILITY_REGISTRY.find((c) => c.prismaDelegate === delegate);
  if (!config) {
    throw new Error(`Owner field not found in OWNER_VISIBILITY_REGISTRY for delegate "${delegate}"`);
  }
  return config.ownerField;
}

/**
 * softDelete: model has deletedAt; moderation: model has hiddenByModeration.
 */
export const VISIBILITY_FLAGS: Record<IndexName, { softDelete: boolean; moderation: boolean }> = {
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
    status: VISIBLE_STATUS,
    ...(flags.softDelete ? { deletedAt: null } : {}),
    hiddenByOwnerStatus: false,
    ...(flags.moderation ? { hiddenByModeration: false } : {}),
    [getOwnerRelationForDelegate(INDEX_TO_DELEGATE[indexName])]: { status: VISIBLE_STATUS },
  };
}

/** Columns read by isVisibleForSearch. */
export interface VisibilityRow {
  status: string;
  hiddenByOwnerStatus: boolean;
  deletedAt?: Date | null;
  hiddenByModeration?: boolean;
}

/** Row part of the rule (no owner lookup needed): lets callers skip the owner query for hidden rows. */
export function isRowVisibleForSearch(indexName: IndexName, row: VisibilityRow): boolean {
  const flags = VISIBILITY_FLAGS[indexName];
  if (row.status !== VISIBLE_STATUS) return false;
  if (flags.softDelete && row.deletedAt != null) return false;
  if (row.hiddenByOwnerStatus) return false;
  if (flags.moderation && row.hiddenByModeration) return false;
  return true;
}

/** In-memory twin of buildVisibleWhere: same flags, same rule (row part + owner ACTIVE). */
export function isVisibleForSearch(
  indexName: IndexName,
  row: VisibilityRow,
  ownerStatus: string | null | undefined,
): boolean {
  return isRowVisibleForSearch(indexName, row) && ownerStatus === VISIBLE_STATUS;
}
