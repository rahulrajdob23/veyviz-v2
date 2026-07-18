import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  IAM_LIVE_READER_SECURITY_EVENT_TYPES,
  IAM_LIVE_READER_SECURITY_EVENT_VERSION,
  type LiveReaderAuthorizationChange,
  type LiveReaderPrincipalType,
  type LiveReaderSecurityEventType,
} from '../domain/live-reader-security-event';

export type LiveReaderSecurityOutboxStatus = 'pending' | 'claimed' | 'acked';

@Schema({ collection: 'iam_live_reader_security_outbox', versionKey: false, timestamps: true })
export class LiveReaderSecurityOutboxEntity {
  @Prop({ required: true, unique: true, index: true })
  eventId!: string;

  @Prop({ type: Number, required: true, enum: [IAM_LIVE_READER_SECURITY_EVENT_VERSION] })
  version!: typeof IAM_LIVE_READER_SECURITY_EVENT_VERSION;

  @Prop({ type: String, required: true, enum: IAM_LIVE_READER_SECURITY_EVENT_TYPES, index: true })
  type!: LiveReaderSecurityEventType;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  occurredAt!: Date;

  @Prop({ required: true, index: true })
  authzVersion!: number;

  @Prop({ required: true })
  reason!: string;

  @Prop({ type: String, enum: ['user', 'client', 'device'] })
  principalType?: LiveReaderPrincipalType;

  @Prop({ index: true })
  principalIdHash?: string;

  @Prop({ index: true })
  sidHash?: string;

  @Prop({ index: true })
  jtiHash?: string;

  @Prop({ type: String, enum: ['reduction', 'expansion'] })
  authorizationChange?: LiveReaderAuthorizationChange;

  @Prop({ type: [String], default: undefined })
  cameraIds?: string[];

  @Prop({ type: String, required: true, enum: ['pending', 'claimed', 'acked'], default: 'pending', index: true })
  status!: LiveReaderSecurityOutboxStatus;

  @Prop({ required: true, default: 0 })
  attempts!: number;

  @Prop({ required: true, default: () => new Date(), index: true })
  nextAttemptAt!: Date;

  @Prop()
  claimOwner?: string;

  @Prop({ index: true })
  claimExpiresAt?: Date;

  @Prop()
  lastErrorCode?: string;

  @Prop()
  streamPublishedAt?: Date;

  @Prop()
  signalingDrainedAt?: Date;

  @Prop()
  acknowledgedAt?: Date;
}

export type LiveReaderSecurityOutboxDocument = HydratedDocument<LiveReaderSecurityOutboxEntity>;
export const LiveReaderSecurityOutboxSchema = SchemaFactory.createForClass(
  LiveReaderSecurityOutboxEntity,
);

LiveReaderSecurityOutboxSchema.index(
  { status: 1, nextAttemptAt: 1, occurredAt: 1, authzVersion: 1, eventId: 1 },
  { name: 'iam_live_reader_security_outbox_dispatch' },
);
LiveReaderSecurityOutboxSchema.index(
  { tenantId: 1, principalIdHash: 1, authzVersion: 1 },
  { name: 'iam_live_reader_security_outbox_principal_order' },
);
