import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'watchlist_policies', versionKey: false, timestamps: true })
export class WatchlistPolicyEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  policyKey!: string;

  @Prop({ required: true, type: Object })
  policy!: Record<string, unknown>;

  @Prop({ required: true, default: 0 })
  revision!: number;

  @Prop({
    required: true,
    enum: ['pending', 'projecting', 'projected'],
    default: 'pending',
    index: true,
  })
  projectionStatus!: 'pending' | 'projecting' | 'projected';

  @Prop({ required: true, default: 0 })
  projectedRevision!: number;

  @Prop({ required: true, default: 0 })
  projectionAttemptCount!: number;

  @Prop({ index: true })
  projectionNextAttemptAt?: Date;

  /** Set once when a revision is persisted; never bumped by retries, so it anchors pending age. */
  @Prop()
  projectionRequestedAt?: Date;

  @Prop()
  projectionLeaseUntil?: Date;

  @Prop()
  projectionLastError?: string;
}

export type WatchlistPolicyDocument = HydratedDocument<WatchlistPolicyEntity>;
export const WatchlistPolicySchema = SchemaFactory.createForClass(WatchlistPolicyEntity);

WatchlistPolicySchema.index({ tenantId: 1, policyKey: 1 }, { unique: true });
WatchlistPolicySchema.index({ projectionStatus: 1, projectionNextAttemptAt: 1 });
