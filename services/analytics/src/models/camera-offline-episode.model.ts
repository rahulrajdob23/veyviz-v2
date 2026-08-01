import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

/**
 * One open "cameras offline" episode per (tenantId, groupKey).
 *
 * This is persisted rather than held in a Map on the service because the outage
 * it defends against is the same outage that restarts the pod: a site can be
 * dark for 36 hours across several restarts, and an in-memory start timestamp
 * would reset each time, so the dwell period would never elapse and the alert
 * would never fire during the only event it exists for.
 *
 * The row is deleted, not flagged, when the group recovers — absence of a row
 * is what re-arms the rule for the next episode.
 */
@Schema({ collection: 'camera_offline_episodes', versionKey: false })
export class CameraOfflineEpisodeEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  /** siteId of the group, or the unassigned-site sentinel for site-less cameras. */
  @Prop({ required: true })
  groupKey!: string;

  /** Epoch ms the offline ratio first crossed the threshold and has held since. */
  @Prop({ required: true })
  breachedAt!: number;

  /**
   * Epoch ms the alert was sent. Its presence — not a counter — is what stops a
   * second send, so a five-minute poll over a six-hour outage still sends once.
   */
  @Prop()
  alertedAt?: number;

  @Prop({ default: 0 })
  updatedAt!: number;
}

export type CameraOfflineEpisodeDocument = HydratedDocument<CameraOfflineEpisodeEntity>;
export const CameraOfflineEpisodeSchema = SchemaFactory.createForClass(CameraOfflineEpisodeEntity);

CameraOfflineEpisodeSchema.index(
  { tenantId: 1, groupKey: 1 },
  { name: 'tenantId_1_groupKey_1_unique', unique: true },
);
