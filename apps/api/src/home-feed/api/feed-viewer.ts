import { FeedViewer } from '../session/feed-session.store';
import { FeedSubject } from './feed-interests.service';

/** Who one home request is for, resolved once and passed to everything that builds the answer. */
export interface HomeViewer {
  userId: string | null;
  session: FeedViewer;
  subject: FeedSubject | null;
  /** Sellers this viewer has blocked. */
  blocked: ReadonlySet<string>;
  /** The app speaks the old home contract (see legacy-home-feed.ts). */
  legacy: boolean;
}

export function withoutBlocked<T extends { sellerId: string }>(listings: readonly T[], viewer: HomeViewer): T[] {
  return listings.filter((listing) => !viewer.blocked.has(listing.sellerId));
}
