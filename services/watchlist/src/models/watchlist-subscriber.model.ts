import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'watchlist_subscribers', versionKey: false, timestamps: true })
export class WatchlistSubscriberEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  subscriberId!: string;

  @Prop({ required: true, type: Object })
  subscriber!: Record<string, unknown>;
}

export const WatchlistSubscriberSchema = SchemaFactory.createForClass(WatchlistSubscriberEntity);

WatchlistSubscriberSchema.index({ tenantId: 1, subscriberId: 1 }, { unique: true });
