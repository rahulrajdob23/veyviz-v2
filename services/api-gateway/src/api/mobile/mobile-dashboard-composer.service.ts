import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { AlertsService } from '../alerts/alerts.service';
import { CamerasService } from '../cameras/cameras.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { LprAuthorityRoutingService } from '../lpr/lpr-authority-routing.service';
import { RecordingsService } from '../recordings/recordings.service';
import { MobileAnalyticsSummaryService } from './mobile-analytics-summary.service';
import type { MobileDashboardQuery } from './mobile-dashboard.schemas';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';
import {
  MobilePriorityService,
  type MobilePriorityResult,
} from './mobile-priority.service';
import { MobileDevicesService } from './mobile-devices.service';

type MobileDashboardCard = {
  id: string;
  title: string;
  subtitle?: string;
  resourceType: 'alert' | 'camera' | 'lnpr' | 'incident';
  resourceId: string;
  priority: MobilePriorityResult;
  rail: string;
  occurredAt?: string;
  siteId?: string;
  siteName?: string;
  siteDisplayOrder?: number;
  floorId?: string;
  floorLabel?: string;
  floorDisplayOrder?: number;
  zoneId?: string;
  zoneLabel?: string;
  zoneDisplayOrder?: number;
  cameraId?: string;
  cameraName?: string;
  cameraDisplayOrder?: number;
};

