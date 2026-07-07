import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'service_client_certificates',
  versionKey: false,
  timestamps: true,
})
export class ServiceClientCertificateEntity {
  @Prop({ required: true, index: true })
  serial!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  clientId!: string;

  @Prop({ required: true })
  issuer!: string;

  @Prop({ required: true })
  validFrom!: Date;

  @Prop({ required: true })
  validTo!: Date;

  @Prop()
  fingerprint?: string;

  @Prop()
  csrFingerprint?: string;

  @Prop()
  publicKeyFingerprint?: string;

  @Prop({ required: true })
  certificatePem!: string;

  @Prop({ type: [String], default: [] })
  certificateChainPem!: string[];

  @Prop()
  revokedAt?: Date;
}

export type ServiceClientCertificateDocument = HydratedDocument<ServiceClientCertificateEntity>;
export const ServiceClientCertificateSchema = SchemaFactory.createForClass(
  ServiceClientCertificateEntity,
);

ServiceClientCertificateSchema.index({ tenantId: 1, serial: 1 }, { unique: true });
ServiceClientCertificateSchema.index({ tenantId: 1, clientId: 1, revokedAt: 1 });
