import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { SEARCH_SYNC_QUEUE } from './search.constants';
import { SearchService, INDEXES, IndexName } from './search.service';
import { ENTITY_TYPES, EntityType } from '../common/constants/entity-types.constants';
import { OWNER_VISIBILITY_REGISTRY } from '../common/constants/owner-visibility.registry';
import {
  INDEX_TO_DELEGATE,
  VISIBLE_STATUS,
  VisibilityRow,
  isRowVisibleForSearch,
  isVisibleForSearch,
  searchableIndexForEntity,
} from './search-visibility';
import { SEARCH_DOCUMENT_INCLUDE, buildSearchDocument } from './search-documents';

/** Minimal delegate shape for the generic sync path. */
type SyncDelegate = {
  findUnique(args: { where: { id: string }; include: object }): Promise<(VisibilityRow & object) | null>;
};

@Processor(SEARCH_SYNC_QUEUE)
export class SearchSyncWorker {
  private readonly logger = new Logger(SearchSyncWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly searchService: SearchService,
  ) {}

  /** Owner account status for a row (one lookup per job); null when the row has no owner. */
  private async loadOwnerStatus(entityType: EntityType, row: object): Promise<string | null> {
    const config = OWNER_VISIBILITY_REGISTRY.find((c) => c.entityType === entityType);
    if (!config) return null;
    const ownerId = (row as Record<string, unknown>)[config.ownerField];
    if (typeof ownerId !== 'string' || !ownerId) return null;
    const owner = await this.prisma.user.findUnique({ where: { id: ownerId }, select: { status: true } });
    return owner?.status ?? null;
  }

  /**
   * Search visibility policy for a searchable vertical: a missing or non-visible row
   * (SOLD / DRAFT / PENDING / ARCHIVED, deleted, hidden, owner not ACTIVE) is REMOVED.
   * Returns true only when the row may be indexed.
   */
  private async keepIfVisible(
    indexName: IndexName,
    entityType: EntityType,
    entityId: string,
    row: VisibilityRow | null,
  ): Promise<boolean> {
    // Row checks first: the owner lookup only runs for rows that could be visible.
    if (row && isRowVisibleForSearch(indexName, row)) {
      if (isVisibleForSearch(indexName, row, await this.loadOwnerStatus(entityType, row))) return true;
    }
    await this.searchService.removeDocumentOrThrow(indexName, entityId);
    return false;
  }

  /**
   * Logs once when a job has used all its attempts (no document body, no secrets).
   */
  @OnQueueFailed()
  onFailed(job: Job, err: Error) {
    const attempts = job.opts?.attempts ?? 1;
    if (job.attemptsMade < attempts) return;
    const { entityType, entityId, action } = job.data ?? {};
    this.logger.error(
      `SEARCH_SYNC_FAILED entityType=${entityType} entityId=${entityId} action=${action} attempts=${job.attemptsMade} error=${err?.message}`,
    );
  }

  @Process('sync-entity')
  async handleSync(job: Job) {
    const { entityId, entityType, action } = job.data;
    this.logger.debug(`Processing search sync job ${job.id} for ${entityType} ${entityId}`);

    if (action === 'DELETE') {
      switch (entityType) {
        case ENTITY_TYPES.LISTING:
          await this.searchService.removeDocumentOrThrow(INDEXES.LISTINGS, entityId);
          break;
        case ENTITY_TYPES.BUS_LISTING:
          await this.searchService.removeDocumentOrThrow(INDEXES.BUSES, entityId);
          break;
        case ENTITY_TYPES.EQUIPMENT_LISTING:
          await this.searchService.removeDocumentOrThrow(INDEXES.EQUIPMENT, entityId);
          break;
        case ENTITY_TYPES.OPERATOR_LISTING:
          await this.searchService.removeDocumentOrThrow(INDEXES.OPERATORS, entityId);
          break;
        case ENTITY_TYPES.SPARE_PART:
          await this.searchService.removeDocumentOrThrow(INDEXES.PARTS, entityId);
          break;
        case ENTITY_TYPES.CAR_SERVICE:
          await this.searchService.removeDocumentOrThrow(INDEXES.SERVICES, entityId);
          break;
        case ENTITY_TYPES.JOB:
          await this.searchService.removeDocumentOrThrow(INDEXES.JOBS, entityId);
          break;
        default:
          this.logger.warn(`SearchSyncWorker: unknown entityType "${entityType}" for entity ${entityId} — job skipped`);
      }
      return;
    }

    // Searchable verticals: one generic path (shared visibility policy + shared document builder).
    const searchableIndex = searchableIndexForEntity(entityType);
    if (searchableIndex) {
      const delegate = (this.prisma as unknown as Record<string, SyncDelegate>)[INDEX_TO_DELEGATE[searchableIndex]];
      const row = await delegate.findUnique({
        where: { id: entityId },
        include: SEARCH_DOCUMENT_INCLUDE[searchableIndex],
      });
      if (!(await this.keepIfVisible(searchableIndex, entityType, entityId, row)) || !row) {
        return;
      }
      await this.searchService.indexDocumentOrThrow(searchableIndex, buildSearchDocument(searchableIndex, row));
      return;
    }

    switch (entityType) {
      case ENTITY_TYPES.JOB: {
        const jobEntity = await this.prisma.driverJob.findUnique({
          where: { id: entityId },
        });
        if (!jobEntity) {
          await this.searchService.removeDocumentOrThrow(INDEXES.JOBS, entityId);
          return;
        }

        if (jobEntity.hiddenByOwnerStatus) {
          await this.searchService.removeDocumentOrThrow(INDEXES.JOBS, entityId);
          return;
        }

        if ((await this.loadOwnerStatus(ENTITY_TYPES.JOB, jobEntity)) !== VISIBLE_STATUS) {
          await this.searchService.removeDocumentOrThrow(INDEXES.JOBS, entityId);
          return;
        }

        await this.searchService.indexDocumentOrThrow(INDEXES.JOBS, {
          id: jobEntity.id,
          title: jobEntity.title,
          description: jobEntity.description,
          jobType: jobEntity.jobType,
          employmentType: jobEntity.employmentType,
          salary: jobEntity.salary ? Number(jobEntity.salary) : null,
          governorateId: jobEntity.governorateId,
          wilayaId: jobEntity.wilayaId,
          status: jobEntity.status,
          viewCount: jobEntity.viewCount,
          experienceYears: jobEntity.experienceYears,
          createdAt: jobEntity.createdAt,
        });
        break;
      }
      default:
        this.logger.warn(
          `SearchSyncWorker: unknown entityType "${entityType}" for entity ${entityId} — job skipped`
        );
        return;
    }
  }
}
