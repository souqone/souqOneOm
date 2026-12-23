import { Prisma } from '@prisma/client';
import { FeedSection } from '../home-feed.constants';
import { FeedTab } from '../session/feed-session.constants';

/**
 * Which feed rows a read covers. "All" is every ad without the operators, who have a module of
 * their own; `adsAndOperators` is the same tab for apps on the old contract, and goes with it.
 */
export type FeedScope = FeedSection | 'ads' | 'adsAndOperators';

export function feedScopeOf(tab: FeedTab, legacy: boolean): FeedScope {
  if (tab !== 'all') return tab;
  return legacy ? 'adsAndOperators' : 'ads';
}

export function visibleInScope(scope: FeedScope): Prisma.FeedItemWhereInput {
  if (scope === 'adsAndOperators') return { isVisible: true };
  if (scope === 'ads') return { isVisible: true, section: { not: 'operators' } };
  return { isVisible: true, section: scope };
}
