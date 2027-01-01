import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

/** What an operator card shows that changes without the listing changing. */
export interface OperatorLive {
  isOnline: boolean;
  averageRating: number | null;
  reviewCount: number;
}

export const OPERATOR_NOT_LIVE: OperatorLive = { isOnline: false, averageRating: null, reviewCount: 0 };

/**
 * Presence and rating of operators' owners, read when a response is built and never
 * stored with the listing. A failed read shows the card offline or without its star;
 * it never fails the response.
 */
@Injectable()
export class OperatorLiveService {
  private readonly logger = new Logger(OperatorLiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** One entry per distinct owner id. */
  async read(ownerIds: readonly string[]): Promise<Map<string, OperatorLive>> {
    const ids = [...new Set(ownerIds)];
    if (ids.length === 0) return new Map();
    const [online, ratings] = await Promise.all([this.redis.getOnlineUserIds(ids), this.ratings(ids)]);
    return new Map(
      ids.map((id) => [id, { ...OPERATOR_NOT_LIVE, ...ratings.get(id), isOnline: online.has(id) }]),
    );
  }

  private async ratings(ids: string[]): Promise<Map<string, Omit<OperatorLive, 'isOnline'>>> {
    try {
      const owners = await this.prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, averageRating: true, reviewCount: true },
      });
      return new Map(owners.map(({ id, ...rating }) => [id, rating]));
    } catch (err) {
      this.logger.warn(`operator ratings not read, cards go without them: ${(err as Error).message}`);
      return new Map();
    }
  }
}
