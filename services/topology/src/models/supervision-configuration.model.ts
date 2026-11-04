import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'supervision_configuration_heads', versionKey: false })
export class SupervisionConfigurationHead {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) configId!: string;
  @Prop({ required: true }) revision!: number;
}
export const SupervisionConfigurationHeadSchema = SchemaFactory.createForClass(SupervisionConfigurationHead);
SupervisionConfigurationHeadSchema.index({ tenantId: 1, configId: 1 }, { unique: true });

@Schema({ collection: 'supervision_configuration_revisions', versionKey: false })
export class SupervisionConfigurationRevision {
  @Prop({ required: true, immutable: true }) tenantId!: string;
  @Prop({ required: true, immutable: true }) configId!: string;
  @Prop({ required: true, immutable: true }) revision!: number;
  @Prop({ required: true, immutable: true }) commandId!: string;
  @Prop({ required: true, immutable: true }) actorId!: string;
  @Prop({ required: true, immutable: true }) bodyHash!: string;
  @Prop({ type: Object, required: true, immutable: true }) configuration!: unknown;
  @Prop({ required: true, immutable: true }) createdAt!: Date;
}
export const SupervisionConfigurationRevisionSchema = SchemaFactory.createForClass(SupervisionConfigurationRevision);
SupervisionConfigurationRevisionSchema.index({ tenantId: 1, configId: 1, revision: 1 }, { unique: true });
SupervisionConfigurationRevisionSchema.index({ tenantId: 1, commandId: 1 }, { unique: true });
