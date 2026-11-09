import { RecordingThumbnailJobEntity, RecordingThumbnailJobSchema } from '../thumbnails/recording-thumbnail-job.model';
import { RecordingUploadGrantEntity, RecordingUploadGrantSchema } from '../uploads/recording-upload-grant.model';
import { HistoricalSourceEntity, HistoricalSourceSchema } from '../historical/historical-source.model';
import { HistoricalSessionEntity, HistoricalSessionSchema } from '../historical/historical-session.model';
import { RecordingDeletionIntentEntity, RecordingDeletionIntentSchema } from '../models/recording-deletion-intent.model';
import { RecordingRetentionPolicyEntity, RecordingRetentionPolicySchema } from '../models/recording-retention-policy.model';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { RecordingSiteWriteBarrierEntity, RecordingSiteWriteBarrierSchema } from '../models/recording-site-write-barrier.model';
import {
  RecordingExportJobEntity,
  RecordingExportJobSchema,
} from '../models/recording-export-job.model';

const MODEL_DEFINITIONS = [
  { name: RecordingThumbnailJobEntity.name, schema: RecordingThumbnailJobSchema },
  { name: RecordingUploadGrantEntity.name, schema: RecordingUploadGrantSchema },
  { name: HistoricalSourceEntity.name, schema: HistoricalSourceSchema },
  { name: HistoricalSessionEntity.name, schema: HistoricalSessionSchema },
  { name: RecordingDeletionIntentEntity.name, schema: RecordingDeletionIntentSchema },
  { name: RecordingRetentionPolicyEntity.name, schema: RecordingRetentionPolicySchema },

  { name: RecordingEntity.name, schema: RecordingSchema },
  { name: RecordingSiteWriteBarrierEntity.name, schema: RecordingSiteWriteBarrierSchema },
  { name: RecordingExportJobEntity.name, schema: RecordingExportJobSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
