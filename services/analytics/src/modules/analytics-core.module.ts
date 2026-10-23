import { Module } from '@nestjs/common';
import { AnalyticsCoreController } from '../domains/analytics-core/analytics-core.controller';
import { AnalyticsRuntimeModule } from './analytics-runtime.module';
import { OperatorFactController } from '../operator-facts/operator-fact.controller';
import { DashboardStreamController } from '../dashboard-stream/dashboard-stream.controller';

@Module({
  imports: [AnalyticsRuntimeModule],
  controllers: [AnalyticsCoreController, OperatorFactController, DashboardStreamController],
  exports: [AnalyticsRuntimeModule],
})
export class AnalyticsCoreModule {}
