import { Module } from '@nestjs/common';
import { AnalyticsHealthController } from '../health/analytics-health.controller';
import { AnalyticsCoreModule } from './analytics-core.module';
import { LprModule } from './lpr.module';

@Module({
  imports: [AnalyticsCoreModule, LprModule],
  controllers: [AnalyticsHealthController],
})
export class AnalyticsModule {}
