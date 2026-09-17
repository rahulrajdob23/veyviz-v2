import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import {
  SiteOperatorFactConfigurationEntity,
  SiteOperatorFactConfigurationSchema,
} from '../models/site-operator-fact-configuration.model';
import { SiteEntity, SiteSchema } from '../models/site.model';
import { SiteOperatorFactConfigurationService } from '../services/site-operator-fact-configuration.service';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([
      { name: CameraEntity.name, schema: CameraSchema },
      {
        name: SiteOperatorFactConfigurationEntity.name,
        schema: SiteOperatorFactConfigurationSchema,
      },
      { name: SiteEntity.name, schema: SiteSchema },
    ]),
  ],
  providers: [SiteOperatorFactConfigurationService],
  exports: [MongooseModule, SiteOperatorFactConfigurationService],
})
export class SiteOperatorFactConfigurationModule {}
