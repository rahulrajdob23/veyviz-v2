import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'watchlist_people', versionKey: false, timestamps: true })
export class WatchlistPersonEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  personId!: string;

  @Prop({ required: true, type: Object })
  person!: Record<string, unknown>;

  @Prop({ type: [Object], default: [] })
  faces!: Array<Record<string, unknown>>;
}

export type WatchlistPersonDocument = HydratedDocument<WatchlistPersonEntity>;
export const WatchlistPersonSchema = SchemaFactory.createForClass(WatchlistPersonEntity);

WatchlistPersonSchema.index({ tenantId: 1, personId: 1 }, { unique: true });
WatchlistPersonSchema.index({ tenantId: 1, updatedAt: -1 });
