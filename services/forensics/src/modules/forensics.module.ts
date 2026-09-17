import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { ForensicsDomainController } from '../domains/forensics/forensics.controller';
import { ForensicsDomainService } from '../domains/forensics/forensics.service';
import { ForensicsDispatchOutboxStore } from '../orchestrator/forensics-outbox.store';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { ForensicsStore } from '../services/forensics.store';
import { AiInboxStore } from '../services/ai-inbox.store';
import { AiInboxService } from '../services/ai-inbox.service';
import { AiInboxController } from '../services/ai-inbox.controller';
import {
  AiInboxRuntimeAuthority,
  AiInboxRuntimePublisher,
  AiInboxNoticeWorker,
  AI_INBOX_SOURCE_VALIDATOR,
  AI_INBOX_RESULT_VALIDATOR,
  unconfiguredAiSource,
  unconfiguredAiResult,
} from '../services/ai-inbox.runtime';
import { ForensicsProcessorConfigService } from '../services/processor-config.service';
import { ForensicsProcessorAdapterService } from '../services/processor-adapter.service';
import { ForensicsDispatchWorker } from '../workers/forensics-dispatch.worker';
import { ForensicsHealthController } from '../health/forensics-health.controller';
import { ForensicsOwnerFacade } from '../domains/forensics/forensics-owner.facade';
import { ForensicsTenantPurgeService } from '../domains/forensics/forensics-tenant-purge.service';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [ForensicsHealthController, ForensicsDomainController, AiInboxController],
  providers: [
    ForensicsDbService,
    ForensicsStore,
    AiInboxStore,
    AiInboxRuntimeAuthority,
    AiInboxRuntimePublisher,
    AiInboxNoticeWorker,
    { provide: AI_INBOX_SOURCE_VALIDATOR, useValue: unconfiguredAiSource },
    { provide: AI_INBOX_RESULT_VALIDATOR, useValue: unconfiguredAiResult },
    {
      provide: AiInboxService,
      inject: [AiInboxStore, AiInboxRuntimeAuthority, AiInboxRuntimePublisher],
      useFactory: (
        store: AiInboxStore,
        authority: AiInboxRuntimeAuthority,
        publisher: AiInboxRuntimePublisher,
      ) =>
        new AiInboxService(store, authority, publisher, {
          enabled: ['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? ''),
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
    ForensicsDomainService,
  ],
})
export class ForensicsModule {}
