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
    RecordingsDomainController,
    RecordingsHealthController,
    RecordingsMediaOwnerController,
    RecordingExportsController,
    RecordingExportInternalHttpController,
  ],
  providers: [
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
