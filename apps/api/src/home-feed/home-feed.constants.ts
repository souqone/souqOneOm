import { Prisma } from '@prisma/client';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { VisibilityPrismaDelegateName } from '../common/constants/owner-visibility.registry';
import {
  USER_SELECT_LISTING_PUBLIC,
  USER_SELECT_PUBLIC,
} from '../common/constants/user-select.constant';
import { LIST_FIRST_IMAGE_AND_COUNT_INCLUDE, USER_SELECT } from '../common/utils/entity.utils';
import { SearchableIndex } from '../search/search-visibility';

/** Bull queue that keeps feed_items in step with the listing tables. */
export const FEED_PROJECTION_QUEUE = 'feed-projection';
export const FEED_PROJECTION_JOB = 'project-entity';

/** Same retry policy as search-sync (8 attempts, exponential from 5 s, about 10 minutes). */
export const FEED_PROJECTION_JOB_ATTEMPTS = 8;
export const FEED_PROJECTION_BACKOFF_DELAY_MS = 5_000;

/**
 * Kill switch: set HOME_FEED_PROJECTION_DISABLED=true on the server to stop new
 * projection jobs without a deploy. Search sync is not affected.
 */
export function isFeedProjectionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.HOME_FEED_PROJECTION_DISABLED !== 'true';
}

export type FeedSection = 'cars' | 'buses' | 'equipment' | 'parts' | 'services' | 'operators';

export type FeedEntityType =
  | typeof ENTITY_TYPES.LISTING
  | typeof ENTITY_TYPES.BUS_LISTING
  | typeof ENTITY_TYPES.EQUIPMENT_LISTING
  | typeof ENTITY_TYPES.OPERATOR_LISTING
  | typeof ENTITY_TYPES.SPARE_PART
  | typeof ENTITY_TYPES.CAR_SERVICE;

export interface FeedEntityConfig {
  section: FeedSection;
  /** Search index whose visibility policy (D-452) the feed reuses. */
  index: SearchableIndex;
  delegate: VisibilityPrismaDelegateName;
  ownerField: 'sellerId' | 'userId';
  /** The relation that holds the seller on the section's list row. */
  ownerRelation: 'seller' | 'user';
  /**
   * Same relations as the section's public list query, except that every section
   * loads only the first image plus `_count.images` (contract R3).
   */
  include: Record<string, unknown>;
  /** Spec fields counted for the quality score ("required specs filled"). */
  specFields: readonly string[];
  /** Brand, service type or part type, used for interests and diversity. */
  subKey: (row: Record<string, unknown>) => string | null;
  modelKey: (row: Record<string, unknown>) => string | null;
  /** Half-life of the freshness score in hours (plan section 4.1). */
  freshnessHalfLifeHours: number;
}

const LOCATION = { governorateRef: true, wilayaRef: true } as const;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Mirrors ListingsRepository PUBLIC_LISTING_INCLUDE (cars). */
const CAR_INCLUDE = {
  seller: { select: USER_SELECT_LISTING_PUBLIC },
  images: {
    orderBy: [
      { order: 'asc' },
      { createdAt: 'asc' },
    ] as Prisma.ListingImageOrderByWithRelationInput[],
    take: 1,
  },
  _count: { select: { images: true } },
  ...LOCATION,
};

export const FEED_ENTITY_CONFIG: Record<FeedEntityType, FeedEntityConfig> = {
  [ENTITY_TYPES.LISTING]: {
    section: 'cars',
    index: 'listings',
    delegate: 'listing',
    ownerField: 'sellerId',
    ownerRelation: 'seller',
    include: CAR_INCLUDE,
    specFields: ['make', 'model', 'year', 'mileage', 'transmission', 'fuelType', 'condition'],
    subKey: (r) => str(r.make),
    modelKey: (r) => str(r.model),
    freshnessHalfLifeHours: 72,
  },
  [ENTITY_TYPES.BUS_LISTING]: {
    section: 'buses',
    index: 'buses',
    delegate: 'busListing',
    ownerField: 'userId',
    ownerRelation: 'user',
    // BusesService.findAll: user USER_SELECT_LISTING_PUBLIC, images, refs.
    include: {
      user: { select: USER_SELECT_LISTING_PUBLIC },
      ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
      ...LOCATION,
    },
    specFields: [
      'make',
      'model',
      'year',
      'capacity',
      'busType',
      'mileage',
      'transmission',
      'condition',
    ],
    subKey: (r) => str(r.make),
    modelKey: (r) => str(r.model),
    freshnessHalfLifeHours: 96,
  },
  [ENTITY_TYPES.EQUIPMENT_LISTING]: {
    section: 'equipment',
    index: 'equipment',
    delegate: 'equipmentListing',
    ownerField: 'userId',
    ownerRelation: 'user',
    include: { user: { select: USER_SELECT }, ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE, ...LOCATION },
    specFields: ['equipmentType', 'make', 'model', 'year', 'condition', 'hoursUsed'],
    subKey: (r) => str(r.equipmentType),
    modelKey: (r) => str(r.make),
    freshnessHalfLifeHours: 120,
  },
  [ENTITY_TYPES.SPARE_PART]: {
    section: 'parts',
    index: 'parts',
    delegate: 'sparePart',
    ownerField: 'sellerId',
    ownerRelation: 'seller',
    include: {
      seller: { select: USER_SELECT },
      ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
      ...LOCATION,
    },
    specFields: [
      'partCategory',
      'condition',
      'partNumber',
      'compatibleMakes',
      'compatibleModels',
      'yearFrom',
    ],
    subKey: (r) => str(r.partCategory),
    modelKey: (r) => (Array.isArray(r.compatibleMakes) ? str(r.compatibleMakes[0]) : null),
    freshnessHalfLifeHours: 168,
  },
  [ENTITY_TYPES.CAR_SERVICE]: {
    section: 'services',
    index: 'services',
    delegate: 'carService',
    ownerField: 'userId',
    ownerRelation: 'user',
    // BaseListingService.getListInclude (services list).
    include: {
      user: { select: USER_SELECT_PUBLIC },
      ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
      ...LOCATION,
    },
    specFields: [
      'serviceType',
      'providerType',
      'providerName',
      'workingDays',
      'workingHoursOpen',
      'workingHoursClose',
    ],
    subKey: (r) => str(r.serviceType),
    modelKey: () => null,
    freshnessHalfLifeHours: 240,
  },
  [ENTITY_TYPES.OPERATOR_LISTING]: {
    section: 'operators',
    index: 'operators',
    delegate: 'operatorListing',
    ownerField: 'userId',
    ownerRelation: 'user',
    // Operators have no images relation; the card shows profileImageUrl.
    include: { user: { select: USER_SELECT }, ...LOCATION },
    specFields: [
      'operatorType',
      'experienceYears',
      'equipmentTypes',
      'specializations',
      'certifications',
    ],
    subKey: (r) => str(r.operatorType),
    modelKey: () => null,
    freshnessHalfLifeHours: 240,
  },
};

export const FEED_ENTITY_TYPES = Object.keys(FEED_ENTITY_CONFIG) as FeedEntityType[];

export function isFeedEntityType(value: unknown): value is FeedEntityType {
  return typeof value === 'string' && (FEED_ENTITY_TYPES as string[]).includes(value);
}
