import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { firstValueFrom } from 'rxjs';
import { runBoundedPass } from '../utils/bounded-pass';
import { resolveAlertTypeForSite, type AlertTypeDefinitionLike } from './alert-type-resolution';
// Deep path, not the `@veyviz/shared` barrel: the barrel is CommonJS `export *`,
// so importing one array from it loads all 46 modules into this pod.
import { DEFAULT_ALERT_TYPES } from '@veyviz/shared/dist/domain/alert-type';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { CameraEntity } from '../models/camera.model';
import { CameraOfflineEpisodeEntity } from '../models/camera-offline-episode.model';
import { LiveStateEntity } from '../models/live-state.model';

const ALERT_TYPE_KEY = 'cameras_offline';

/** Percent of a group offline that fires the alert when the type carries no threshold. */
const DEFAULT_OFFLINE_PERCENT_THRESHOLD = 50;

/**
 * A camera with no site and no reporting connector is pooled into one
 * tenant-level group rather than dropped — a tenant that has never filled in
 * sites still has cameras that can all go dark at once.
 */
const UNASSIGNED_SITE_GROUP_KEY = '__unassigned__';

/**
 * Grouping fallback when the registry has no site for a camera. Sharing one
 * tenant-wide bucket lets a cold or empty camera cache collapse every site into
 * one group, where a single dead site out of three dilutes to 33 % and never
 * fires — which is the exact event this rule exists for.
 *
 * Keyed on `deviceId`, the connector. NOT on `agentId`: despite the name that
 * field is the floor, stated outright by the camera model's own validator
 * ("agentId (floorId) is required"). Grouping by floor splits a site into one
 * group per floor, and a two-floor site with one camera each becomes two
 * one-camera groups that both fall under the minimum and stay silent through a
 * total outage.
 */
const connectorGroupKey = (deviceId: string) => `__connector__:${deviceId}`;

/**
 * Tenant discovery, not a cross-tenant read: this yields the list of tenant ids
 * and nothing else. Every row this service actually looks at is fetched under a
 * `{ tenantId }` filter, one tenant at a time.
 */
const TENANT_OWNED_LIVE_STATE_FILTER = { tenantId: { $type: 'string', $ne: '' } } as const;

/**
 * The definition this rule falls back to when a tenant has no `cameras_offline`
 * row of its own. Live tenants were provisioned before the entry existed and
 * defaults are not backfilled, so without this the rule would ship dead on every
 * one of them. The fallback carries no recipients, which is the point: the alert
 * shows up on the Live and Alerts surfaces immediately, and only WhatsApp and
 * email wait on the operator configuring them.
 */
const SHIPPED_DEFAULT_ALERT_TYPE: AlertTypeDefinitionLike =
  DEFAULT_ALERT_TYPES.find((entry) => entry.key === ALERT_TYPE_KEY) ?? {};

type AlertCreateMessage = {
  tenantId: string;
  internalToken?: string;
  body: {
    id: string;
    cameraId: string;
    ts: number;
    type: string;
    category: 'operational' | 'suspicious';
    severity: 'low' | 'medium' | 'high' | 'critical';
    siteId?: string;
    agentId?: string;
    payload: Record<string, unknown>;
  };
};

type GroupTally = {
  siteId: string;
  offline: number;
  total: number;
  /** First offline camera seen, so the alert has a real device to hang on. */
  sampleCameraId: string;
};

