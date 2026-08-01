import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { CameraEntity } from '../models/camera.model';
import { CameraOfflineEpisodeEntity } from '../models/camera-offline-episode.model';
import { LiveStateEntity } from '../models/live-state.model';

/**
 * Referred to by string, not by a symbol from `@veyviz/shared`: the taxonomy
 * entry for this key is being added on the alerts side, and this service only
 * ever compares the key it receives back over RPC.
 */
const ALERT_TYPE_KEY = 'cameras_offline';

/** Percent of a group offline that fires the alert when the type carries no threshold. */
const DEFAULT_OFFLINE_PERCENT_THRESHOLD = 50;

/**
 * Cameras the registry has not placed on a site are pooled into one tenant-level
 * group rather than dropped — a tenant that has never filled in sites still has
 * cameras that can all go dark at once.
 */
const UNASSIGNED_SITE_GROUP_KEY = '__unassigned__';

/**
 * Tenant discovery, not a cross-tenant read: this yields the list of tenant ids
 * and nothing else. Every row this service actually looks at is fetched under a
 * `{ tenantId }` filter, one tenant at a time.
 */
const TENANT_OWNED_LIVE_STATE_FILTER = { tenantId: { $type: 'string', $ne: '' } } as const;

type AlertTypeDefinitionLike = {
  key?: string;
  category?: string;
  defaultSeverity?: string;
  enabled?: boolean;
  thresholds?: { low?: number; medium?: number; high?: number };
  notifications?: {
    whatsapp?: string[];
    email?: string[];
  };
};

