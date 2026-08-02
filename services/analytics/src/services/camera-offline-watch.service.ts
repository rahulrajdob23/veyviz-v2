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

/** Percent of a group offline that notifies when the type carries no threshold. */
const DEFAULT_NOTIFY_PERCENT_THRESHOLD = 50;

/**
 * Percent of a group offline that is worth showing in the product when the type
 * carries no threshold. Zero, with the strictly-greater test below, is "one
 * camera is enough" — which is what the owner asked for: a single dark camera
 * has to be visible somewhere, it just must not wake anybody.
 */
const DEFAULT_VISIBLE_PERCENT_THRESHOLD = 0;

/**
 * The two things this rule can say about a group.
 *
 * `notify` is the loud one: more than half the group is dark, someone is
 * messaged. `visible` is the quiet one: something is dark but not most of it, so
 * the alert is written down and shown in the product and nothing is sent.
 *
 * They are told apart downstream by severity alone. `alerts.create` takes the
 * notification policy from the stored alert-type row and ignores anything a
 * producer sends with the alert, so the only lever a background rule has is
 * which severity it asks for: `low` for the quiet band, the row's own
 * `defaultSeverity` for the loud one, and the row's
 * `notifications.notifyOnSeverities` decides which of those reaches a phone.
 * The shipped default lists `high` and `critical`, so the quiet band is quiet
 * out of the box.
 */
type Band = 'visible' | 'notify';

/** So an outage that grows can be recognised as having grown. */
const BAND_RANK: Record<Band, number> = { visible: 1, notify: 2 };

/**
 * How long the condition has to hold before anything is raised. Five minutes,
 * not the hour this shipped with: an hour was chosen to be sure a real outage
 * was underway, but it also meant an operator watching a wall of dead tiles
 * waited an hour to be told what they could already see.
 *
 * The floor under it is the stale window below — a camera cannot be counted
 * offline before its heartbeat has been missing that long — so the shortest
 * honest answer to "how soon will I know" is stale + dwell + one poll.
 */
const DEFAULT_DWELL_MS = 300000;

/**
 * How often the condition is looked at. Capped at half the dwell in
 * `onModuleInit`, because a five-minute dwell measured by a five-minute poll is
 * not a five-minute dwell.
 */
const DEFAULT_INTERVAL_MS = 60000;

/**
 * How long a notifying alert stays quiet before it is repeated. One alert per
 * outage was the rule and it was not enough: the 36-hour outage would have been
 * mentioned once, on the first evening, and then never again while it ran.
 *
 * Daily, not hourly, and only for the notifying band — the quiet band is raised
 * once per outage, because repeating an alert nobody is sent would only fill the
 * alerts list with the same sentence.
 */
const DEFAULT_RENOTIFY_MS = 86400000;

/**
 * How long a live-state row can go unwritten before the camera behind it counts
 * as offline. Two minutes: a connector that dies stops publishing rather than
 * publishing "offline", so this is the only way that failure is seen at all, and
 * at roughly ten seconds between heartbeats it is a dozen missed in a row.
 *
 * Deliberately not `CAMERA_ONLINE_THRESHOLD_MS`, the 15 s window the Live screen
 * paints a camera offline with. That is the right setting for a picture that
 * redraws every few seconds and far too twitchy for an outage rule, so the two
 * must not be wired together.
 */
const DEFAULT_STALE_MS = 120000;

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
 * The other grouping this rule evaluates. A premise is partitioned into floors,
 * and a floor going dark is the same event to the person who has to walk to it
 * as a site going dark — a five-floor building with one floor unwatched reads as
 * 20 % of the site and would never be mentioned if sites were the only group.
 *
 * The floor is read from the live-state row's `agentId`, not from the camera
 * registry. Despite the name that field is the floor — the camera model's own
 * validator says so ("agentId (floorId) is required") — and analytics writes it
 * onto every live-state row from the camera's own `agentId`. Taking it from
 * there rather than from the registry projection means floor grouping still
 * works while that projection is cold, which is precisely when a site-wide
 * outage is hardest to see.
 */
