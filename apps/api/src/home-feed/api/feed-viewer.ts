import { FeedViewer } from '../session/feed-session.store';
import { FeedSubject } from './feed-interests.service';

/** Who one home request is for, resolved once and passed to everything that builds the answer. */
export interface HomeViewer {
  userId: string | null;
  session: FeedViewer;
  subject: FeedSubject | null;
  /** Sellers whose listings never reach this viewer's home: the ones they blocked, and themselves. */
  hiddenSellers: ReadonlySet<string>;
  /** The app speaks the old home contract (see legacy-home-feed.ts). */
  legacy: boolean;
}

export function withoutHiddenSellers<T extends { sellerId: string }>(listings: readonly T[], viewer: HomeViewer): T[] {
  return listings.filter((listing) => !viewer.hiddenSellers.has(listing.sellerId));
}
