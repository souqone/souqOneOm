import {
  BannedTermSeverity,
  ReportReason,
  ReportSource,
  ReportStatus,
  ReportTargetType,
} from '@prisma/client';

export enum ReportResolutionAction {
  DISMISS = 'DISMISS',
  HIDE_TARGET = 'HIDE_TARGET',
  SUSPEND_OWNER = 'SUSPEND_OWNER',
  BAN_OWNER = 'BAN_OWNER',
}

export const MODERATABLE_LISTING_MODELS = [
  'listing',
  'busListing',
  'equipmentListing',
  'operatorListing',
  'sparePart',
  'carService',
] as const;

export type ModeratableListingModel = (typeof MODERATABLE_LISTING_MODELS)[number];

export interface AdminTargetOwnerSummary {
  id: string;
  displayName: string | null;
  username: string;
  phone: string | null;
  email: string | null;
}

export interface AdminTargetPreview {
  exists: boolean;
  title: string | null;
  firstImage: string | null;
  hiddenByModeration?: boolean;
  isDeleted?: boolean;
  owner: AdminTargetOwnerSummary | null;
}

export interface AdminGroupedReportItem {
  representativeReportId: string;
  targetType: ReportTargetType;
  targetId: string;
  targetModel: string | null;
  status: ReportStatus;
  source: ReportSource;
  reporterCount: number;
  topReason: ReportReason;
  firstReportedAt: Date;
  lastReportedAt: Date;
  targetPreview: AdminTargetPreview;
}

export interface AdminReportsListResponse {
  items: AdminGroupedReportItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface AdminReportDetailResponse {
  report: {
    id: string;
    source: ReportSource;
    targetType: ReportTargetType;
    targetId: string;
    targetModel: string | null;
    targetOwnerId: string | null;
    reason: ReportReason;
    details: string | null;
    status: ReportStatus;
    resolvedById: string | null;
    resolvedAt: Date | null;
    action: string | null;
    resolutionNote: string | null;
    createdAt: Date;
  };
  targetPreview: AdminTargetPreview;
  targetReports: Array<{
    reason: ReportReason;
    details: string | null;
    createdAt: Date;
  }>;
  ownerHistory: {
    ownerId: string | null;
    previousReportCount: number;
    previousAuditActions: Array<{
      id: string;
      action: string;
      targetType: string;
      targetId: string;
      reason: string;
      createdAt: Date;
    }>;
  };
}

export interface AdminResolveReportResponse {
  reportId: string;
  targetType: ReportTargetType;
  targetId: string;
  action: ReportResolutionAction;
  status: ReportStatus;
  closedCount: number;
  resolvedAt: Date;
}

export interface AdminListingModerationResponse {
  id: string;
  model: ModeratableListingModel;
  hiddenByModeration: boolean;
  moderationReason: string | null;
  moderatedAt: Date | null;
  moderatedById: string | null;
  alreadyInState: boolean;
}

export interface AdminMessageHideResponse {
  id: string;
  conversationId: string;
  isDeleted: boolean;
  moderatedAt: Date | null;
  alreadyInState: boolean;
}

export interface AdminReviewModerationResponse {
  id: string;
  hiddenByModeration: boolean;
  moderationReason: string | null;
  moderatedAt: Date | null;
  moderatedById: string | null;
  alreadyInState: boolean;
}

export interface AdminBannedTermItem {
  id: string;
  term: string;
  normalized: string;
  severity: BannedTermSeverity;
  createdById: string | null;
  createdAt: Date;
}
