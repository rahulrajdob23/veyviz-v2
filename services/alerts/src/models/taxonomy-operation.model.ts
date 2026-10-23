import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'taxonomy_operations', versionKey: false, minimize: false })
export class TaxonomyOperationEntity {
  @Prop({ type: String }) _id!: string;
  @Prop({ required: true, index: true }) tenantId!: string;
  @Prop({ type: [String], required: true }) keys!: string[];
  @Prop({ required: true }) kind!: string;
  @Prop({ type: Object, required: true }) expected!: Record<string, unknown>;
  @Prop({ type: Object }) patch?: Record<string, unknown>;
  @Prop({ required: true }) status!: string;
  @Prop({ type: Object }) result?: Record<string, unknown>;
  @Prop() finishedAt?: Date;
  @Prop() nextAttemptAt?: Date;
  @Prop({ default: 0 }) attempts?: number;
}
export const TaxonomyOperationSchema = SchemaFactory.createForClass(TaxonomyOperationEntity);
TaxonomyOperationSchema.index({ finishedAt: 1, nextAttemptAt: 1 });
