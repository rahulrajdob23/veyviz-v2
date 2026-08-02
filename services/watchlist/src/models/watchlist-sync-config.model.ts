import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'watchlist_sync_configs', versionKey: false, timestamps: true })
export class WatchlistSyncConfigEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  clientId!: string;

  @Prop({ required: true, type: Object })
  config!: Record<string, unknown>;
}

export const WatchlistSyncConfigSchema = SchemaFactory.createForClass(WatchlistSyncConfigEntity);

WatchlistSyncConfigSchema.index({ tenantId: 1, clientId: 1 }, { unique: true });
