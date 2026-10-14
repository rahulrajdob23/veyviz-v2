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
  { name: RecordingEntity.name, schema: RecordingSchema },
  { name: RecordingSiteWriteBarrierEntity.name, schema: RecordingSiteWriteBarrierSchema },
  { name: RecordingExportJobEntity.name, schema: RecordingExportJobSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
