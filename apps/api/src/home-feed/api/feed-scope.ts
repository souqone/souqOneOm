import { Prisma } from '@prisma/client';
import { DUPLICATE_FLAG } from '../feed-duplicates';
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

/** What the home may show: a visible ad, once per seller however many times it was posted. */
const SHOWN: Prisma.FeedItemWhereInput = { isVisible: true, NOT: { penaltyFlags: { has: DUPLICATE_FLAG } } };

export function visibleInScope(scope: FeedScope): Prisma.FeedItemWhereInput {
  if (scope === 'adsAndOperators') return SHOWN;
  if (scope === 'ads') return { ...SHOWN, section: { not: 'operators' } };
  return { ...SHOWN, section: scope };
}
