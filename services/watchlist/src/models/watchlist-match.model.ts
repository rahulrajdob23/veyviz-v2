import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { WatchlistRecognition } from '@veyviz/contracts/dist/watchlist-recognition-v1';

@Schema({ collection: 'watchlist_matches', versionKey: false, timestamps: true })
export class WatchlistMatchEntity {
  @Prop({ type: Object })
  directRecognition?: {
    inputHash: string;
    input: WatchlistRecognition;
    savedAt: Date;
    alertId: string;
    nextAttemptAt?: Date;
    attempt?: number;
  };

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  matchId!: string;

  @Prop({ required: true, index: true })
  personId!: string;

  @Prop({ type: String })
  classificationVersion?: string;

  @Prop({ type: String })
  classificationHash?: string;

  @Prop({ type: String })
  classificationOccurrenceId?: string;

  @Prop({ type: Date })
  classificationRecordedAt?: Date;

  @Prop({ required: true, type: Object })
  match!: Record<string, unknown>;

  @Prop({ required: true, index: true })
  occurredAt!: Date;
}

export const WatchlistMatchSchema = SchemaFactory.createForClass(WatchlistMatchEntity);

WatchlistMatchSchema.index({ tenantId: 1, matchId: 1 }, { unique: true });
WatchlistMatchSchema.index({ tenantId: 1, occurredAt: -1 });
WatchlistMatchSchema.index({ 'directRecognition.nextAttemptAt': 1 }, { sparse: true });
