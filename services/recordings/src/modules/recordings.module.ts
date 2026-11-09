import { RecordingThumbnailService } from '../thumbnails/recording-thumbnail.service';
import { RecordingThumbnailWorker } from '../thumbnails/recording-thumbnail.worker';
import { RecordingUploadGrantService } from '../uploads/recording-upload-grant.service';
import { RecordingContentInternalHttpController } from '../domains/recordings/recording-content-internal-http.controller';
import { EnrolledHistoricalSourceAdapter } from '../historical/enrolled-historical-source.adapter';
import { RecordingCatalogService } from '../catalog/recording-catalog.service';
import { AlertsCatalogClient } from '../catalog/alerts-catalog.client';
import { HistoricalSessionStore } from '../historical/historical-session.store';
import { HistoricalSessionService, HISTORICAL_SOURCE_AUTHORITY, HISTORICAL_READER_CONTROL } from '../historical/historical-session.service';
import { HistoricalSessionWorker } from '../historical/historical-session.worker';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';
import { RecordingHumanActionVerifier } from '../retention/recording-human-action-verifier.service';
import { RecordingCleanupService } from '../retention/recording-cleanup.service';
import { RecordingRetentionPolicyService } from '../retention/recording-retention-policy.service';
import { RecordingRetentionWorker } from '../retention/recording-retention.worker';
import { RecordingCatalogController } from '../catalog/recording-catalog.controller';
import { HistoricalSessionController } from '../historical/historical-session.controller';
import { RecordingRetentionController } from '../retention/recording-retention.controller';
import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { RecordingsDomainController } from '../domains/recordings/recordings.controller';
import { RecordingsDomainService } from '../domains/recordings/recordings.service';
import { RecordingsService } from '../services/recordings.service';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import { StorageService } from '../services/storage.service';
import { VaultService } from '../services/vault.service';
import { RecordingsHealthController } from '../health/recordings-health.controller';
import { RecordingsMediaOwnerController } from '../domains/media-owner.controller';
import { RecordingsMediaOwnerService } from '../services/media-owner.service';
import { RecordingExportJobsService } from '../services/recording-export-jobs.service';
import { RecordingExportsController } from '../domains/recording-exports/recording-exports.controller';
import { RecordingExportsDomainService } from '../domains/recording-exports/recording-exports.service';
import { RecordingExportWorker } from '../services/recording-export.worker';
import {
  RecordingExportInternalHttpController,
  RecordingExportInternalHttpGuard,
} from '../domains/recording-exports/recording-export-internal-http.controller';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [
    RecordingContentInternalHttpController,
    RecordingCatalogController,
    HistoricalSessionController,
    RecordingRetentionController,

    RecordingsDomainController,
    RecordingsHealthController,
    RecordingsMediaOwnerController,
    RecordingExportsController,
    RecordingExportInternalHttpController,
  ],
  providers: [
    RecordingThumbnailService,
    RecordingThumbnailWorker,
    RecordingUploadGrantService,
    EnrolledHistoricalSourceAdapter,
    { provide: HISTORICAL_SOURCE_AUTHORITY, useExisting: EnrolledHistoricalSourceAdapter },
    { provide: HISTORICAL_READER_CONTROL, useExisting: EnrolledHistoricalSourceAdapter },
    RecordingCatalogService,
    AlertsCatalogClient,
    HistoricalSessionStore,
    HistoricalSessionService,
    HistoricalSessionWorker,
    RecordingCleanupAuthorizer,
    RecordingHumanActionVerifier,
    RecordingCleanupService,
    RecordingRetentionPolicyService,
    RecordingRetentionWorker,

    StorageService,
    VaultService,
    RecordingsService,
    RecordingSiteWriteBarrierService,
    RecordingsDomainService,
    RecordingsMediaOwnerService,
    RecordingExportJobsService,
    RecordingExportsDomainService,
    RecordingExportWorker,
    RecordingExportInternalHttpGuard,
  ],
})
export class RecordingsModule {}
