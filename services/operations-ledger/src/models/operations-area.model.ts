import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'operations_areas', versionKey: false, timestamps: true })
export class OperationsAreaEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ required: true, index: true })
  areaType!: string;

  @Prop({ type: [String], default: [] })
  cameraIds!: string[];

  @Prop({ type: [Object], default: [] })
  drawingRefs!: Record<string, unknown>[];

  @Prop({ type: [String], default: [] })
  enabledRulePackIds!: string[];

  @Prop({ required: true, default: true, index: true })
  enabled!: boolean;

  @Prop({ type: Object, select: false })
  ticketingRoutingV3?: { revision: string; registryIds: string[]; membershipDigest: string };
}

export const OperationsAreaSchema = SchemaFactory.createForClass(OperationsAreaEntity);
OperationsAreaSchema.index({ tenantId: 1, id: 1 }, { unique: true });
OperationsAreaSchema.index({ tenantId: 1, siteId: 1, enabled: 1 });
