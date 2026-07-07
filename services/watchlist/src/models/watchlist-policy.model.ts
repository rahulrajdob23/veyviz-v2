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
}

export type WatchlistPolicyDocument = HydratedDocument<WatchlistPolicyEntity>;
export const WatchlistPolicySchema = SchemaFactory.createForClass(WatchlistPolicyEntity);

WatchlistPolicySchema.index({ tenantId: 1, policyKey: 1 }, { unique: true });
