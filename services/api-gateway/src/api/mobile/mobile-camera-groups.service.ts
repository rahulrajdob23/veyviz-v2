import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { CamerasService } from '../cameras/cameras.service';
import {
  MobileCameraGroupsQuerySchema,
  type MobileCameraGroupsQuery,
} from './mobile-camera-groups.schemas';
import {
  MobilePriorityService,
  type MobilePriorityResult,
} from './mobile-priority.service';

export type MobileCameraGroupItem = {
  id: string;
  cameraId: string;
  name: string;
  cameraName: string;
  siteId: string;
  siteName?: string;
  siteDisplayOrder?: number;
  floorId: string;
  floorLabel: string;
  floorDisplayOrder?: number;
  zoneId: string;
  zoneLabel: string;
  zoneDisplayOrder?: number;
  cameraDisplayOrder?: number;
  status: string;
  cameraStatus: string;
  cameraHealthUpdatedAt?: string;
  criticality?: string | number;
  assignedScope?: boolean;
  pinned: boolean;
  recentlyViewed: boolean;
  activeAlertCount?: number;
  criticalAlertCount?: number;
  agentId?: string;
  priority: MobilePriorityResult;
  rail:
    | 'critical'
    | 'offline'
    | 'needs_attention'
    | 'quick_live'
    | 'recent'
    | 'normal';
};

type MobileCameraZoneGroup = {
  id: string;
  label: string;
  displayOrder?: number;
  cameras: MobileCameraGroupItem[];
};

type MobileCameraFloorGroup = {
  id: string;
  label: string;
  displayOrder?: number;
  zones: MobileCameraZoneGroup[];
};

type MobileCameraSiteGroup = {
  id: string;
  label: string;
  displayOrder?: number;
  floors: MobileCameraFloorGroup[];
};

@Injectable()
export class MobileCameraGroupsService {
  constructor(
    private readonly cameras: CamerasService,
    private readonly priority: MobilePriorityService,
  ) {}

  async liveGroups(
    rawQuery: MobileCameraGroupsQuery | Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const authorizedTenantId = assertAuthorizedScope(tenantId, user);
    const query = MobileCameraGroupsQuerySchema.parse(rawQuery);
    const limit = query.limit;
    const result = await this.cameras.list(
      {
        ...downstreamQuery(query),
        page: 1,
        limit,
      },
      authorizedTenantId,
      user,
      sourceIp,
    );
    const rows = listRows(result);
    assertTenantRows(rows, authorizedTenantId);
    const normalizedItems = rows.map((row) => this.toCameraItem(row));
    assertUniqueCameraIds(normalizedItems);
    const items = normalizedItems.filter((item) => matchesQuery(item, query));
    const stableItems = [...items].sort(compareStableCamera);
    const railLimit = Math.min(12, limit);
    const needsAttention = stableItems
      .filter(isNeedsAttention)
      .sort(comparePriorityThenStable)
      .slice(0, railLimit);
    const pinned = stableItems
      .filter((camera) => camera.pinned)
      .sort(comparePriorityThenStable)
      .slice(0, railLimit);
    const recentlyActive = stableItems
      .filter(isRecentlyActive)
      .sort(comparePriorityThenStable)
      .slice(0, railLimit);
    const critical = stableItems
      .filter(isCritical)
      .sort(comparePriorityThenStable)
      .slice(0, railLimit);
    const offline = stableItems
      .filter((camera) => normalized(camera.status) === 'offline')
      .sort(comparePriorityThenStable)
      .slice(0, railLimit);

    return {
      data: {
        tenantId: authorizedTenantId,
        generatedAt: new Date().toISOString(),
        defaultOrder: 'stable_site_floor_zone_camera',
        priorityModel:
          'Needs Attention is dynamic; floor/zone/camera groups remain stable by default.',
        totals: cameraTotals(items),
        needsAttention,
        pinned,
        recentlyActive,
        critical,
        offline,
        sites: buildSiteGroups(stableItems),
      },
      meta: {
        count: items.length,
        limit,
        truncated: isTruncated(result, items.length, limit),
      },
    };
  }