@Injectable()
export class MobileDashboardComposerService {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly alerts: AlertsService,
    private readonly cameras: CamerasService,
    private readonly lpr: LprAuthorityRoutingService,
    private readonly priority: MobilePriorityService,
    private readonly mobileDevices?: MobileDevicesService,
    private readonly recordings?: RecordingsService,
    private readonly mobileAnalytics?: MobileAnalyticsSummaryService,
    private readonly mobileFlags?: MobileFeatureFlagsService,
  ) {}

  async compose(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    query: MobileDashboardQuery = { include: [] },
  ) {
    const scope = {
      siteId: query.siteId,
      floorId: query.floorId,
    };
    const include = new Set(query.include ?? []);
    const hasGeographicScope = Boolean(scope.siteId || scope.floorId);
    const recordingsRequested = include.has('recordings');
    const occupancyRequested = include.has('occupancy');
    const operationsRequested = include.has('operations');
    const recordingsPermitted = hasPermission(user, 'recording.files.read');
    const occupancyPermitted = hasPermission(
      user,
      'analytics.floor_traffic.read',
    );
    const operationsPermitted = hasPermission(
      user,
      'analytics.infrastructure.read',
    );
    const occupancyEnabled =
      this.mobileFlags?.isEnabled('MOBILE_OCCUPANCY_ANALYTICS_ENABLED') ===
      true;
    const operationsEnabled =
      this.mobileFlags?.isEnabled('MOBILE_OPERATIONS_ANALYTICS_ENABLED') ===
      true;
    const recordingsCanRead =
      recordingsRequested && recordingsPermitted && Boolean(this.recordings);
    const occupancyCanRead =
      occupancyRequested &&
      occupancyPermitted &&
      occupancyEnabled &&
      Boolean(this.mobileAnalytics);
    const operationsCanRead =
      operationsRequested &&
      operationsPermitted &&
      operationsEnabled &&
      Boolean(this.mobileAnalytics);
    const baseScopeQuery = compactRecord(scope);

    const [
      snapshot,
      alerts,
      cameras,
      lnprVisits,
      notifications,
      recordings,
      occupancy,
      operations,
    ] = await Promise.allSettled([
      hasGeographicScope
        ? Promise.resolve(undefined)
        : this.dashboard.getSnapshot(tenantId, user, sourceIp),
      this.alerts.list(
        { page: 1, limit: 10, ...baseScopeQuery },
        tenantId,
        user,
        sourceIp,
      ),
      this.cameras.list(
        {
          page: 1,
          limit: 100,
          ...compactRecord({ siteId: scope.siteId, agentId: scope.floorId }),
        },
        tenantId,
        user,
        sourceIp,
      ),
      this.lpr.getLprVisitSessions(
        tenantId,
        {
          page: '1',
          limit: '10',
          ...compactRecord({ siteId: scope.siteId, agentId: scope.floorId }),
        },
        user,
        sourceIp,
      ),
      this.mobileDevices
        ? this.mobileDevices.listNotifications(
            tenantId,
            { limit: 25, unreadOnly: true },
            user,
            { sourceIp },
          )
        : Promise.resolve(undefined),
      recordingsCanRead
        ? this.recordings!.list(
            { page: 1, limit: 5, ...baseScopeQuery },
            tenantId,
            user,
            sourceIp,
          )
        : Promise.resolve(undefined),
      occupancyCanRead
        ? this.mobileAnalytics!.occupancySummary(
            baseScopeQuery,
            tenantId,
            user,
            sourceIp,
          )
        : Promise.resolve(undefined),
      operationsCanRead
        ? this.mobileAnalytics!.operationsOverview(
            baseScopeQuery,
            tenantId,
            user,
            sourceIp,
          )
        : Promise.resolve(undefined),
    ]);
    const warnings = [
      settledWarning(snapshot, 'dashboard_snapshot_unavailable'),
      settledWarning(alerts, 'alerts_unavailable'),
      settledWarning(cameras, 'cameras_unavailable'),
      settledWarning(lnprVisits, 'lnpr_unavailable'),
      settledWarning(notifications, 'notifications_unavailable'),
      optionalReadWarning({
        requested: recordingsRequested,
        permitted: recordingsPermitted,
        enabled: true,
        available: Boolean(this.recordings),
        result: recordings,
        permissionWarning: 'recent_recordings_permission_not_granted',
        disabledWarning: 'recent_recordings_disabled',
        unavailableWarning: 'recent_recordings_unavailable',
      }),
      optionalReadWarning({
        requested: occupancyRequested,
        permitted: occupancyPermitted,
        enabled: occupancyEnabled,
        available: Boolean(this.mobileAnalytics),
        result: occupancy,
        permissionWarning: 'occupancy_breaches_permission_not_granted',
        disabledWarning: 'occupancy_breaches_disabled',
        unavailableWarning: 'occupancy_breaches_unavailable',
      }),
      optionalReadWarning({
        requested: operationsRequested,
        permitted: operationsPermitted,
        enabled: operationsEnabled,
        available: Boolean(this.mobileAnalytics),
        result: operations,
        permissionWarning: 'operations_anomalies_permission_not_granted',
        disabledWarning: 'operations_anomalies_disabled',
        unavailableWarning: 'operations_anomalies_unavailable',
      }),
      ...(occupancyCanRead ? resultWarnings(settledData(occupancy)) : []),
      ...(operationsCanRead ? resultWarnings(settledData(operations)) : []),
    ].filter((value): value is string => Boolean(value));
    const snapshotData = settledData(snapshot);
    const alertRows = scopedRows(listRows(settledData(alerts)), scope);
    const cameraRows = scopedRows(listRows(settledData(cameras)), scope);
    const lnprRows = scopedRows(listRows(settledData(lnprVisits)), scope);
    const notificationRows = listRows(settledData(notifications));
    const recordingRows = scopedRows(listRows(settledData(recordings)), scope);
    const notificationStatus =
      notifications.status === 'rejected' ? 'unavailable' : 'ready';

    const generatedAt =
      stringField(object(snapshotData), 'generatedAt') ??
      new Date().toISOString();
    const priorityNow = Date.parse(generatedAt);
    const priorityClock = Number.isFinite(priorityNow)
      ? priorityNow
      : Date.now();
    const alertCards = alertRows.map((row) =>
      this.toAlertCard(row, priorityClock),
    );
    const cameraCards = cameraRows.map((row) =>
      this.toCameraCard(row, priorityClock),
    );
    const lnprCards = lnprRows.map((row) =>
      this.toLnprCard(row, user, priorityClock),
    );
    const recentRecordings = recordingRows
      .map((row) => toCompactRecording(row, this.priority, priorityClock))
      .sort(compareRecordRecency)
      .slice(0, 5);
    const occupancyBreaches = toOccupancyBreaches(
      settledData(occupancy),
      scope,
      this.priority,
      priorityClock,
    );
    const operationsAnomalies = toOperationsAnomalies(
      settledData(operations),
      scope,
      this.priority,
      priorityClock,
    );
    const offlineCameraCards = cameraCards.filter((card) =>
      card.priority.reasons.some((reason) =>
        ['camera_offline_or_critical', 'camera_degraded'].includes(reason),
      ),
    );
    const criticalEvents = [...alertCards, ...lnprCards]
      .filter((card) => ['critical', 'high'].includes(card.priority.band))
      .sort(comparePriorityCards)
      .slice(0, 5);

    return {
      data: {
        tenantId,
        generatedAt,
        summary: {
          activeAlerts: alertCards.length,
          criticalEvents: criticalEvents.length,
          camerasTotal: cameraCards.length,
          camerasOffline: offlineCameraCards.filter((card) =>
            card.priority.reasons.includes('camera_offline_or_critical'),
          ).length,
          camerasDegraded: offlineCameraCards.filter((card) =>
            card.priority.reasons.includes('camera_degraded'),
          ).length,
          lnprHits: lnprCards.filter((card) => card.priority.score >= 70)
            .length,
          ...(recordingsRequested
            ? { recentRecordings: recentRecordings.length }
            : {}),
          ...(occupancyRequested
            ? { occupancyBreaches: occupancyBreaches.length }
            : {}),
          ...(operationsRequested
            ? { operationsAnomalies: operationsAnomalies.length }
            : {}),
        },
        sections: {
          activeAlerts: alertCards.sort(comparePriorityCards).slice(0, 5),
          offlineOrDegradedCameras: offlineCameraCards
            .sort(comparePriorityCards)
            .slice(0, 5),
          criticalEvents,
          ...(occupancyRequested ? { occupancyBreaches } : {}),
          ...(operationsRequested ? { operationsAnomalies } : {}),
          quickLive: cameraCards.sort(comparePriorityCards).slice(0, 6),
          recentIncidents: alertCards
            .filter((card) => normalized(card.subtitle) !== 'closed')
            .sort(compareRecencyCards)
            .slice(0, 5),
          ...(recordingsRequested ? { recentRecordings } : {}),
          lnprHits: lnprCards.sort(comparePriorityCards).slice(0, 5),
          notifications: {
            unreadCount: notificationRows.length,
            status: notificationStatus,
            capped: notificationRows.length >= 25,
          },
        },
        snapshot: hasGeographicScope
          ? undefined
          : compactSnapshot(snapshotData),
        scope: {
          ...scope,
          include: Array.from(include),
        },
        warnings,
      },
      meta: {
        partial: warnings.length > 0,
        limits: {
          alerts: 10,
          cameras: 100,
          lnpr: 10,
          notifications: 25,
          ...(recordingsRequested ? { recentRecordings: 5 } : {}),
          ...(occupancyRequested ? { occupancyBreaches: 5 } : {}),
          ...(operationsRequested ? { operationsAnomalies: 5 } : {}),
        },
      },
    };
  }

  private toAlertCard(row: unknown, now: number): MobileDashboardCard {
    const alert = object(row);
    const id = stringField(alert, 'id') ?? 'alert';
    const severity = stringField(alert, 'severity') ?? 'unknown';
    const status = stringField(alert, 'status') ?? 'open';
    const createdAt = stringField(alert, 'createdAt');
    return {
      id,
      title: `${titleCase(severity)} alert`,
      subtitle: status,
      resourceType: 'alert',
      resourceId: id,
      siteId: stringField(alert, 'siteId'),
      siteName: stringField(alert, 'siteName'),
      siteDisplayOrder: numberField(alert, 'siteDisplayOrder'),
      floorId: stringField(alert, 'floorId'),
      floorLabel:
        stringField(alert, 'floorLabel') ?? stringField(alert, 'floorName'),
      floorDisplayOrder: numberField(alert, 'floorDisplayOrder'),
      zoneId: stringField(alert, 'zoneId'),
      zoneLabel:
        stringField(alert, 'zoneLabel') ?? stringField(alert, 'zoneName'),
      zoneDisplayOrder: numberField(alert, 'zoneDisplayOrder'),
      cameraId: stringField(alert, 'cameraId'),
      cameraName:
        stringField(alert, 'cameraName') ?? stringField(alert, 'name'),
      cameraDisplayOrder: numberField(alert, 'cameraDisplayOrder'),
      occurredAt: createdAt,
      priority: this.priority.score(
        {
          severity,
          status,
          createdAt,
        },
        now,
      ),
      rail: 'active_alerts',
    };
  }

  private toCameraCard(row: unknown, now: number): MobileDashboardCard {
    const camera = object(row);
    const health = object(camera.health);
    const streamRuntime = object(camera.streamRuntime);
    const status =
      stringField(camera, 'status') ??
      stringField(health, 'status') ??
      stringField(streamRuntime, 'status') ??
      booleanStatus(camera.online) ??
      'unknown';
    const id =
      stringField(camera, 'id') ?? stringField(camera, 'cameraId') ?? 'camera';
    const cameraId = stringField(camera, 'cameraId') ?? id;
    return {
      id,
      title: stringField(camera, 'name') ?? cameraId,
      subtitle: status,
      resourceType: 'camera',
      resourceId: cameraId,
      siteId: stringField(camera, 'siteId'),
      siteName: stringField(camera, 'siteName'),
      siteDisplayOrder: numberField(camera, 'siteDisplayOrder'),
      floorId: stringField(camera, 'floorId'),
      floorLabel:
        stringField(camera, 'floorLabel') ?? stringField(camera, 'floorName'),
      floorDisplayOrder: numberField(camera, 'floorDisplayOrder'),
      zoneId: stringField(camera, 'zoneId'),
      zoneLabel:
        stringField(camera, 'zoneLabel') ?? stringField(camera, 'zoneName'),
      zoneDisplayOrder: numberField(camera, 'zoneDisplayOrder'),
      cameraId,
      cameraName:
        stringField(camera, 'cameraName') ?? stringField(camera, 'name'),
      cameraDisplayOrder: numberField(camera, 'cameraDisplayOrder'),
      occurredAt:
        stringField(camera, 'updatedAt') ??
        stringField(health, 'updatedAt') ??
        stringField(streamRuntime, 'updatedAt'),
      priority: this.priority.score(
        {
          cameraStatus: status,
          criticality: priorityCriticality(
            camera.criticality ?? camera.businessPriority ?? camera.priority,
          ),
          pinned: Boolean(camera.pinned),
          recentlyViewed: Boolean(camera.recentlyViewed),
          updatedAt:
            stringField(camera, 'updatedAt') ??
            stringField(health, 'updatedAt') ??
            stringField(streamRuntime, 'updatedAt'),
        },
        now,
      ),
      rail: ['offline', 'critical', 'degraded', 'warning'].includes(
        normalized(status),
      )
        ? 'needs_attention'
        : 'quick_live',
    };
  }

  private toLnprCard(
    row: unknown,
    user: RequestUser | undefined,
    now: number,
  ): MobileDashboardCard {
    const visit = object(row);
    const id = stringField(visit, 'id') ?? 'lnpr';
    const plateText = stringField(visit, 'plateText');
    const authorityStatus =
      stringField(visit, 'authorityStatus') ??
      stringField(visit, 'policyStatus') ??
      'visit';
    const startedAt = stringField(visit, 'startedAt');
    return {
      id,
      title: canViewFullPlate(user) && plateText ? plateText : 'LNPR visit',
      subtitle: authorityStatus,
      resourceType: 'lnpr',
      resourceId: id,
      siteId: stringField(visit, 'siteId'),
      siteName: stringField(visit, 'siteName'),
      siteDisplayOrder: numberField(visit, 'siteDisplayOrder'),
      floorId: stringField(visit, 'floorId'),
      floorLabel:
        stringField(visit, 'floorLabel') ?? stringField(visit, 'floorName'),
      floorDisplayOrder: numberField(visit, 'floorDisplayOrder'),
      zoneId: stringField(visit, 'zoneId'),
      zoneLabel:
        stringField(visit, 'zoneLabel') ?? stringField(visit, 'zoneName'),
      zoneDisplayOrder: numberField(visit, 'zoneDisplayOrder'),
      cameraId: stringField(visit, 'cameraId'),
      cameraName:
        stringField(visit, 'cameraName') ?? stringField(visit, 'name'),
      cameraDisplayOrder: numberField(visit, 'cameraDisplayOrder'),
      occurredAt: startedAt,
      priority: this.priority.score(
        {
          authorityStatus,
          policyStatus: authorityStatus,
          createdAt: startedAt,
        },
        now,
      ),
      rail: 'lnpr_hits',
    };
  }
}

