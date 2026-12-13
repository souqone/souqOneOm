import { FeedSubjectType, Prisma } from '@prisma/client';

export interface FeedPersonalDataDeleted {
  interests: number;
  searchEvents: number;
  settings: number;
  deviceLinks: number;
  sellerStats: number;
  feedItems: number;
}

export interface DeleteFeedPersonalDataOptions {
  /**
   * Account deletion removes everything. The coming "clear my personalisation
   * data" request (phase 3) keeps the on/off setting and the seller's own
   * listings, so it passes false.
   */
  wholeAccount: boolean;
}

/**
 * G10: one place that deletes a person's home feed data, so account deletion
 * and the later personalisation clear can't drift apart. Pass the
 * transaction client so it commits or rolls back with the caller.
 *
 * - Interests, searches and the personalisation setting, for the account and
 *   for every device linked to it (a linked device's history is the same person's).
 * - The device links themselves.
 * - With wholeAccount: the seller reply stats, and the feed rows of their
 *   listings, whose card snapshot holds their name and photo.
 */
export async function deleteFeedPersonalData(
  tx: Prisma.TransactionClient,
  userId: string,
  options: DeleteFeedPersonalDataOptions,
): Promise<FeedPersonalDataDeleted> {
  const links = await tx.feedDeviceLink.findMany({ where: { userId }, select: { deviceId: true } });
  const deviceIds = [...new Set(links.map((l) => l.deviceId))];
  const subjects: { subjectType: FeedSubjectType; subjectId: string | { in: string[] } }[] = [
    { subjectType: 'USER', subjectId: userId },
  ];
  if (deviceIds.length > 0) subjects.push({ subjectType: 'DEVICE', subjectId: { in: deviceIds } });

  const interests = await tx.userInterest.deleteMany({ where: { OR: subjects } });
  const searchEvents = await tx.userSearchEvent.deleteMany({ where: { OR: subjects } });
  const settings = options.wholeAccount
    ? await tx.feedPersonalizationSetting.deleteMany({ where: { OR: subjects } })
    : { count: 0 };
  const deviceLinks = await tx.feedDeviceLink.deleteMany({ where: { userId } });
  const sellerStats = options.wholeAccount
    ? await tx.feedSellerStat.deleteMany({ where: { userId } })
    : { count: 0 };
  const feedItems = options.wholeAccount
    ? await tx.feedItem.deleteMany({ where: { sellerId: userId } })
    : { count: 0 };

  return {
    interests: interests.count,
    searchEvents: searchEvents.count,
    settings: settings.count,
    deviceLinks: deviceLinks.count,
    sellerStats: sellerStats.count,
    feedItems: feedItems.count,
  };
}
