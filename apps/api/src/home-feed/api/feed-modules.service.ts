import { Injectable, Logger } from '@nestjs/common';
import { OperatorLiveService } from '../../operators/operator-live.service';
import { InterestProfile, RankCandidate, scoreCandidates } from '../ranking/feed-personalization';
import { CANDIDATE_POOLS, MODULE_RULES } from '../ranking/feed-ranking.config';
import { pickInWilayaFirst, pickNearest, pickQuickPicks } from '../ranking/feed-slots';
import { FEED_PAGE_LIMIT_DEFAULT, FeedTab } from '../session/feed-session.constants';
import { FeedCandidatesRepository } from './feed-candidates.repository';
import { FeedCardsService } from './feed-cards.service';
import { ResolvedLocation } from './feed-location.service';
import { feedScopeOf } from './feed-scope';
import { HomeViewer, withoutHiddenSellers } from './feed-viewer';
import { HomeFeedModules } from './home-feed.contract';

/** What goes in the modules, chosen before the list so the list can leave these ads out. */
export interface PickedModules {
  nearbyServices: RankCandidate[];
  quickPicks: RankCandidate[];
  /** Best first, more than the module shows: the online count is over all of them. */
  operators: RankCandidate[];
}

export interface ModulesRequest {
  tab: FeedTab;
  location: ResolvedLocation;
  profile: InterestProfile;
  viewer: HomeViewer;
  now: Date;
}

const DAY_MS = 86_400_000;

/**
 * The parts of the home above the list (plan 4.5): services near the viewer, quick picks and
 * operators. A failure here leaves them out and is logged; the list always goes out.
 */
@Injectable()
export class FeedModulesService {
  private readonly logger = new Logger(FeedModulesService.name);

  constructor(
    private readonly repo: FeedCandidatesRepository,
    private readonly cards: FeedCardsService,
    private readonly operatorLive: OperatorLiveService,
  ) {}

  /** Null when this tab has no modules, or when they could not be read. */
  async pick(request: ModulesRequest): Promise<PickedModules | null> {
    if (request.tab !== 'all' && !request.viewer.legacy) return null;
    try {
      const [nearbyServices, operators] = await Promise.all([this.nearbyServices(request), this.operators(request)]);
      return { nearbyServices, operators, quickPicks: await this.quickPicks(request, nearbyServices) };
    } catch (err) {
      this.logger.warn(`home modules not picked, sending none: ${(err as Error).message}`);
      return null;
    }
  }

  async render(picked: PickedModules, viewer: HomeViewer): Promise<HomeFeedModules | null> {
    try {
      const operators = picked.operators.slice(0, MODULE_RULES.size);
      const shown = [...picked.nearbyServices, ...picked.quickPicks, ...operators].map((c) => c.key);
      const [visible, live] = await Promise.all([
        this.cards.visible(shown, viewer),
        this.operatorLive.read(picked.operators.map((c) => c.sellerId)),
      ]);
      const rendered = await this.cards.render([...visible.values()], viewer, live);
      const cardOf = new Map([...visible.keys()].map((key, i) => [key, rendered[i]]));
      const cardsOf = (list: readonly RankCandidate[]) => list.flatMap((c) => cardOf.get(c.key) ?? []);
      return {
        nearbyServices: cardsOf(picked.nearbyServices),
        quickPicks: cardsOf(picked.quickPicks),
        operators: cardsOf(operators),
        operatorsOnline: [...live.values()].filter((owner) => owner.isOnline).length,
      };
    } catch (err) {
      this.logger.warn(`home modules not built, sending none: ${(err as Error).message}`);
      return null;
    }
  }

  /** Within the radius when the viewer sent a point, else in their governorate. */
  private async nearbyServices({ tab, location, profile, viewer }: ModulesRequest): Promise<RankCandidate[]> {
    if (tab !== 'all' && tab !== 'services') return [];
    if (location.point) {
      const nearest = pickNearest(withoutHiddenSellers(await this.repo.servicesAround(location.point), viewer), location.point);
      if (nearest.length > 0) return nearest;
    }
    if (location.governorateId === null) return [];
    const inGovernorate = await this.repo.topByScore('services', location.governorateId, MODULE_RULES.nearbyPool);
    return pickInWilayaFirst(scoreCandidates(withoutHiddenSellers(inGovernorate, viewer), profile, location), location.wilayaId);
  }

  private async operators({ location, profile, viewer }: ModulesRequest): Promise<RankCandidate[]> {
    if (viewer.legacy) return [];
    const best = await this.repo.topByScore('operators', null, MODULE_RULES.operatorsPool);
    return scoreCandidates(withoutHiddenSellers(best, viewer), profile, location);
  }

  /** Most favourites and chats first, then the best recent ads in the places left. */
  private async quickPicks(
    { tab, viewer, now }: ModulesRequest,
    nearbyServices: readonly RankCandidate[],
  ): Promise<RankCandidate[]> {
    const scope = feedScopeOf(tab, viewer.legacy);
    const taken = new Set(nearbyServices.map((c) => c.key));
    const engaged = await this.repo.quickPicks(scope, now, MODULE_RULES.quickPicksPool);
    const picked = pickQuickPicks(withoutHiddenSellers(engaged, viewer), taken);
    if (viewer.legacy || picked.length >= MODULE_RULES.size) return picked;

    for (const c of picked) taken.add(c.key);
    const best = await this.repo.topByScore(scope, null, CANDIDATE_POOLS.topGlobal);
    const forList = withoutHiddenSellers(best, viewer).filter((c) => !taken.has(c.key));
    // The list keeps a full page: on a small market the module stays short instead.
    const spare = Math.max(0, forList.length - FEED_PAGE_LIMIT_DEFAULT);
    const oldest = now.getTime() - MODULE_RULES.quickPicksFillMaxAgeDays * DAY_MS;
    const recent = forList.filter((c) => c.imageCount > 0 && c.publishedAt.getTime() >= oldest);
    return pickQuickPicks(recent, taken, picked).slice(0, picked.length + spare);
  }
}