  private toCameraItem(row: unknown): MobileCameraGroupItem {
    const camera = object(row);
    const health = object(camera.health);
    const streamRuntime = object(camera.streamRuntime);
    const status =
      stringField(camera, 'status') ??
      stringField(health, 'status') ??
      stringField(streamRuntime, 'status') ??
      booleanStatus(camera.online) ??
      'unknown';
    const id = stringField(camera, 'id') ?? stringField(camera, 'cameraId');
    if (!id) {
      throw new BadGatewayException(
        'Camera registry returned a row without a stable camera identity.',
      );
    }
    const cameraId = stringField(camera, 'cameraId') ?? id;
    const name = stringField(camera, 'name') ?? cameraId;
    const siteId = stringField(camera, 'siteId') ?? stringField(camera, 'site');
    if (!siteId) {
      throw new BadGatewayException(
        'Camera registry returned a row without a site scope.',
      );
    }
    const floorLabel =
      stringField(camera, 'floorLabel') ??
      stringField(camera, 'floorName') ??
      stringField(camera, 'floor');
    const zoneLabel =
      stringField(camera, 'zoneLabel') ??
      stringField(camera, 'zoneName') ??
      stringField(camera, 'zone');
    const floorId =
      stringField(camera, 'floorId') ??
      stringField(camera, 'agentId') ??
      keyFromLabel(floorLabel) ??
      'unassigned-floor';
    const zoneId =
      stringField(camera, 'zoneId') ??
      keyFromLabel(zoneLabel) ??
      'unassigned-zone';
    const normalizedStatus = normalizeCameraStatus(status);
    const priority = this.priority.score({
      cameraStatus: normalizedStatus,
      criticality: priorityCriticality(
        camera.criticality ?? camera.businessPriority ?? camera.priority,
      ),
      recentlyViewed: camera.recentlyViewed === true,
      pinned: camera.pinned === true,
      assignedScope: camera.assignedScope === true,
      updatedAt: cameraHealthUpdatedAt(camera, health, streamRuntime),
    });
    const pinned = camera.pinned === true;
    const recentlyViewed = camera.recentlyViewed === true;
    const criticality = priorityCriticality(
      camera.criticality ?? camera.businessPriority ?? camera.priority,
    );

    return {
      id,
      cameraId,
      name,
      cameraName: stringField(camera, 'cameraName') ?? name,
      siteId,
      siteName: stringField(camera, 'siteName'),
      siteDisplayOrder: numberField(camera, 'siteDisplayOrder'),
      floorId,
      floorLabel: floorLabel ?? readableFallback(floorId, 'Unassigned floor'),
      floorDisplayOrder: numberField(camera, 'floorDisplayOrder'),
      zoneId,
      zoneLabel: zoneLabel ?? readableFallback(zoneId, 'Unassigned zone'),
      zoneDisplayOrder: numberField(camera, 'zoneDisplayOrder'),
      cameraDisplayOrder: numberField(camera, 'cameraDisplayOrder'),
      status: normalizedStatus,
      cameraStatus: normalizedStatus,
      cameraHealthUpdatedAt: cameraHealthUpdatedAt(
        camera,
        health,
        streamRuntime,
      ),
      criticality,
      assignedScope: optionalBoolean(camera.assignedScope),
      pinned,
      recentlyViewed,
      activeAlertCount: countField(camera, 'activeAlertCount', 'activeAlerts'),
      criticalAlertCount: countField(
        camera,
        'criticalAlertCount',
        'criticalAlerts',
      ),
      agentId: stringField(camera, 'agentId'),
      priority,
      rail: primaryRail(
        normalizedStatus,
        criticality,
        pinned,
        recentlyViewed,
        priority,
      ),
    };
  }
}

function downstreamQuery(query: MobileCameraGroupsQuery) {
  return Object.fromEntries(
    Object.entries({
      siteId: query.siteId,
      agentId: query.floorId,
      zoneId: query.zoneId,
      q: query.q,
    }).filter(([, value]) => value !== undefined),
  );
}

function assertAuthorizedScope(tenantId: string, user?: RequestUser) {
  const requestedTenant = tenantId.trim();
  const principalIds = [user?.sub, ...(user?.principalIds ?? [])].filter(
    (value): value is string =>
      typeof value === 'string' && Boolean(value.trim()),
  );
  if (
    !requestedTenant ||
    !user ||
    !user.tenantId?.trim() ||
    user.tenantId.trim() !== requestedTenant ||
    principalIds.length === 0
  ) {
    throw new ForbiddenException('Mobile camera scope is not authorized.');
  }
  return requestedTenant;
}