type MobileDashboardScope = {
  siteId?: string;
  floorId?: string;
};

type OptionalReadWarningInput = {
  requested: boolean;
  permitted: boolean;
  enabled: boolean;
  available: boolean;
  result: PromiseSettledResult<unknown>;
  permissionWarning: string;
  disabledWarning: string;
  unavailableWarning: string;
};

function optionalReadWarning(input: OptionalReadWarningInput) {
  if (!input.requested) return undefined;
  if (!input.permitted) return input.permissionWarning;
  if (!input.enabled) return input.disabledWarning;
  if (!input.available || input.result.status === 'rejected') {
    return input.unavailableWarning;
  }
  return undefined;
}

function scopedRows(rows: unknown[], scope: MobileDashboardScope) {
  if (!scope.siteId && !scope.floorId) return rows;
  return rows.filter((value) => {
    const row = object(value);
    if (scope.siteId && stringField(row, 'siteId') !== scope.siteId) {
      return false;
    }
    const floorId = stringField(row, 'floorId') ?? stringField(row, 'agentId');
    return !scope.floorId || floorId === scope.floorId;
  });
}

function toCompactRecording(
  value: unknown,
  priorityService: MobilePriorityService,
  now: number,
) {
  const row = object(value);
  const startedAt = row.startedAt ?? row.createdAt;
  const endedAt = row.endedAt ?? row.updatedAt;
  return compactRecord({
    id: stringField(row, 'id') ?? stringField(row, 'recordingId'),
    cameraId: stringField(row, 'cameraId'),
    cameraName: stringField(row, 'cameraName'),
    siteId: stringField(row, 'siteId'),
    siteName: stringField(row, 'siteName'),
    floorId: stringField(row, 'floorId') ?? stringField(row, 'agentId'),
    floorLabel: stringField(row, 'floorLabel') ?? stringField(row, 'floorName'),
    zoneId: stringField(row, 'zoneId'),
    zoneLabel: stringField(row, 'zoneLabel') ?? stringField(row, 'zoneName'),
    eventType: stringField(row, 'eventType'),
    status: stringField(row, 'status'),
    startedAt,
    endedAt,
    durationMs: finiteNumber(row.durationMs),
    priority: priorityService.score(
      {
        severity: stringField(row, 'severity'),
        status: stringField(row, 'status'),
        createdAt: timeValue(startedAt),
        updatedAt: timeValue(endedAt),
        criticality: priorityCriticality(row.criticality),
        assignedScope: row.assignedScope === true,
        pinned: row.pinned === true,
        recentlyViewed: row.recentlyViewed === true,
      },
      now,
    ),
    rail: stringField(row, 'rail') ?? 'recent',
  });
}

