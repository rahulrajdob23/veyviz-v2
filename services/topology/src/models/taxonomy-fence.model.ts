import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/** Key fences and immutable operation receipts share this owner-local collection. */
@Schema({ collection: 'taxonomy_fences', versionKey: false })
export class TaxonomyFenceEntity {
  @Prop({ type: String }) _id!: string;
  @Prop({ required: true, index: true }) tenantId!: string;
  @Prop() operationId?: string;
  @Prop({ type: [String] }) keys?: string[];
  @Prop() status?: string;
  @Prop() revision?: number;
  @Prop() pendingOperationId?: string;
}
export const TaxonomyFenceSchema = SchemaFactory.createForClass(TaxonomyFenceEntity);
