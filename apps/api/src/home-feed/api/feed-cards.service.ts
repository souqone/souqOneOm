import { Injectable } from '@nestjs/common';
import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';
import { OPERATOR_NOT_LIVE, OperatorLive, OperatorLiveService } from '../../operators/operator-live.service';
import { EntityRef, FeedCandidatesRepository, parseRefKey, refKey } from './feed-candidates.repository';
import { HomeViewer } from './feed-viewer';
import { CONTRACT_ENTITY_TYPE, contractKey, FeedCard } from './home-feed.contract';

/** A stored card this viewer may see right now. */
export interface VisibleCard {
  ref: EntityRef;
  sellerId: string;
  card: Record<string, unknown>;
}

/** Where exactly the listing is. The card shows its wilaya only, so these never leave the server. */
const EXACT_PLACE_FIELDS = ['latitude', 'longitude', 'address'] as const;

const isOperator = (card: VisibleCard) => card.ref.entityType === ENTITY_TYPES.OPERATOR_LISTING;

/** Turns session keys into the cards of a response, for the list and for the modules alike. */
@Injectable()
export class FeedCardsService {
  constructor(
    private readonly repo: FeedCandidatesRepository,
    private readonly operatorLive: OperatorLiveService,
  ) {}

  /**
   * G11 and G12: the stored cards, by session key, of the listings the section lists would show
   * this viewer right now.
   */
  async visible(keys: readonly string[], viewer: HomeViewer): Promise<Map<string, VisibleCard>> {
    const refs = keys.map(parseRefKey).filter((ref): ref is EntityRef => ref !== null);
    const [stored, visibleNow] = await Promise.all([this.repo.cards(refs), this.repo.visibleNow(refs)]);
    const cards = new Map<string, VisibleCard>();
    for (const ref of refs) {
      const key = refKey(ref);
      const row = stored.get(key);
      if (row && visibleNow.has(key) && !viewer.hiddenSellers.has(row.sellerId)) cards.set(key, { ref, ...row });
    }
    return cards;
  }

  /** The same cards in the same order, with the fields that depend on the viewer and the moment. */
  async render(
    cards: readonly VisibleCard[],
    viewer: HomeViewer,
    knownLive?: ReadonlyMap<string, OperatorLive>,
  ): Promise<FeedCard[]> {
    const [favorites, live] = await Promise.all([
      viewer.userId
        ? this.repo.favorites(viewer.userId, cards.map((c) => c.ref))
        : Promise.resolve(new Set<string>()),
      knownLive ?? this.operatorLive.read(cards.filter(isOperator).map((c) => c.sellerId)),
    ]);
    return cards.map((c) => ({
      key: contractKey(c.ref.entityType, c.ref.entityId),
      entityType: CONTRACT_ENTITY_TYPE[c.ref.entityType],
      id: c.ref.entityId,
      card: {
        ...this.listingFields(c, viewer),
        ...(isOperator(c) ? this.liveFields(live.get(c.sellerId) ?? OPERATOR_NOT_LIVE, viewer) : {}),
        isOwn: viewer.userId === c.sellerId,
        isFavorite: favorites.has(refKey(c.ref)),
      },
    }));
  }

  private listingFields({ card }: VisibleCard, viewer: HomeViewer): Record<string, unknown> {
    if (viewer.legacy) return card;
    const shown = { ...card };
    for (const field of EXACT_PLACE_FIELDS) delete shown[field];
    return shown;
  }

  private liveFields(live: OperatorLive, viewer: HomeViewer): Partial<OperatorLive> {
    return viewer.legacy ? { isOnline: live.isOnline } : live;
  }
}