function compareRecordRecency(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
) {
  return valueTimestamp(right.startedAt) - valueTimestamp(left.startedAt);
}

function toOccupancyBreaches(
  value: unknown,
  scope: MobileDashboardScope,
  priorityService: MobilePriorityService,
  now: number,
) {
  const data = object(value);
  const summary = object(data.summary);
  const floorTraffic = object(summary.floorTraffic);
  const candidates = scopedRows(
    [
      ...arrayField(floorTraffic, 'floors'),
      ...arrayField(floorTraffic, 'rows'),
      ...arrayField(summary, 'hotColdZones'),
    ],
    scope,
  );

  return candidates
    .filter(isOccupancyBreach)
    .map((candidate) => {
      const row = object(candidate);
      const count = firstFiniteNumber(
        row.peopleCount,
        row.occupancy,
        row.count,
      );
      const threshold = firstFiniteNumber(row.threshold, row.capacity);
      const occurredAt =
        row.occurredAt ?? row.timestamp ?? row.updatedAt ?? row.ts;
      return compactRecord({
        id:
          stringField(row, 'id') ??
          stringField(row, 'floorId') ??
          stringField(row, 'zoneId') ??
          'occupancy-breach',
        title:
          stringField(row, 'title') ??
          stringField(row, 'name') ??
          stringField(row, 'floorName') ??
          stringField(row, 'zoneName') ??
          'Occupancy threshold breached',
        status: stringField(row, 'status') ?? 'breached',
        count,
        threshold,
        capacity: finiteNumber(row.capacity),
        occupancyRate: finiteNumber(row.occupancyRate),
        siteId: stringField(row, 'siteId'),
        floorId: stringField(row, 'floorId') ?? stringField(row, 'agentId'),
        zoneId: stringField(row, 'zoneId'),
        cameraId: stringField(row, 'cameraId'),
        occurredAt,
        priority: priorityService.score(
          {
            occupancyThresholdBreached: true,
            status: stringField(row, 'status'),
            createdAt: timeValue(occurredAt),
          },
          now,
        ),
        rail: 'needs_attention',
      });
    })
    .sort(comparePriorityRecords)
    .slice(0, 5);
}

