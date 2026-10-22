import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

type StreamRuntime = {
  healthState?:
    | 'idle'
    | 'starting'
    | 'streaming'
    | 'stream_fault'
    | 'offline'
    | 'status_unavailable';
  sdRunning?: boolean;
  aiHdRunning?: boolean;
  viewerHdRunning?: boolean;
  lastAppliedVersion?: number;
  lastPolicyAckAt?: number;
  lastError?: string;
  viewerPeer?: {
    version?: number;
    variants?: Array<'sd' | 'hd_source'>;
    routes?: Array<'p2p' | 'turn'>;
    variantReady?: { sd?: boolean; hd_source?: boolean };
    running: boolean;
    ready: boolean;
    bootId?: string;
    configVersion?: string;
    signalingScope?: 'camera';
    reportedAt: number;
  };
  directFeed?: {
    active?: boolean;
    running?: boolean;
    bindHost?: string;
    rtspPort?: number;
    lastError?: string;
    lastErrorDetail?: string;
    appliedClients?: string[];
    lastTicketAcceptedAt?: number;
    lastDenyReason?: string;
    authHeartbeatAt?: number;
    authSessions?: number;
    kickedTotal?: number;
    controlPlaneAgeSec?: number;
    jwksKid?: string;
  };
};

@Schema({ collection: 'live_states', versionKey: false })
export class LiveStateEntity {
  @Prop({ required: true })
  cameraId!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop({ required: true })
  status!: 'online' | 'degraded' | 'offline';

  @Prop({ index: true })
  deviceId?: string;

  @Prop({ default: 0 })
  fps!: number;

  @Prop({ default: 0 })
  alertsInLastMin!: number;

  @Prop({ type: Object, default: undefined })
  streamRuntime?: StreamRuntime;

  @Prop({ type: Number })
  lastFrameAt?: number;

  @Prop({ default: 0, index: true })
  updatedAt!: number;
}

export type LiveStateDocument = HydratedDocument<LiveStateEntity>;
export const LiveStateSchema = SchemaFactory.createForClass(LiveStateEntity);

LiveStateSchema.index({ tenantId: 1, status: 1 });
LiveStateSchema.index(
  { tenantId: 1, cameraId: 1 },
  { name: 'tenantId_1_cameraId_1_unique', unique: true },
);
