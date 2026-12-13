import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';
import { FeedEntityType } from '../home-feed.constants';

/** Contract version in every home response (contract section 3). */
export const HOME_FEED_CONTRACT_VERSION = 1;

/**
 * Contract entityType per feed entity type (contract section 5). Session
 * keys inside the server use the outbox names; the app sees these.
 */
export const CONTRACT_ENTITY_TYPE: Record<FeedEntityType, string> = {
  [ENTITY_TYPES.LISTING]: 'CAR',
  [ENTITY_TYPES.BUS_LISTING]: 'BUS',
  [ENTITY_TYPES.EQUIPMENT_LISTING]: 'EQUIPMENT',
  [ENTITY_TYPES.SPARE_PART]: 'PART',
  [ENTITY_TYPES.CAR_SERVICE]: 'SERVICE',
  [ENTITY_TYPES.OPERATOR_LISTING]: 'OPERATOR',
};

export type LocationSource = 'manual' | 'gps' | 'profile' | 'none';

export interface FeedLocationResponse {
  source: LocationSource;
  governorateId: number | null;
  governorateName: string | null;
  wilayaId: number | null;
  wilayaName: string | null;
}

export const NO_LOCATION: FeedLocationResponse = {
  source: 'none',
  governorateId: null,
  governorateName: null,
  wilayaId: null,
  wilayaName: null,
};

export interface FeedCardItem {
  key: string;
  kind: 'card';
  layout: 'large' | 'small';
  entityType: string;
  id: string;
  card: Record<string, unknown>;
}

export interface FeedStripItem {
  key: string;
  kind: 'strip';
  strip: {
    type: 'nearby_services' | 'quick_picks';
    title: string;
    items: Array<{ entityType: string; id: string; card: Record<string, unknown> }>;
    seeAll?: Record<string, unknown>;
  };
}

export type FeedResponseItem = FeedCardItem | FeedStripItem;

export interface HomeFeedResponse {
  contractVersion: number;
  sessionId: string | null;
  generatedAt: string;
  section: string;
  personalized: boolean;
  location: FeedLocationResponse;
  items: FeedResponseItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export function contractKey(entityType: FeedEntityType, entityId: string): string {
  return `${CONTRACT_ENTITY_TYPE[entityType]}:${entityId}`;
}