function isOccupancyBreach(value: unknown) {
  const row = object(value);
  if (row.thresholdBreached === true) return true;
  if (
    ['breached', 'over_capacity', 'critical', 'high'].includes(
      normalized(stringField(row, 'status')),
    )
  ) {
    return true;
  }
  const count = firstFiniteNumber(row.peopleCount, row.occupancy, row.count);
  const threshold = firstFiniteNumber(row.threshold, row.capacity);
  return count !== undefined && threshold !== undefined && count > threshold;
}

function toOperationsAnomalies(
  value: unknown,
  scope: MobileDashboardScope,
  priorityService: MobilePriorityService,
  now: number,
) {
  const data = object(value);
  const sections = object(data.sections);
  const infrastructure = object(sections.infrastructure);
  const candidates = scopedRows(
    [
      ...listRows(sections.queueBreaches),
      ...arrayField(infrastructure, 'anomalies'),
    ],
    scope,
  );

  return candidates
    .map((candidate) => {
      const row = object(candidate);
      const occurredAt =
        row.occurredAt ?? row.timestamp ?? row.updatedAt ?? row.ts;
      return compactRecord({
        id:
          stringField(row, 'id') ??
          stringField(row, 'eventId') ??
          stringField(row, 'ruleId') ??
          'operations-anomaly',
        title:
          stringField(row, 'title') ??
          stringField(row, 'name') ??
          stringField(row, 'ruleName') ??
          'Operations anomaly',
        status: stringField(row, 'status') ?? 'breached',
        count: firstFiniteNumber(row.count, row.breachCount),
        siteId: stringField(row, 'siteId'),
        floorId: stringField(row, 'floorId') ?? stringField(row, 'agentId'),
        zoneId: stringField(row, 'zoneId'),
        cameraId: stringField(row, 'cameraId'),
        occurredAt,
        priority: priorityService.score(
          {
            operationsAnomaly: true,
            status: stringField(row, 'status'),
            criticality: priorityCriticality(row.criticality),
            createdAt: timeValue(occurredAt),
          },
          now,
        ),
        rail: 'needs_attention',
      });
    })
    .sort(comparePriorityRecords)
    .slice(0, 5);
}

