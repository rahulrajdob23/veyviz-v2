import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

export type PublishTicketOutcome = 'granted' | 'refused' | 'denied';

/**
 * One rolling row per (tenantId, agentId) recording how the hub last answered
 * that site's request for permission to publish video.
 *
 * A rolling summary and not a time series on purpose. The two questions asked of
 * it are "has this site been refused without a break for long enough" and "has
 * this site gone quiet", and both are answered by four timestamps. Writing one
 * document per request would be a row a minute per agent forever, plus a TTL
 * index to keep, to answer nothing extra.
 *
 * The row exists only because the site once asked. That is what makes the silence
 * detector honest: a site that has never asked has no row and raises nothing, so
 * the rule never invents an outage for equipment that was never installed.
 */
@Schema({ collection: 'publish_ticket_states', versionKey: false })
export class PublishTicketStateEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  agentId!: string;

  /** The connector that presented the certificate, used to group when the camera has no site. */
  @Prop()
  deviceId?: string;

  /**
   * Last camera named on a ticket from this agent. It is what resolves the site,
   * and it is also the camera the alert hangs on — `alerts.create` refuses an
   * alert whose camera is not registered.
   */
  @Prop()
  cameraId?: string;

  @Prop({ required: true })
  lastOutcome!: PublishTicketOutcome;

  /** Epoch ms of the last request of any outcome. Drives the silence detector. */
  @Prop({ required: true, default: 0 })
  lastRequestAt!: number;

  /** Epoch ms of the last request the hub actually granted. */
  @Prop()
  lastGrantedAt?: number;

  /**
   * Epoch ms the current unbroken run of refusals began, absent when the hub is
   * answering. It is set with `$min` so a run keeps its true start across every
   * later refusal, and cleared the moment anything but a refusal comes back.
   */
  @Prop()
  refusedSince?: number;
}

export type PublishTicketStateDocument = HydratedDocument<PublishTicketStateEntity>;
export const PublishTicketStateSchema = SchemaFactory.createForClass(PublishTicketStateEntity);

PublishTicketStateSchema.index(
  { tenantId: 1, agentId: 1 },
  { name: 'tenantId_1_agentId_1_unique', unique: true },
);
