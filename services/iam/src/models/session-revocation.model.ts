import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'session_revocations', versionKey: false, timestamps: true })
export class SessionRevocationEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ index: true })
  sidHash?: string;

  @Prop({ index: true })
  jtiHash?: string;

  // Legacy fields are read-only compatibility for pre-hash revocation rows.
  @Prop({ index: true })
  sid?: string;

  @Prop({ index: true })
  jti?: string;

  @Prop({ required: true })
  revokedAt!: Date;

  @Prop()
  expiresAt?: Date;

  @Prop()
  @Prop()
  revokedByHash?: string;

  revokedBy?: string;

  @Prop()
  reason?: string;
}

export type SessionRevocationDocument = HydratedDocument<SessionRevocationEntity>;
export const SessionRevocationSchema = SchemaFactory.createForClass(SessionRevocationEntity);

SessionRevocationSchema.index({ tenantId: 1, sid: 1 });
SessionRevocationSchema.index({ tenantId: 1, jti: 1 });

SessionRevocationSchema.index({ tenantId: 1, sidHash: 1 });
SessionRevocationSchema.index({ tenantId: 1, jtiHash: 1 });
