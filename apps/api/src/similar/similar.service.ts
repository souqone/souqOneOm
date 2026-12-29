import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { busMakerNamed, namesOfBusMaker } from '../buses/bus-makers';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { assertPublicOrOwner, viewerIdOf, VisibilityViewer } from '../common/public-visibility';
import { FeedCardsService, VisibleCard } from '../home-feed/api/feed-cards.service';
import { visibleInScope } from '../home-feed/api/feed-scope';
import { SimilarLogWriter } from '../home-feed/events/similar-log.writer';
import { buildFeedCard } from '../home-feed/feed-card';
import { dedupeKey, feedPrice } from '../home-feed/feed-scoring';
import { FEED_ENTITY_CONFIG, FeedEntityType } from '../home-feed/home-feed.constants';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { VISIBILITY_FLAGS } from '../search/search-visibility';
import {
  SIMILAR_CACHE_PREFIX,
  SIMILAR_CACHE_TTL_SECONDS,
  SIMILAR_DEFAULT_LIMIT,
  SIMILAR_KEPT,
  SIMILAR_PER_SELLER,
  SIMILAR_POOL_SIZE,
  SIMILAR_VERSION,
} from './similar.constants';
import {
  CardFields,
  capPerSeller,
  RankedSimilar,
  rankSimilar,
  SIMILAR_RULES,
  SimilarCandidate,
  SimilarContext,
  SimilarLevel,
} from './similarity';

const NOT_FOUND: Record<FeedEntityType, string> = {
  [ENTITY_TYPES.LISTING]: 'الإعلان غير موجود',
  [ENTITY_TYPES.BUS_LISTING]: 'إعلان الباص غير موجود',
  [ENTITY_TYPES.EQUIPMENT_LISTING]: 'الإعلان غير موجود',
  [ENTITY_TYPES.SPARE_PART]: 'قطعة الغيار غير موجودة',
  [ENTITY_TYPES.CAR_SERVICE]: 'الخدمة غير موجودة',
  [ENTITY_TYPES.OPERATOR_LISTING]: 'إعلان المشغل غير موجود',
};

type Row = Record<string, unknown>;
type Maker = { id: string; name: string; nameAr: string };

interface ListingDelegate {
  findUnique(args: { where: { id: string }; select?: object; include?: object }): Promise<Row | null>;
}

/** The ranking of one ad's similar ads, the same for every viewer. */
interface Ranking {
  servingId: string;
  entries: Pick<RankedSimilar, 'key' | 'level'>[];
}

const CANDIDATE_SELECT = {
  entityType: true,
  entityId: true,
  baseScore: true,
  publishedAt: true,
  cardPayload: true,
} satisfies Prisma.FeedItemSelect;

type CandidateRow = Prisma.FeedItemGetPayload<{ select: typeof CANDIDATE_SELECT }>;

const toCandidate = (row: CandidateRow, level: SimilarLevel): SimilarCandidate => ({
  key: `${row.entityType}:${row.entityId}`,
  level,
  baseScore: row.baseScore,
  publishedAt: row.publishedAt,
  card: (row.cardPayload ?? {}) as CardFields,
});

/**
 * The ads under an ad, for all six sections. The candidates are the home's own rows (feed_items),
 * so what is visible, what is a duplicate and what a card holds are decided in one place.
 */
