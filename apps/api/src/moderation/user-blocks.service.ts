import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { isPrismaUniqueError } from '../common/utils/prisma-error.util';

export const MAX_BLOCKS_PER_USER = 500;

export interface BlockStatusPair {
  blockedByMe: boolean;
  blockedByOther: boolean;
}

@Injectable()
export class UserBlocksService {
  constructor(private readonly prisma: PrismaService) {}

  async blockUser(
    blockerId: string,
    blockedId: string,
  ): Promise<{ blocked: true; alreadyBlocked: boolean }> {
    if (blockerId === blockedId) {
      throw new BadRequestException({
        message: 'لا يمكنك حظر نفسك',
        code: 'SELF_BLOCK',
      });
    }

    const target = await this.prisma.user.findUnique({
      where: { id: blockedId },
      select: { id: true, status: true, deletedAt: true },
    });

    if (!target || target.status === 'DELETED' || target.deletedAt != null) {
      throw new NotFoundException('المستخدم غير موجود');
    }

    const existing = await this.prisma.userBlock.findUnique({
      where: {
        blockerId_blockedId: { blockerId, blockedId },
      },
      select: { blockerId: true },
    });

    if (existing) {
      return { blocked: true, alreadyBlocked: true };
    }

    const currentCount = await this.prisma.userBlock.count({
      where: { blockerId },
    });

    if (currentCount >= MAX_BLOCKS_PER_USER) {
      throw new BadRequestException({
        message: `تم الوصول للحد الأقصى للحظر (${MAX_BLOCKS_PER_USER} مستخدم)`,
        code: 'BLOCK_LIMIT',
      });
    }

    try {
      await this.prisma.userBlock.create({
        data: { blockerId, blockedId },
      });
      return { blocked: true, alreadyBlocked: false };
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        return { blocked: true, alreadyBlocked: true };
      }
      throw err;
    }
  }

  async unblockUser(
    blockerId: string,
    blockedId: string,
  ): Promise<{ unblocked: true }> {
    await this.prisma.userBlock.deleteMany({
      where: { blockerId, blockedId },
    });
    return { unblocked: true };
  }

  async listMyBlocks(blockerId: string, page = 1, limit = 20) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.userBlock.findMany({
        where: { blockerId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
        select: {
          createdAt: true,
          blocked: {
            select: {
              id: true,
              displayName: true,
              avatarUrl: true,
            },
          },
        },
      }),
      this.prisma.userBlock.count({ where: { blockerId } }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.blocked.id,
        displayName: row.blocked.displayName,
        avatarUrl: row.blocked.avatarUrl,
        createdAt: row.createdAt,
      })),
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async isBlockedEitherWay(userA: string, userB: string): Promise<boolean> {
    if (!userA || !userB || userA === userB) {
      return false;
    }

    const row = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: userA, blockedId: userB },
          { blockerId: userB, blockedId: userA },
        ],
      },
      select: { blockerId: true },
    });

    return Boolean(row);
  }

  async getBlockStatus(
    viewerId: string,
    otherUserId: string,
  ): Promise<BlockStatusPair> {
    if (!viewerId || !otherUserId || viewerId === otherUserId) {
      return { blockedByMe: false, blockedByOther: false };
    }

    const rows = await this.prisma.userBlock.findMany({
      where: {
        OR: [
          { blockerId: viewerId, blockedId: otherUserId },
          { blockerId: otherUserId, blockedId: viewerId },
        ],
      },
      select: { blockerId: true, blockedId: true },
    });

    let blockedByMe = false;
    let blockedByOther = false;
    for (const r of rows) {
      if (r.blockerId === viewerId && r.blockedId === otherUserId) {
        blockedByMe = true;
      }
      if (r.blockerId === otherUserId && r.blockedId === viewerId) {
        blockedByOther = true;
      }
    }

    return { blockedByMe, blockedByOther };
  }

  async getBlockMapForViewer(
    viewerId: string,
    otherUserIds: string[],
  ): Promise<Map<string, BlockStatusPair>> {
    const map = new Map<string, BlockStatusPair>();
    const unique = Array.from(new Set(otherUserIds.filter((id) => id && id !== viewerId)));
    if (!viewerId || unique.length === 0) {
      return map;
    }

    const rows = await this.prisma.userBlock.findMany({
      where: {
        OR: [
          { blockerId: viewerId, blockedId: { in: unique } },
          { blockerId: { in: unique }, blockedId: viewerId },
        ],
      },
      select: { blockerId: true, blockedId: true },
    });

    for (const r of rows) {
      if (r.blockerId === viewerId) {
        const entry = map.get(r.blockedId) ?? { blockedByMe: false, blockedByOther: false };
        entry.blockedByMe = true;
        map.set(r.blockedId, entry);
      }
      if (r.blockedId === viewerId) {
        const entry = map.get(r.blockerId) ?? { blockedByMe: false, blockedByOther: false };
        entry.blockedByOther = true;
        map.set(r.blockerId, entry);
      }
    }

    return map;
  }

  async getBlockedIdsByBlocker(blockerId?: string | null): Promise<string[]> {
    if (!blockerId) return [];
    const rows = await this.prisma.userBlock.findMany({
      where: { blockerId },
      select: { blockedId: true },
      take: MAX_BLOCKS_PER_USER,
    });
    return rows.map((r) => r.blockedId);
  }
}
