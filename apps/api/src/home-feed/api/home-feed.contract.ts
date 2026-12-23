import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';
import { FeedEntityType } from '../home-feed.constants';
import { CardLayout } from '../ranking/feed-slots';

/** Contract version in every home response (contract section 3). The old one is in legacy-home-feed.ts. */
export const HOME_FEED_CONTRACT_VERSION = 2;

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
  /**
   * The point sent is too far from every wilaya. Only there when it is so: a point with neither this
   * nor a `gps` source could not be placed. Apps before contract 4 never get it.
   */
  outsideServiceArea?: true;
}

export const NO_LOCATION: FeedLocationResponse = {
  source: 'none',
  governorateId: null,
  governorateName: null,
  wilayaId: null,
  wilayaName: null,
};

/** One listing, ready to draw. The same in the list and in the modules. */
export interface FeedCard {
  key: string;
  entityType: string;
  id: string;
  card: Record<string, unknown>;
}

export interface FeedCardItem extends FeedCard {
  kind: 'card';
  layout: CardLayout;
}

/** The parts of the home above the list. Their listings never appear in the list as well. */
export interface HomeFeedModules {
  nearbyServices: FeedCard[];
  quickPicks: FeedCard[];
  operators: FeedCard[];
  /** How many of the best operators who are available for work are connected now. */
  operatorsOnline: number;
}

export interface HomeFeedResponse {
  contractVersion: number;
  sessionId: string | null;
  generatedAt: string;
  section: string;
  personalized: boolean;
  location: FeedLocationResponse;
  /** On the first page of the "all" tab. Null on every other page, or when they could not be read. */
  modules: HomeFeedModules | null;
  items: FeedCardItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export function contractKey(entityType: FeedEntityType, entityId: string): string {
  return `${CONTRACT_ENTITY_TYPE[entityType]}:${entityId}`;
}
