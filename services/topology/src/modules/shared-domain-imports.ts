import { ConfigModule } from '@nestjs/config';
import { TaxonomyFenceEntity, TaxonomyFenceSchema } from '../models/taxonomy-fence.model';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { AiSyncReportEntity, AiSyncReportSchema } from '../models/ai-sync-report.model';
import { AiRuleCriteriaEntity, AiRuleCriteriaSchema } from '../models/ai-rule-criteria.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import {
  DrawingGeometryRevisionEntity,
  DrawingGeometryRevisionSchema,
  DrawingRuleRevisionEntity,
  DrawingRuleRevisionSchema,
  MeasurementBindingRevisionEntity,
  MeasurementBindingRevisionSchema,
  MeasurementConfigProjectionOutboxEntity,
  MeasurementConfigProjectionOutboxSchema,
} from '../models/drawing-revisions.model';
import {
  CameraCalibrationEntity,
  CameraCalibrationSchema,
} from '../models/camera-calibration.model';
import {
  CameraCalibrationFrameEntity,
  CameraCalibrationFrameSchema,
} from '../models/camera-calibration-frame.model';
import {
  CameraCalibrationReadinessEntity,
  CameraCalibrationReadinessSchema,
  CameraCalibrationAssignmentReadinessEntity, CameraCalibrationAssignmentReadinessSchema,
} from '../models/camera-calibration-readiness.model';
import { SiteEntity, SiteSchema } from '../models/site.model';
import { SyncCounterEntity, SyncCounterSchema } from '../models/sync-counter.model';
import {
  TopologySyncEventEntity,
  TopologySyncEventSchema,
} from '../models/topology-sync-event.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';

const MODEL_DEFINITIONS = [
  { name: TaxonomyFenceEntity.name, schema: TaxonomyFenceSchema },
  { name: AgentEntity.name, schema: AgentSchema },
  { name: AiSyncReportEntity.name, schema: AiSyncReportSchema },
  { name: AiRuleCriteriaEntity.name, schema: AiRuleCriteriaSchema },
  { name: CameraEntity.name, schema: CameraSchema },
  { name: CameraCalibrationEntity.name, schema: CameraCalibrationSchema },
  { name: CameraCalibrationFrameEntity.name, schema: CameraCalibrationFrameSchema },
  { name: CameraCalibrationReadinessEntity.name, schema: CameraCalibrationReadinessSchema },
  { name: CameraCalibrationAssignmentReadinessEntity.name, schema: CameraCalibrationAssignmentReadinessSchema },
  { name: DrawingGeometryRevisionEntity.name, schema: DrawingGeometryRevisionSchema },
  { name: MeasurementBindingRevisionEntity.name, schema: MeasurementBindingRevisionSchema },
  { name: DrawingRuleRevisionEntity.name, schema: DrawingRuleRevisionSchema },
  {
    name: MeasurementConfigProjectionOutboxEntity.name,
    schema: MeasurementConfigProjectionOutboxSchema,
  },
  { name: SiteEntity.name, schema: SiteSchema },
  { name: SyncCounterEntity.name, schema: SyncCounterSchema },
  { name: TopologySyncEventEntity.name, schema: TopologySyncEventSchema },
  { name: ZoneEntity.name, schema: ZoneSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
