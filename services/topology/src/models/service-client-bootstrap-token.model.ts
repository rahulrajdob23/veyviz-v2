import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'service_client_bootstrap_tokens',
  versionKey: false,
  timestamps: true,
})
export class ServiceClientBootstrapTokenEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  clientId!: string;

  @Prop({ required: true, index: true })
  tokenHash!: string;

  @Prop({ required: true, default: 'first-cert' })
  purpose!: string;

  @Prop()
  issuedBy?: string;

  @Prop({ required: true })
  expiresAt!: Date;

  @Prop()
  consumedAt?: Date;

  @Prop()
  consumedBy?: string;

  @Prop()
  consumedSourceIp?: string;

  @Prop()
  consumedUserAgent?: string;

  @Prop()
  invalidatedAt?: Date;

  @Prop()
  issuedSerial?: string;

  @Prop()
  csrFingerprint?: string;
}

export type ServiceClientBootstrapTokenDocument =
  HydratedDocument<ServiceClientBootstrapTokenEntity>;
export const ServiceClientBootstrapTokenSchema = SchemaFactory.createForClass(
  ServiceClientBootstrapTokenEntity,
);

ServiceClientBootstrapTokenSchema.index(
  { tenantId: 1, clientId: 1, tokenHash: 1 },
  { unique: true },
);
ServiceClientBootstrapTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
