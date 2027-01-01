import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccountStatus, ListingStatus } from '@prisma/client';
import { VisibilityPrismaDelegateName } from './constants/owner-visibility.registry';

export const PUBLIC_LISTING_STATUSES: readonly ListingStatus[] = [
  'ACTIVE',
  'SOLD',
  'RENTED',
] as const;

/**
 * Models governed by ListingStatus enum in schema.prisma.
 */
export const LISTING_STATUS_MODELS: readonly VisibilityPrismaDelegateName[] = [
  'listing',
  'busListing',
  'equipmentListing',
  'operatorListing',
  'sparePart',
  'carService',
] as const;

export interface VisibilityViewer {
  sub?: string;
  role?: string;
}

export function viewerIdOf(viewer?: VisibilityViewer | string | null): string | undefined {
  return typeof viewer === 'string' ? viewer : viewer?.sub;
}

/**
 * Checks if an individual entity record is publicly visible.
 *
 * For ListingStatus models (listing, busListing, equipmentListing, operatorListing, sparePart, carService):
 * - Must NOT be hiddenByOwnerStatus
 * - For busListing: deletedAt must be null
 * - status must be in PUBLIC_LISTING_STATUSES ('ACTIVE', 'SOLD', 'RENTED')
 *
 * For other models (driverJob, driverProfile, employerProfile, carrierProfile, transportRequest):
 * - Must NOT be hiddenByOwnerStatus
 */
export function isEntityPubliclyVisible(
  model: VisibilityPrismaDelegateName,
  entity: {
    status?: string | null;
    hiddenByOwnerStatus?: boolean | null;
    hiddenByModeration?: boolean | null;
    deletedAt?: Date | null;
    [key: string]: any;
  } | null | undefined,
): boolean {
  if (!entity) return false;

  // 1. Any entity hidden by owner status is strictly not visible to the public
  if (entity.hiddenByOwnerStatus === true) {
    return false;
  }

  // 1b. Any listing model hidden by moderation is strictly not visible to the public
  if (
    LISTING_STATUS_MODELS.includes(model) &&
    entity.hiddenByModeration === true
  ) {
    return false;
  }

  // 2. Soft-deleted listing is not visible to the public
  if (
    (model === 'busListing' ||
      model === 'equipmentListing' ||
      model === 'sparePart' ||
      model === 'carService') &&
    entity.deletedAt != null
  ) {
    return false;
  }

  // 3. Status check for ListingStatus models
  if (LISTING_STATUS_MODELS.includes(model)) {
    if (!entity.status) return false;
    return PUBLIC_LISTING_STATUSES.includes(entity.status as ListingStatus);
  }

  // 4. For remaining models (driverJob, driverProfile, employerProfile, carrierProfile, transportRequest)
  return true;
}

/**
 * An account the public may still see: active and not waiting out its deletion. The same rule
 * that hides the account's listings (OwnerContentVisibilityService).
 */
export function isAccountPubliclyVisible(account: {
  status: AccountStatus;
  deletionScheduledAt: Date | null;
}): boolean {
  return account.status === 'ACTIVE' && account.deletionScheduledAt == null;
}

/** The owner, an admin or a moderator: they see what the public does not. */
export function isOwnerOrStaff(ownerId: string, viewer?: VisibilityViewer | string | null): boolean {
  const viewerId = viewerIdOf(viewer);
  const viewerRole = typeof viewer === 'object' ? viewer?.role : undefined;
  return (!!viewerId && viewerId === ownerId) || viewerRole === 'ADMIN' || viewerRole === 'MODERATOR';
}

/** What only the owner and the staff read. */
const OWNER_ONLY_FIELDS = ['plateNumber'] as const;

/**
 * Shallow copy for every other reader. The field stays and reads empty, so the response
 * keeps the shape that installed apps expect.
 */
export function hideOwnerOnlyFields<T extends object>(entity: T): T {
  const copy = { ...entity } as Record<string, unknown>;
  for (const field of OWNER_ONLY_FIELDS) {
    if (field in copy) copy[field] = null;
  }
  return copy as T;
}

/**
 * A sold or rented listing stays readable, but its owner is no longer contacted through it:
 * no phone reveal and no new conversation. Conversations that already exist go on.
 */
export function assertOpenForContact(
  model: VisibilityPrismaDelegateName,
  entity: { status?: string | null },
): void {
  if (LISTING_STATUS_MODELS.includes(model) && entity.status !== 'ACTIVE') {
    throw new ForbiddenException({
      message: 'هذا الإعلان مغلق ولم يعد متاحاً للتواصل',
      code: 'LISTING_CLOSED',
    });
  }
}

/**
 * Detail Page Visibility Gate:
 * Throws NotFoundException (never 403) if the entity is not visible to public.
 *
 * Exceptions:
 * - Owner (viewer.sub === ownerId) can view regardless of status or hiddenByOwnerStatus.
 * - ADMIN and MODERATOR can view regardless of status or hiddenByOwnerStatus.
 */
export function assertPublicOrOwner(
  model: VisibilityPrismaDelegateName,
  entity: any,
  ownerId: string,
  viewer?: VisibilityViewer | string | null,
  notFoundMessage = 'العنصر غير موجود',
): void {
  if (isOwnerOrStaff(ownerId, viewer)) {
    return;
  }

  if (!isEntityPubliclyVisible(model, entity)) {
    throw new NotFoundException(notFoundMessage);
  }
}

/**
 * Strips internal moderation metadata fields (`moderationReason`, `moderatedAt`, `moderatedById`)
 * so public listing endpoints never leak moderation reasons to non-owners.
 */
export function stripModerationFields<T extends Record<string, unknown>>(entity: T): T {
  if (!entity || typeof entity !== 'object') {
    return entity;
  }
  const copy: Record<string, unknown> = { ...entity };
  delete copy.moderationReason;
  delete copy.moderatedAt;
  delete copy.moderatedById;
  return copy as T;
}

/**
 * Preserves moderation metadata (`hiddenByModeration`, `moderationReason`, etc.) for the listing
 * owner and ADMIN/MODERATOR viewers, while stripping `moderationReason` / `moderatedAt` /
 * `moderatedById` for public viewers.
 */
export function stripModerationFieldsIfPublic<T extends Record<string, unknown>>(
  entity: T,
  ownerId: string,
  viewer?: VisibilityViewer | string | null,
): T {
  return isOwnerOrStaff(ownerId, viewer) ? entity : stripModerationFields(entity);
}
