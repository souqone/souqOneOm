import { Prisma } from '@prisma/client';
import { DUPLICATE_FLAG } from '../feed-duplicates';
import { FeedSection } from '../home-feed.constants';
import { FeedTab } from '../session/feed-session.constants';

/** Which feed rows a read covers. "All" is every ad without the operators, who have a module of their own. */
export type FeedScope = FeedSection | 'ads';

export function feedScopeOf(tab: FeedTab): FeedScope {
  return tab === 'all' ? 'ads' : tab;
}

/** What the home may show: a visible ad, once per seller however many times it was posted. */
const SHOWN: Prisma.FeedItemWhereInput = { isVisible: true, NOT: { penaltyFlags: { has: DUPLICATE_FLAG } } };

export function visibleInScope(scope: FeedScope): Prisma.FeedItemWhereInput {
  if (scope === 'ads') return { ...SHOWN, section: { not: 'operators' } };
  return { ...SHOWN, section: scope };
}
