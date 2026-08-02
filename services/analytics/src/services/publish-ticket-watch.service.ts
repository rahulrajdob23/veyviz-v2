import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { CameraEntity } from '../models/camera.model';
import { CameraOfflineEpisodeEntity } from '../models/camera-offline-episode.model';
import {
  PublishTicketStateEntity,
  type PublishTicketOutcome,
} from '../models/publish-ticket-state.model';
import { runBoundedPass } from '../utils/bounded-pass';
import { resolveAlertTypeForSite, type AlertTypeDefinitionLike } from './alert-type-resolution';

export const PUBLISH_TICKET_EPISODE_MODEL = 'PublishTicketEpisode';

const ALERT_TYPE_KEY = 'video_publishing_blocked';

/**
 * Shipped fallback for a tenant with no `video_publishing_blocked` row of its
 * own — which today is every tenant, because the shared taxonomy in
 * `libs/shared/src/domain/alert-type.ts` does not carry this key yet. Without it
 * the rule would ship dead everywhere.
 *
 * It carries no recipients, which is the point: the alert appears on the Alerts
 * and Live surfaces immediately, and only WhatsApp and email wait on an operator
 * configuring the type. `critical`, because the customer-visible symptom is that
 * a whole site has no live video at all.
 */
const SHIPPED_DEFAULT_ALERT_TYPE: AlertTypeDefinitionLike = {
  key: ALERT_TYPE_KEY,
  category: 'operational',
  defaultSeverity: 'critical',
  enabled: true,
};

const UNASSIGNED_SITE_GROUP_KEY = '__unassigned__';

const connectorGroupKey = (deviceId: string) => `__connector__:${deviceId}`;

/**
 * Cross-tenant only in the sense that it yields the list of tenant ids and
 * nothing else. Every row this service reads is fetched under a `{ tenantId }`
 * filter, one tenant at a time.
 */
const TENANT_OWNED_STATE_FILTER = { tenantId: { $type: 'string', $ne: '' } } as const;

type ReasonKey = 'refused' | 'silent';

type SiteGroup = {
  siteId: string;
  rows: PublishTicketStateEntity[];
  /** A registered camera to hang the alert on; `alerts.create` rejects any other. */
  sampleCameraId: string;
};

