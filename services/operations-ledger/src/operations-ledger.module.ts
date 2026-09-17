import { Module } from '@nestjs/common';
import { OperationsLedgerMongoModule } from './config/operations-ledger-mongo.module';
import { OperationsLedgerObservabilityController } from './observability/operations-ledger-observability.controller';
import { OperationsLedgerCommandController } from './operations-ledger-command.controller';
import { OperationsLedgerHealthController } from './operations-ledger-health.controller';
import { OperationsLedgerService } from './operations-ledger.service';
import { OperationsLedgerDomainService } from './domain/operations-ledger-domain.service';
import { OperationsLedgerTenantPurgeService } from './domain/tenant-purge.service';

@Module({
  imports: [OperationsLedgerMongoModule],
  controllers: [
    OperationsLedgerCommandController,
    OperationsLedgerHealthController,
    OperationsLedgerObservabilityController,
  ],
  providers: [
    OperationsLedgerService,
    OperationsLedgerDomainService,
    OperationsLedgerTenantPurgeService,
  ],
})
export class OperationsLedgerModule {}