type AlertNotifyMessage = {
  tenantId: string;
  internalToken?: string;
  id: string;
  deviceId: string;
  type: string;
  category: 'operational' | 'suspicious';
  severity: 'low' | 'medium' | 'high' | 'critical';
  level?: 'info' | 'warning' | 'critical';
  message: string;
  createdAt: string;
  payload: Record<string, unknown>;
  notifications?: {
    whatsapp?: string[];
    email?: string[];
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
 * `alerts.notify` are both already governed and already called from this service.
 */
@Injectable()
export class CameraOfflineWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CameraOfflineWatchService.name);
  private readonly alertsClient: ClientProxy;
  private timer: ReturnType<typeof setInterval> | null = null;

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
      void this.evaluateOnce().catch((error) =>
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

  /** `now` is a parameter so dwell behaviour is testable without waiting an hour. */
  async evaluateOnce(now = Date.now()): Promise<void> {
    if (!this.isEnabled()) return;
    const tenantIds = (await this.liveStateModel
      .distinct('tenantId', TENANT_OWNED_LIVE_STATE_FILTER)
      .exec()) as string[];
    for (const tenantId of tenantIds) {
      if (typeof tenantId !== 'string' || !tenantId.trim()) continue;
      try {
        await this.evaluateTenant(tenantId, now);
      } catch (error) {
        // One tenant's alerts service hiccup must not stop the other tenants
        // from being evaluated on this tick.
        this.logger.warn(`Camera offline evaluation failed for tenant ${tenantId}: ${error}`);
      }
    }
  }

  private async evaluateTenant(tenantId: string, now: number) {
    const alertType = await this.loadAlertType(tenantId);
    if (!alertType) return;

    const threshold = this.resolveThreshold(alertType);
    const staleMs = envNumber('CAMERA_OFFLINE_ALERT_STALE_MS', 300000);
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
      // Only cameras that have a live-state row are counted. A registered camera
      // that has never reported is unknown, not offline; counting it as offline
      // would let paperwork alone push a healthy site over the threshold.
      const siteId = siteByCameraId.get(state.cameraId) ?? '';
      const groupKey = siteId || UNASSIGNED_SITE_GROUP_KEY;
      const tally = groups.get(groupKey) ?? { siteId, offline: 0, total: 0, sampleCameraId: '' };
      tally.total += 1;
      if (this.isOffline(state, now, staleMs)) {
        tally.offline += 1;
        if (!tally.sampleCameraId) tally.sampleCameraId = state.cameraId;
      }
      groups.set(groupKey, tally);
    }

    for (const [groupKey, tally] of groups) {
      // 0/0 is not 100 %, and a one-camera site is 100 % down the instant its
      // single camera blinks — both are noise, so they clear instead of firing.
      const breached =
        tally.total >= minCameras && (tally.offline / tally.total) * 100 >= threshold;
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
    if (now - Number(episode.breachedAt) < dwellMs) return;

    // Claim before sending, conditional on the claim still being free, so two
    // analytics replicas polling the same minute cannot both send.
    const claimed = await this.episodeModel
      .findOneAndUpdate(
        { tenantId, groupKey, alertedAt: { $exists: false } },
        { $set: { alertedAt: now, updatedAt: now } },
      )
      .lean<CameraOfflineEpisodeEntity | null>()
      .exec();
    if (!claimed) return;

    try {
      await this.sendAlert({
        tenantId,
        tally,
        alertType,
        dwellMs,
        now,
        breachedAt: episode.breachedAt,
      });
    } catch (error) {
      // Give the claim back, or one RPC blip would silence the alert for the
      // whole outage.
      await this.episodeModel
        .updateOne({ tenantId, groupKey }, { $unset: { alertedAt: '' } })
        .exec();
      throw error;
    }
  }

  private async sendAlert(input: {
    tenantId: string;
    tally: GroupTally;
    alertType: AlertTypeDefinitionLike;
    dwellMs: number;
    now: number;
    breachedAt: number;
  }) {
    const { tenantId, tally, alertType, dwellMs, now, breachedAt } = input;
    const severity =
      alertType.defaultSeverity === 'low' ||
      alertType.defaultSeverity === 'medium' ||
      alertType.defaultSeverity === 'critical'
        ? alertType.defaultSeverity
        : 'high';
    // Lifting the configured recipients off the alert type and passing them on
    // the message is what makes WhatsApp and email actually send; without it the
    // alert only reaches the realtime channel.
    const notifications =
      alertType.notifications &&
      (Array.isArray(alertType.notifications.email) ||
        Array.isArray(alertType.notifications.whatsapp))
        ? alertType.notifications
        : undefined;

    await firstValueFrom(
      this.alertsClient.send(
        { cmd: 'alerts.notify' },
        this.withInternalToken({
          tenantId,
          // Keyed on the episode start, so a retry after a failed send reuses the
          // same id rather than reading as a second outage.
          id: `cameras-offline:${tally.siteId || UNASSIGNED_SITE_GROUP_KEY}:${breachedAt}`,
          deviceId: tally.sampleCameraId || tally.siteId || tenantId,
          type: ALERT_TYPE_KEY,
          category: alertType.category === 'suspicious' ? 'suspicious' : 'operational',
          severity,
          level: severity === 'high' || severity === 'critical' ? 'critical' : 'warning',
          // The site is named by id only in the payload: the message text is read
          // by people, and an internal key means nothing to them.
          message: `${tally.offline} of ${tally.total} cameras have sent no video for over ${describeDuration(dwellMs)}.`,
          createdAt: new Date(now).toISOString(),
          payload: {
            camerasOffline: {
              siteId: tally.siteId || undefined,
              offlineCameras: tally.offline,
              totalCameras: tally.total,
              offlinePercent: Math.round((tally.offline / tally.total) * 100),
              thresholdPercent: this.resolveThreshold(alertType),
              breachedAt: new Date(breachedAt).toISOString(),
            },
          },
          notifications,
        }) as AlertNotifyMessage,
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

  private async clearEpisode(tenantId: string, groupKey: string) {
    await this.episodeModel.deleteOne({ tenantId, groupKey }).exec();
  }

  private async loadAlertType(tenantId: string): Promise<AlertTypeDefinitionLike | undefined> {
    const alertTypes = await firstValueFrom(
      this.alertsClient.send({ cmd: 'alert-types.list' }, this.withInternalToken({ tenantId })),
    );
    if (!Array.isArray(alertTypes)) return undefined;
    const definition = (alertTypes as AlertTypeDefinitionLike[]).find(
      (entry) => entry?.key === ALERT_TYPE_KEY,
    );
    // `enabled: false` is how an operator switches this rule off for their own
    // tenant, so a missing or disabled type means send nothing — not fall back
    // to defaults and alert anyway.
    return definition && definition.enabled !== false ? definition : undefined;
  }

  private resolveThreshold(alertType: AlertTypeDefinitionLike) {
    // `thresholds.medium` is the fire point; low/high stay available for the
    // operator to read the scale against, as the other taxonomy entries do.
    const configured = alertType.thresholds?.medium;
    return typeof configured === 'number' &&
      Number.isFinite(configured) &&
      configured > 0 &&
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
