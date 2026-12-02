import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'operations_ledger_settings', versionKey: false, timestamps: true })
export class OperationsLedgerSettingsEntity {
  @Prop({ required: true, unique: true, index: true })
  tenantId!: string;

  @Prop({ required: true, default: false, index: true })
  enabled!: boolean;

  @Prop({ type: [String], default: [] })
  enabledSiteIds!: string[];

  @Prop({ type: [String], default: [] })
  rulePacks!: string[];

  @Prop({ required: true, default: false })
  identityEnabled!: boolean;

  @Prop({ required: true, default: true })
  reportsEnabled!: boolean;

  @Prop({ type: Object })
  taskPolicy?: {
    revision: string;
    attendanceDueMs: number;
    acceptanceDueMs?: number;
    reminderMs?: number;
    escalationRoleId: string;
    transitionRoles: Record<string, string[]>;
    evidenceKinds: Record<string, string[]>;
  };

  @Prop()
  taskPolicyFence?: number;

  // Internal scheduler continuation; independent of the customer task policy.
  @Prop({ type: Object })
  taskDueCursor?: { dueAt: Date; eventId: string; sweepAsOf: Date };

  @Prop({ type: Object }) taskAcceptanceCursor?: { dueAt: Date; eventId: string; sweepAsOf: Date };
  @Prop() taskAcceptanceCursorVersion?: number;
  @Prop({ type: Object }) ticketV3AcceptanceCursor?: { dueAt: number; eventId: string; asOf: number };
  @Prop() ticketV3AcceptanceCursorVersion?: number;
  @Prop({ type: Object }) visitArrivalCursor?: { dueAt: Date; visitId: string; sweepAsOf: Date };
  @Prop() visitArrivalCursorVersion?: number;

  @Prop()
  taskDueCursorVersion?: number;

  @Prop({ required: true })
  updatedBy!: string;
}

export const OperationsLedgerSettingsSchema = SchemaFactory.createForClass(
  OperationsLedgerSettingsEntity,
);
