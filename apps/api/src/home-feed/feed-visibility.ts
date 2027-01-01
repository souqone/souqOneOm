import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { buildVisibleWhere } from '../search/search-visibility';
import { FEED_ENTITY_CONFIG, FeedEntityType } from './home-feed.constants';

/**
 * The one feed-only rule, on top of the public visibility search uses: an operator who is not
 * available for work is left out of the home feed. Search itself keeps showing them.
 */
export function matchesFeedOnlyRule(entityType: FeedEntityType, row: object): boolean {
  if (entityType !== ENTITY_TYPES.OPERATOR_LISTING) return true;
  return 'isAvailableForWork' in row && row.isAvailableForWork === true;
}

export function buildFeedVisibleWhere(entityType: FeedEntityType) {
  const visible = buildVisibleWhere(FEED_ENTITY_CONFIG[entityType].index);
  if (entityType !== ENTITY_TYPES.OPERATOR_LISTING) return visible;
  return { ...visible, isAvailableForWork: true };
}
