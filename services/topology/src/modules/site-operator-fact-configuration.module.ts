import {RuntimeConfigBoundaryModule} from './runtime-config-boundary.module';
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
import { DerivedMeasurementConfigurationService } from '../services/derived-measurement-configuration.service';
import { CameraCalibrationEntity, CameraCalibrationSchema } from '../models/camera-calibration.model';
import { CameraCalibrationReadinessEntity, CameraCalibrationReadinessSchema, CameraCalibrationAssignmentReadinessEntity, CameraCalibrationAssignmentReadinessSchema } from '../models/camera-calibration-readiness.model';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import { MeasurementConfigProjectionOutboxEntity, MeasurementConfigProjectionOutboxSchema } from '../models/drawing-revisions.model';

@Module({
  imports: [
    RuntimeConfigBoundaryModule,
    MongoModule,
    MongooseModule.forFeature([
      { name: CameraEntity.name, schema: CameraSchema },
      { name: AgentEntity.name, schema: AgentSchema },
      { name: ZoneEntity.name, schema: ZoneSchema },
      { name: CameraCalibrationEntity.name, schema: CameraCalibrationSchema },
      { name: CameraCalibrationReadinessEntity.name, schema: CameraCalibrationReadinessSchema },
      { name: CameraCalibrationAssignmentReadinessEntity.name, schema: CameraCalibrationAssignmentReadinessSchema },
      { name: MeasurementConfigProjectionOutboxEntity.name, schema: MeasurementConfigProjectionOutboxSchema },
      {
        name: SiteOperatorFactConfigurationEntity.name,
        schema: SiteOperatorFactConfigurationSchema,
      },
      { name: SiteEntity.name, schema: SiteSchema },
    ]),
  ],
  providers: [SiteOperatorFactConfigurationService, DerivedMeasurementConfigurationService],
  exports: [MongooseModule, SiteOperatorFactConfigurationService, DerivedMeasurementConfigurationService],
})
export class SiteOperatorFactConfigurationModule {}
