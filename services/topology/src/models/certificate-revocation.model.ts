import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'certificate_revocations', versionKey: false, timestamps: true })
export class CertificateRevocationEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  serial!: string;

  @Prop({ required: true })
  reason!: string;

  @Prop()
  revokedBy?: string;

  @Prop({ required: true })
  revokedAt!: Date;
}

export type CertificateRevocationDocument = HydratedDocument<CertificateRevocationEntity>;
export const CertificateRevocationSchema = SchemaFactory.createForClass(CertificateRevocationEntity);

CertificateRevocationSchema.index({ tenantId: 1, serial: 1 }, { unique: true });
