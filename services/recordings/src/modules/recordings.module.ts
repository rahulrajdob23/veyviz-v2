import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { RecordingsDomainController } from '../domains/recordings/recordings.controller';
import { RecordingsDomainService } from '../domains/recordings/recordings.service';
import { RecordingsService } from '../services/recordings.service';
import { StorageService } from '../services/storage.service';
import { VaultService } from '../services/vault.service';
import { RecordingsHealthController } from '../health/recordings-health.controller';
import { RecordingExportWorkerService } from '../workers/recording-export-worker.service';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [RecordingsDomainController, RecordingsHealthController],
  providers: [
    StorageService,
    VaultService,
    RecordingsService,
    RecordingsDomainService,
    RecordingExportWorkerService,
  ],
})
export class RecordingsModule {}