function comparePriorityRecords(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
) {
  const leftScore = finiteNumber(object(left.priority).score) ?? 0;
  const rightScore = finiteNumber(object(right.priority).score) ?? 0;
  if (leftScore !== rightScore) return rightScore - leftScore;
  return valueTimestamp(right.occurredAt) - valueTimestamp(left.occurredAt);
}

function compactSnapshot(value: unknown) {
  const snapshot = object((object(value).data as unknown) ?? value);
  return {
    alerts: objectOrUndefined(snapshot.alerts),
    cameras: objectOrUndefined(snapshot.cameras),
    occupancy: objectOrUndefined(snapshot.occupancy),
    health: objectOrUndefined(snapshot.health),
  };
}

function settledData(result: PromiseSettledResult<unknown>) {
  if (result.status !== 'fulfilled') return undefined;
  return (object(result.value).data as unknown) ?? result.value;
}

function settledWarning(
  result: PromiseSettledResult<unknown>,
  warning: string,
) {
  return result.status === 'rejected' ? warning : undefined;
}

function listRows(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  if (!result || typeof result !== 'object') return [];
  const data = (result as { data?: unknown; items?: unknown }).data;
  if (Array.isArray(data)) return data;
  const items = (result as { items?: unknown }).items;
  if (Array.isArray(items)) return items;
  const rows = (result as { rows?: unknown }).rows;
  return Array.isArray(rows) ? rows : [];
}

