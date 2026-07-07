import { Module } from '@nestjs/common';
import { OperationsLedgerController } from '../domains/operations-ledger/operations-ledger.controller';
import { AnalyticsRuntimeModule } from './analytics-runtime.module';

@Module({
  imports: [AnalyticsRuntimeModule],
  controllers: [OperationsLedgerController],
})
export class OperationsLedgerModule {}
