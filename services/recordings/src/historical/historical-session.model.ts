import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HistoricalControlGrant, HistoricalOpenRequest, HistoricalSourceCapability } from '@veyviz/contracts/dist/recording-historical-session';

export type HistoricalSessionState = 'opening' | 'ready' | 'paused' | 'closing' | 'closed';

@Schema({ collection: 'recording_historical_sessions', versionKey: false, timestamps: true })
export class HistoricalSessionEntity {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) connectorId!: string;
  @Prop({ required: true }) principalBindingHash!: string;
  @Prop({ required: true }) idempotencyKeyHash!: string;
  @Prop({ required: true }) requestFingerprint!: string;
  @Prop({ required: true }) revision!: number;
  @Prop({ required: true }) slot!: number;
  @Prop({ required: true }) capacityLeaseActive!: boolean;
  @Prop({ required: true, enum: ['opening', 'ready', 'paused', 'closing', 'closed'] }) state!: HistoricalSessionState;
  @Prop({ required: true, type: Object }) request!: HistoricalOpenRequest;
  @Prop({ required: true, type: Object }) capability!: HistoricalSourceCapability;
  @Prop({ required: true, type: Object }) command!: HistoricalControlGrant;
  @Prop({ required: true }) leaseExpiresAt!: Date;
  @Prop({ required: true }) startupExpiresAt!: Date;
  @Prop() pausedAt?: Date;
  @Prop() lastAcknowledgedCommandId?: string;
  @Prop() sourceUtcMs?: number;
  @Prop() mediaPositionMs?: number;
  @Prop() closedAt?: Date;
  @Prop() reason?: string;
  @Prop() nextCleanupAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export const HistoricalSessionSchema = SchemaFactory.createForClass(HistoricalSessionEntity);
HistoricalSessionSchema.index({ tenantId: 1, id: 1 }, { unique: true, name: 'historical_session_identity' });
HistoricalSessionSchema.index({ tenantId: 1, principalBindingHash: 1, idempotencyKeyHash: 1 }, { unique: true, name: 'historical_session_request' });
HistoricalSessionSchema.index({ tenantId: 1, connectorId: 1, slot: 1 }, { unique: true, partialFilterExpression: { capacityLeaseActive: true }, name: 'historical_connector_slot' });
HistoricalSessionSchema.index({ capacityLeaseActive: 1, nextCleanupAt: 1, leaseExpiresAt: 1, id: 1 }, { name: 'historical_session_expiry' });
HistoricalSessionSchema.index({ state: 1, startupExpiresAt: 1, id: 1 }, { name: 'historical_session_startup' });
// Expiry queues reader cleanup; a TTL must never erase its last recovery binding.

