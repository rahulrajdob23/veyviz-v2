import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { ForensicsDomainController } from '../domains/forensics/forensics.controller';
import {
  ForensicsDomainService,
  FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER,
} from '../domains/forensics/forensics.service';
import { ForensicsDispatchOutboxStore } from '../orchestrator/forensics-outbox.store';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { ForensicsStore } from '../services/forensics.store';
import { ForensicsPhotoSubjectStore } from '../services/forensics-photo-subject.store';
import { ForensicsPhotoPolicyService } from '../services/forensics-photo-policy.service';
import { ForensicsPhotoSubjectOwner } from '../services/forensics-photo-subject.owner';
import { ForensicsPhotoAiOwner } from '../services/forensics-photo-ai.owner';
import { AiInboxStore } from '../services/ai-inbox.store';
import { AiInboxService } from '../services/ai-inbox.service';
import { AiInboxController } from '../services/ai-inbox.controller';
import {
  AiInboxRuntimeAuthority,
  AiInboxRuntimePublisher,
  AiInboxNoticeWorker,
  AI_INBOX_SOURCE_VALIDATOR,
  AI_INBOX_RESULT_VALIDATOR,
} from '../services/ai-inbox.runtime';
import { ForensicsAiInboxOwner } from '../services/forensics-ai-inbox.owner';
import { ForensicsProcessorConfigService } from '../services/processor-config.service';
import { ForensicsProcessorAdapterService } from '../services/processor-adapter.service';
import { ForensicsDispatchWorker } from '../workers/forensics-dispatch.worker';
import { ForensicsHealthController } from '../health/forensics-health.controller';
import { ForensicsOwnerFacade } from '../domains/forensics/forensics-owner.facade';
import { ForensicsTenantPurgeService } from '../domains/forensics/forensics-tenant-purge.service';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';
import { ForensicsAiExecutionConfigService } from '../services/forensics-ai-execution-config.service';
import { ForensicsAssignmentValidationController } from '../services/forensics-assignment-validation.controller';
import { forensicsAiInboxEnabled } from '../common/ai-service-deployment-mode';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [ForensicsHealthController, ForensicsDomainController, AiInboxController, ForensicsAssignmentValidationController],
  providers: [
    ForensicsDbService,
    ForensicsStore,
    ForensicsPhotoSubjectStore,
    ForensicsPhotoPolicyService,
    ForensicsPhotoSubjectOwner,
    ForensicsPhotoAiOwner,
    AiInboxStore,
    AiInboxRuntimeAuthority,
    AiInboxRuntimePublisher,
    AiInboxNoticeWorker,
    ForensicsAiInboxOwner,
    { provide: AI_INBOX_SOURCE_VALIDATOR, useExisting: ForensicsAiInboxOwner },
    { provide: AI_INBOX_RESULT_VALIDATOR, useExisting: ForensicsAiInboxOwner },
    {
      provide: AiInboxService,
      inject: [AiInboxStore, AiInboxRuntimeAuthority, AiInboxRuntimePublisher],
      useFactory: (
        store: AiInboxStore,
        authority: AiInboxRuntimeAuthority,
        publisher: AiInboxRuntimePublisher,
      ) =>
        new AiInboxService(store, authority, publisher, {
          enabled: forensicsAiInboxEnabled(),
          leaseMs: 30000,
          noticeTtlMs: 60000,
          maxNoticeAttempts: 8,
        }),
    },
    ForensicsProcessorConfigService,
    ForensicsProcessorAdapterService,
    ForensicsDispatchOutboxStore,
    ForensicsDispatchWorker,
    ForensicsOwnerFacade,
    ForensicsDependencyClient,
    ForensicsTenantPurgeService,
    ForensicsAiExecutionConfigService,
    {
      provide: FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER,
      useExisting: ForensicsAiExecutionConfigService,
    },
    ForensicsDomainService,
  ],
})
export class ForensicsModule {}
