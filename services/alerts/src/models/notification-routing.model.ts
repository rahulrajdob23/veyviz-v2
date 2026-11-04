import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type NotificationRoutingRecipient = {
  id: string;
  label: string;
  contact: string;
  channel: 'email' | 'whatsapp';
  locale?: 'en' | 'ar';
  i4Binding?: { principalId: string; consent: 'opted_in' | 'opted_out'; subscriptions?: { groupOpen: boolean; eventTypes: string[] } };
};

@Schema({
  collection: 'notification_routing',
  versionKey: false,
  timestamps: true,
})
export class NotificationRoutingEntity {
  @Prop({ required: true })
  tenantId!: string;

  @Prop({ type: [Object], default: [] })
  recipients!: NotificationRoutingRecipient[];

  @Prop({ type: [Object], default: [] })
  i4BindingAudit!: Array<{ commandId: string; recipientId: string; principalId: string; consent: 'opted_in' | 'opted_out'; subscriptions?: { groupOpen: boolean; eventTypes: string[] }; actorId: string; expectedRevision: number; recordedAt: Date }>;

  // Unversioned legacy books remain unavailable to the migrated decision writer.
  @Prop({ type: Number, min: 1, validate: Number.isSafeInteger })
  routingRevision?: number;

  @Prop({ type: Number })
  routingUseFence?: number;
}

export type NotificationRoutingDocument =
  HydratedDocument<NotificationRoutingEntity>;

export const NotificationRoutingSchema = SchemaFactory.createForClass(
  NotificationRoutingEntity,
);

NotificationRoutingSchema.index({ tenantId: 1 }, { unique: true });
