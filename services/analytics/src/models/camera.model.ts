import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { CallbackWithoutResultAndOptionalError, HydratedDocument } from 'mongoose';

type CameraHealth = {
  status: 'healthy' | 'warning' | 'critical';
  lastStreamUp?: number;
};

type CameraStreamRuntime = {
  sdRunning?: boolean;
  aiHdRunning?: boolean;
  viewerHdRunning?: boolean;
  lastAppliedVersion?: number;
  lastPolicyAckAt?: number;
  lastError?: string;
};

@Schema({ collection: 'cameras', versionKey: false })
export class CameraEntity {
  @Prop({ required: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ index: true })
  zoneId?: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ type: [String], default: [] })
  labels!: string[];

  @Prop({ default: true })
  permitted!: boolean;

  @Prop()
  floorLabel?: string;

  @Prop()
  zoneLabel?: string;

  @Prop({ required: true })
  rtspUrl!: string;

  @Prop({ default: false })
  lnprEnabled!: boolean;

  @Prop({ default: false })
  gateControlEnabled!: boolean;

  @Prop({
    type: String,
    enum: ['entry', 'exit', 'bidirectional'],
    default: 'bidirectional',
  })
  lprFlowRole!: 'entry' | 'exit' | 'bidirectional';

  @Prop({ type: [String], default: [] })
  enabledAiRuleIntents?: string[];

  @Prop({ type: Object, default: undefined })
  streamRuntime?: CameraStreamRuntime;

  @Prop({
    type: {
      status: {
        type: String,
        enum: ['healthy', 'warning', 'critical'],
        default: 'healthy',
      },
      lastStreamUp: { type: Number },
    },
    default: undefined,
  })
  health?: CameraHealth;
}

export type CameraDocument = HydratedDocument<CameraEntity>;

export const CameraSchema = SchemaFactory.createForClass(CameraEntity);

CameraSchema.pre(
  'validate',
  function handleCompositeId(this: CameraDocument, next: CallbackWithoutResultAndOptionalError) {
    if (this.agentId) {
      this.agentId = this.agentId.trim();
    }
    if (this.cameraId) {
      this.cameraId = this.cameraId.trim();
    }
    if (this.zoneId) {
      this.zoneId = this.zoneId.trim();
    }
    if (this.floorLabel) {
      this.floorLabel = this.floorLabel.trim();
    }
    if (this.zoneLabel) {
      this.zoneLabel = this.zoneLabel.trim();
    }
    if (this.rtspUrl) {
      this.rtspUrl = this.rtspUrl.trim();
    } else {
      next(new Error('rtspUrl is required'));
      return;
    }
    if (typeof this.permitted !== 'boolean') {
      this.permitted = true;
    }

    if (!this.agentId) {
      next(new Error('agentId (floorId) is required'));
      return;
    }
    if (!this.cameraId) {
      if (this.id) {
        this.cameraId = this.id.includes('-')
          ? this.id.substring(this.id.indexOf('-') + 1)
          : this.id;
      } else {
        next(new Error('cameraId is required'));
        return;
      }
    }
    if (!this.id) {
      this.id = `${this.agentId}-${this.cameraId}`;
    }
    next();
  },
);

CameraSchema.index({ tenantId: 1, agentId: 1 });
CameraSchema.index({ tenantId: 1, id: 1 }, { unique: true });
CameraSchema.index({ tenantId: 1, agentId: 1, cameraId: 1 }, { unique: true });
CameraSchema.index({ tenantId: 1, siteId: 1 });
CameraSchema.index({ name: 'text' });
CameraSchema.index({ tenantId: 1, agentId: 1, zoneId: 1 });