function envNumber(key: string, fallback: number) {
  const parsed = Number(process.env[key]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function describeDuration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/**
 * Watches whether the hub is letting each site publish video at all.
 *
 * Every site must ask the hub for permission before it may send video, once a
 * minute, over `POST /connector-api/api/device/publish-ticket`. Three customers
 * lost all live video for 36 hours because the hub answered 5xx to every one of
 * those requests. The cameras, the network and the site equipment were all fine.
 * Nobody was told; it was found by reading cloud logs days later.
 *
 * Two detectors, because one is not enough:
 *
 *  - REFUSAL — the hub answered 5xx for this site without a break for long
 *    enough. This is the shape the reported outage took at the hub.
 *  - SILENCE — a site that normally asks has asked nothing at all for long
 *    enough. This is the truer detector, and the reason the first one alone
 *    would be a trap: a site that cannot reach the hub never lands a request, so
 *    it produces no refusals to count and detector one stays quiet for exactly
 *    the site that is worst off.
 *
 * Nothing here asks the connector to report anything. The hub produced the
 * refusals itself, so the hub already knows — the detector needs no new field on
 * the device, no new device release, and works on connectors already in the
 * field.
 *
 * Ceiling worth naming: a site is judged blocked only when *every* agent at it
 * is blocked. A site with one working agent and one refused one still has some
 * video, and calling that a total outage would train operators to ignore the
 * alarm. Per-agent alarms would need a per-agent episode and a per-agent
 * recipient story; raise it if partial outages turn out to matter.
 */
@Injectable()
export class PublishTicketWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PublishTicketWatchService.name);
  private readonly alertsClient: ClientProxy;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** One per process, as the delivery outbox does, so a claim names its holder. */
  private readonly workerId = randomUUID();
  private passInFlight = false;

  constructor(
    @InjectModel(PublishTicketStateEntity.name)
    private readonly stateModel: Model<PublishTicketStateEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(PUBLISH_TICKET_EPISODE_MODEL)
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
      this.logger.log('Publish ticket watch disabled by PUBLISH_TICKET_ALERT_ENABLED');
      return;
    }
    const intervalMs = envNumber('PUBLISH_TICKET_ALERT_INTERVAL_MS', 300000);
    this.timer = setInterval(() => {
      void this.runScheduledPass().catch((error) =>
        this.logger.error('Publish ticket evaluation failed', error),
      );
    }, intervalMs);
    this.logger.log(
      `Publish ticket watch started (every ${intervalMs}ms, ` +
        `refusal dwell ${envNumber('PUBLISH_TICKET_ALERT_REFUSAL_DWELL_MS', 900000)}ms, ` +
        `silence ${envNumber('PUBLISH_TICKET_ALERT_SILENCE_MS', 900000)}ms)`,
    );
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * The write path, called from the RPC handler. One conditional upsert per
   * publish-ticket request.
   *
   * `$min` on `refusedSince` is what makes a run of refusals keep its true start:
   * an absent field is set, a present one only ever moves earlier, so the tenth
   * refusal in a row does not reset the clock the first one started. Anything
   * that is not a refusal clears it — a deliberate deny is the hub working.
   */
  async record(input: {
    tenantId: string;
    agentId: string;
    deviceId?: string;
    cameraId?: string;
    outcome: PublishTicketOutcome;
    ts: number;
  }): Promise<void> {
    const tenantId = input.tenantId.trim();
    const agentId = input.agentId.trim();
    if (!tenantId || !agentId) return;
    const ts = Number.isFinite(input.ts) && input.ts > 0 ? input.ts : Date.now();
    const common = {
      deviceId: input.deviceId?.trim() || undefined,
      cameraId: input.cameraId?.trim() || undefined,
      lastOutcome: input.outcome,
      lastRequestAt: ts,
    };
    await this.stateModel
      .updateOne(
        { tenantId, agentId },
        input.outcome === 'refused'
          ? {
              $set: { tenantId, agentId, ...common },
              $min: { refusedSince: ts },
            }
          : {
              $set: {
                tenantId,
                agentId,
                ...common,
                ...(input.outcome === 'granted' ? { lastGrantedAt: ts } : {}),
              },
              $unset: { refusedSince: '' },
            },
        { upsert: true },
      )
      .exec();
  }

  /**
   * The interval body. A pass that overruns its interval must not start a second
   * one on top of itself; skipping a tick loses nothing, because every judgement
   * here is made from persisted timestamps.
   */
  async runScheduledPass(now = Date.now()): Promise<void> {
    if (this.passInFlight) {
      this.logger.warn('Publish ticket pass still running; skipping this tick');
      return;
    }
    this.passInFlight = true;
    try {
      await this.evaluateOnce(now);
    } finally {
      this.passInFlight = false;
    }
  }

  /** `now` is a parameter so the dwell is testable without waiting a quarter hour. */
  async evaluateOnce(now = Date.now()): Promise<void> {
    if (!this.isEnabled()) return;
    const tenantIds = (
      (await this.stateModel.distinct('tenantId', TENANT_OWNED_STATE_FILTER).exec()) as string[]
    ).filter((tenantId) => typeof tenantId === 'string' && tenantId.trim());
    await runBoundedPass(
      tenantIds,
      (tenantId) => this.evaluateTenant(tenantId, now),
      {
        concurrency: envNumber('PUBLISH_TICKET_ALERT_TENANT_CONCURRENCY', 4),
        timeoutMs: envNumber('PUBLISH_TICKET_ALERT_TENANT_TIMEOUT_MS', 30000),
      },
      (tenantId, error) =>
        this.logger.warn(`Publish ticket evaluation failed for tenant ${tenantId}: ${error}`),
    );
  }

  private async evaluateTenant(tenantId: string, now: number) {
    // Episodes expire on age, not only on recovery. The recovery path reaches
    // only the groups this tick produced, so a group that stops being produced
    // at all — a site removed, a camera re-homed — would leave an alerted row
    // behind that silences that site for good.
    await this.episodeModel
      .deleteMany({
        tenantId,
        updatedAt: { $lt: now - envNumber('PUBLISH_TICKET_ALERT_EPISODE_TTL_MS', 86400000) },
      })
      .exec();

    const rows = await this.stateModel.find({ tenantId }).lean<PublishTicketStateEntity[]>().exec();
    if (!rows.length) return;

    const cameras = await this.cameraModel.find({ tenantId }).lean<CameraEntity[]>().exec();
    const siteByCameraId = new Map(
      cameras.map((camera) => [camera.id, (camera.siteId ?? '').trim()] as const),
    );
    const alertTypes = await this.listAlertTypes(tenantId);

    const groups = new Map<string, SiteGroup>();
    for (const row of rows) {
      const cameraId = (row.cameraId ?? '').trim();
      const registered = siteByCameraId.has(cameraId);
      // A row whose camera is no longer on the books is a site that was taken
      // out, not a site that has gone quiet — otherwise decommissioning a site
      // would raise a permanent silence alarm nobody can clear. A cold or empty
      // camera projection exempts nobody, because an alarm that goes quiet while
      // its own read model warms up is the failure this file exists to stop.
      if (cameras.length > 0 && !registered) continue;
      const siteId = siteByCameraId.get(cameraId) ?? '';
      const deviceId = (row.deviceId ?? '').trim();
      const groupKey = siteId
        ? siteId
        : deviceId
          ? connectorGroupKey(deviceId)
          : UNASSIGNED_SITE_GROUP_KEY;
      const group = groups.get(groupKey) ?? { siteId, rows: [], sampleCameraId: '' };
      group.rows.push(row);
      if (!group.sampleCameraId && registered) group.sampleCameraId = cameraId;
      groups.set(groupKey, group);
    }

    const refusalDwellMs = envNumber('PUBLISH_TICKET_ALERT_REFUSAL_DWELL_MS', 900000);
    const silenceMs = envNumber('PUBLISH_TICKET_ALERT_SILENCE_MS', 900000);

    for (const [groupKey, group] of groups) {
      const alertType = resolveAlertTypeForSite(
        alertTypes,
        ALERT_TYPE_KEY,
        group.siteId || undefined,
        SHIPPED_DEFAULT_ALERT_TYPE,
      );
      if (!alertType) continue;
      const reason = this.classify(group, now, refusalDwellMs, silenceMs);
      if (!reason) {
        await this.episodeModel.deleteOne({ tenantId, groupKey }).exec();
        continue;
      }
      await this.raise({
        tenantId,
        groupKey,
        group,
        alertType,
        reason,
        now,
        refusalDwellMs,
        silenceMs,
      });
    }
  }

  /**
   * Silence is tested first. A site that has gone quiet may still carry a stale
   * `refusedSince` from just before it went dark, and reporting that as "the hub
   * is refusing you" would point the operator at the hub when the site is
   * unreachable. Whichever is true, it is one outage and it gets one alert.
   *
   * There is no separate dwell here: `lastRequestAt` and `refusedSince` already
   * carry how long the condition has held, so measuring a second dwell from the
   * episode row would silently double every window.
   */
  private classify(
    group: SiteGroup,
    now: number,
    refusalDwellMs: number,
    silenceMs: number,
  ): ReasonKey | undefined {
    if (group.rows.every((row) => now - Number(row.lastRequestAt ?? 0) >= silenceMs)) {
      return 'silent';
    }
    const refusing = group.rows.every(
      (row) =>
        row.lastOutcome === 'refused' &&
        Number(row.refusedSince) > 0 &&
        now - Number(row.refusedSince) >= refusalDwellMs,
    );
    return refusing ? 'refused' : undefined;
  }

  private async raise(input: {
    tenantId: string;
    groupKey: string;
    group: SiteGroup;
    alertType: AlertTypeDefinitionLike;
    reason: ReasonKey;
    now: number;
    refusalDwellMs: number;
    silenceMs: number;
  }) {
    const { tenantId, groupKey, now } = input;
    const episode = await this.episodeModel
      .findOneAndUpdate(
        { tenantId, groupKey },
        { $setOnInsert: { tenantId, groupKey, breachedAt: now }, $set: { updatedAt: now } },
        { upsert: true, new: true },
      )
      .lean<CameraOfflineEpisodeEntity | null>()
      .exec();
    if (!episode || episode.alertedAt) return;

    // Same lease as the cameras-offline rule, and for the same reason: analytics
    // declares no replica count but its HPA goes to six, so two pods can hold the
    // same tick. `alertedAt` is written only after the alert is away, and a claim
    // whose lease has run out is retaken by whoever polls next — the claim filter
    // is the crash recovery, so a pod killed mid-send costs one retry rather than
    // silencing the site for the rest of the outage.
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
            claimExpiresAt: now + envNumber('PUBLISH_TICKET_ALERT_CLAIM_LEASE_MS', 30000),
            updatedAt: now,
          },
        },
        { new: true },
      )
      .lean<CameraOfflineEpisodeEntity | null>()
      .exec();
    if (!claimed) return;

    try {
      await this.sendAlert({ ...input, breachedAt: Number(episode.breachedAt) || now });
    } catch (error) {
      // Token-asserted, so a pod whose lease was already taken from it cannot
      // unclaim the replica that now holds it.
      await this.episodeModel
        .updateOne(
          { tenantId, groupKey, claimToken },
          { $unset: { claimToken: '', claimExpiresAt: '' } },
        )
        .exec();
      throw error;
    }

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
    group: SiteGroup;
    alertType: AlertTypeDefinitionLike;
    reason: ReasonKey;
    now: number;
    breachedAt: number;
    refusalDwellMs: number;
    silenceMs: number;
  }) {
    const { tenantId, groupKey, group, alertType, reason, now, breachedAt } = input;
    const severity =
      alertType.defaultSeverity === 'low' ||
      alertType.defaultSeverity === 'medium' ||
      alertType.defaultSeverity === 'high'
        ? alertType.defaultSeverity
        : 'critical';
    const heldFor =
      reason === 'refused'
        ? now - Math.min(...group.rows.map((row) => Number(row.refusedSince) || now))
        : now - Math.max(...group.rows.map((row) => Number(row.lastRequestAt) || 0));
    // Written for a person to read on WhatsApp, not for an engineer: the customer
    // symptom is "this site is not sending video", and the two reasons are told
    // apart because they point at different people — one is ours to fix, the
    // other is the site's link.
    const message =
      reason === 'refused'
        ? `This site has been refused permission to send video for ${describeDuration(heldFor)}. ` +
          'The cameras are not at fault; the hub is turning the requests down.'
        : `This site has not asked to send video for ${describeDuration(heldFor)}. ` +
          'It normally asks every minute, so it can no longer reach the hub.';

    // `alerts.create`, not `alerts.notify`: notify only sends, so an alert raised
    // that way reaches WhatsApp but is never written down — missing from the
    // Alerts list and the stats, and impossible to acknowledge.
    await firstValueFrom(
      this.alertsClient.send(
        { cmd: 'alerts.create' },
        this.withInternalToken({
          tenantId,
          body: {
            // Keyed on the episode start, so a retry after a failed send reuses
            // the same id rather than opening a second outage.
            id: `video-publishing-blocked:${groupKey}:${breachedAt}`,
            cameraId: group.sampleCameraId,
            ts: now,
            type: ALERT_TYPE_KEY,
            category: alertType.category === 'suspicious' ? 'suspicious' : 'operational',
            severity,
            payload: {
              // `create` synthesises its own message from the payload and the
              // notifier prefers `payload.message`, so a sentence passed any
              // other way reaches WhatsApp as a JSON blob.
              message,
              videoPublishingBlocked: {
                reason,
                siteId: group.siteId || undefined,
                agentIds: group.rows.map((row) => row.agentId),
                blockedForMs: heldFor,
                breachedAt: new Date(breachedAt).toISOString(),
              },
            },
          },
        }),
      ),
    );
  }

  /** One RPC per tenant; `resolveAlertTypeForSite` picks per site from the result. */
  private async listAlertTypes(tenantId: string): Promise<unknown> {
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'alert-types.list' }, this.withInternalToken({ tenantId })),
    );
  }

  private isEnabled() {
    return !/^false$/i.test(process.env.PUBLISH_TICKET_ALERT_ENABLED?.trim() ?? '');
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required for internal service calls.');
    }
    return { ...payload, internalToken };
  }
}
