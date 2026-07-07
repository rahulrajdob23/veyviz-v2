import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { CallbackWithoutResultAndOptionalError, HydratedDocument } from 'mongoose';

type CameraHealth = {
  status: 'healthy' | 'warning' | 'critical';
  lastStreamUp?: number;
};

type CameraStreamPolicy = {
  sdEnabled?: boolean;
  aiHdEnabled?: boolean;
  version?: number;
  updatedAt?: number;
  updatedBy?: string;
};

type CameraStreamRuntime = {
  sdRunning?: boolean;
  aiHdRunning?: boolean;
  viewerHdRunning?: boolean;
  lastAppliedVersion?: number;
  lastPolicyAckAt?: number;
  lastError?: string;
};

type CameraCapabilityAudit = {
  enabled?: boolean;
  updatedAt?: number;
  updatedBy?: string;
  updatedBySubject?: string;
};

type CameraFlowRole = 'entry' | 'exit' | 'bidirectional';

type CameraFlowRoleAudit = {
  flowRole?: CameraFlowRole;
  updatedAt?: number;
  updatedBy?: string;
  updatedBySubject?: string;
};

type CameraAiRuleIntent =
  | 'entry_line'
  | 'exit_line'
  | 'passage_line'
  | 'count_zone'
  | 'queue_zone'
  | 'dwell_zone'
  | 'restricted_zone'
  | 'lpr_gate';

type CameraAiRuleIntentsAudit = {
  intents?: CameraAiRuleIntent[];
  updatedAt?: number;
  updatedBy?: string;
  updatedBySubject?: string;
};

@Schema({ collection: 'cameras', versionKey: false })
export class CameraEntity {
  @Prop({ required: true, index: true })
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
  lprFlowRole!: CameraFlowRole;

  @Prop({
    type: [String],
    enum: [
      'entry_line',
      'exit_line',
      'passage_line',
      'count_zone',
      'queue_zone',
      'dwell_zone',
      'restricted_zone',
      'lpr_gate',
    ],
    default: [],
  })
  enabledAiRuleIntents!: CameraAiRuleIntent[];

  @Prop({
    type: {
      enabled: { type: Boolean },
      updatedAt: { type: Number },
      updatedBy: { type: String },
      updatedBySubject: { type: String },
    },
    default: undefined,
  })
  lnprConfig?: CameraCapabilityAudit;

  @Prop({
    type: {
      enabled: { type: Boolean },
      updatedAt: { type: Number },
      updatedBy: { type: String },
      updatedBySubject: { type: String },
    },
    default: undefined,
  })
  gateControlConfig?: CameraCapabilityAudit;

  @Prop({
    type: {
      flowRole: {
        type: String,
        enum: ['entry', 'exit', 'bidirectional'],
      },
      updatedAt: { type: Number },
      updatedBy: { type: String },
      updatedBySubject: { type: String },
    },
    default: undefined,
  })
  lprFlowRoleConfig?: CameraFlowRoleAudit;

  @Prop({
    type: {
      intents: {
        type: [String],
        enum: [
          'entry_line',
          'exit_line',
          'passage_line',
          'count_zone',
          'queue_zone',
          'dwell_zone',
          'restricted_zone',
          'lpr_gate',
        ],
      },
      updatedAt: { type: Number },
      updatedBy: { type: String },
      updatedBySubject: { type: String },
    },
    default: undefined,
  })
  aiRuleIntentsConfig?: CameraAiRuleIntentsAudit;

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

  @Prop({
    type: {
      sdEnabled: { type: Boolean },
      aiHdEnabled: { type: Boolean },
      version: { type: Number },
      updatedAt: { type: Number },
      updatedBy: { type: String },
    },
    default: undefined,
  })
  streamPolicy?: CameraStreamPolicy;

  @Prop({
    type: {
      sdRunning: { type: Boolean },
      aiHdRunning: { type: Boolean },
      viewerHdRunning: { type: Boolean },
      lastAppliedVersion: { type: Number },
      lastPolicyAckAt: { type: Number },
      lastError: { type: String },
    },
    default: undefined,
  })
  streamRuntime?: CameraStreamRuntime;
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
