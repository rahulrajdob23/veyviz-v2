import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * One open episode per (tenantId, groupKey).
 *
 * This schema is registered twice: once on `camera_offline_episodes` for the
 * cameras-offline rule and once on `publish_ticket_episodes` for the
 * video-publishing-blocked rule. The shape — when the condition started, whether
 * an alert has gone out, who is currently sending it — is the same question for
 * both, and a second copy of it would be a second place to fix the lease. They
 * are separate collections so neither rule's age sweep can re-arm the other's.
 *
 * This is persisted rather than held in a Map on the service because the outage
 * it defends against is the same outage that restarts the pod: a site can be
 * dark for 36 hours across several restarts, and an in-memory start timestamp
 * would reset each time, so the dwell period would never elapse and the alert
 * would never fire during the only event it exists for.
 *
 * The row is deleted, not flagged, when the group recovers — absence of a row
 * is what re-arms the rule for the next episode. Recovery is not the only way a
 * group stops being evaluated, so the row also expires on age; see `updatedAt`.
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
   * Epoch ms the last alert for this episode was sent.
   *
   * It used to mean "this episode has spoken, never again", which is why an
   * outage that ran for days was reported once on the first morning and never
   * mentioned afterwards. It is now the point the re-notification interval is
   * measured from: the cameras-offline rule repeats a notifying alert every
   * `CAMERA_OFFLINE_ALERT_RENOTIFY_MS` for as long as the outage lasts, and the
   * publish-ticket rule still reads it as the one-shot flag it always was.
   *
   * It is written only *after* the alert is away. Writing it before the send is
   * what the claim below replaces: a pod killed between the two left this field
   * set for an alert nobody ever received, and the site stayed silent for the
   * rest of the outage.
   */
  @Prop()
  alertedAt?: number;

  /**
   * Which band the last alert was raised at — `visible` for the quiet one that
   * only appears in the product, `notify` for the one that reaches WhatsApp and
   * email. Unset for rules that have only one band.
   *
   * It exists so an outage that grows is not held to the re-notification clock:
   * a site that starts with one dark camera and then goes fully dark would
   * otherwise have raised its quiet alert and said nothing more until the next
   * day, which is the one case the notifying band exists for.
   */
  @Prop()
  alertedBand?: string;

  /**
   * Lease held by the one replica currently sending this episode's alert, in the
   * `${workerId}:${uuid}` form the delivery outbox uses. Analytics declares no
   * replica count but its HPA goes to six, so mutual exclusion cannot rest on
   * there being one pod.
   *
   * Every write after the claim re-asserts this token, so a pod whose lease has
   * already been taken from it writes nothing at all rather than unclaiming the
   * replica that now holds it.
   */
  @Prop()
  claimToken?: string;

  /**
   * Epoch ms the lease runs out. A claim past this is retaken by whichever
   * replica polls next — that, and not a separate recovery sweep, is how a pod
   * that died mid-send is recovered from: the claim filter is the recovery.
   */
  @Prop()
  claimExpiresAt?: number;

  /**
   * Epoch ms this group was last observed still breaching. It is the liveness
   * stamp the evaluator sweeps on: a group that stops appearing at all — cameras
   * re-sited, a camera cache that warms up, a tenant that briefly reports no
   * live state — never reaches the recovery path, and an alerted row left behind
   * would silence that site permanently. Rows older than
   * `CAMERA_OFFLINE_ALERT_EPISODE_TTL_MS` are deleted so the rule re-arms.
   */
  @Prop({ default: 0 })
  updatedAt!: number;
}

export const CameraOfflineEpisodeSchema = SchemaFactory.createForClass(CameraOfflineEpisodeEntity);

CameraOfflineEpisodeSchema.index(
  { tenantId: 1, groupKey: 1 },
  { name: 'tenantId_1_groupKey_1_unique', unique: true },
);
