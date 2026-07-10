import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'mobile_sessions', versionKey: false, timestamps: true })
export class MobileSessionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ required: true, index: true })
  sessionId!: string;

  @Prop({ required: true, index: true })
  deviceId!: string;

  @Prop({ required: true })
  platform!: 'ios' | 'android' | 'web';

  @Prop({ required: true })
  appVersion!: string;

  @Prop()
  osVersion?: string;

  @Prop({ required: true })
  refreshTokenHash!: string;

  @Prop()
  accessExpiresAt?: Date;

  @Prop()
  refreshExpiresAt?: Date;

  @Prop({ index: true })
  revokedAt?: Date;

  @Prop()
  lastRefreshAt?: Date;

  @Prop()
  lastSeenAt?: Date;
}

export type MobileSessionDocument = HydratedDocument<MobileSessionEntity>;
export const MobileSessionSchema = SchemaFactory.createForClass(MobileSessionEntity);

MobileSessionSchema.index({ tenantId: 1, sessionId: 1 }, { unique: true });
MobileSessionSchema.index({ tenantId: 1, principalSub: 1, revokedAt: 1 });
MobileSessionSchema.index({ tenantId: 1, deviceId: 1, revokedAt: 1 });
MobileSessionSchema.index({ refreshExpiresAt: 1 }, { expireAfterSeconds: 0 });