@Injectable()
export class SimilarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly cards: FeedCardsService,
    private readonly log: SimilarLogWriter,
    private readonly userBlocks: UserBlocksService,
  ) {}

  /** The section list's rows, each saying how close it is and which serving it came with. */
  async find(
    entityType: FeedEntityType,
    id: string,
    limit = SIMILAR_DEFAULT_LIMIT,
    viewer?: VisibilityViewer | null,
  ): Promise<Record<string, unknown>[]> {
    await this.assertReadable(entityType, id, viewer);
    const viewerId = viewerIdOf(viewer) ?? null;
    const [ranking, blockedIds] = await Promise.all([
      this.ranking(entityType, id),
      viewerId ? this.userBlocks.getBlockedIdsByBlocker(viewerId) : [],
    ]);

    // A viewer is not offered the ads of accounts they blocked, nor their own.
    const hiddenSellers = new Set(viewerId ? [...blockedIds, viewerId] : []);
    const visible = await this.cards.visible(
      ranking.entries.map((e) => e.key),
      { hiddenSellers },
    );
    const offered = ranking.entries.flatMap(({ key, level }) => {
      const card = visible.get(key);
      return card ? [{ card, level }] : [];
    });
    const picked = capPerSeller(offered, ({ card }: { card: VisibleCard }) => card.sellerId, limit, SIMILAR_PER_SELLER);
    const rendered = await this.cards.render(
      picked.map((p) => p.card),
      { userId: viewerId },
    );
    return rendered.map(({ card }, i) => ({ ...card, similarity: picked[i].level, servingId: ranking.servingId }));
  }

  /** A sold or rented ad still offers similar ones; a hidden one does so to its owner and the staff only. */
  private async assertReadable(entityType: FeedEntityType, id: string, viewer?: VisibilityViewer | null): Promise<void> {
    const { delegate, ownerField, index } = FEED_ENTITY_CONFIG[entityType];
    const { softDelete, moderation } = VISIBILITY_FLAGS[index];
    const row = await this.delegate(delegate).findUnique({
      where: { id },
      select: {
        status: true,
        hiddenByOwnerStatus: true,
        [ownerField]: true,
        ...(moderation && { hiddenByModeration: true }),
        ...(softDelete && { deletedAt: true }),
      },
    });
    if (!row || row.deletedAt) throw new NotFoundException(NOT_FOUND[entityType]);
    assertPublicOrOwner(delegate, row, row[ownerField] as string, viewer, NOT_FOUND[entityType]);
  }

  private async ranking(entityType: FeedEntityType, id: string): Promise<Ranking> {
    const cacheKey = `${SIMILAR_CACHE_PREFIX}:${entityType}:${id}`;
    const cached = await this.redis.get<Ranking>(cacheKey);
    if (cached) return cached;

    const ranked = await this.rank(entityType, id);
    const servingId = randomUUID();
    await this.log.recordServing({
      id: servingId,
      entityType,
      entityId: id,
      version: SIMILAR_VERSION,
      items: ranked.map((item, position) => ({ ...item, position })),
    });
    const ranking: Ranking = { servingId, entries: ranked.map(({ key, level }) => ({ key, level })) };
    await this.redis.set(cacheKey, ranking, SIMILAR_CACHE_TTL_SECONDS);
    return ranking;
  }

  private async rank(entityType: FeedEntityType, id: string): Promise<RankedSimilar[]> {
    const config = FEED_ENTITY_CONFIG[entityType];
    const row = await this.delegate(config.delegate).findUnique({ where: { id }, include: config.include });
    if (!row) return [];

    const manufacturers =
      entityType === ENTITY_TYPES.BUS_LISTING
        ? await this.prisma.busManufacturer.findMany({ select: { id: true, name: true, nameAr: true } })
        : [];
    const context: SimilarContext = { makerOf: (make) => busMakerNamed(manufacturers, make)?.id ?? make };
    const subject = buildFeedCard(entityType, row) as CardFields;
    const candidates = await this.candidates(entityType, row, manufacturers);
    return rankSimilar(SIMILAR_RULES[entityType], subject, candidates, context).slice(0, SIMILAR_KEPT);
  }

  /** Two reads: the ads of the same kind, then the rest of the section. */
  private async candidates(entityType: FeedEntityType, row: Row, manufacturers: Maker[]): Promise<SimilarCandidate[]> {
    const config = FEED_ENTITY_CONFIG[entityType];
    const { isKindStrict } = SIMILAR_RULES[entityType];
    const pool = this.pool(entityType, row);

    const kind = config.subKey(row);
    const maker = kind === null ? undefined : busMakerNamed(manufacturers, kind);
    const kindNames = maker ? namesOfBusMaker(maker) : kind === null ? [] : [kind];
    const first =
      kindNames.length > 0 ? await this.best([...pool, { subKey: { in: kindNames, mode: 'insensitive' } }]) : [];
    // Where the kind is strict, the rest of the section only fills a short row.
    const needsRest = !isKindStrict || first.length < SIMILAR_KEPT;
    const rest = needsRest ? await this.best([...pool, { entityId: { notIn: first.map((c) => c.entityId) } }]) : [];
    const restLevel: SimilarLevel = isKindStrict ? 'related' : 'close';
    return [...first.map((c) => toCandidate(c, 'close')), ...rest.map((c) => toCandidate(c, restLevel))];
  }

  /** What may be offered under an ad at all: the home's visible rows of its section and deal type, never itself. */
  private pool(entityType: FeedEntityType, row: Row): Prisma.FeedItemWhereInput[] {
    const config = FEED_ENTITY_CONFIG[entityType];
    const repost = dedupeKey(row[config.ownerField] as string, row.title, feedPrice(row));
    return [
      visibleInScope(config.section),
      ...(typeof row.dealType === 'string' ? [{ dealType: row.dealType }] : []),
      { NOT: { entityType, entityId: row.id as string } },
      { OR: [{ dedupeKey: null }, { dedupeKey: { not: repost } }] },
    ];
  }

  private best(where: Prisma.FeedItemWhereInput[]): Promise<CandidateRow[]> {
    return this.prisma.feedItem.findMany({
      where: { AND: where },
      orderBy: [{ baseScore: 'desc' }, { entityId: 'asc' }],
      take: SIMILAR_POOL_SIZE,
      select: CANDIDATE_SELECT,
    });
  }

  private delegate(name: string): ListingDelegate {
    return (this.prisma as unknown as Record<string, ListingDelegate>)[name];
  }
}
