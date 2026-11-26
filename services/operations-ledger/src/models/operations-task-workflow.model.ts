import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { TicketingWorkflowClosurePolicyV3 } from '@veyviz/contracts/dist/ticketing-workflow-closure-v3';
import type { OperationsLedgerSettingsEntity } from './operations-ledger-settings.model';

/** Named policy heads are distinct from the legacy tenant singleton. */
@Schema({ collection: 'operations_task_workflows', versionKey: false })
export class OperationsTaskWorkflowEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) workflowId!: string;
  @Prop({ required: true }) name!: string;
  @Prop({ type: [String], required: true }) cameraIds!: string[];
  @Prop({ type: Object, required: true }) policy!: NonNullable<OperationsLedgerSettingsEntity['taskPolicy']>;
  @Prop({ type: Object, select: false }) ticketClosurePolicyV3?: TicketingWorkflowClosurePolicyV3;
  @Prop({ default: 0 }) policyFence!: number;
  @Prop({ required: true }) updatedBy!: string;
}
export const OperationsTaskWorkflowSchema = SchemaFactory.createForClass(OperationsTaskWorkflowEntity);
OperationsTaskWorkflowSchema.index({ tenantId: 1, workflowId: 1 }, { unique: true });
