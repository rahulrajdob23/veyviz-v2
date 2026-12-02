import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { OperationsGenericAlertSourceSchema } from '@veyviz/shared/dist/domain/operations-ledger';
import { IncidentTaskStatusV3ResultSchema, TicketTransitionV3Schema } from '@veyviz/contracts/dist/incident-task-context-v3';
import type { z } from 'zod';

const opening = TicketTransitionV3Schema.innerType().shape;
export const OperationsLedgerTicketV3Schema = IncidentTaskStatusV3ResultSchema.options[1].shape.task
  .omit({ eventVersion: true }).extend({
    incidentId: opening.incidentId,
    openingAlertId: opening.openingAlertId,
    sourceEventId: opening.sourceEventId,
  }).strict().refine(ticket => (ticket.state === 'unclaimed') === (ticket.assigneeId === null));
export type OperationsLedgerTicketV3 = z.infer<typeof OperationsLedgerTicketV3Schema>;

@Schema({ collection: 'operations_ledger_events', versionKey: false, timestamps: true })
export class OperationsLedgerEventEntity {
  @Prop({ type: Boolean })
  i5Managed?: boolean;

  @Prop({ type: Object })
  i5Materialization?: Record<string, unknown>;

  @Prop({ type: Object })
  i5IncidentBinding?: Record<string, unknown>;

  @Prop({ enum:['operations_rule','generic_alert'] })
  sourceKind?: 'operations_rule'|'generic_alert';

  @Prop({ type:Object })
  genericSource?: Record<string, unknown>;

  @Prop({ enum:['unverified','bounded'] })
  sourceTimeAssurance?: 'unverified'|'bounded';

  @Prop({ type:Date })
  sourceReceivedAt?: Date;

  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: function(this:OperationsLedgerEventEntity){return this.sourceKind!=='generic_alert';}, index: true })
  areaId?: string;

  @Prop({ required: function(this:OperationsLedgerEventEntity){return this.sourceKind!=='generic_alert';}, index: true })
  ruleId?: string;

  @Prop({ required: function(this:OperationsLedgerEventEntity){return this.sourceKind!=='generic_alert';}, index: true })
  rulePackId?: string;

  @Prop({ required: true })
  title!: string;

  @Prop({ required: function(this:OperationsLedgerEventEntity){return this.sourceKind!=='generic_alert';} })
  plainLanguageIssue?: string;

  @Prop({ required: function(this:OperationsLedgerEventEntity){return this.sourceKind!=='generic_alert';} })
  limitation?: string;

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

  @Prop({ type: Object, required: function(this:OperationsLedgerEventEntity){return this.sourceKind!=='generic_alert';} })
  evidenceHealth?: Record<string, unknown>;

  @Prop({ required: function(this:OperationsLedgerEventEntity){return this.sourceKind!=='generic_alert';} })
  financialBasisStatus?: string;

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

  @Prop()
  closureRecordingId?: string;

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

  @Prop({ type: Object, select: false })
  ticketV3?: OperationsLedgerTicketV3;
}

export const OperationsLedgerEventSchema = SchemaFactory.createForClass(
  OperationsLedgerEventEntity,
);
OperationsLedgerEventSchema.pre('validate',function(){
  if(this.sourceKind==='generic_alert'){
    if(this.areaId!==undefined||this.ruleId!==undefined||this.rulePackId!==undefined||!OperationsGenericAlertSourceSchema.safeParse(this.genericSource).success||
      !this.registryId||this.registryId!==this.cameraId||!this.sourceTimeAssurance||!this.sourceReceivedAt)
      this.invalidate('genericSource','Generic Alert identity is incomplete or contains rule-only fields');
  }else if(this.genericSource!==undefined||this.sourceTimeAssurance!==undefined||this.sourceReceivedAt!==undefined){
    this.invalidate('genericSource','Rule events cannot carry generic Alert identity');
  }
});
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
OperationsLedgerEventSchema.index({ tenantId: 1, 'ticketV3.acceptanceDueAt': 1, id: 1 }, {
  name: 'operations_ledger_ticket_v3_acceptance_due',
  partialFilterExpression: { 'ticketV3.acceptanceDueAt': { $type: 'number' } },
});
