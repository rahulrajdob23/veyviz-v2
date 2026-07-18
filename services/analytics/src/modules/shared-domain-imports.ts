import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { MongoModule } from '../config/mongo.module';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { HeartbeatEntity, HeartbeatSchema } from '../models/heartbeat.model';
import { LiveStateEntity, LiveStateSchema } from '../models/live-state.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { LnprEventEntity, LnprEventSchema } from '../models/lnpr-event.model';
import { LprPurposeEntity, LprPurposeSchema } from '../models/lpr-purpose.model';
import { LprVehiclePolicyEntity, LprVehiclePolicySchema } from '../models/lpr-vehicle-policy.model';
import { LprVisitSessionEntity, LprVisitSessionSchema } from '../models/lpr-visit-session.model';
import { PerimeterEntity, PerimeterSchema } from '../models/perimeter.model';
import { PerimeterEventEntity, PerimeterEventSchema } from '../models/perimeter-event.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import {
  DASHBOARD_PROJECTION_MODEL,
  DashboardReadModelProjectionSchema,
} from '../services/dashboard-projection.store';

const ANALYTICS_MODEL_DEFINITIONS = [
  { name: AlertEntity.name, schema: AlertSchema },
  { name: CameraEntity.name, schema: CameraSchema },
  { name: ZoneEntity.name, schema: ZoneSchema },
  { name: AgentEntity.name, schema: AgentSchema },
  { name: HeartbeatEntity.name, schema: HeartbeatSchema },
  { name: LiveStateEntity.name, schema: LiveStateSchema },
  { name: PerimeterEntity.name, schema: PerimeterSchema },
  { name: PerimeterEventEntity.name, schema: PerimeterEventSchema },
  { name: LnprEventEntity.name, schema: LnprEventSchema },
  { name: LprVisitSessionEntity.name, schema: LprVisitSessionSchema },
  { name: LprVehiclePolicyEntity.name, schema: LprVehiclePolicySchema },
  { name: LprPurposeEntity.name, schema: LprPurposeSchema },
  { name: DASHBOARD_PROJECTION_MODEL, schema: DashboardReadModelProjectionSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  ScheduleModule.forRoot(),
  MongoModule,
  MongooseModule.forFeature(ANALYTICS_MODEL_DEFINITIONS),
];
