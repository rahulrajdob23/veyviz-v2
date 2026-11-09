import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HistoricalSourceCapability } from '@veyviz/contracts/dist/recording-historical-session';

/** Short-lived signed source observations, not a second device or camera registry. */
@Schema({ collection: 'recording_historical_sources', versionKey: false })
export class HistoricalSourceEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) cameraResourceId!: string;
  @Prop({ required: true }) sourceId!: string;
  @Prop({ required: true }) connectorId!: string;
  @Prop({ required: true }) observedAt!: number;
  @Prop({ required: true }) expiresAt!: Date;
  @Prop({ required: true, type: Object }) capability!: HistoricalSourceCapability;
  @Prop({ required: true }) sourceProof!: string;
}
export const HistoricalSourceSchema = SchemaFactory.createForClass(HistoricalSourceEntity);
HistoricalSourceSchema.index({ tenantId: 1, cameraResourceId: 1, sourceId: 1 }, { unique: true, name: 'historical_source_identity' });
HistoricalSourceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'historical_source_observation_expiry' });
