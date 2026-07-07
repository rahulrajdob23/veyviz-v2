import { Module } from '@nestjs/common';
import { OperationsLedgerMongoModule } from './config/operations-ledger-mongo.module';
import { OperationsLedgerObservabilityController } from './observability/operations-ledger-observability.controller';
import { OperationsLedgerOutboxStore } from './outbox/operations-ledger-outbox.store';
import { OperationsLedgerCommandController } from './operations-ledger-command.controller';
import { OperationsLedgerHealthController } from './operations-ledger-health.controller';
import { OperationsLedgerService } from './operations-ledger.service';

@Module({
  imports: [OperationsLedgerMongoModule],
  controllers: [
    OperationsLedgerCommandController,
    OperationsLedgerHealthController,
    OperationsLedgerObservabilityController,
  ],
  providers: [OperationsLedgerService, OperationsLedgerOutboxStore],
})
export class OperationsLedgerModule {}