function envNumber(key: string, fallback: number) {
  const parsed = Number(process.env[key]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function describeDuration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/**
 * Raises one operational alert when more than half the cameras in a site have
 * been dark for a sustained period.
 *
 * It runs here because analytics owns `live_states` — the authority on whether a
 * camera is online — and already holds an internal client to the alerts service.
 * No new cross-service command is introduced: `alert-types.list` and
 * `alerts.create` are both already governed and already called from this service.
 *
 * Ceiling worth naming: recovery is only seen at poll boundaries, so an outage
 * that clears inside one interval leaves the episode marked alerted and the next
 * outage arrives silent until the episode ages out. That is inherent to polling
 * and acceptable for a rule whose dwell is an hour — it is a decision, not an
 * oversight, and it is not worth an event stream to remove.
 */
@Injectable()
export class CameraOfflineWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CameraOfflineWatchService.name);
  private readonly alertsClient: ClientProxy;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** One per process, as the delivery outbox does, so a claim names its holder. */
  private readonly workerId = randomUUID();
  private passInFlight = false;

  constructor(
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(CameraOfflineEpisodeEntity.name)
    private readonly episodeModel: Model<CameraOfflineEpisodeEntity>,
  ) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
      defaultHost: 'alerts-service',
    });
  }

  onModuleInit() {
    if (!this.isEnabled()) {
      this.logger.log('Camera offline watch disabled by CAMERA_OFFLINE_ALERT_ENABLED');
      return;
    }
    const intervalMs = envNumber('CAMERA_OFFLINE_ALERT_INTERVAL_MS', 300000);
    // No evaluation on boot: the dwell period is measured from persisted state,
    // so a pod that restarts mid-outage loses nothing by waiting one interval.
    this.timer = setInterval(() => {
      void this.runScheduledPass().catch((error) =>
        this.logger.error('Camera offline evaluation failed', error),
      );
    }, intervalMs);
    this.logger.log(
      `Camera offline watch started (every ${intervalMs}ms, ` +
        `dwell ${envNumber('CAMERA_OFFLINE_ALERT_DWELL_MS', 3600000)}ms)`,
    );
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * The interval body. A pass that overruns its interval used to start a second
   * one on top of itself, so a slow tenant did not just delay the tick, it
   * multiplied the passes fighting over it. Skipping a tick is the right answer:
   * the dwell is measured from persisted state, so nothing is lost by waiting.
   */
  async runScheduledPass(now = Date.now()): Promise<void> {
    if (this.passInFlight) {
      this.logger.warn('Camera offline pass still running; skipping this tick');
      return;
    }
    this.passInFlight = true;
    try {
      await this.evaluateOnce(now);
    } finally {
      this.passInFlight = false;
    }
  }

  /** `now` is a parameter so dwell behaviour is testable without waiting an hour. */
  async evaluateOnce(now = Date.now()): Promise<void> {
    if (!this.isEnabled()) return;
    const tenantIds = (
      (await this.liveStateModel
        .distinct('tenantId', TENANT_OWNED_LIVE_STATE_FILTER)
        .exec()) as string[]
    ).filter((tenantId) => typeof tenantId === 'string' && tenantId.trim());
    // One tenant's alerts service hiccup, or one tenant slow enough to hang, must
    // not stop the other tenants being evaluated on this tick. Before this the
    // walk was serial and unbounded, so a single stuck RPC silenced every tenant
    // behind it — the same outage the rule exists to report.
    await runBoundedPass(
      tenantIds,
      (tenantId) => this.evaluateTenant(tenantId, now),
      {
        concurrency: envNumber('CAMERA_OFFLINE_ALERT_TENANT_CONCURRENCY', 4),
        timeoutMs: envNumber('CAMERA_OFFLINE_ALERT_TENANT_TIMEOUT_MS', 30000),
      },
      (tenantId, error) =>
        this.logger.warn(`Camera offline evaluation failed for tenant ${tenantId}: ${error}`),
    );
  }

  private async evaluateTenant(tenantId: string, now: number) {
    // Episodes expire on age, not only on recovery. `clearEpisode` reaches only
    // the groups this tick produced, so a group that stops being produced at all
    // — cameras re-sited, a camera cache that warms up and moves rows out of the
    // unassigned bucket, a tenant that briefly reports no live state — leaves an
    // alerted row behind that silences that site for good. This sweep is the
    // only other re-arm path, so it runs before anything can return early.
    await this.episodeModel
      .deleteMany({
        tenantId,
        updatedAt: { $lt: now - envNumber('CAMERA_OFFLINE_ALERT_EPISODE_TTL_MS', 86400000) },
      })
      .exec();

    // One list per tenant, resolved per site below. The rule used to take the
    // first row with a matching key and apply it to every site, so a site with
    // its own severity or its own "off" switch was governed by the tenant row.
    const alertTypes = await this.listAlertTypes(tenantId);

    // Deliberately not `CAMERA_ONLINE_THRESHOLD_MS`, which is the 15 s window the
    // Live screen paints a camera offline with. That is the right setting for a
    // picture that redraws every few seconds and far too twitchy for an hour-long
    // outage rule, so the two must not be wired together.
    const staleMs = envNumber('CAMERA_OFFLINE_ALERT_STALE_MS', 300000);
    // A live-state row is never deleted by anything in the product, so a
    // decommissioned camera leaves one that reads offline forever and never
    // recovers. Past this horizon the row is a removed camera, not an outage.
    const abandonMs = envNumber('CAMERA_OFFLINE_ALERT_ABANDON_MS', 604800000);
    const minCameras = envNumber('CAMERA_OFFLINE_ALERT_MIN_CAMERAS', 2);
    const dwellMs = envNumber('CAMERA_OFFLINE_ALERT_DWELL_MS', 3600000);

    const states = await this.liveStateModel.find({ tenantId }).lean<LiveStateEntity[]>().exec();
    if (!states.length) return;
    const cameras = await this.cameraModel.find({ tenantId }).lean<CameraEntity[]>().exec();
    const siteByCameraId = new Map(
      cameras.map((camera) => [camera.id, (camera.siteId ?? '').trim()] as const),
    );

    const groups = new Map<string, GroupTally>();
    for (const state of states) {
      // An abandoned row leaves both the numerator and the denominator: counted
      // as offline, two ghosts alone would hold a site in a standing alert that
      // can never clear, reading "3 of 3 cameras offline" while every camera on
      // the Live screen — which iterates the registry, not live_states — is
      // green.
      //
      // A camera that is still on the books is never abandoned, however long it
      // has been silent. Age alone used to decide this, so switching the rule on
      // during an outage older than a week saw nothing at all: every row was
      // "abandoned" precisely because the site had been dark the longest. Being
      // removed from the camera registry is what makes a camera gone; a cold or
      // empty registry exempts nobody, so the old age rule still stands behind
      // it and the rule cannot go silent while the projection warms.
      if (!siteByCameraId.has(state.cameraId) && this.isAbandoned(state, now, abandonMs)) {
        continue;
      }
      // Only cameras that have a live-state row are counted. A registered camera
      // that has never reported is unknown, not offline; counting it as offline
      // would let paperwork alone push a healthy site over the threshold.
      const siteId = siteByCameraId.get(state.cameraId) ?? '';
      const deviceId = (state.deviceId ?? '').trim();
      const groupKey = siteId
        ? siteId
        : deviceId
          ? connectorGroupKey(deviceId)
          : UNASSIGNED_SITE_GROUP_KEY;
      const tally = groups.get(groupKey) ?? {
        siteId,
        offline: 0,
        total: 0,
        sampleCameraId: '',
      };
      tally.total += 1;
      if (this.isOffline(state, now, staleMs)) {
        tally.offline += 1;
        if (!tally.sampleCameraId) tally.sampleCameraId = state.cameraId;
      }
      groups.set(groupKey, tally);
    }

    for (const [groupKey, tally] of groups) {
      // Resolved here and not once per tenant, so a site with its own row gets
      // its own severity, its own threshold and its own off switch.
      const alertType = resolveAlertTypeForSite(
        alertTypes,
        ALERT_TYPE_KEY,
        tally.siteId || undefined,
        SHIPPED_DEFAULT_ALERT_TYPE,
      );
      // Switched off for this site. The episode row is left to the age sweep
      // above rather than deleted, so turning the rule back on does not
      // immediately re-alert on an outage that has been running the whole time.
      if (!alertType) continue;
      const threshold = this.resolveThreshold(alertType);
      // Strictly greater than the threshold: at the shipped 50 % this rule is
      // "more than half the site is dark", so one camera of two blinking out is
      // not an outage. 0/0 is not 100 %, and a one-camera site is 100 % down the
      // instant its single camera blinks — both are noise, so they clear.
      // At 100 there is nothing above the threshold, so an operator who sets it
      // there meaning "tell me when every camera is dark" would get permanent
      // silence. That one setting reads as at-or-above.
      const offlinePercent = (tally.offline / tally.total) * 100;
      const breached =
        tally.total >= minCameras &&
        (threshold >= 100 ? offlinePercent >= 100 : offlinePercent > threshold);
      if (!breached) {
        await this.clearEpisode(tenantId, groupKey);
        continue;
      }
      await this.raiseIfDwellElapsed({ tenantId, groupKey, tally, alertType, dwellMs, now });
    }
  }

  private async raiseIfDwellElapsed(input: {
    tenantId: string;
    groupKey: string;
    tally: GroupTally;
    alertType: AlertTypeDefinitionLike;
    dwellMs: number;
    now: number;
  }) {
    const { tenantId, groupKey, tally, alertType, dwellMs, now } = input;
    const episode = await this.episodeModel
      .findOneAndUpdate(
        { tenantId, groupKey },
        { $setOnInsert: { tenantId, groupKey, breachedAt: now }, $set: { updatedAt: now } },
        { upsert: true, new: true },
      )
      .lean<CameraOfflineEpisodeEntity | null>()
      .exec();
    if (!episode) return;
    if (episode.alertedAt) return;
    // `breachedAt` is written once and never corrected, so an NTP step backwards
    // would sit in the future and delay the alert by the whole skew, silently.
    // Pull it back to the current clock and start the dwell again from here.
    if (Number(episode.breachedAt) > now) {
      await this.episodeModel
        .updateOne({ tenantId, groupKey }, { $set: { breachedAt: now, updatedAt: now } })
        .exec();
      return;
    }
    if (now - Number(episode.breachedAt) < dwellMs) return;

    await this.claimSendConfirm({
      tenantId,
      groupKey,
      now,
      send: () =>
        this.sendAlert({
          tenantId,
          groupKey,
          tally,
          alertType,
          dwellMs,
          now,
          breachedAt: episode.breachedAt,
        }),
    });
  }

  /**
   * Takes a lease on the episode, sends, then marks it spent — the delivery
   * outbox's claim pattern, for the same reason: analytics declares no replica
   * count but its HPA goes to six, so "there is only one pod" is not a
   * guarantee anything may rest on.
   *
   * What this replaces was a permanent flag written *before* the send. It gave
   * mutual exclusion between two live pods, but a pod killed between the write
   * and the send left the episode marked as alerted for an alert nobody ever
   * received — and since nothing ever clears that flag, the site stayed silent
   * for the rest of the outage. The un-claim in the old `catch` never ran for a
   * SIGKILL, and it did not re-assert anything either, so a pod recovering from
   * a slow send could unclaim a second pod's live claim and let it send twice.
   *
   * A lease fixes both: `alertedAt` is written only once the alert is away, and
   * a claim whose lease has run out is retaken by whoever polls next. The claim
   * filter is the crash recovery — there is no separate stale-claim sweep here,
   * because unlike a delivery job there is no third "provider may or may not
   * have accepted it" state to resolve. A duplicate alert is a far smaller harm
   * than a site that is never told, so an expired lease simply retries.
   */
  private async claimSendConfirm(input: {
    tenantId: string;
    groupKey: string;
    now: number;
    send: () => Promise<void>;
  }) {
    const { tenantId, groupKey, now, send } = input;
    const claimToken = `${this.workerId}:${randomUUID()}`;
    const claimed = await this.episodeModel
      .findOneAndUpdate(
        {
          tenantId,
          groupKey,
          alertedAt: { $exists: false },
          $or: [{ claimExpiresAt: { $exists: false } }, { claimExpiresAt: { $lte: now } }],
        },
        {
          $set: {
            claimToken,
            claimExpiresAt: now + envNumber('CAMERA_OFFLINE_ALERT_CLAIM_LEASE_MS', 30000),
            updatedAt: now,
          },
        },
        { new: true },
      )
      .lean<CameraOfflineEpisodeEntity | null>()
      .exec();
    if (!claimed) return;

    try {
      await send();
    } catch (error) {
      // Hand the lease back at once rather than waiting it out, or one RPC blip
      // costs a whole lease period. Filtering on the token is what stops a pod
      // whose lease was already taken from it unclaiming the replica that now
      // holds it.
      await this.episodeModel
        .updateOne(
          { tenantId, groupKey, claimToken },
          { $unset: { claimToken: '', claimExpiresAt: '' } },
        )
        .exec();
      throw error;
    }

    // Only now is the episode spent. Re-asserting the token means a pod whose
    // lease expired mid-send writes nothing, so it cannot mark an episode
    // alerted that another replica is still working on.
    await this.episodeModel
      .updateOne(
        { tenantId, groupKey, claimToken },
        {
          $set: { alertedAt: now, updatedAt: now },
          $unset: { claimToken: '', claimExpiresAt: '' },
        },
      )
      .exec();
  }

  private async sendAlert(input: {
    tenantId: string;
    groupKey: string;
    tally: GroupTally;
    alertType: AlertTypeDefinitionLike;
    dwellMs: number;
    now: number;
    breachedAt: number;
  }) {
    const { tenantId, groupKey, tally, alertType, dwellMs, now, breachedAt } = input;
    const severity =
      alertType.defaultSeverity === 'low' ||
      alertType.defaultSeverity === 'medium' ||
      alertType.defaultSeverity === 'critical'
        ? alertType.defaultSeverity
        : 'high';
    // `alerts.create`, not `alerts.notify`: notify only sends, so an alert raised
    // that way reaches WhatsApp but is never written down — it is missing from
    // the Alerts list and from the stats, and it cannot be acknowledged. `create`
    // persists and then notifies through the same call. Recipients are not passed
    // here on purpose: `create` resolves them from the tenant's own taxonomy,
    // which is the same list this rule used to lift by hand.
    await firstValueFrom(
      this.alertsClient.send(
        { cmd: 'alerts.create' },
        this.withInternalToken({
          tenantId,
          body: {
            // Keyed on the episode start, so a retry after a failed send reuses
            // the same id rather than reading as a second outage.
            id: `cameras-offline:${groupKey}:${breachedAt}`,
            cameraId: tally.sampleCameraId,
            ts: now,
            type: ALERT_TYPE_KEY,
            category: alertType.category === 'suspicious' ? 'suspicious' : 'operational',
            severity,
            // `siteId` and `agentId` are deliberately NOT sent. `create` fills
            // both from its own camera document, and if we send them it first
            // checks they agree with that document — three ways to be rejected
            // for nothing. One of them is not hypothetical: a site whose cameras
            // are split across two connectors takes `agentId` from one camera and
            // `cameraId` from another, so the two disagree, `create` throws, the
            // episode un-claims itself and the site never alerts at all.
            payload: {
              // The sentence rides in the payload because `create` synthesises
              // its own message by stringifying the payload, and the notifier
              // prefers `payload.message` over that — a sentence passed any other
              // way reaches WhatsApp as a JSON blob. The site is named by id only
              // alongside it: the text is read by people, and an internal key
              // means nothing to them.
              message: `${tally.offline} of ${tally.total} cameras have sent no video for over ${describeDuration(dwellMs)}.`,
              camerasOffline: {
                siteId: tally.siteId || undefined,
                offlineCameras: tally.offline,
                totalCameras: tally.total,
                offlinePercent: Math.round((tally.offline / tally.total) * 100),
                thresholdPercent: this.resolveThreshold(alertType),
                breachedAt: new Date(breachedAt).toISOString(),
              },
            },
          },
        }) as AlertCreateMessage,
      ),
    );
  }

  /**
   * A connector that dies stops publishing; it does not publish "offline". So a
   * row still reading `online` but last written before the stale window is the
   * shape a real outage actually takes, and it has to count as offline or the
   * rule misses the very failure it was written for. `degraded` is a camera
   * still sending frames, so it is not offline.
   */
  private isOffline(state: LiveStateEntity, now: number, staleMs: number) {
    const updatedAt = Number(state.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) return true;
    if (now - updatedAt > staleMs) return true;
    return state.status === 'offline';
  }

  /**
   * Age is only consulted for a row whose camera is no longer in the registry —
   * see the caller. On its own it was wrong: it read a month of silence as "this
   * camera was taken out" when a month of silence is exactly what the worst
   * outage looks like, so switching the rule on during a long outage detected
   * nothing. It is kept as the second condition because a cold or empty camera
   * projection would otherwise call every row a live camera and never let a
   * genuinely decommissioned one age out.
   *
   * A row with no usable timestamp at all is left to `isOffline`, which counts
   * it as offline — that is a broken writer, not an abandoned camera.
   */
  private isAbandoned(state: LiveStateEntity, now: number, abandonMs: number) {
    const updatedAt = Number(state.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) return false;
    return now - updatedAt > abandonMs;
  }

  private async clearEpisode(tenantId: string, groupKey: string) {
    await this.episodeModel.deleteOne({ tenantId, groupKey }).exec();
  }

  /** One RPC per tenant; `resolveAlertTypeForSite` picks per site from the result. */
  private async listAlertTypes(tenantId: string): Promise<unknown> {
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'alert-types.list' }, this.withInternalToken({ tenantId })),
    );
  }

  private resolveThreshold(alertType: AlertTypeDefinitionLike) {
    // `thresholds.medium` is the fire point; low/high stay available for the
    // operator to read the scale against, as the other taxonomy entries do.
    // Zero is a real setting, not a missing one: it means "tell me as soon as any
    // camera is dark", and with a strictly-greater test that is what it does.
    // Rejecting it would silently turn that request into "half".
    const configured = alertType.thresholds?.medium;
    return typeof configured === 'number' &&
      Number.isFinite(configured) &&
      configured >= 0 &&
      configured <= 100
      ? configured
      : DEFAULT_OFFLINE_PERCENT_THRESHOLD;
  }

  private isEnabled() {
    return !/^false$/i.test(process.env.CAMERA_OFFLINE_ALERT_ENABLED?.trim() ?? '');
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required for internal service calls.');
    }
    return { ...payload, internalToken };
  }
}
