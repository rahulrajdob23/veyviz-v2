import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ServiceClientRequestedPurpose =
  | 'alerts_ingest'
  | 'recordings_ingest'
  | 'lpr_recognitions_ingest'
  | 'watchlist_sync'
  | 'topology_sync'
  | 'calibration_readiness'
  | 'ai_rule_measurements_ingest'
  | 'forensics_callbacks'
  | 'self_cert_rotation';

export type ServiceClientPermissionModel =
  | 'legacy_full_runtime_bundle_v1'
  | 'scoped_runtime_bundle_v2';

export type ServiceClientAdminStatus = 'active' | 'bootstrap_blocked';

@Schema({
  collection: 'service_clients',
  versionKey: false,
  timestamps: true,
})
export class ServiceClientEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true, immutable: true })
  clientId!: string;

  @Prop({ required: true })
  displayName!: string;

  @Prop()
  description?: string;

  @Prop()
  vendor?: string;

  @Prop()
  owner?: string;

  @Prop()
  contactEmail?: string;

  @Prop()
  environment?: string;

  @Prop({
    type: [String],
    default: [],
    enum: [
      'alerts_ingest',
      'recordings_ingest',
      'lpr_recognitions_ingest',
      'watchlist_sync',
      'topology_sync',
      'calibration_readiness',
      'ai_rule_measurements_ingest',
      'forensics_callbacks',
      'self_cert_rotation',
    ],
  })
  requestedPurposes!: ServiceClientRequestedPurpose[];

  @Prop({
    required: true,
    default: 'scoped_runtime_bundle_v2',
    enum: ['legacy_full_runtime_bundle_v1', 'scoped_runtime_bundle_v2'],
  })
  permissionModel!: ServiceClientPermissionModel;

  @Prop({
    required: true,
    default: 'active',
    enum: ['active', 'bootstrap_blocked'],
    index: true,
  })
  adminStatus!: ServiceClientAdminStatus;

  @Prop()
  createdBy?: string;

  @Prop()
  updatedBy?: string;

  @Prop()
  lastBootstrapIssuedAt?: Date;
}

export type ServiceClientDocument = HydratedDocument<ServiceClientEntity>;
export const ServiceClientSchema = SchemaFactory.createForClass(ServiceClientEntity);

ServiceClientSchema.index({ tenantId: 1, clientId: 1 }, { unique: true });
