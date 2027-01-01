import { NotificationType } from '@prisma/client';

export type PushPreference = 'pushMessagesEnabled' | 'pushListingsEnabled';

/**
 * The switch that silences the push of each type. A type that is not listed (reviews, system and
 * account notices) is always pushed. The notification itself is saved either way.
 */
export const PUSH_PREFERENCE_BY_TYPE: Partial<Record<NotificationType, PushPreference>> = {
  MESSAGE: 'pushMessagesEnabled',
  LISTING_CREATED: 'pushListingsEnabled',
  LISTING_UPDATED: 'pushListingsEnabled',
  LISTING_SOLD: 'pushListingsEnabled',
  LISTING_DELETED: 'pushListingsEnabled',
  LISTING_STATUS_CHANGED: 'pushListingsEnabled',
  LISTING_FAVORITED: 'pushListingsEnabled',
  PRICE_DROP: 'pushListingsEnabled',
  FEATURED_EXPIRED: 'pushListingsEnabled',
};
