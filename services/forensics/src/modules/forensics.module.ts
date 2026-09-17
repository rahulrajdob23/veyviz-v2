import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { ForensicsDomainController } from '../domains/forensics/forensics.controller';
import { ForensicsDomainService } from '../domains/forensics/forensics.service';
import { ForensicsDispatchOutboxStore } from '../orchestrator/forensics-outbox.store';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { ForensicsStore } from '../services/forensics.store';
import { ForensicsProcessorConfigService } from '../services/processor-config.service';
import { ForensicsProcessorAdapterService } from '../services/processor-adapter.service';
import { ForensicsDispatchWorker } from '../workers/forensics-dispatch.worker';
import { ForensicsHealthController } from '../health/forensics-health.controller';
import { ForensicsOwnerFacade } from '../domains/forensics/forensics-owner.facade';
import { ForensicsTenantPurgeService } from '../domains/forensics/forensics-tenant-purge.service';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [ForensicsHealthController, ForensicsDomainController],
  providers: [
    ForensicsDbService,
    ForensicsStore,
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