function assertTenantRows(rows: unknown[], tenantId: string) {
  for (const row of rows) {
    const rowTenantId = stringField(object(row), 'tenantId');
    if (rowTenantId && rowTenantId !== tenantId.trim()) {
      throw new ForbiddenException('Mobile camera scope is not authorized.');
    }
  }
}

function matchesQuery(
  camera: MobileCameraGroupItem,
  query: MobileCameraGroupsQuery,
) {
  if (query.siteId && camera.siteId !== query.siteId) return false;
  if (query.floorId && camera.floorId !== query.floorId) return false;
  if (query.zoneId && camera.zoneId !== query.zoneId) return false;
  if (!query.q) return true;
  const haystack = [
    camera.id,
    camera.cameraId,
    camera.name,
    camera.cameraName,
    camera.siteId,
    camera.siteName,
    camera.floorId,
    camera.floorLabel,
    camera.zoneId,
    camera.zoneLabel,
  ]
    .filter((value): value is string => Boolean(value))
    .join(' ')
    .toLowerCase();
  return haystack.includes(query.q.toLowerCase());
}

function isCritical(camera: MobileCameraGroupItem) {
  return (
    normalized(camera.status) === 'critical' ||
    normalized(String(camera.criticality ?? '')) === 'critical' ||
    (camera.criticalAlertCount ?? 0) > 0 ||
    camera.priority.band === 'critical'
  );
}

function isRecentlyActive(camera: MobileCameraGroupItem) {
  return (
    camera.recentlyViewed ||
    camera.priority.reasons.includes('recent_activity') ||
    camera.priority.reasons.includes('recently_viewed')
  );
}

function isNeedsAttention(camera: MobileCameraGroupItem) {
  return (
    isCritical(camera) ||
    ['offline', 'degraded', 'warning'].includes(normalized(camera.status)) ||
    camera.priority.score >= 35
  );
}

function primaryRail(
  status: string,
  criticality: string | number | undefined,
  pinned: boolean,
  recentlyViewed: boolean,
  priority: MobilePriorityResult,
): MobileCameraGroupItem['rail'] {
  if (
    normalized(status) === 'critical' ||
    normalized(String(criticality ?? '')) === 'critical' ||
    priority.band === 'critical'
  ) {
    return 'critical';
  }
  if (normalized(status) === 'offline') return 'offline';
  if (priority.score >= 35) return 'needs_attention';
  if (pinned) return 'quick_live';
  if (recentlyViewed || priority.reasons.includes('recent_activity'))
    return 'recent';
  return 'normal';
}

function buildSiteGroups(
  items: MobileCameraGroupItem[],
): MobileCameraSiteGroup[] {
  const sites = new Map<string, MobileCameraSiteGroup>();
  for (const item of items) {
    const site = getOrCreate(sites, item.siteId, () => ({
      id: item.siteId,
      label: item.siteName ?? readableFallback(item.siteId, 'Unknown site'),
      displayOrder: item.siteDisplayOrder,
      floors: [],
    }));
    let floor = site.floors.find((candidate) => candidate.id === item.floorId);
    if (!floor) {
      floor = {
        id: item.floorId,
        label: item.floorLabel,
        displayOrder: item.floorDisplayOrder,
        zones: [],
      };
      site.floors.push(floor);
    }
    let zone = floor.zones.find((candidate) => candidate.id === item.zoneId);
    if (!zone) {
      zone = {
        id: item.zoneId,
        label: item.zoneLabel,
        displayOrder: item.zoneDisplayOrder,
        cameras: [],
      };
      floor.zones.push(zone);
    }
    zone.cameras.push(item);
  }
  return Array.from(sites.values());
}

function cameraTotals(items: MobileCameraGroupItem[]) {
  return {
    cameras: items.length,
    online: items.filter((item) => normalized(item.status) === 'online').length,
    offline: items.filter((item) =>
      ['offline', 'critical'].includes(normalized(item.status)),
    ).length,
    degraded: items.filter((item) =>
      ['degraded', 'warning'].includes(normalized(item.status)),
    ).length,
  };
}

