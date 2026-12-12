import { Prisma } from '@prisma/client';
import { ALWAYS_STRIP_FIELDS } from '../common/interceptors/sanitize.interceptor';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { stripModerationFields } from '../common/public-visibility';
import { stripMembersOnlyFields } from '../buses/buses.service';
import { AVATAR_TRANSFORMATION, withCloudinaryTransform } from './cloudinary-transform';
import { FEED_ENTITY_CONFIG, FeedEntityType } from './home-feed.constants';

/**
 * Fields the card never carries, on top of the response sanitizer's list:
 * the description (the card does not show it, contract R3) and the owner's
 * phone. Contact numbers and secrets are in ALWAYS_STRIP_FIELDS.
 */
const CARD_DROPPED_FIELDS = ['description', 'phone'] as const;

/** Decimal → number, Date → ISO string, recursively; everything else as is. */
export function toJsonSafe(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Prisma.Decimal.isDecimal(value)) return (value as Prisma.Decimal).toNumber();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = toJsonSafe(v);
    }
    return out;
  }
  return value;
}

/**
 * Builds the card stored in feed_items.cardPayload (contract R3).
 *
 * The card is the section's own list row, read with the section's list relations
 * (see FEED_ENTITY_CONFIG.include), so the mobile mapper that draws the section
 * card draws the home card too. Differences from the list row, all from the
 * contract: no description, first image only with `_count.images`, prices as
 * numbers, and the seller avatar at 96 px. No phone or WhatsApp number ever.
 * Per-viewer fields (isOwn, isFavorite, operators' isOnline) are added when a
 * page is served, not here.
 */
export function buildFeedCard(
  entityType: FeedEntityType,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const config = FEED_ENTITY_CONFIG[entityType];

  let card: Record<string, unknown> = stripModerationFields({ ...row });
  if (entityType === ENTITY_TYPES.BUS_LISTING) {
    // Same strip as the buses list: contract data is for signed-in detail views only.
    card = stripMembersOnlyFields(card);
  }
  for (const key of [...ALWAYS_STRIP_FIELDS, ...CARD_DROPPED_FIELDS]) delete card[key];

  if (Array.isArray(card.images)) card.images = card.images.slice(0, 1);

  const owner = card[config.ownerRelation];
  if (owner && typeof owner === 'object') {
    const ownerCopy: Record<string, unknown> = { ...(owner as Record<string, unknown>) };
    for (const key of [...ALWAYS_STRIP_FIELDS, 'phone', 'email']) delete ownerCopy[key];
    ownerCopy.avatarUrl = withCloudinaryTransform(ownerCopy.avatarUrl, AVATAR_TRANSFORMATION);
    card[config.ownerRelation] = ownerCopy;
  }

  return toJsonSafe(card) as Record<string, unknown>;
}
