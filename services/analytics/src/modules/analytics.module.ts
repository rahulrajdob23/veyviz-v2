import { Module } from '@nestjs/common';
import { AnalyticsHealthController } from '../health/analytics-health.controller';
import { AnalyticsCoreModule } from './analytics-core.module';
import { LprModule } from './lpr.module';
import { OperationsLedgerModule } from './operations-ledger.module';

@Module({
  imports: [AnalyticsCoreModule, LprModule, OperationsLedgerModule],
  controllers: [AnalyticsHealthController],
})
export class AnalyticsModule {}