function assertUniqueCameraIds(items: MobileCameraGroupItem[]) {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) {
      throw new BadGatewayException(
        'Camera registry returned duplicate camera identities.',
      );
    }
    ids.add(item.id);
  }
}

function listRows(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  if (!result || typeof result !== 'object') {
    throw new BadGatewayException(
      'Camera registry returned an invalid response.',
    );
  }
  const data = (result as { data?: unknown; items?: unknown }).data;
  if (Array.isArray(data)) return data;
  const items = (result as { items?: unknown }).items;
  if (Array.isArray(items)) return items;
  throw new BadGatewayException(
    'Camera registry returned an invalid response.',
  );
}

function isTruncated(result: unknown, count: number, limit: number) {
  const meta = object(object(result).meta);
  const total = Number(meta.total ?? meta.totalCount);
  if (Number.isFinite(total)) {
    return total > count;
  }
  return count >= limit;
}

function comparePriorityThenStable(
  left: MobileCameraGroupItem,
  right: MobileCameraGroupItem,
) {
  const priorityDelta = right.priority.score - left.priority.score;
  if (priorityDelta !== 0) return priorityDelta;
  return compareStableCamera(left, right);
}

function compareStableCamera(
  left: MobileCameraGroupItem,
  right: MobileCameraGroupItem,
) {
  return (
    compareNumber(left.siteDisplayOrder, right.siteDisplayOrder) ||
    compareText(left.siteName ?? left.siteId, right.siteName ?? right.siteId) ||
    compareNumber(left.floorDisplayOrder, right.floorDisplayOrder) ||
    compareText(left.floorLabel, right.floorLabel) ||
    compareNumber(left.zoneDisplayOrder, right.zoneDisplayOrder) ||
    compareText(left.zoneLabel, right.zoneLabel) ||
    compareNumber(left.cameraDisplayOrder, right.cameraDisplayOrder) ||
    compareText(left.name, right.name) ||
    compareText(left.cameraId, right.cameraId) ||
    compareText(left.id, right.id)
  );
}

function compareNumber(left: number | undefined, right: number | undefined) {
  if (left === undefined && right === undefined) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  return left - right;
}

function compareText(left: string, right: string) {
  return left.localeCompare(right, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function object(value: unknown) {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, factory: () => V) {
  const existing = map.get(key);
  if (existing) return existing;
  const value = factory();
  map.set(key, value);
  return value;
}

function stringField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberField(row: Record<string, unknown>, key: string) {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : undefined;
}

function countField(
  row: Record<string, unknown>,
  primaryKey: string,
  fallbackKey: string,
) {
  const value = numberField(row, primaryKey) ?? numberField(row, fallbackKey);
  return value === undefined ? undefined : Math.max(0, Math.floor(value));
}

function optionalBoolean(value: unknown) {
  return typeof value === 'boolean' ? value : undefined;
}

function cameraHealthUpdatedAt(
  camera: Record<string, unknown>,
  health: Record<string, unknown>,
  streamRuntime: Record<string, unknown>,
) {
  return (
    stringField(camera, 'cameraHealthUpdatedAt') ??
    stringField(health, 'updatedAt') ??
    stringField(streamRuntime, 'updatedAt') ??
    stringField(camera, 'updatedAt')
  );
}

function booleanStatus(value: unknown) {
  if (value === true) return 'online';
  if (value === false) return 'offline';
  return undefined;
}

function normalizeCameraStatus(value: string) {
  const status = normalized(value);
  if (['healthy', 'up', 'connected', 'running'].includes(status)) {
    return 'online';
  }
  if (['warning', 'degraded', 'degraded_health'].includes(status)) {
    return 'degraded';
  }
  if (['down', 'disconnected', 'unreachable'].includes(status)) {
    return 'offline';
  }
  return status || 'unknown';
}

function priorityCriticality(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? value
    : undefined;
}

function normalized(value: string) {
  return value.trim().toLowerCase();
}

function readableFallback(value: string, fallback: string) {
  if (!value || value.startsWith('unknown') || value.startsWith('unassigned')) {
    return fallback;
  }
  return value;
}

function keyFromLabel(value?: string) {
  return value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
