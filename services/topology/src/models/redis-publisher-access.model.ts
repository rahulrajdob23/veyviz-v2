import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  REDIS_PUBLISHER_ALLOWED_STREAMS,
  REDIS_PUBLISHER_DEFAULT_COMMANDS,
  RedisPublisherAllowedCommand,
  RedisPublisherAllowedStream,
  RedisPublisherStatus,
} from '@veyviz/shared';

@Schema({
  collection: 'redis_publisher_access',
  versionKey: false,
  timestamps: true,
})
export class RedisPublisherAccessEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true, immutable: true })
  publisherId!: string;

  @Prop({ required: true })
  displayName!: string;

  @Prop()
  vendor?: string;

  @Prop()
  owner?: string;

  @Prop()
  contactEmail?: string;

  @Prop()
  environment?: string;

  @Prop({ required: true, enum: ['active', 'revoked'], default: 'active' })
  status!: RedisPublisherStatus;

  @Prop({ required: true, index: true })
  username!: string;

  @Prop({ required: true })
  passwordSha256Hex!: string;

  @Prop({
    type: [String],
    required: true,
    enum: REDIS_PUBLISHER_ALLOWED_STREAMS,
  })
  allowedStreams!: RedisPublisherAllowedStream[];

  @Prop({
    type: [String],
    required: true,
    default: REDIS_PUBLISHER_DEFAULT_COMMANDS,
    enum: REDIS_PUBLISHER_DEFAULT_COMMANDS,
  })
  allowedCommands!: RedisPublisherAllowedCommand[];

  @Prop({ required: true, default: 0 })
  redisDb!: number;

  @Prop()
  expiresAt?: Date;

  @Prop()
  createdBy?: string;

  @Prop()
  updatedBy?: string;

  @Prop()
  revokedAt?: Date;

  @Prop()
  revokedBy?: string;

  @Prop()
  lastRotatedAt?: Date;

  @Prop()
  lastRotatedBy?: string;
}

export type RedisPublisherAccessDocument =
  HydratedDocument<RedisPublisherAccessEntity>;
export const RedisPublisherAccessSchema = SchemaFactory.createForClass(
  RedisPublisherAccessEntity,
);

RedisPublisherAccessSchema.index(
  { tenantId: 1, publisherId: 1 },
  { unique: true },
);
RedisPublisherAccessSchema.index({ tenantId: 1, username: 1 }, { unique: true });
RedisPublisherAccessSchema.index({ tenantId: 1, status: 1, updatedAt: -1 });
