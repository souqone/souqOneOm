import { NotFoundException } from '@nestjs/common';
import { ListingStatus } from '@prisma/client';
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
 * Builds the where clause condition for public lists across all 11 models.
 * Rule: Adds hiddenByOwnerStatus: false (and deletedAt: null for busListing).
 * Does NOT alter or enforce status filters here, preserving each vertical's existing list queries.
 */
export function getPublicListBaseCondition(
  model: VisibilityPrismaDelegateName,
): Record<string, any> {
  if (
    model === 'busListing' ||
    model === 'equipmentListing' ||
    model === 'sparePart' ||
    model === 'carService'
  ) {
    return {
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      deletedAt: null,
    };
  }
  if (LISTING_STATUS_MODELS.includes(model)) {
    return {
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
    };
  }
  return {
    hiddenByOwnerStatus: false,
  };
}

/**
 * Safely merges the public list condition with an existing Prisma where clause.
 * Uses AND array so existing keys or existing AND clauses are preserved without overwriting.
 */
export function buildPublicVisibilityWhere<T extends Record<string, any>>(
  model: VisibilityPrismaDelegateName,
  existingWhere?: T,
): T & { AND?: any[] } {
  const baseCondition = getPublicListBaseCondition(model);

  if (!existingWhere || Object.keys(existingWhere).length === 0) {
    return { ...baseCondition } as any;
  }

  const existingAnd = Array.isArray(existingWhere.AND)
    ? existingWhere.AND
    : existingWhere.AND
      ? [existingWhere.AND]
      : [];

  return {
    ...existingWhere,
    AND: [...existingAnd, baseCondition],
  };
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
  const viewerId = viewerIdOf(viewer);
  const viewerRole = typeof viewer === 'object' ? viewer?.role : undefined;

  // 1. Owner can always view
  if (viewerId && viewerId === ownerId) {
    return;
  }

  // 2. Admin & Moderator can always view
  if (viewerRole === 'ADMIN' || viewerRole === 'MODERATOR') {
    return;
  }

  // 3. Otherwise entity must satisfy public visibility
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
  const viewerId = viewerIdOf(viewer);
  const viewerRole = typeof viewer === 'object' ? viewer?.role : undefined;

  if (
    (viewerId && viewerId === ownerId) ||
    viewerRole === 'ADMIN' ||
    viewerRole === 'MODERATOR'
  ) {
    return entity;
  }

  return stripModerationFields(entity);
}
