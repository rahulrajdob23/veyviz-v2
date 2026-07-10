import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { AiRuleCriteriaEntity, AiRuleCriteriaSchema } from '../models/ai-rule-criteria.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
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
} from '../models/camera-calibration-readiness.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import { OccupancyEventEntity, OccupancyEventSchema } from '../models/occupancy-event.model';
import {
  OccupancyCameraRollupEntity,
  OccupancyCameraRollupSchema,
} from '../models/occupancy-camera-rollup.model';
import { LiveStateEntity, LiveStateSchema } from '../models/livestate.model';
import { SiteEntity, SiteSchema } from '../models/site.model';
import { HeartbeatEntity, HeartbeatSchema } from '../models/heartbeat.model';
import { IamPermissionEntity, IamPermissionSchema } from '../models/iam-permission.model';
import { IamRoleEntity, IamRoleSchema } from '../models/iam-role.model';
import {
  IamRolePermissionEntity,
  IamRolePermissionSchema,
} from '../models/iam-role-permission.model';
import {
  IamPrincipalBindingEntity,
  IamPrincipalBindingSchema,
} from '../models/iam-principal-binding.model';
import { DeviceEntity, DeviceSchema } from '../models/device.model';
import {
  DeviceAgentBindingEntity,
  DeviceAgentBindingSchema,
} from '../models/device-agent-binding.model';
import {
  DeviceCameraBindingEntity,
  DeviceCameraBindingSchema,
} from '../models/device-camera-binding.model';
import {
  DeviceCertificateEntity,
  DeviceCertificateSchema,
} from '../models/device-certificate.model';
import {
  CertificateRevocationEntity,
  CertificateRevocationSchema,
} from '../models/certificate-revocation.model';
import {
  DeviceCertificateAuthorityEntity,
  DeviceCertificateAuthoritySchema,
} from '../models/device-certificate-authority.model';
import {
  DeviceBootstrapTokenEntity,
  DeviceBootstrapTokenSchema,
} from '../models/device-bootstrap-token.model';
import {
  ServiceClientBootstrapTokenEntity,
  ServiceClientBootstrapTokenSchema,
} from '../models/service-client-bootstrap-token.model';
import {
  ServiceClientCertificateAuthorityEntity,
  ServiceClientCertificateAuthoritySchema,
} from '../models/service-client-certificate-authority.model';
import {
  ServiceClientCertificateEntity,
  ServiceClientCertificateSchema,
} from '../models/service-client-certificate.model';
import { PolicyAuditEntity, PolicyAuditSchema } from '../models/policy-audit.model';
import {
  SessionRevocationEntity,
  SessionRevocationSchema,
} from '../models/session-revocation.model';
import {
  RuntimeConfigRefreshStateEntity,
  RuntimeConfigRefreshStateSchema,
} from '../models/runtime-config-refresh-state.model';
import {
  TopologySyncEventEntity,
  TopologySyncEventSchema,
} from '../models/topology-sync-event.model';
import { SyncCounterEntity, SyncCounterSchema } from '../models/sync-counter.model';
import {
  IntegrationSubscriptionEntity,
  IntegrationSubscriptionSchema,
} from '../models/integration-subscription.model';
import {
  ServiceClientRegistryEntity,
  ServiceClientRegistrySchema,
} from '../models/service-client-registry.model';
import {
  RedisPublisherAccessEntity,
  RedisPublisherAccessSchema,
} from '../models/redis-publisher-access.model';
import { LegalAcceptanceEntity, LegalAcceptanceSchema } from '../models/legal-acceptance.model';
import { LegalDocumentEntity, LegalDocumentSchema } from '../models/legal-document.model';
import { MobileDeviceEntity, MobileDeviceSchema } from '../models/mobile-device.model';
import {
  MobileNotificationEntity,
  MobileNotificationSchema,
} from '../models/mobile-notification.model';
import {
  MobilePushDeliveryJobEntity,
  MobilePushDeliveryJobSchema,
} from '../models/mobile-push-delivery-job.model';
import {
  MobileRecordingExportJobEntity,
  MobileRecordingExportJobSchema,
} from '../models/mobile-recording-export-job.model';
import { MobileSessionEntity, MobileSessionSchema } from '../models/mobile-session.model';
import {
  MobileUserPreferenceEntity,
  MobileUserPreferenceSchema,
} from '../models/mobile-user-preference.model';
import { MobileUserPinEntity, MobileUserPinSchema } from '../models/mobile-user-pin.model';
import {
  MobileIdempotencyKeyEntity,
  MobileIdempotencyKeySchema,
} from '../models/mobile-idempotency-key.model';

