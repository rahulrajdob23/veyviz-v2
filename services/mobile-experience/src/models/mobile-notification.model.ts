import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'mobile_notifications', versionKey: false, timestamps: true })
export class MobileNotificationEntity {
  @Prop({ required: true, unique: true, index: true })
  notificationId!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  sourceEventId!: string;

  @Prop({
    required: true,
    enum: [
      'alerts.alert.created',
      'reports.delivery.accepted',
      'reports.delivery.retrying',
      'reports.delivery.failed',
    ],
  })
  sourceEventType!:
    | 'alerts.alert.created'
    | 'reports.delivery.accepted'
    | 'reports.delivery.retrying'
    | 'reports.delivery.failed';

  @Prop({ required: true, enum: ['alerts', 'reports'] })
  sourceDomain!: 'alerts' | 'reports';

  @Prop({ required: true, enum: ['alert', 'report-delivery'] })
  resourceType!: 'alert' | 'report-delivery';

  @Prop({ required: true })
  resourceId!: string;

  @Prop({ index: true })
  cameraId?: string;

  // Present only for a requester-scoped report lifecycle notification.
  @Prop({ index: true })
  requesterHash?: string;

  @Prop({ index: true })
  siteId?: string;

  @Prop()
  floorId?: string;

  @Prop()
  zoneId?: string;

  @Prop()
  alertType?: string;

  @Prop()
  category?: string;

  @Prop({ required: true })
  severity!: string;

  @Prop({ required: true, index: true })
  occurredAt!: Date;

  @Prop({ required: true, index: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type MobileNotificationDocument = HydratedDocument<MobileNotificationEntity>;
export const MobileNotificationSchema = SchemaFactory.createForClass(MobileNotificationEntity);

MobileNotificationSchema.index(
  { tenantId: 1, sourceEventId: 1 },
  { name: 'mobile_notification_source_event_unique', unique: true },
);
MobileNotificationSchema.index(
  { tenantId: 1, occurredAt: -1, notificationId: -1 },
  { name: 'mobile_notification_cursor' },
);
MobileNotificationSchema.index(
  { tenantId: 1, cameraId: 1, occurredAt: -1 },
  { name: 'mobile_notification_camera_scope' },
);
MobileNotificationSchema.index(
  { tenantId: 1, requesterHash: 1, occurredAt: -1 },
  {
    name: 'mobile_notification_requester_scope',
    partialFilterExpression: { requesterHash: { $type: 'string' } },
  },
);
MobileNotificationSchema.index(
  { expiresAt: 1 },
  { name: 'mobile_notification_expiry_ttl', expireAfterSeconds: 0 },
);
