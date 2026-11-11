import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {VisitFollowUpBinding} from '@veyviz/contracts/dist/visit-follow-up-v1';

@Schema({ collection: 'operations_visits', versionKey: false, autoIndex: false, autoCreate: false })
export class OperationsVisitEntity {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) siteId!: string;
  @Prop({ required: true }) areaId!: string;
  @Prop({ type: String }) cameraRegistryId?: string;
  @Prop({ required: true }) visitRef!: string;
  @Prop({ type: String, default: null }) hostRef!: string | null;
  @Prop({ type: Number }) guestIdentityVersion?: 2;
  @Prop({ type: Boolean }) packagePresentAtArrival?: boolean;
  @Prop({ required: true }) expectedFrom!: Date;
  @Prop({ required: true }) expectedUntil!: Date;
  @Prop({ type: Object }) arrivalFollowUp?: { deadlineAt: Date; status: 'pending' | 'fulfilled' | 'missed'; cycleId: string; missedAt?: Date; binding?: VisitFollowUpBinding };
  @Prop({ required: true }) state!: 'expected' | 'arrived' | 'admitted' | 'denied' | 'departed';
  @Prop({ required: true }) version!: number;
  @Prop({ required: true }) updatedAt!: Date;
}

export const OperationsVisitSchema = SchemaFactory.createForClass(OperationsVisitEntity);
OperationsVisitSchema.index({ tenantId: 1, id: 1 }, { unique: true, name: 'visit_tenant_id' });
OperationsVisitSchema.index({ tenantId: 1, visitRef: 1 }, { unique: true, name: 'visit_tenant_ref' });
OperationsVisitSchema.index({ tenantId: 1, siteId: 1, areaId: 1, id: 1 }, { name: 'visit_scope_list' });
OperationsVisitSchema.index({ tenantId: 1, 'arrivalFollowUp.status': 1, 'arrivalFollowUp.deadlineAt': 1, id: 1 }, { name: 'visit_arrival_followup_due_v1' });
