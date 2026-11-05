import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'operations_visits', versionKey: false, autoIndex: false, autoCreate: false })
export class OperationsVisitEntity {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) siteId!: string;
  @Prop({ required: true }) areaId!: string;
  @Prop({ type: String }) cameraRegistryId?: string;
  @Prop({ required: true }) visitRef!: string;
  @Prop({ type: String, default: null }) hostRef!: string | null;
  @Prop({ required: true }) expectedFrom!: Date;
  @Prop({ required: true }) expectedUntil!: Date;
  @Prop({ required: true }) state!: 'expected' | 'arrived' | 'admitted' | 'denied' | 'departed';
  @Prop({ required: true }) version!: number;
  @Prop({ required: true }) updatedAt!: Date;
}

export const OperationsVisitSchema = SchemaFactory.createForClass(OperationsVisitEntity);
OperationsVisitSchema.index({ tenantId: 1, id: 1 }, { unique: true, name: 'visit_tenant_id' });
OperationsVisitSchema.index({ tenantId: 1, visitRef: 1 }, { unique: true, name: 'visit_tenant_ref' });
OperationsVisitSchema.index({ tenantId: 1, siteId: 1, areaId: 1, id: 1 }, { name: 'visit_scope_list' });
