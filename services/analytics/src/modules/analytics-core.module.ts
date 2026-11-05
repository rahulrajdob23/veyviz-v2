import {MeasurementRuleReadbackModule} from './measurement-rule-readback.module';
import {MeasurementRuleImmutableCutModule} from '../services/measurement-rule-immutable-cut.module';
import { Module } from '@nestjs/common';
import { AnalyticsCoreController } from '../domains/analytics-core/analytics-core.controller';
import { AnalyticsRuntimeModule } from './analytics-runtime.module';
import { OperatorFactController } from '../operator-facts/operator-fact.controller';
import { DashboardStreamController } from '../dashboard-stream/dashboard-stream.controller';

@Module({
  imports: [AnalyticsRuntimeModule, MeasurementRuleReadbackModule, MeasurementRuleImmutableCutModule],
  controllers: [AnalyticsCoreController, OperatorFactController, DashboardStreamController],
  exports: [AnalyticsRuntimeModule],
})
export class AnalyticsCoreModule {}
