import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'operations_ledger_events', versionKey: false, timestamps: true })
export class OperationsLedgerEventEntity {
  @Prop({ type: Boolean })
  i5Managed?: boolean;

  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  areaId!: string;

  @Prop({ required: true, index: true })
  ruleId!: string;

  @Prop({ required: true, index: true })
  rulePackId!: string;

  @Prop({ required: true })
  title!: string;

  @Prop({ required: true })
  plainLanguageIssue!: string;

  @Prop({ required: true })
  limitation!: string;

  @Prop({ required: true, index: true })
  status!: string;

  @Prop({ required: true, index: true })
  occurredAt!: Date;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop()
  registryId?: string;

  @Prop()
  lineId?: string;

  @Prop()
  polygonId?: string;

  @Prop()
  calibrationVersion?: number;

  @Prop()
  topologyCursor?: string;

  @Prop({ type: Object, default: {} })
  measurement!: Record<string, unknown>;

  @Prop({ type: Object, required: true })
  evidenceHealth!: Record<string, unknown>;

  @Prop({ required: true })
  financialBasisStatus!: string;

  @Prop({ type: [String], default: [] })
  sourceEventIds!: string[];

  @Prop({ type: [String], default: [] })
  observationIds!: string[];

  @Prop()
  sourceStreamName?: string;

  @Prop()
  sourceMessageId?: string;

  @Prop({ index: true })
  sourceEventType?: string;

  @Prop()
  idempotencyKey?: string;

  @Prop({ type: Object, default: {} })
  evidenceRefs!: {
    snapshotObjectId?: string;
    clipObjectId?: string;
    recordingId?: string;
  };

  @Prop({ required: true, default: 'medium', index: true })
  priority!: string;

  @Prop({ required: true, default: 1 })
  version!: number;

  @Prop({ required: true, default: false, index: true })
  incidentLocked!: boolean;

  @Prop()
  lastUpdatedAt?: Date;

  @Prop()
  lastUpdatedBy?: string;

  @Prop({ type: Object, default: {} })
  review!: Record<string, unknown>;

  @Prop({ type: Object })
  task?: Record<string, unknown>;
}

export const OperationsLedgerEventSchema = SchemaFactory.createForClass(
  OperationsLedgerEventEntity,
);
OperationsLedgerEventSchema.index({ tenantId: 1, id: 1 }, { unique: true });
OperationsLedgerEventSchema.index({ tenantId: 1, siteId: 1, occurredAt: -1 });
OperationsLedgerEventSchema.index({ tenantId: 1, siteId: 1, areaId: 1, occurredAt: -1 });
OperationsLedgerEventSchema.index({ tenantId: 1, ruleId: 1, status: 1, occurredAt: -1 });
OperationsLedgerEventSchema.index({ tenantId: 1, sourceEventIds: 1, ruleId: 1 });
OperationsLedgerEventSchema.index({ tenantId: 1, 'task.state': 1, 'task.dueAt': 1 });
OperationsLedgerEventSchema.index({ tenantId: 1, 'task.dueAt': 1, id: 1 });
OperationsLedgerEventSchema.index({ tenantId: 1, 'task.policyRevision': 1, 'task.state': 1, 'task.dueAt': 1 });
OperationsLedgerEventSchema.index({ tenantId: 1, 'task.workflowId': 1, 'task.policyRevision': 1, 'task.state': 1, 'task.dueAt': 1 });
OperationsLedgerEventSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, sparse: true },
);

OperationsLedgerEventSchema.index({tenantId:1,'task.state':1,'task.nextAcceptanceCheckAt':1,id:1},{name:'operations_ledger_acceptance_due'});
