import { CONTRACT_ENTITY_TYPE } from '../api/home-feed.contract';
import { FeedEntityType, FeedSection } from '../home-feed.constants';

/** Contract section 7: at most 50 events in one batch. */
export const MAX_EVENTS_PER_BATCH = 50;
/** Contract section 7: 30 batches a minute for each device or account. */
export const EVENT_BATCHES_PER_MINUTE = 30;
/** Older than this is dropped (contract section 7). */
export const EVENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Further in the future than this is dropped (contract section 7). */
export const EVENT_MAX_FUTURE_MS = 5 * 60 * 1000;
/** G21: an event id seen in the last 24 hours is a duplicate. */
export const EVENT_DEDUPE_TTL_SECONDS = 24 * 60 * 60;
/** Opening the same listing again within an hour counts once, like listing views. */
export const OPEN_DETAIL_COOLDOWN_SECONDS = 60 * 60;
/** Contract section 7: dwell is sent after 10 seconds or more. */
export const MIN_DWELL_MS = 10_000;
/** G2: a favourite or a chat counts once per account and listing while stats are kept. */
export const ENGAGEMENT_ONCE_TTL_SECONDS = 180 * 24 * 60 * 60;
/** G2: an account younger than this, or without a confirmed phone, counts half. */
export const NEW_ACCOUNT_HOURS = 24;

export const FEED_EVENT_TYPES = [
  'impression',
  'open_detail',
  'dwell',
  'search',
  'filter_apply',
] as const;
export type FeedEventType = (typeof FEED_EVENT_TYPES)[number];

export const FEED_EVENT_SOURCES = [
  'home',
  'home_strip',
  'search',
  'section',
  'favorites',
  'profile',
  'other',
] as const;

export const FEED_EVENT_SECTIONS: readonly FeedSection[] = [
  'cars',
  'buses',
  'equipment',
  'parts',
  'services',
  'operators',
];

/** The contract names the app sends (CAR, BUS, ...), mapped back to the outbox names. */
export const ENTITY_TYPE_FROM_CONTRACT: Record<string, FeedEntityType> = Object.fromEntries(
  (Object.entries(CONTRACT_ENTITY_TYPE) as Array<[FeedEntityType, string]>).map(
    ([outbox, name]) => [name, outbox],
  ),
);

export const CONTRACT_ENTITY_TYPES = Object.keys(ENTITY_TYPE_FROM_CONTRACT);

/** Kill switch: HOME_FEED_EVENTS_DISABLED=true accepts batches and records nothing. */
export function areFeedEventsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.HOME_FEED_EVENTS_DISABLED !== 'true';
}
