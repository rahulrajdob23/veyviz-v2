import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ _id: false, id: false, versionKey: false })
export class ReportRecipientSitesEntity {
  @Prop({ type: String, required: true })
  email!: string;

  @Prop({ type: [String], default: [] })
  siteIds!: string[];
}
const ReportRecipientSitesSchema = SchemaFactory.createForClass(ReportRecipientSitesEntity);

@Schema({ _id: false, id: false, versionKey: false })
export class ReportEmailDeliverySettingsEntity {
  @Prop({ type: Boolean, default: false })
  enabled!: boolean;

  @Prop({ type: [String], default: [] })
  recipients!: string[];

  @Prop({ type: [ReportRecipientSitesSchema], default: [] })
  recipientSites!: ReportRecipientSitesEntity[];

  @Prop({ type: Boolean, default: true })
  useConfiguredRecipients!: boolean;
}

export const ReportEmailDeliverySettingsSchema = SchemaFactory.createForClass(
  ReportEmailDeliverySettingsEntity,
);

@Schema({ _id: false, id: false, versionKey: false })
export class ReportDeliverySettingsEntity {
  @Prop({
    type: ReportEmailDeliverySettingsSchema,
    default: () => ({
      enabled: false,
      recipients: [],
      useConfiguredRecipients: true,
    }),
  })
  email!: ReportEmailDeliverySettingsEntity;
}

export const ReportDeliverySettingsSchema = SchemaFactory.createForClass(
  ReportDeliverySettingsEntity,
);

@Schema({ _id: false, id: false, versionKey: false })
export class ReportScheduleSettingsEntity {
  @Prop({ type: Boolean, default: false })
  enabled!: boolean;

  @Prop({ type: String, default: undefined })
  cron?: string;

  @Prop({ type: String, default: undefined })
  timezone?: string;
}

export const ReportScheduleSettingsSchema = SchemaFactory.createForClass(
  ReportScheduleSettingsEntity,
);

@Schema({ collection: 'report_settings', versionKey: false, timestamps: true })
export class ReportSettingsEntity {
  @Prop({ required: true })
  tenantId!: string;

  @Prop({ type: String, default: undefined })
  locale?: string;

  @Prop({ type: String, default: undefined })
  timezone?: string;

  @Prop({ type: [String], default: [] })
  emails!: string[];

  @Prop({
    type: ReportDeliverySettingsSchema,
    default: () => ({
      email: {
        enabled: false,
        recipients: [],
        useConfiguredRecipients: true,
      },
    }),
  })
  delivery!: ReportDeliverySettingsEntity;

  @Prop({ type: ReportScheduleSettingsSchema, default: undefined })
  schedule?: ReportScheduleSettingsEntity;

  @Prop({ type: Object, default: undefined })
  templateMetadata?: Record<string, unknown>;
}

export type ReportSettingsDocument = HydratedDocument<ReportSettingsEntity>;
export const ReportSettingsSchema =
  SchemaFactory.createForClass(ReportSettingsEntity);

ReportSettingsSchema.index({ tenantId: 1 }, { unique: true });
