/**
 * Home plan R4: favourites and chats are counted by the server where they
 * happen, never from the app. The favourites and chat services emit this
 * event; the home feed listens and adds it to listing_daily_stats.
 */
export const HOME_FEED_ENGAGEMENT_EVENT = 'home-feed.engagement';

export type HomeFeedEngagementKind = 'favorite' | 'chat';

export interface HomeFeedEngagementPayload {
  kind: HomeFeedEngagementKind;
  /** Outbox entity type, e.g. LISTING or CAR_SERVICE. */
  entityType: string;
  entityId: string;
  /** The account that favourited or started the chat. */
  actorUserId: string;
  at: Date;
}
