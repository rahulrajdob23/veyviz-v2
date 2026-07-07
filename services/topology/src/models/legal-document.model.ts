import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'legal_documents', versionKey: false, timestamps: true })
export class LegalDocumentEntity {
  @Prop({ required: true, index: true })
  documentType!: string;

  @Prop({ required: true, index: true })
  version!: string;

  @Prop({ required: true, index: true })
  locale!: string;

  @Prop({ required: true })
  title!: string;

  @Prop({ required: true })
  content!: string;

  @Prop({ required: true, index: true })
  documentHash!: string;

  @Prop({ required: true, index: true })
  effectiveDate!: Date;

  @Prop({ default: true, index: true })
  requiredForProductAccess!: boolean;

  @Prop({ default: true, index: true })
  active!: boolean;
}

export type LegalDocumentDocument = HydratedDocument<LegalDocumentEntity>;

export const LegalDocumentSchema = SchemaFactory.createForClass(LegalDocumentEntity);

LegalDocumentSchema.index(
  { documentType: 1, version: 1, locale: 1 },
  { unique: true },
);
LegalDocumentSchema.index({
  locale: 1,
  active: 1,
  requiredForProductAccess: 1,
  effectiveDate: -1,
});
