import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';

const MODEL_DEFINITIONS = [
  { name: RecordingEntity.name, schema: RecordingSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
