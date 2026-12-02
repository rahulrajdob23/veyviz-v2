import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

export type WatchlistWithdrawal = {
  personId: string;
  eventId: string;
  occurredAt: string;
  status: 'pending' | 'projecting' | 'projected';
  attemptCount: number;
  nextAttemptAt: Date;
  leaseUntil?: Date;
  cursor?: string;
};

@Schema({ collection: 'watchlist_people', versionKey: false, timestamps: true })
export class WatchlistPersonEntity {
  @Prop({ type: Number })
  recognitionWrites?: number;

  @Prop({ type: Date })
  recognitionDisabledAt?: Date;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  personId!: string;

  @Prop({ required: true, type: Object })
  person!: Record<string, unknown>;

  @Prop({ type: [Object], default: [] })
  faces!: Array<Record<string, unknown>>;

  @Prop({ type: Object })
  withdrawal?: WatchlistWithdrawal;
}

export const WatchlistPersonSchema = SchemaFactory.createForClass(WatchlistPersonEntity);

WatchlistPersonSchema.index({ tenantId: 1, personId: 1 }, { unique: true });
WatchlistPersonSchema.index({ tenantId: 1, updatedAt: -1 });
WatchlistPersonSchema.index({ 'withdrawal.status': 1, 'withdrawal.nextAttemptAt': 1 });
