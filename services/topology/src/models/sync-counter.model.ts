import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'sync_counters', versionKey: false })
export class SyncCounterEntity {
  @Prop({ required: true })
  _id!: string;

  @Prop({ required: true, default: 0 })
  nextSeq!: number;

  @Prop({ required: true, default: Date.now })
  updatedAt!: Date;
}

export type SyncCounterDocument = HydratedDocument<SyncCounterEntity>;

export const SyncCounterSchema = SchemaFactory.createForClass(SyncCounterEntity);
