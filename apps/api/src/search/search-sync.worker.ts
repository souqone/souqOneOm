import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { SEARCH_SYNC_DELAYED_ATTEMPT, SEARCH_SYNC_QUEUE } from './search.constants';
import { SearchService, INDEXES } from './search.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import {
  SearchableIndex,
  VISIBLE_STATUS,
  isRowVisibleForSearch,
  isVisibleForSearch,
  searchableIndexForEntity,
} from './search-visibility';
import { SearchDocument, buildSearchDocument } from './search-documents';
import { findSearchRow } from './search-source';

/** Writes of one listing in one job before giving up on a row that keeps changing. */
const MAX_WRITES_PER_JOB = 3;

@Processor(SEARCH_SYNC_QUEUE)
export class SearchSyncWorker {
  private readonly logger = new Logger(SearchSyncWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly searchService: SearchService,
  ) {}

  /** Account status of a listing's owner; null when the account is gone. */
  private async loadOwnerStatus(ownerId: string): Promise<string | null> {
    const owner = await this.prisma.user.findUnique({ where: { id: ownerId }, select: { status: true } });
    return owner?.status ?? null;
  }

  /** The document the index should hold now; null when the row is gone or not visible to the public. */
  private async currentDocument(index: SearchableIndex, entityId: string): Promise<SearchDocument | null> {
    const row = await findSearchRow(this.prisma, index, entityId);
    // Row checks first: the owner lookup only runs for rows that could be visible.
    if (!row || !isRowVisibleForSearch(index, row)) return null;
    const ownerStatus = await this.loadOwnerStatus('sellerId' in row ? row.sellerId : row.userId);
    return isVisibleForSearch(index, row, ownerStatus) ? buildSearchDocument(index, row) : null;
  }

  /**
   * Makes the index match the listing as it is now, whatever the event asked for: a repeated,
   * late or reordered event ends at the same state. The row is read again after each write, so
   * a change made during the write (another replica, a reindex) is written too.
   */
  private async syncListing(index: SearchableIndex, entityId: string): Promise<void> {
    let document = await this.currentDocument(index, entityId);
    for (let write = 1; write <= MAX_WRITES_PER_JOB; write++) {
      if (document) {
        await this.searchService.indexDocumentOrThrow(index, document);
      } else {
        await this.searchService.removeDocumentOrThrow(index, entityId);
      }
      const latest = await this.currentDocument(index, entityId);
      if (JSON.stringify(latest) === JSON.stringify(document)) return;
      document = latest;
    }
    throw new Error(`${index} ${entityId} kept changing while it was synced`);
  }

  /** Logs a sync that is late, and once more when it gives up (no document body, no secrets). */
  @OnQueueFailed()
  onFailed(job: Job, err: Error) {
    const attempts = job.opts?.attempts ?? 1;
    const gaveUp = job.attemptsMade >= attempts;
    if (!gaveUp && job.attemptsMade !== SEARCH_SYNC_DELAYED_ATTEMPT) return;
    const { entityType, entityId, action } = job.data ?? {};
    this.logger.error(
      `${gaveUp ? 'SEARCH_SYNC_FAILED' : 'SEARCH_SYNC_DELAYED'} entityType=${entityType} entityId=${entityId} action=${action} attempts=${job.attemptsMade} error=${err?.message}`,
    );
  }

  @Process('sync-entity')
  async handleSync(job: Job) {
    const { entityId, entityType, action } = job.data;
    this.logger.debug(`Processing search sync job ${job.id} for ${entityType} ${entityId}`);

    const index = searchableIndexForEntity(entityType);
    if (index) {
      await this.syncListing(index, entityId);
    } else if (entityType === ENTITY_TYPES.JOB) {
      await this.syncJob(entityId, action);
    } else {
      this.logger.warn(`SearchSyncWorker: unknown entityType "${entityType}" for entity ${entityId} — job skipped`);
    }
  }

  private async syncJob(entityId: string, action: string): Promise<void> {
    if (action === 'DELETE') {
      await this.searchService.removeDocumentOrThrow(INDEXES.JOBS, entityId);
      return;
    }
    const jobEntity = await this.prisma.driverJob.findUnique({
      where: { id: entityId },
    });
    if (!jobEntity || jobEntity.hiddenByOwnerStatus) {
      await this.searchService.removeDocumentOrThrow(INDEXES.JOBS, entityId);
      return;
    }

    if ((await this.loadOwnerStatus(jobEntity.userId)) !== VISIBLE_STATUS) {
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
  }
}
