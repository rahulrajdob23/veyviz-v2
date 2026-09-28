import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import {
  AlertIncidentEntity,
  AlertIncidentSchema,
} from '../models/alert-incident.model';
import {
  AlertsOutboxEventEntity,
  AlertsOutboxEventSchema,
} from '../models/alerts-outbox-event.model';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import { AlertTypeEntity, AlertTypeSchema } from '../models/alert-type.model';
import {
  NotificationRoutingEntity,
  NotificationRoutingSchema,
} from '../models/notification-routing.model';
import {
  DeliveryAttemptEntity,
  DeliveryAttemptSchema,
} from '../models/delivery-attempt.model';
import {
  DeliveryJobEntity,
  DeliveryJobSchema,
} from '../models/delivery-job.model';
import {
  ALERTS_OUTBOX_MODEL,
  AlertsWorkflowOutboxSchema,
} from '../workflow/alerts-outbox.store';

const MODEL_DEFINITIONS = [
  { name: AlertEntity.name, schema: AlertSchema },
  { name: AlertIncidentEntity.name, schema: AlertIncidentSchema },
  { name: AlertsOutboxEventEntity.name, schema: AlertsOutboxEventSchema },
  { name: CameraEntity.name, schema: CameraSchema },
  { name: ZoneEntity.name, schema: ZoneSchema },
  { name: AgentEntity.name, schema: AgentSchema },
  { name: AlertTypeEntity.name, schema: AlertTypeSchema },
  { name: NotificationRoutingEntity.name, schema: NotificationRoutingSchema },
  { name: DeliveryJobEntity.name, schema: DeliveryJobSchema },
  { name: DeliveryAttemptEntity.name, schema: DeliveryAttemptSchema },
  { name: ALERTS_OUTBOX_MODEL, schema: AlertsWorkflowOutboxSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