const floorGroupKey = (floorId: string) => `__floor__:${floorId}`;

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
  /** Which of the two groupings this is: the whole site, or one floor of it. */
  kind: 'site' | 'floor';
  siteId: string;
  /** Set only on floor groups. */
  floorId: string;
  /** The floor as a person names it, when the registry has one. */
  floorLabel: string;
  /**
   * The site group a floor group sits inside, so the two can be compared and
   * only one of them speaks. Null when the floor's cameras turn out to span
   * more than one site group, in which case it is judged on its own.
   */
  parentKey: string | null;
  offline: number;
  total: number;
  /** First offline camera seen, so the alert has a real device to hang on. */
  sampleCameraId: string;
};

/** A group with its verdict for this pass. `band: null` means nothing to say. */
type GroupVerdict = {
  tally: GroupTally;
  alertType: AlertTypeDefinitionLike | undefined;
  band: Band | null;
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
 * Raises an operational alert when the cameras of a site — or of one floor of it
 * — stop sending video.
 *
 * It runs here because analytics owns `live_states` — the authority on whether a
 * camera is online — and already holds an internal client to the alerts service.
 * No new cross-service command is introduced: `alert-types.list` and
 * `alerts.create` are both already governed and already called from this service.
 *
 * ## Where this rule is configured, and why
 *
 * Everything an operator is likely to want different for one customer lives on
 * the tenant's own `cameras_offline` alert-type row, edited in Settings:
 *
 * - `thresholds.low` — the point at which an outage is shown in the product.
 * - `thresholds.medium` — the point at which it also notifies.
 * - `defaultSeverity` — the severity of the notifying band.
 * - `notifications.notifyOnSeverities` — which bands actually reach a phone.
 * - `notifications.whatsapp` / `.email` — who is told.
 * - `enabled` — the off switch.
 * - `scope` — all of the above again, for one named site.
 *
 * That row was chosen over a config file or a Helm value for one reason that
 * decides it: an operator has to be able to change one tenant, or one site
 * inside one tenant, without a deployment. A file or a chart value is per-cell,
 * so tuning a noisy customer would re-tune every customer sharing the cell and
 * would need a release to do it. The row is already per-tenant, already
 * per-site through `scope`, already has threshold and recipient fields, and is
 * already the screen an operator opens to change who gets an alert — a second
 * configuration surface for the same rule would be a second place to look and a
 * second thing to disagree with the first.
 *
 * Helm and env are the fallback, and they carry exactly what the row has no
 * field for and what nobody would want to differ per tenant: the timings.
 * `CAMERA_OFFLINE_ALERT_DWELL_MS`, `_RENOTIFY_MS`, `_INTERVAL_MS`, `_STALE_MS`,
 * `_ABANDON_MS`, `_MIN_CAMERAS` and the concurrency limits are read from the
 * environment. Adding them to the alert-type schema instead was rejected
 * deliberately: the schema, the alerts-service model and the Settings editor
 * would all have to carry the new field, and a field written but never read is
 * how this repo has previously shipped a settings surface that changed nothing.
 *
 * A tenant that has configured nothing gets the shipped default row, which is
 * why the rule is not dead on the tenants that already exist — see
 * `SHIPPED_DEFAULT_ALERT_TYPE`.
 *
 * ## Ceilings worth naming
 *
 * Recovery is only seen at poll boundaries, so an outage that clears inside one
 * interval leaves the episode marked alerted and the next outage arrives silent
 * until the episode ages out. That is inherent to polling; with a one-minute
 * interval the window is small enough to accept, and it is not worth an event
 * stream to remove.
 *
 * A floor that is worse than its site takes the alert away from the site, and
 * with it any lesser floor of the same site — see `decideGroups`. That is the
 * price of not sending two alerts about the same cameras.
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
    const dwellMs = envNumber('CAMERA_OFFLINE_ALERT_DWELL_MS', DEFAULT_DWELL_MS);
    // A dwell is only as good as the poll that measures it. The interval used to
    // equal the dwell, which meant a "five minute" wait was somewhere between
    // five and ten minutes and nobody could tell which. Half the dwell is the
    // ceiling that keeps the advertised number honest, and a configured interval
    // longer than that is corrected rather than obeyed — silently obeying it is
    // how the wait grows without the setting that names it ever changing.
    const configuredIntervalMs = envNumber('CAMERA_OFFLINE_ALERT_INTERVAL_MS', DEFAULT_INTERVAL_MS);
    const intervalMs = Math.min(configuredIntervalMs, Math.max(1, Math.floor(dwellMs / 2)));
    if (intervalMs !== configuredIntervalMs) {
      this.logger.warn(
        `Camera offline poll interval ${configuredIntervalMs}ms is longer than half the ` +
          `${dwellMs}ms dwell; polling every ${intervalMs}ms instead so the dwell means what it says`,
      );
    }
    // No evaluation on boot: the dwell period is measured from persisted state,
    // so a pod that restarts mid-outage loses nothing by waiting one interval.
    this.timer = setInterval(() => {
      void this.runScheduledPass().catch((error) =>
        this.logger.error('Camera offline evaluation failed', error),
      );
    }, intervalMs);
    this.logger.log(
      `Camera offline watch started (every ${intervalMs}ms, dwell ${dwellMs}ms, ` +
        `re-notify ${envNumber('CAMERA_OFFLINE_ALERT_RENOTIFY_MS', DEFAULT_RENOTIFY_MS)}ms)`,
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

    const staleMs = envNumber('CAMERA_OFFLINE_ALERT_STALE_MS', DEFAULT_STALE_MS);
    // A live-state row is never deleted by anything in the product, so a
    // decommissioned camera leaves one that reads offline forever and never
    // recovers. Past this horizon the row is a removed camera, not an outage.
    const abandonMs = envNumber('CAMERA_OFFLINE_ALERT_ABANDON_MS', 604800000);
    // Reconciled with "even one dark camera has to be visible": this is now a
    // gate on the notifying band only, not on the rule. It exists because "more
    // than half" is a statement about a group big enough to have halves — a
    // one-camera site is 100 % down the instant its only camera blinks, and
    // messaging someone about that is the noise the setting was added to stop.
    // The quiet band ignores it and needs only one dark camera, so that site
    // still gets an alert in the product; an operator who does want a phone call
    // for a single-camera site sets this to 1.
    const minCameras = envNumber('CAMERA_OFFLINE_ALERT_MIN_CAMERAS', 2);
    const dwellMs = envNumber('CAMERA_OFFLINE_ALERT_DWELL_MS', DEFAULT_DWELL_MS);
    const renotifyMs = envNumber('CAMERA_OFFLINE_ALERT_RENOTIFY_MS', DEFAULT_RENOTIFY_MS);

    const states = await this.liveStateModel.find({ tenantId }).lean<LiveStateEntity[]>().exec();
    if (!states.length) return;
    const cameras = await this.cameraModel.find({ tenantId }).lean<CameraEntity[]>().exec();
    const cameraById = new Map(cameras.map((camera) => [camera.id, camera] as const));

    const groups = this.buildGroups(states, cameraById, { now, staleMs, abandonMs });
    const verdicts = new Map<string, GroupVerdict>();
    for (const [groupKey, tally] of groups) {
      // Resolved per group and not once per tenant, so a site with its own row
      // gets its own severity, its own thresholds and its own off switch. A
      // floor resolves the row of the site it sits in.
      const alertType = resolveAlertTypeForSite(
        alertTypes,
        ALERT_TYPE_KEY,
        tally.siteId || undefined,
        SHIPPED_DEFAULT_ALERT_TYPE,
      );
      verdicts.set(groupKey, {
        tally,
        alertType,
        band: alertType ? this.classify(tally, alertType, minCameras) : null,
      });
    }

    for (const [groupKey, decision] of this.decideGroups(verdicts)) {
      const verdict = verdicts.get(groupKey);
      if (!verdict) continue;
      // Switched off for this site. The episode row is left to the age sweep
      // above rather than deleted, so turning the rule back on does not
      // immediately re-alert on an outage that has been running the whole time.
      if (!verdict.alertType) continue;
      if (!decision) {
        await this.clearEpisode(tenantId, groupKey);
        continue;
      }
      await this.raiseIfDwellElapsed({
        tenantId,
        groupKey,
        tally: verdict.tally,
        alertType: verdict.alertType,
        band: decision,
        dwellMs,
        renotifyMs,
        now,
      });
    }
  }

  /**
   * Tallies every live-state row into the site group it belongs to and, when the
   * row names a floor, into that floor's group as well. A camera is therefore
   * counted twice — once per grouping — and `decideGroups` is what stops that
   * turning into two alerts.
   */
  private buildGroups(
    states: LiveStateEntity[],
    cameraById: Map<string, CameraEntity>,
    window: { now: number; staleMs: number; abandonMs: number },
  ) {
    const { now, staleMs, abandonMs } = window;
    const groups = new Map<string, GroupTally>();
    const tallyInto = (
      groupKey: string,
      seed: Omit<GroupTally, 'offline' | 'total' | 'sampleCameraId'>,
      cameraId: string,
      offline: boolean,
    ) => {
      const group = groups.get(groupKey) ?? { ...seed, offline: 0, total: 0, sampleCameraId: '' };
      group.total += 1;
      if (offline) {
        group.offline += 1;
        if (!group.sampleCameraId) group.sampleCameraId = cameraId;
      }
      groups.set(groupKey, group);
      return group;
    };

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
      const registered = cameraById.get(state.cameraId);
      if (!registered && this.isAbandoned(state, now, abandonMs)) {
        continue;
      }
      // Only cameras that have a live-state row are counted. A registered camera
      // that has never reported is unknown, not offline; counting it as offline
      // would let paperwork alone push a healthy site over the threshold.
      const siteId = (registered?.siteId ?? '').trim();
      const deviceId = (state.deviceId ?? '').trim();
      const siteKey = siteId
        ? siteId
        : deviceId
          ? connectorGroupKey(deviceId)
          : UNASSIGNED_SITE_GROUP_KEY;
      const offline = this.isOffline(state, now, staleMs);
      tallyInto(
        siteKey,
        { kind: 'site', siteId, floorId: '', floorLabel: '', parentKey: null },
        state.cameraId,
        offline,
      );

      const floorId = (state.agentId ?? '').trim();
      if (!floorId) continue;
      const floorLabel = (registered?.floorLabel ?? '').trim();
      const floor = tallyInto(
        floorGroupKey(floorId),
        { kind: 'floor', siteId, floorId, floorLabel, parentKey: siteKey },
        state.cameraId,
        offline,
      );
      // A floor whose cameras turn out to sit in two different site groups has
      // no single parent to be compared against, so it is judged on its own
      // rather than silently attached to whichever site was seen first.
      if (floor.parentKey && floor.parentKey !== siteKey) floor.parentKey = null;
      // The registry warms up unevenly; take a label from whichever camera has
      // one rather than only from the first row of the floor.
      if (!floor.floorLabel && floorLabel) floor.floorLabel = floorLabel;
    }
    return groups;
  }

  /**
   * Which band a group is in, or null when it is healthy enough to say nothing.
   *
   * Strictly greater than the threshold: at the shipped 50 % the notifying band
   * is "more than half the group is dark", so one camera of two blinking out is
   * not an outage. At 100 there is nothing above the threshold, so an operator
   * who sets it there meaning "tell me when every camera is dark" would get
   * permanent silence — that one setting reads as at-or-above.
   *
   * The quiet band uses the same test against `thresholds.low`, which ships as 0,
   * so a single dark camera clears it and 0 of 12 does not. 0/0 is not 100 %:
   * a group with nothing in it never reaches here because `total` is at least 1
   * for any group that exists.
   */
  private classify(
    tally: GroupTally,
    alertType: AlertTypeDefinitionLike,
    minCameras: number,
  ): Band | null {
    const offlinePercent = (tally.offline / tally.total) * 100;
    const beats = (threshold: number) =>
      threshold >= 100 ? offlinePercent >= 100 : offlinePercent > threshold;
    if (tally.total >= minCameras && beats(this.resolveNotifyThreshold(alertType))) {
      return 'notify';
    }
    if (tally.offline > 0 && beats(this.resolveVisibleThreshold(alertType))) {
      return 'visible';
    }
    return null;
  }

  /**
   * Which groups actually speak, given that every camera has been counted twice —
   * once for its site, once for its floor.
   *
   * The rule is: the site speaks unless one of its floors has something worse to
   * say, and then only those floors speak. Both halves of that matter.
   *
   * Firing the most specific group would have been the obvious answer and it is
   * wrong: when a whole site goes dark every floor in it breaches too, so a
   * five-floor building would have sent five alerts about one outage — the storm
   * this has to avoid — and each of them would have understated the event as a
   * floor problem. Firing both is worse still: the same cameras described twice,
   * once as a site and once as a floor, in the same list.
   *
   * The exception is what makes floors worth evaluating at all. One floor of five
   * going dark is 20 % of the site, well under any sane site threshold, and the
   * site group would say nothing while a fifth of the building is unwatched. When
   * a floor's band beats its site's, the floor is the true statement and the site
   * stands aside.
   *
   * The price, stated rather than hidden: a lesser floor of the same site is
   * dropped in that case, and so is the site's own quieter alert. A site with one
   * floor fully dark and one camera down elsewhere reports the dark floor and
   * says nothing about the single camera until that floor recovers. One accurate
   * alert was judged better than two overlapping ones.
   */
  private decideGroups(verdicts: Map<string, GroupVerdict>): Map<string, Band | null> {
    const decisions = new Map<string, Band | null>();
    const floorsByParent = new Map<string, string[]>();
    for (const [groupKey, verdict] of verdicts) {
      decisions.set(groupKey, verdict.band);
      if (verdict.tally.kind !== 'floor') continue;
      if (!verdict.tally.parentKey) {
        // A floor whose cameras sit in more than one site group cannot be
        // compared against any one of them, and every camera in it is already
        // counted in one of those groups — so it stays silent rather than adding
        // a second alert about cameras that are already being reported. This is
        // reachable in ordinary use: with a cold camera registry, cameras are
        // grouped by the connector that reports them, and one floor served by
        // two connectors lands here.
        decisions.set(groupKey, null);
        continue;
      }
      const siblings = floorsByParent.get(verdict.tally.parentKey) ?? [];
      siblings.push(groupKey);
      floorsByParent.set(verdict.tally.parentKey, siblings);
    }

    const rank = (band: Band | null) => (band ? BAND_RANK[band] : 0);
    for (const [parentKey, floorKeys] of floorsByParent) {
      const siteBand = verdicts.get(parentKey)?.band ?? null;
      const loudestFloor = floorKeys.reduce(
        (worst, key) => Math.max(worst, rank(verdicts.get(key)?.band ?? null)),
        0,
      );
      if (loudestFloor <= rank(siteBand)) {
        // The site already says it at least as loudly, including the case where
        // the site is a single floor and the two groups are the same cameras.
        for (const key of floorKeys) decisions.set(key, null);
        continue;
      }
      decisions.set(parentKey, null);
      for (const key of floorKeys) {
        if (rank(verdicts.get(key)?.band ?? null) < loudestFloor) decisions.set(key, null);
      }
    }
    return decisions;
  }

  private async raiseIfDwellElapsed(input: {
    tenantId: string;
    groupKey: string;
    tally: GroupTally;
    alertType: AlertTypeDefinitionLike;
    band: Band;
    dwellMs: number;
    renotifyMs: number;
    now: number;
  }) {
    const { tenantId, groupKey, tally, alertType, band, dwellMs, renotifyMs, now } = input;
    const episode = await this.episodeModel
      .findOneAndUpdate(
        { tenantId, groupKey },
        { $setOnInsert: { tenantId, groupKey, breachedAt: now }, $set: { updatedAt: now } },
        { upsert: true, new: true },
      )
      .lean<CameraOfflineEpisodeEntity | null>()
      .exec();
    if (!episode) return;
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
    if (!this.isDue(episode, band, renotifyMs, now)) return;

    await this.claimSendConfirm({
      tenantId,
      groupKey,
      band,
      observedAlertedAt: episode.alertedAt,
      now,
      send: () =>
        this.sendAlert({
          tenantId,
          groupKey,
          tally,
          alertType,
          band,
          now,
          breachedAt: episode.breachedAt,
          previousAlertedAt: episode.alertedAt,
        }),
    });
  }

  /**
   * Whether this episode has anything left to say on this pass.
   *
   * Three cases, and the last two are the reason this is not just
   * `if (episode.alertedAt) return`:
   *
   * - Never alerted: say it.
   * - Alerted, and the outage has since grown from the quiet band into the
   *   notifying one: say it now rather than at the next daily repeat. An outage
   *   that starts as one dark camera and becomes a dark site is the ordinary
   *   shape of the failure this rule exists for, and holding the loud alert back
   *   for up to a day because a quiet one went out first would defeat it.
   * - Alerted at the notifying band and still notifying: repeat every
   *   `renotifyMs`, because one message at the start of a 36-hour outage is not
   *   someone being told about a 36-hour outage.
   *
   * The quiet band is deliberately not repeated. It is raised once per outage:
   * nobody is sent it, so repeating it would only add the same sentence to the
   * alerts list every day until the camera came back.
   */
  private isDue(
    episode: CameraOfflineEpisodeEntity,
    band: Band,
    renotifyMs: number,
    now: number,
  ) {
    const alertedAt = Number(episode.alertedAt);
    if (!Number.isFinite(alertedAt) || alertedAt <= 0) return true;
    const alertedBand = episode.alertedBand === 'notify' ? 'notify' : 'visible';
    if (BAND_RANK[band] > BAND_RANK[alertedBand]) return true;
    if (band !== 'notify') return false;
    // A clock stepping backwards must not park the next repeat a day away.
    if (alertedAt > now) return true;
    return now - alertedAt >= renotifyMs;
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
   *
   * `alertedAt` is no longer "has this episode ever spoken" but "when did it last
   * speak", because an ongoing outage repeats. The claim therefore matches on the
   * value this pass based its decision on: a replica that reasoned about an
   * episode which has since been sent by another finds nothing to claim, which is
   * the same mutual exclusion the `$exists` test used to give and also covers the
   * repeats and the escalation. Duplicating the "is it due" arithmetic into the
   * filter was the alternative and would have been a second copy to keep in step.
   */
  private async claimSendConfirm(input: {
    tenantId: string;
    groupKey: string;
    band: Band;
    /** What `isDue` read. Absent means the episode had never alerted. */
    observedAlertedAt?: number;
    now: number;
    send: () => Promise<void>;
  }) {
    const { tenantId, groupKey, band, observedAlertedAt, now, send } = input;
    const claimToken = `${this.workerId}:${randomUUID()}`;
    const claimed = await this.episodeModel
      .findOneAndUpdate(
        {
          tenantId,
          groupKey,
          alertedAt: observedAlertedAt === undefined ? { $exists: false } : observedAlertedAt,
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
    // alerted that another replica is still working on. `alertedBand` is written
    // with it so the next pass can tell a repeat from an escalation.
    await this.episodeModel
      .updateOne(
        { tenantId, groupKey, claimToken },
        {
          $set: { alertedAt: now, alertedBand: band, updatedAt: now },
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
    band: Band;
    now: number;
    breachedAt: number;
    previousAlertedAt?: number;
  }) {
    const { tenantId, groupKey, tally, alertType, band, now, breachedAt, previousAlertedAt } = input;
    // The quiet band is always `low`, and that is the whole mechanism that keeps
    // it quiet: the alert-type row's `notifyOnSeverities` ships as high and
    // critical, so the alerts service writes this one down and stops before the
    // notifier. An operator who wants to be messaged about the smaller outages
    // ticks "low" on that row rather than anything changing here.
    const severity =
      band === 'visible'
        ? 'low'
        : alertType.defaultSeverity === 'low' ||
            alertType.defaultSeverity === 'medium' ||
            alertType.defaultSeverity === 'critical'
          ? alertType.defaultSeverity
          : 'high';
    if (band === 'visible' && this.notifiesOnLow(alertType)) {
      // Not fatal and not silently accepted: the row says low severities do
      // notify, so this quiet alert will reach a phone. That is a legitimate
      // choice an operator can make in Settings, but it is also what a row saved
      // without any severity policy looks like, so it is worth one line in the
      // log rather than a surprise on someone's phone.
      this.logger.log(
        `Alert type ${ALERT_TYPE_KEY} for tenant ${tenantId} notifies on low severity, ` +
          `so the below-threshold alert for ${groupKey} will be sent as well as raised`,
      );
    }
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
            // the same id rather than reading as a second outage. The band and
            // the previous send are in it too, because an outage now speaks more
            // than once: each daily repeat and each escalation is a new row in
            // the alerts list, while a retry of the same one is not. Without the
            // band, an escalation would collide with the quiet alert it is
            // escalating from and be swallowed as a duplicate.
            id: `cameras-offline:${groupKey}:${breachedAt}:${band}:${previousAlertedAt ?? 0}`,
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
              // How long it has actually been dark, not how long the rule waits.
              // On a repeat three days into an outage, "for over 5 minutes" is
              // true and useless; the person reading it needs the real figure.
              message:
                `${tally.offline} of ${tally.total} cameras${this.describeWhere(tally)} ` +
                `have sent no video for over ${describeDuration(Math.max(0, now - breachedAt))}.`,
              camerasOffline: {
                group: tally.kind,
                siteId: tally.siteId || undefined,
                floorId: tally.floorId || undefined,
                offlineCameras: tally.offline,
                totalCameras: tally.total,
                offlinePercent: Math.round((tally.offline / tally.total) * 100),
                thresholdPercent: this.resolveNotifyThreshold(alertType),
                visibleThresholdPercent: this.resolveVisibleThreshold(alertType),
                // `visible` is the band that is deliberately not sent anywhere.
                // It is on the alert so the product can say why nobody was
                // messaged, instead of leaving it looking like a failed delivery.
                band,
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

  /**
   * Where the outage is, in words, for the sentence a person reads.
   *
   * A floor is named by its label and never by `floorId`. An internal key means
   * nothing to the person holding the phone, and this product's standing rule is
   * that no business name is better than a machine key — so a floor whose label
   * has not reached the registry yet is described as "on one floor", which is
   * still true and still tells them to look at the floor breakdown.
   */
  private describeWhere(tally: GroupTally) {
    if (tally.kind !== 'floor') return '';
    return tally.floorLabel ? ` on ${tally.floorLabel}` : ' on one floor';
  }

  /** The percent at or above which someone is messaged. */
  private resolveNotifyThreshold(alertType: AlertTypeDefinitionLike) {
    return this.readPercent(alertType.thresholds?.medium, DEFAULT_NOTIFY_PERCENT_THRESHOLD);
  }

  /**
   * The percent at or above which the outage is written down and shown, without
   * anyone being messaged. Zero — "as soon as one camera is dark" — is the
   * shipped value and a real setting, not a missing one.
   */
  private resolveVisibleThreshold(alertType: AlertTypeDefinitionLike) {
    return this.readPercent(alertType.thresholds?.low, DEFAULT_VISIBLE_PERCENT_THRESHOLD);
  }

  /**
   * Zero is a real setting and has to survive: rejecting it as falsy would
   * silently turn "tell me as soon as anything goes dark" into "half".
   */
  private readPercent(configured: number | undefined, fallback: number) {
    return typeof configured === 'number' &&
      Number.isFinite(configured) &&
      configured >= 0 &&
      configured <= 100
      ? configured
      : fallback;
  }

  /** Whether this row would send the quiet band to someone anyway. */
  private notifiesOnLow(alertType: AlertTypeDefinitionLike) {
    const recipients =
      (alertType.notifications?.whatsapp?.length ?? 0) +
      (alertType.notifications?.email?.length ?? 0);
    if (recipients === 0) return false;
    const severities = alertType.notifications?.notifyOnSeverities;
    // No policy at all means the alerts service notifies on every severity, so
    // a row saved without one is exactly the case this warns about.
    return !severities || severities.includes('low');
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
