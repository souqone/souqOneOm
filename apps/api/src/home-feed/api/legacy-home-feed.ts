import { readClientContract } from '../../common/config/client-contract.config';
import { CARD_LARGE_TRANSFORMATION, CARD_SMALL_TRANSFORMATION, withCloudinaryTransform } from '../cloudinary-transform';
import { CardLayout } from '../ranking/feed-slots';
import { FeedCard, FeedCardItem, FeedLocationResponse, HomeFeedResponse } from './home-feed.contract';

/**
 * The home as apps before client contract 4 read it: contract version 1, with the modules as
 * strips between the rows, operators in the "all" tab, and image links already sized. This file
 * and every `legacy` branch go once no app asks for it.
 */
const FIRST_CLIENT_CONTRACT_WITH_MODULES = 4;
const LEGACY_CONTRACT_VERSION = 1;
const NEARBY_AFTER_ROW = 2;
const QUICK_PICKS_AFTER_ROW = 5;

export interface LegacyStripItem {
  key: string;
  kind: 'strip';
  strip: {
    type: 'nearby_services' | 'quick_picks';
    title: string;
    items: Array<Omit<FeedCard, 'key'>>;
    seeAll?: Record<string, unknown>;
  };
}

type LegacyLocation = Omit<FeedLocationResponse, 'outsideServiceArea'>;

export interface LegacyHomeFeedResponse extends Omit<HomeFeedResponse, 'items' | 'modules' | 'location'> {
  location: LegacyLocation;
  items: Array<FeedCardItem | LegacyStripItem>;
}

export function isLegacyHomeClient(contractHeader: string | string[] | undefined): boolean {
  const contract = readClientContract(contractHeader);
  return contract === null || contract < FIRST_CLIENT_CONTRACT_WITH_MODULES;
}

export function toLegacyResponse(page: HomeFeedResponse): LegacyHomeFeedResponse {
  return {
    contractVersion: LEGACY_CONTRACT_VERSION,
    sessionId: page.sessionId,
    generatedAt: page.generatedAt,
    section: page.section,
    personalized: page.personalized,
    location: legacyLocation(page.location),
    items: withStrips(page),
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
  };
}

function legacyLocation({ source, governorateId, governorateName, wilayaId, wilayaName }: FeedLocationResponse): LegacyLocation {
  return { source, governorateId, governorateName, wilayaId, wilayaName };
}

/** Index after which a strip goes: after `row` rows, never inside a pair of small cards. */
export function indexAfterRows(layouts: readonly CardLayout[], row: number): number {
  let rows = 0;
  let pendingSmall = false;
  for (let i = 0; i < layouts.length; i++) {
    if (layouts[i] === 'large' || pendingSmall) {
      rows++;
      pendingSmall = false;
    } else {
      pendingSmall = true;
    }
    if (!pendingSmall && rows >= row) return i + 1;
  }
  return layouts.length;
}

function withStrips({ items, modules, location }: HomeFeedResponse): LegacyHomeFeedResponse['items'] {
  const layouts = items.map((item) => item.layout);
  const nearbyAt = indexAfterRows(layouts, NEARBY_AFTER_ROW);
  const quickPicksAt = indexAfterRows(layouts, QUICK_PICKS_AFTER_ROW);
  const cards = items.map((item) => ({ ...item, card: withSizedImages(item.card, item.layout) }));
  return [
    ...cards.slice(0, nearbyAt),
    ...strip('nearby_services', nearbyTitle(location), modules?.nearbyServices, nearbySeeAll(location)),
    ...cards.slice(nearbyAt, quickPicksAt),
    ...strip('quick_picks', 'مختارات سريعة', modules?.quickPicks),
    ...cards.slice(quickPicksAt),
  ];
}

/** One strip, or nothing when it has no cards. */
function strip(
  type: LegacyStripItem['strip']['type'],
  title: string,
  cards: readonly FeedCard[] = [],
  seeAll?: Record<string, unknown>,
): LegacyStripItem[] {
  if (cards.length === 0) return [];
  const items = cards.map(({ entityType, id, card }) => ({ entityType, id, card: withSizedImages(card, 'small') }));
  return [{ key: `strip:${type}`, kind: 'strip', strip: { type, title, items, ...(seeAll ? { seeAll } : {}) } }];
}

function nearbyTitle(location: FeedLocationResponse): string {
  const place = location.wilayaName ?? location.governorateName;
  return place ? `خدمات بالقرب منك في ${place}` : 'خدمات بالقرب منك';
}

function nearbySeeAll({ wilayaId, governorateId }: FeedLocationResponse): Record<string, unknown> {
  if (wilayaId !== null) return { section: 'services', wilayaId };
  if (governorateId !== null) return { section: 'services', governorateId };
  return { section: 'services' };
}

function withSizedImages(card: Record<string, unknown>, layout: CardLayout): Record<string, unknown> {
  const size = layout === 'large' ? CARD_LARGE_TRANSFORMATION : CARD_SMALL_TRANSFORMATION;
  const sized = { ...card };
  if (Array.isArray(card.images)) {
    sized.images = card.images.map((image: Record<string, unknown>) => ({
      ...image,
      url: withCloudinaryTransform(image.url, size),
    }));
  }
  if ('profileImageUrl' in card) sized.profileImageUrl = withCloudinaryTransform(card.profileImageUrl, size);
  return sized;
}
