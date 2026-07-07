import { Module } from '@nestjs/common';
import { AnalyticsCoreController } from '../domains/analytics-core/analytics-core.controller';
import { AnalyticsRuntimeModule } from './analytics-runtime.module';

@Module({
  imports: [AnalyticsRuntimeModule],
  controllers: [AnalyticsCoreController],
  exports: [AnalyticsRuntimeModule],
})
export class AnalyticsCoreModule {}