function resultWarnings(value: unknown) {
  const warnings = object(value).warnings;
  return Array.isArray(warnings)
    ? warnings.filter(
        (warning): warning is string =>
          typeof warning === 'string' && Boolean(warning.trim()),
      )
    : [];
}

function arrayField(row: Record<string, unknown>, key: string) {
  return Array.isArray(row[key]) ? (row[key] as unknown[]) : [];
}

function compactRecord(value: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  );
}

function finiteNumber(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function firstFiniteNumber(...values: unknown[]) {
  for (const value of values) {
    const parsed = finiteNumber(value);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function timeValue(value: unknown) {
  return typeof value === 'string' ||
    typeof value === 'number' ||
    value instanceof Date
    ? value
    : undefined;
}

function valueTimestamp(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  return typeof value === 'string' ? timestamp(value) : 0;
}

function hasPermission(user: RequestUser | undefined, permission: string) {
  return (user?.permissions ?? []).includes(permission);
}

function comparePriorityCards(
  left: MobileDashboardCard,
  right: MobileDashboardCard,
) {
  const priorityDelta = right.priority.score - left.priority.score;
  if (priorityDelta !== 0) return priorityDelta;
  return compareRecencyCards(left, right);
}

function compareRecencyCards(
  left: MobileDashboardCard,
  right: MobileDashboardCard,
) {
  return timestamp(right.occurredAt) - timestamp(left.occurredAt);
}

function timestamp(value?: string) {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function object(value: unknown) {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function objectOrUndefined(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined;
}

function stringField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberField(row: Record<string, unknown>, key: string) {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : undefined;
}

function booleanStatus(value: unknown) {
  if (value === true) return 'online';
  if (value === false) return 'offline';
  return undefined;
}

function priorityCriticality(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? value
    : undefined;
}

function normalized(value: unknown) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function titleCase(value: string) {
  const normalizedValue = normalized(value);
  if (!normalizedValue) return 'Unknown';
  return `${normalizedValue.slice(0, 1).toUpperCase()}${normalizedValue.slice(1)}`;
}

function canViewFullPlate(user?: RequestUser) {
  return (user?.permissions ?? []).some((permission) =>
    ['analytics.lnpr.full_plate.read', 'lpr.plates.full_read'].includes(
      permission,
    ),
  );
}
