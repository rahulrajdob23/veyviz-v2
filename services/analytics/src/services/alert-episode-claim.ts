import { randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import type { CameraOfflineEpisodeEntity } from '../models/camera-offline-episode.model';

/**
 * The episode lease shared by every background rule in this service that raises
 * one alert per outage: the cameras-offline rule and the video-publishing-blocked
 * rule today.
 *
 * The episode *schema* already says a second copy of it would be a second place
 * to fix the lease. This is the other half of that: the read-modify-write
 * sequence that takes the lease, sends, and marks it spent. Both rules had a
 * verbatim copy, and the copy is what makes a single-pod assumption creep back —
 * analytics declares no replica count but its HPA goes to six, so mutual
 * exclusion cannot rest on there being one pod.
 *
 * What this replaces was a permanent flag written *before* the send. It gave
 * mutual exclusion between two live pods, but a pod killed between the write and
 * the send left the episode marked as alerted for an alert nobody ever received —
 * and since nothing ever clears that flag, the site stayed silent for the rest of
 * the outage. The un-claim in the old `catch` never ran for a SIGKILL, and it did
 * not re-assert anything either, so a pod recovering from a slow send could
 * unclaim a second pod's live claim and let it send twice.
 *
 * A lease fixes both: `alertedAt` is written only once the alert is away, and a
 * claim whose lease has run out is retaken by whoever polls next. The claim
 * filter is the crash recovery — there is no separate stale-claim sweep, because
 * unlike a delivery job there is no third "provider may or may not have accepted
 * it" state to resolve. A duplicate alert is a far smaller harm than a site that
 * is never told, so an expired lease simply retries.
 */
export type EpisodeModel = Model<CameraOfflineEpisodeEntity>;

/**
 * Opens the episode for a group if there is none, and stamps it as still
 * breaching either way.
 *
 * `breachedAt` is written once with `$setOnInsert` so a run of breaching polls
 * keeps the true start of the outage; `updatedAt` moves every poll because it is
 * the liveness stamp the age sweep reads.
 */
export async function touchEpisode(
  model: EpisodeModel,
  tenantId: string,
  groupKey: string,
  now: number,
): Promise<CameraOfflineEpisodeEntity | null> {
  return model
    .findOneAndUpdate(
      { tenantId, groupKey },
      { $setOnInsert: { tenantId, groupKey, breachedAt: now }, $set: { updatedAt: now } },
      { upsert: true, new: true },
    )
    .lean<CameraOfflineEpisodeEntity | null>()
    .exec();
}

/**
 * Takes the lease, runs `send`, then marks the episode spent. Does nothing at
 * all if another replica already holds an unexpired claim or the episode has
 * already alerted.
 *
 * `send` rejecting hands the lease straight back rather than waiting it out, or
 * one RPC blip costs a whole lease period; the error is rethrown so the caller
 * still sees it. Every write after the claim re-asserts `claimToken`, which is
 * what stops a pod whose lease was already taken from it unclaiming — or
 * confirming over — the replica that now holds it.
 */
export async function claimSendConfirm(
  model: EpisodeModel,
  input: { tenantId: string; groupKey: string; now: number; workerId: string; leaseMs: number },
  send: () => Promise<void>,
): Promise<void> {
  const { tenantId, groupKey, now, workerId, leaseMs } = input;
  const claimToken = `${workerId}:${randomUUID()}`;
  const claimed = await model
    .findOneAndUpdate(
      {
        tenantId,
        groupKey,
        alertedAt: { $exists: false },
        $or: [{ claimExpiresAt: { $exists: false } }, { claimExpiresAt: { $lte: now } }],
      },
      { $set: { claimToken, claimExpiresAt: now + leaseMs, updatedAt: now } },
      { new: true },
    )
    .lean<CameraOfflineEpisodeEntity | null>()
    .exec();
  if (!claimed) return;

  try {
    await send();
  } catch (error) {
    await model
      .updateOne(
        { tenantId, groupKey, claimToken },
        { $unset: { claimToken: '', claimExpiresAt: '' } },
      )
      .exec();
    throw error;
  }

  await model
    .updateOne(
      { tenantId, groupKey, claimToken },
      { $set: { alertedAt: now, updatedAt: now }, $unset: { claimToken: '', claimExpiresAt: '' } },
    )
    .exec();
}
