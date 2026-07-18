import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LprController } from '../domains/lpr/lpr.controller';
import { AnalyticsRuntimeModule } from './analytics-runtime.module';
import { LprSummaryFactService } from '../domains/lpr/lpr-summary-fact.service';
import {
  LprAnalyticsSummaryFactEntity,
  LprAnalyticsSummaryFactSchema,
} from '../models/lpr-analytics-summary-fact.model';

@Module({
  imports: [
    AnalyticsRuntimeModule,
    MongooseModule.forFeature([
      { name: LprAnalyticsSummaryFactEntity.name, schema: LprAnalyticsSummaryFactSchema },
    ]),
  ],
  controllers: [LprController],
  providers: [LprSummaryFactService],
})
export class LprModule {}
