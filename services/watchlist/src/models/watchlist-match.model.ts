import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'watchlist_matches', versionKey: false, timestamps: true })
export class WatchlistMatchEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  matchId!: string;

  @Prop({ required: true, index: true })
  personId!: string;

  @Prop({ required: true, type: Object })
  match!: Record<string, unknown>;

  @Prop({ required: true, index: true })
  occurredAt!: Date;
}

export type WatchlistMatchDocument = HydratedDocument<WatchlistMatchEntity>;
export const WatchlistMatchSchema = SchemaFactory.createForClass(WatchlistMatchEntity);

WatchlistMatchSchema.index({ tenantId: 1, matchId: 1 }, { unique: true });
WatchlistMatchSchema.index({ tenantId: 1, occurredAt: -1 });
