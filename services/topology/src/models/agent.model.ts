import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

type AgentCapabilities = {
  codecs?: string[];
  webrtc?: {
    stun: boolean;
    turn: boolean;
  };
};

@Schema({ collection: 'agents', versionKey: false })
export class AgentEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  name!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  lastSeen!: number;

  @Prop({
    type: {
      codecs: { type: [String] },
      webrtc: {
        stun: { type: Boolean, default: true },
        turn: { type: Boolean, default: false },
      },
    },
  })
  capabilities?: AgentCapabilities;

  @Prop()
  version?: string;

  @Prop()
  capacity?: number;
}

export type AgentDocument = HydratedDocument<AgentEntity>;

export const AgentSchema = SchemaFactory.createForClass(AgentEntity);

AgentSchema.index({ tenantId: 1, siteId: 1 });
AgentSchema.index({ lastSeen: -1 });
AgentSchema.index({ name: 'text' });
AgentSchema.index({ tenantId: 1, id: 1 }, { unique: true });
