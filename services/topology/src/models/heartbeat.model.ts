import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

type HeartbeatLiveState = {
  camerasOnline?: number;
  status?: 'online' | 'degraded' | 'offline';
};

@Schema({ collection: 'heartbeats', versionKey: false })
export class HeartbeatEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop({ required: true, index: true })
  ts!: number;

  @Prop({ required: true, index: true })
  tsDate!: Date;

  @Prop({ index: true })
  deviceId?: string;

  @Prop()
  originProducerPrincipal?: string;

  @Prop({
    type: {
      camerasOnline: { type: Number, default: 0 },
      status: {
        type: String,
        enum: ['online', 'degraded', 'offline'],
        default: 'online',
      },
    },
    default: undefined,
  })
  live?: HeartbeatLiveState;
}

export type HeartbeatDocument = HydratedDocument<HeartbeatEntity>;

export const HeartbeatSchema = SchemaFactory.createForClass(HeartbeatEntity);
HeartbeatSchema.index({ tsDate: 1 }, { expireAfterSeconds: 172800 });
HeartbeatSchema.index({ tenantId: 1, agentId: 1, ts: -1 });
HeartbeatSchema.index({ tenantId: 1, deviceId: 1, ts: -1 });
