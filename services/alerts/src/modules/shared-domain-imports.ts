import { AlertMediaUploadGrantEntity, AlertMediaUploadGrantSchema } from '../uploads/alert-media-upload-grant.model';
import { ConfigModule } from '@nestjs/config';
import { TaxonomyOperationEntity, TaxonomyOperationSchema } from '../models/taxonomy-operation.model';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import {
  AlertIncidentEntity,
  AlertIncidentSchema,
} from '../models/alert-incident.model';
import {
  AlertsIncidentJournalCursorEntity,
  AlertsIncidentJournalCursorSchema,
  AlertsIncidentJournalEntity,
  AlertsIncidentJournalSchema,
} from '../models/alerts-incident-journal.model';
import {
  AlertsIncidentChangeCursorEntity,
  AlertsIncidentChangeCursorSchema,
  AlertsIncidentChangeEntity,
  AlertsIncidentChangeSchema,
} from '../models/alerts-incident-change.model';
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
import { AlertTriageReceiptEntity, AlertTriageReceiptSchema, AlertTriageGenerationEntity, AlertTriageGenerationSchema } from '../models/alert-triage.model';
import { AlertPreferenceEntity, AlertPreferenceSchema, AlertPreferenceReceiptEntity, AlertPreferenceReceiptSchema } from '../models/alert-preference.model';
import { RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema } from '../response-policy/response-policy.store';

const MODEL_DEFINITIONS = [
  { name: AlertMediaUploadGrantEntity.name, schema: AlertMediaUploadGrantSchema },
  { name: RESPONSE_POLICY_MODEL, schema: ResponsePolicyRecordSchema },
  { name: AlertTriageReceiptEntity.name, schema: AlertTriageReceiptSchema },
  { name: AlertTriageGenerationEntity.name, schema: AlertTriageGenerationSchema },
  { name: AlertPreferenceEntity.name, schema: AlertPreferenceSchema },
  { name: AlertPreferenceReceiptEntity.name, schema: AlertPreferenceReceiptSchema },
  { name: TaxonomyOperationEntity.name, schema: TaxonomyOperationSchema },
  { name: AlertEntity.name, schema: AlertSchema },
  { name: AlertIncidentEntity.name, schema: AlertIncidentSchema },
  {
    name: AlertsIncidentJournalEntity.name,
    schema: AlertsIncidentJournalSchema,
  },
  {
    name: AlertsIncidentJournalCursorEntity.name,
    schema: AlertsIncidentJournalCursorSchema,
  },
  { name: AlertsIncidentChangeEntity.name, schema: AlertsIncidentChangeSchema },
  {
    name: AlertsIncidentChangeCursorEntity.name,
    schema: AlertsIncidentChangeCursorSchema,
  },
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