const MODEL_DEFINITIONS = [
  { name: CameraEntity.name, schema: CameraSchema },
  { name: AiRuleCriteriaEntity.name, schema: AiRuleCriteriaSchema },
  { name: CameraCalibrationEntity.name, schema: CameraCalibrationSchema },
  { name: CameraCalibrationFrameEntity.name, schema: CameraCalibrationFrameSchema },
  { name: CameraCalibrationReadinessEntity.name, schema: CameraCalibrationReadinessSchema },
  { name: ZoneEntity.name, schema: ZoneSchema },
  { name: AgentEntity.name, schema: AgentSchema },
  { name: OccupancyEventEntity.name, schema: OccupancyEventSchema },
  {
    name: OccupancyCameraRollupEntity.name,
    schema: OccupancyCameraRollupSchema,
  },
  { name: LiveStateEntity.name, schema: LiveStateSchema },
  { name: SiteEntity.name, schema: SiteSchema },
  { name: HeartbeatEntity.name, schema: HeartbeatSchema },
  { name: IamPermissionEntity.name, schema: IamPermissionSchema },
  { name: IamRoleEntity.name, schema: IamRoleSchema },
  { name: IamRolePermissionEntity.name, schema: IamRolePermissionSchema },
  { name: IamPrincipalBindingEntity.name, schema: IamPrincipalBindingSchema },
  { name: DeviceEntity.name, schema: DeviceSchema },
  { name: DeviceAgentBindingEntity.name, schema: DeviceAgentBindingSchema },
  { name: DeviceCameraBindingEntity.name, schema: DeviceCameraBindingSchema },
  { name: DeviceCertificateEntity.name, schema: DeviceCertificateSchema },
  { name: CertificateRevocationEntity.name, schema: CertificateRevocationSchema },
  { name: DeviceCertificateAuthorityEntity.name, schema: DeviceCertificateAuthoritySchema },
  { name: DeviceBootstrapTokenEntity.name, schema: DeviceBootstrapTokenSchema },
  {
    name: ServiceClientCertificateAuthorityEntity.name,
    schema: ServiceClientCertificateAuthoritySchema,
  },
  {
    name: ServiceClientCertificateEntity.name,
    schema: ServiceClientCertificateSchema,
  },
  {
    name: ServiceClientBootstrapTokenEntity.name,
    schema: ServiceClientBootstrapTokenSchema,
  },
  { name: PolicyAuditEntity.name, schema: PolicyAuditSchema },
  { name: SessionRevocationEntity.name, schema: SessionRevocationSchema },
  {
    name: RuntimeConfigRefreshStateEntity.name,
    schema: RuntimeConfigRefreshStateSchema,
  },
  {
    name: TopologySyncEventEntity.name,
    schema: TopologySyncEventSchema,
  },
  {
    name: SyncCounterEntity.name,
    schema: SyncCounterSchema,
  },
  {
    name: IntegrationSubscriptionEntity.name,
    schema: IntegrationSubscriptionSchema,
  },
  {
    name: ServiceClientRegistryEntity.name,
    schema: ServiceClientRegistrySchema,
  },
  {
    name: RedisPublisherAccessEntity.name,
    schema: RedisPublisherAccessSchema,
  },
  {
    name: LegalDocumentEntity.name,
    schema: LegalDocumentSchema,
  },
  {
    name: LegalAcceptanceEntity.name,
    schema: LegalAcceptanceSchema,
  },
  {
    name: MobileDeviceEntity.name,
    schema: MobileDeviceSchema,
  },
  {
    name: MobileNotificationEntity.name,
    schema: MobileNotificationSchema,
  },
  {
    name: MobilePushDeliveryJobEntity.name,
    schema: MobilePushDeliveryJobSchema,
  },
  {
    name: MobileRecordingExportJobEntity.name,
    schema: MobileRecordingExportJobSchema,
  },
  {
    name: MobileSessionEntity.name,
    schema: MobileSessionSchema,
  },
  {
    name: MobileUserPreferenceEntity.name,
    schema: MobileUserPreferenceSchema,
  },
  {
    name: MobileUserPinEntity.name,
    schema: MobileUserPinSchema,
  },
  {
    name: MobileIdempotencyKeyEntity.name,
    schema: MobileIdempotencyKeySchema,
  },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
