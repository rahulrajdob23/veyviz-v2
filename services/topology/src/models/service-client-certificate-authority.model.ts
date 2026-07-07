import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'service_client_certificate_authorities',
  versionKey: false,
  timestamps: true,
})
export class ServiceClientCertificateAuthorityEntity {
  @Prop({ required: true })
  tenantId!: string;

  @Prop({ required: true })
  certPem!: string;

  @Prop({ required: true })
  keyPem!: string;

  @Prop()
  issuerCommonName?: string;

  @Prop({ default: false })
  generated!: boolean;
}

export type ServiceClientCertificateAuthorityDocument =
  HydratedDocument<ServiceClientCertificateAuthorityEntity>;
export const ServiceClientCertificateAuthoritySchema = SchemaFactory.createForClass(
  ServiceClientCertificateAuthorityEntity,
);

ServiceClientCertificateAuthoritySchema.index({ tenantId: 1 }, { unique: true });
