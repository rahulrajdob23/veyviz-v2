import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'legal_acceptances', versionKey: false, timestamps: true })
export class LegalAcceptanceEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, enum: ['user', 'client', 'device'], index: true })
  principalType!: 'user' | 'client' | 'device';

  @Prop({ required: true, index: true })
  principalId!: string;

  @Prop({ index: true })
  email?: string;

  @Prop({ required: true, index: true })
  documentType!: string;

  @Prop({ required: true, index: true })
  documentVersion!: string;

  @Prop({ required: true, index: true })
  documentHash!: string;

  @Prop({ required: true, index: true })
  acceptedAt!: Date;

  @Prop()
  ipAddress?: string;

  @Prop()
  userAgent?: string;

  @Prop()
  requestId?: string;

  @Prop()
  sessionId?: string;
}

export type LegalAcceptanceDocument = HydratedDocument<LegalAcceptanceEntity>;

export const LegalAcceptanceSchema = SchemaFactory.createForClass(LegalAcceptanceEntity);

LegalAcceptanceSchema.index(
  {
    tenantId: 1,
    principalType: 1,
    principalId: 1,
    documentType: 1,
    documentVersion: 1,
    documentHash: 1,
  },
  { unique: true },
);
LegalAcceptanceSchema.index({ tenantId: 1, acceptedAt: -1 });
