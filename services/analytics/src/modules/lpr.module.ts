import { Module } from '@nestjs/common';
import { LprController } from '../domains/lpr/lpr.controller';
import { AnalyticsRuntimeModule } from './analytics-runtime.module';

@Module({
  imports: [AnalyticsRuntimeModule],
  controllers: [LprController],
})
export class LprModule {}
