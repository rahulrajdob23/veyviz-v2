import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { AnalyticsService } from '../analytics/analytics.service';

@Injectable()
export class MobileAnalyticsSummaryService {
  constructor(private readonly analytics: AnalyticsService) {}

  async occupancySummary(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const agentId = stringField(query.floorId) ?? stringField(query.agentId);
    const hotColdZonesAllowed = hasPermission(
      user,
      'analytics.hot_cold_zones.read',
    );
    const [floorTraffic, hotColdZones] = await Promise.allSettled([
      this.analytics.getFloorTraffic(tenantId, user, sourceIp),
      hotColdZonesAllowed
        ? this.analytics.getHotColdZones(tenantId, agentId, user, sourceIp)
        : Promise.resolve(undefined),
    ]);
    const warnings = [
      settledWarning(floorTraffic, 'floor_traffic_unavailable'),
      hotColdZonesAllowed
        ? undefined
        : 'hot_cold_zones_permission_not_granted',
      settledWarning(hotColdZones, 'hot_cold_zones_unavailable'),
    ].filter((value): value is string => Boolean(value));

    return {
      data: {
        tenantId,
        generatedAt: new Date().toISOString(),
        scope: scopeFromQuery(query),
        summary: {
          floorTraffic: compactObject(settledData(floorTraffic)),
          hotColdZones: listRows(settledData(hotColdZones))
            .map(toMobileAnalyticsCard)
            .slice(0, 10),
        },
        warnings,
      },
      meta: {
        partial: warnings.length > 0,
        limits: {
          hotColdZones: 10,
        },
      },
    };
  }

  async operationsOverview(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const agentId = stringField(query.floorId) ?? stringField(query.agentId);
    const trendsAllowed = hasPermission(user, 'analytics.trends.read');
    const [infrastructure, queueBreaches, trends] = await Promise.allSettled([
      this.analytics.getInfrastructure(tenantId, agentId, user, sourceIp),
      this.analytics.getQueueBreaches(
        tenantId,
        {
          from: stringField(query.from),
          to: stringField(query.to),
          siteId: stringField(query.siteId),
          floorId: stringField(query.floorId),
          agentId,
          zoneId: stringField(query.zoneId),
          cameraId: stringField(query.cameraId),
          ruleIntent: stringField(query.ruleIntent),
        },
        user,
        sourceIp,
      ),
      trendsAllowed
        ? this.analytics.getTrends(
            tenantId,
            stringField(query.range) ?? 'day',
            undefined,
            agentId,
            user,
            sourceIp,
          )
        : Promise.resolve(undefined),
    ]);
    const warnings = [
      settledWarning(infrastructure, 'infrastructure_unavailable'),
      settledWarning(queueBreaches, 'queue_breaches_unavailable'),
      trendsAllowed ? undefined : 'trends_permission_not_granted',
      settledWarning(trends, 'trends_unavailable'),
    ].filter((value): value is string => Boolean(value));

    return {
      data: {
        tenantId,
        generatedAt: new Date().toISOString(),
        scope: scopeFromQuery(query),
        sections: {
          infrastructure: compactObject(settledData(infrastructure)),
          queueBreaches: listRows(settledData(queueBreaches))
            .map(toMobileAnalyticsCard)
            .slice(0, 10),
          trends: compactObject(settledData(trends)),
        },
        warnings,
      },
      meta: {
        partial: warnings.length > 0,
        limits: {
          queueBreaches: 10,
        },
      },
    };
  }
}

function scopeFromQuery(query: Record<string, unknown>) {
  return {
    siteId: stringField(query.siteId),
    floorId: stringField(query.floorId) ?? stringField(query.agentId),
    zoneId: stringField(query.zoneId),
    cameraId: stringField(query.cameraId),
  };
}

function settledData(result: PromiseSettledResult<unknown>) {
  if (result.status !== 'fulfilled') return undefined;
  return object(result.value).data ?? result.value;
}

function settledWarning(
  result: PromiseSettledResult<unknown>,
  warning: string,
) {
  return result.status === 'rejected' ? warning : undefined;
}

function listRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const row = object(value);
  if (Array.isArray(row.data)) return row.data;
  if (Array.isArray(row.items)) return row.items;
  if (Array.isArray(row.rows)) return row.rows;
  return [];
}

function toMobileAnalyticsCard(value: unknown) {
  const row = object(sanitizeAnalyticsValue(value));
  return compactObject({
    id: row.id ?? row.eventId ?? row.zoneId ?? row.floorId ?? row.cameraId,
    title: row.title ?? row.name ?? row.zoneName ?? row.floorName ?? row.ruleName,
    status: row.status ?? row.state ?? row.category,
    count: row.count ?? row.peopleCount ?? row.breachCount,
    siteId: row.siteId,
    floorId: row.floorId ?? row.agentId,
    zoneId: row.zoneId,
    cameraId: row.cameraId,
    occurredAt: row.occurredAt ?? row.ts ?? row.timestamp,
  });
}

function compactObject(value: unknown) {
  const row = object(allowMobileAnalyticsSummary(sanitizeAnalyticsValue(value)));
  return Object.fromEntries(
    Object.entries(row).filter(([, item]) => item !== undefined),
  );
}

function allowMobileAnalyticsSummary(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map((item) => allowMobileAnalyticsSummary(item))
      .filter((item) => item !== undefined);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => isMobileAnalyticsSummaryKey(key))
      .map(([key, item]) => [key, allowMobileAnalyticsSummary(item)])
      .filter(([, item]) => item !== undefined),
  );
}

function sanitizeAnalyticsValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeAnalyticsValue(item))
      .filter((item) => item !== undefined);
  }
  if (typeof value === 'string') {
    return isUnsafeAnalyticsString(value) ? undefined : value;
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !isSensitiveAnalyticsKey(key))
      .map(([key, item]) => [key, sanitizeAnalyticsValue(item)])
      .filter(([, item]) => item !== undefined),
  );
}

function isMobileAnalyticsSummaryKey(key: string) {
  return [
    'id',
    'eventId',
    'title',
    'name',
    'status',
    'state',
    'category',
    'siteId',
    'siteName',
    'floorId',
    'floorName',
    'floorLabel',
    'agentId',
    'zoneId',
    'zoneName',
    'zoneLabel',
    'cameraId',
    'cameraName',
    'ruleName',
    'count',
    'peopleCount',
    'breachCount',
    'total',
    'peak',
    'min',
    'max',
    'average',
    'capacity',
    'occupancy',
    'occupancyRate',
    'threshold',
    'thresholdBreached',
    'range',
    'points',
    'floors',
    'zones',
    'cameras',
    'health',
    'ok',
    'online',
    'offline',
    'degraded',
    'warning',
    'critical',
    'occurredAt',
    'timestamp',
    'ts',
    'generatedAt',
    'updatedAt',
  ].includes(key);
}

function isSensitiveAnalyticsKey(key: string) {
  return /(?:url|uri|href|token|secret|credential|password|bucket|objectref|storage|media|stream|rtsp|plate|tenantid|internal|raw|debug)/i.test(
    key,
  );
}

function isUnsafeAnalyticsString(value: string) {
  return /(?:rtsp:\/\/|rtmp:\/\/|s3:\/\/|gs:\/\/|storage\.googleapis\.com|\/web-api\/media|mediamtx|x-amz-signature|awsaccesskeyid)/i.test(
    value,
  );
}

function object(value: unknown) {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function hasPermission(user: RequestUser | undefined, permission: string) {
  return (user?.permissions ?? []).includes(permission);
}
