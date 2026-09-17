import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { PerimeterEntity } from '../models/perimeter.model';
import { PerimeterEventEntity } from '../models/perimeter-event.model';
import { AlertEntity } from '../models/alert.model';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { LnprEventEntity } from '../models/lnpr-event.model';
import { LprPurposeEntity } from '../models/lpr-purpose.model';
import { LprVehiclePolicyEntity } from '../models/lpr-vehicle-policy.model';
import { LprVisitSessionEntity } from '../models/lpr-visit-session.model';
import { AnalyticsService } from './analytics.service';
import { normalizeId } from '../utils/normalize';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { normalizePlateText } from '@veyviz/shared/dist/domain/plate-text';
import { formatLprVisitDecisionLabel, isLprVisitDecision } from './lpr-visit-decision';

// ─── Helpers ────────────────────────────────────────────────────────────
const STALE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes
const VALID_ALERT_CATEGORIES = ['operational', 'suspicious'] as const;
const POLICY_MODES = ['log_only', 'monitor', 'restrict', 'auto_allow'] as const;
function isStale(lastUpdated?: number): boolean {
  if (!lastUpdated) return false;
  return Date.now() - lastUpdated > STALE_THRESHOLD_MS;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function expandCameraUnitHistoryKeys(unitId: string) {
  const keys = new Set<string>();
  const add = (value?: string | null) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    keys.add(trimmed);
    const normalized = normalizeId(trimmed);
    if (normalized) keys.add(normalized);
  };

  add(unitId);

  const normalizedUnitId = normalizeId(unitId) ?? unitId.trim();
  const parts = normalizedUnitId.split('-').filter(Boolean);
  for (let index = 1; index < parts.length; index += 1) {
    add(parts.slice(index).join('-'));
  }

  return [...keys];
}

const ANALYTICS_CORRELATION_FIELDS = [
  'registryId',
  'calibrationVersion',
  'topologyCursor',
  'lineId',
  'lineCalibrationId',
  'polygonId',
  'polygonCalibrationId',
  'matchedPolygonCalibrationIds',
  'primaryPolygonCalibrationId',
  'ignoreRegionIds',
  'sourceEventId',
  'eventId',
] as const;

function projectCalibrationCorrelation(source: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const field of ANALYTICS_CORRELATION_FIELDS) {
    const value = source[field];
    if (Array.isArray(value)) {
      if (value.length > 0) result[field] = value;
      continue;
    }
    if (value !== undefined && value !== null && String(value).trim().length > 0) {
      result[field] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

type NumberRangeFilter = { $gte?: number; $lte?: number };
type AggregationBucketId = string | number;
type IdOnlyPerimeterRow = Pick<PerimeterEntity, 'id'>;
type TrendFlowBucket = { _id: AggregationBucketId; entries: number; exits: number };
type TrendOccupancyBucket = {
  _id: AggregationBucketId;
  avg_occupancy?: number;
  peak_occupancy?: number;
};
type TrendDataRow = {
  _id: AggregationBucketId;
  entries: number;
  exits: number;
  avg_occupancy: number;
  peak_occupancy: number;
};
type TotalInBucket = { _id: AggregationBucketId; totalIn: number };
type PerimeterAverageOccupancyBucket = { _id: string; avgOcc: number; samples?: number };
type LnprEventListRow = Partial<Omit<LnprEventEntity, 'ts'>> & {
  _id?: unknown;
  id?: unknown;
  ts: number;
};
type CameraLensAlertBucket = { _id?: { hour?: number; type?: string }; total?: number };
type QueueBreachesQuery = {
  from?: string;
  to?: string;
  siteId?: string;
  floorId?: string;
  agentId?: string;
  zoneId?: string;
  cameraId?: string;
  ruleIntent?: string;
  ruleId?: string;
  geometryId?: string;
  calibrationVersion?: string;
};
type QueueBreachesFacet = {
  totals?: Array<{ total?: number; openTotal?: number }>;
  byFloor?: Array<{ id?: string; name?: string; count?: number }>;
  byZone?: Array<{ id?: string; name?: string; count?: number }>;
  byCamera?: Array<{ id?: string; name?: string; count?: number }>;
  byRule?: Array<{
    ruleId?: string;
    ruleName?: string;
    ruleIntent?: string;
    geometryId?: string;
    calibrationVersion?: number;
    count?: number;
  }>;
  items?: Array<Record<string, unknown>>;
};

@Injectable()
export class AnalyticsQueriesService {
  constructor(
    @InjectModel(PerimeterEntity.name)
    private readonly perimeterModel: Model<PerimeterEntity>,
    @InjectModel(PerimeterEventEntity.name)
    private readonly eventModel: Model<PerimeterEventEntity>,
    @InjectModel(AlertEntity.name)
    private readonly alertModel: Model<AlertEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(LnprEventEntity.name)
    private readonly lnprEventModel: Model<LnprEventEntity>,
    @InjectModel(LprVisitSessionEntity.name)
    private readonly lprVisitSessionModel: Model<LprVisitSessionEntity>,
    @InjectModel(LprVehiclePolicyEntity.name)
    private readonly lprVehiclePolicyModel: Model<LprVehiclePolicyEntity>,
    @InjectModel(LprPurposeEntity.name)
    private readonly lprPurposeModel: Model<LprPurposeEntity>,
    private readonly analyticsService: AnalyticsService,
  ) {}
  async listPerimeters(
    tenantId: string,
    type?: string,
    agentId?: string,
    zoneId?: string,
    allowedCameraIds?: string[],
  ) {
    const filter: Record<string, unknown> = { tenantId };
    if (type) filter.type = type;
    if (agentId) filter.agentId = agentId;
    if (zoneId) filter.zoneId = zoneId;
    Object.assign(filter, this.buildAllowedCameraFilter(allowedCameraIds));

    const items = await this.perimeterModel.find(filter).lean();
    return { items };
  }
  async getHistory(
    tenantId: string,
    perimeterId: string,
    from?: string,
    to?: string,
    limit?: string,
    allowedCameraIds?: string[],
  ) {
    const filter: Record<string, unknown> = { tenantId, perimeterId };
    Object.assign(filter, this.buildAllowedCameraFilter(allowedCameraIds));
    if (from || to) {
      const tsFilter: NumberRangeFilter = {};
      if (from) tsFilter.$gte = Number(from);
      if (to) tsFilter.$lte = Number(to);
      filter.ts = tsFilter;
    }

    const maxLimit = Math.min(Number(limit) || 500, 2000);
    const events = await this.eventModel.find(filter).sort({ ts: -1 }).limit(maxLimit).lean();

    return { items: events };
  }

  /**
   * Global KPIs for the analytics overview.
   */
  async getKpis(tenantId: string, agentId?: string, allowedCameraIds?: string[]) {
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    // Total visitors: sum totalIn where is_mall_entry = true (footfall only)
    const mallEntries = await this.perimeterModel.aggregate([
      { $match: { ...baseFilter, type: 'footfall', is_mall_entry: true } },
      { $group: { _id: null, total_visitors: { $sum: '$totalIn' } } },
    ]);
    const totalVisitors = mallEntries[0]?.total_visitors ?? 0;

    // Fallback: if no mall_entry flagged, sum all footfall totalIn
    let totalVisitorsFallback = totalVisitors;
    if (totalVisitors === 0) {
      const allFootfall = await this.perimeterModel.aggregate([
        { $match: { ...baseFilter, type: 'footfall' } },
        { $group: { _id: null, total: { $sum: '$totalIn' } } },
      ]);
      totalVisitorsFallback = allFootfall[0]?.total ?? 0;
    }

    // Current occupancy: sum latestCount where type = perimeter
    const occupancyResult = await this.perimeterModel.aggregate([
      { $match: { ...baseFilter, type: 'perimeter' } },
      { $group: { _id: null, total_occupancy: { $sum: '$latestCount' } } },
    ]);
    const currentOccupancy = occupancyResult[0]?.total_occupancy ?? 0;

    // Active zones
    const activeZones = await this.perimeterModel.distinct('zoneName', baseFilter);
    const totalZones = activeZones.filter(Boolean).length;

    // Estimated avg dwell (Little's Law): Avg Occupancy / Flow Rate
    // We compute from history in the last hour
    const oneHourAgo = Date.now() - 3600000;
    const dwellResult = await this.eventModel.aggregate([
      { $match: { tenantId, ts: { $gte: oneHourAgo } } },
      {
        $group: {
          _id: null,
          total_occupancy_samples: {
            $sum: { $cond: [{ $eq: ['$type', 'perimeter'] }, '$count', 0] },
          },
          num_samples: {
            $sum: { $cond: [{ $eq: ['$type', 'perimeter'] }, 1, 0] },
          },
          total_entries: { $sum: { $ifNull: ['$countIn', 0] } },
        },
      },
      {
        $project: {
          avg_occupancy: {
            $cond: [
              { $eq: ['$num_samples', 0] },
              0,
              { $divide: ['$total_occupancy_samples', '$num_samples'] },
            ],
          },
          estimated_dwell_minutes: {
            $multiply: [
              {
                $divide: [
                  {
                    $cond: [
                      { $eq: ['$num_samples', 0] },
                      0,
                      { $divide: ['$total_occupancy_samples', '$num_samples'] },
                    ],
                  },
                  { $max: ['$total_entries', 1] },
                ],
              },
              60,
            ],
          },
        },
      },
    ]);
    const avgDwellMinutes = Math.round(dwellResult[0]?.estimated_dwell_minutes ?? 0);

    return {
      totalVisitors: totalVisitorsFallback,
      currentOccupancy,
      avgDwellMinutes,
      activeZones: totalZones,
    };
  }

  /**
   * Global KPIs — new structure matching the Master Blueprint.
   * Returns: totalVisitors, trueOccupancy, densityStores, densityCommon, avgDwellMinutes.
   */
  async getGlobalKpis(tenantId: string, agentId?: string, allowedCameraIds?: string[]) {
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    // totalVisitors & trueOccupancy: from is_mall_entry footfall lines
    const mallResult = await this.perimeterModel.aggregate([
      { $match: { ...baseFilter, type: 'footfall', is_mall_entry: true } },
      {
        $group: {
          _id: null,
          totalVisitors: { $sum: '$totalIn' },
          trueOccupancy: {
            $sum: { $subtract: [{ $ifNull: ['$totalIn', 0] }, { $ifNull: ['$totalOut', 0] }] },
          },
        },
      },
    ]);

    // On floors with no mall-entry lines, return 0 visitors/occupancy. Summing every
    // footfall type instead counts one person at the mall entry, again at the passage
    // and again at the store door, so a floor with no boundary line must read 0
    // rather than an inflated total.
    const totalVisitors = mallResult[0]?.totalVisitors ?? 0;
    const trueOccupancy = mallResult[0]?.trueOccupancy ?? 0;

    // densityStores: sum latestCount where type=perimeter, is_stall=true, not stale
    // densityCommon: sum latestCount where type=perimeter, is_stall=false (or null), not stale
    const allPerimeters = await this.perimeterModel
      .find({ ...baseFilter, type: 'perimeter' })
      .select('latestCount is_stall lastUpdated')
      .lean();

    let densityStores = 0;
    let densityCommon = 0;
    for (const p of allPerimeters) {
      if (isStale(p.lastUpdated)) continue;
      if (p.is_stall) densityStores += p.latestCount ?? 0;
      else densityCommon += p.latestCount ?? 0;
    }

    // avgDwellMinutes is Little's Law: (avg_occupancy / arrival_rate) × 60. It takes two
    // queries because the two inputs live in different event types — occupancy is the
    // perimeter `count`, arrivals are the footfall `countIn` — and one combined
    // aggregation would feed footfall in/out tallies into the occupancy average.
    const oneHourAgo = Date.now() - 3600000;
    const baseDwellFilter: Record<string, unknown> = { tenantId, ts: { $gte: oneHourAgo } };
    if (agentId) baseDwellFilter.agentId = agentId;
    Object.assign(baseDwellFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    // A dwell figure needs arrivals across a boundary, not every counted line. With a
    // floor selected that boundary is the floor's own entry points; otherwise it is the
    // mall entries, so the same person is not counted once per line they pass.
    const boundaryLineFilter: Record<string, unknown> = { tenantId, type: 'footfall' };
    if (agentId) {
      boundaryLineFilter.is_floor_entry = true;
      boundaryLineFilter.agentId = agentId;
    } else {
      boundaryLineFilter.is_mall_entry = true;
    }
    Object.assign(boundaryLineFilter, this.buildAllowedCameraFilter(allowedCameraIds));
    const boundaryPerimeters = await this.perimeterModel
      .find(boundaryLineFilter)
      .select('id')
      .lean();
    const boundaryIds = boundaryPerimeters.map((p) => p.id);

    const [occResult, entryResult] = await Promise.all([
      // Perimeter: avg of occupancy snapshots
      this.eventModel.aggregate([
        { $match: { ...baseDwellFilter, type: 'perimeter' } },
        { $group: { _id: null, total_occ: { $sum: '$count' }, num_samples: { $sum: 1 } } },
      ]),
      // Footfall: total entries (only from boundary entry points)
      this.eventModel.aggregate([
        {
          $match: {
            ...baseDwellFilter,
            perimeterId: { $in: boundaryIds },
            countIn: { $exists: true },
          },
        },
        { $group: { _id: null, total_entries: { $sum: { $ifNull: ['$countIn', 0] } } } },
      ]),
    ]);

    const avgOcc =
      (occResult[0]?.num_samples ?? 0) > 0 ? occResult[0].total_occ / occResult[0].num_samples : 0;
    // When no footfall events exist (empty floor), return 0 rather than avgOcc/1
    // which would produce a misleading positive dwell with zero arrivals.
    const totalEntries = entryResult[0]?.total_entries ?? 0;
    const avgDwellMinutes = totalEntries > 0 ? Math.round((avgOcc / totalEntries) * 60) : 0;

    // Peak flow counts only the boundary lines resolved above, so it stays comparable
    // with totalVisitors. An empty boundary set is matched against an empty id list on
    // purpose: with no boundary there is no peak, and an unfiltered query would report
    // every line in the tenant as the peak instead.
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const peakFlowFilter: Record<string, unknown> = {
      tenantId,
      ts: { $gte: startOfToday.getTime() },
      countIn: { $exists: true },
    };
    Object.assign(peakFlowFilter, this.buildAllowedCameraFilter(allowedCameraIds));
    if (boundaryIds.length > 0) {
      peakFlowFilter.perimeterId = { $in: boundaryIds };
    } else {
      peakFlowFilter.perimeterId = { $in: [] };
    }
    const peakFlowResult = await this.eventModel.aggregate([
      { $match: peakFlowFilter },
      { $group: { _id: { $hour: '$tsDate' }, totalIn: { $sum: { $ifNull: ['$countIn', 0] } } } },
      { $sort: { totalIn: -1 } },
      { $limit: 1 },
    ]);
    const peakHour = peakFlowResult[0]?._id ?? null;
    const peakCount = peakFlowResult[0]?.totalIn ?? 0;
    const peakFlow = peakHour !== null ? `${peakCount.toLocaleString()}/hr @ ${peakHour}:00` : '';

    return {
      totalVisitors,
      trueOccupancy,
      densityStores,
      densityCommon,
      avgDwellMinutes,
      peakFlow,
    };
  }

  /**
   * Per-unit historical data for the Slide-Over panel.
   * Returns trendData (ComposedChart) and patternData (hourly BarChart).
   */
  async getUnitHistory(
    tenantId: string,
    unitId: string,
    range: string = 'day',
    type?: string,
    allowedCameraIds?: string[],
  ) {
    const now = new Date();
    let startDate: Date;
    let groupExpr: Record<string, unknown>;
    let labelFn: (id: number) => string;

    switch (range.toLowerCase()) {
      case 'week':
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 7);
        groupExpr = { $dayOfWeek: '$tsDate' };
        labelFn = (id) => ['', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][id] ?? `${id}`;
        break;
      case 'month':
        // Use ISO date string to prevent day-of-month collision across month boundaries
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 30);
        groupExpr = { $dateToString: { format: '%Y-%m-%d', date: '$tsDate' } };
        labelFn = (id) => `Day ${parseInt(String(id).split('-')[2] ?? '0', 10)}`;
        break;
      case 'day':
      default:
        startDate = new Date(now);
        startDate.setHours(0, 0, 0, 0);
        groupExpr = { $hour: '$tsDate' };
        labelFn = (id) => `${id}:00`;
        break;
    }

    const filter: Record<string, unknown> = {
      tenantId,
      ts: { $gte: startDate.getTime() },
    };
    Object.assign(filter, this.buildAllowedCameraFilter(allowedCameraIds));

    if (type === 'camera') {
      const normalizedUnitId = unitId.trim();
      const cameraKeys = new Set<string>(expandCameraUnitHistoryKeys(normalizedUnitId));

      const resolvedCamera = await this.cameraModel
        .findOne({
          tenantId,
          $or: [{ id: { $in: [...cameraKeys] } }, { cameraId: { $in: [...cameraKeys] } }],
        })
        .select('id cameraId')
        .lean();

      for (const key of expandCameraUnitHistoryKeys(resolvedCamera?.id ?? '')) {
        cameraKeys.add(key);
      }
      for (const key of expandCameraUnitHistoryKeys(resolvedCamera?.cameraId ?? '')) {
        cameraKeys.add(key);
      }

      const resolvedKeys = Array.from(cameraKeys).filter(Boolean);
      const cameraPerimeters = await this.perimeterModel
        .find({
          tenantId,
          cameraId: {
            $in: this.limitToAllowedCameraIds(resolvedKeys, allowedCameraIds),
          },
        })
        .select('id')
        .lean();

      if (cameraPerimeters.length > 0) {
        filter.perimeterId = { $in: cameraPerimeters.map((p) => p.id) };
      } else {
        // Last-resort fallback if perimeter rows are missing for a camera.
        filter.cameraId = { $in: resolvedKeys };
      }
    } else {
      const unit = await this.perimeterModel
        .findOne({
          tenantId,
          id: unitId,
          ...this.buildAllowedCameraFilter(allowedCameraIds),
        })
        .lean();
      if (unit?.zoneName && unit?.agentId) {
        const siblings = await this.perimeterModel
          .find({
            tenantId,
            agentId: unit.agentId,
            zoneName: unit.zoneName,
            ...this.buildAllowedCameraFilter(allowedCameraIds),
          })
          .select('id')
          .lean<IdOnlyPerimeterRow[]>();
        filter.perimeterId = { $in: siblings.map((s) => s.id) };
      } else {
        filter.perimeterId = unitId;
      }
    }

    const raw = await this.eventModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: groupExpr,
          entries: { $sum: { $ifNull: ['$countIn', 0] } },
          exits: { $sum: { $ifNull: ['$countOut', 0] } },
          // Mongo ignores nulls in $avg/$max, so nulling out every non-perimeter row is
          // what keeps footfall in/out tallies out of the occupancy figure.
          trueOccupancy: { $avg: { $cond: [{ $eq: ['$type', 'perimeter'] }, '$count', null] } },
          peakOccupancy: { $max: { $cond: [{ $eq: ['$type', 'perimeter'] }, '$count', null] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const trendData = raw.map((r) => ({
      label: labelFn(r._id as number),
      entries: Math.round(r.entries),
      trueOccupancy: Math.round(r.trueOccupancy ?? 0),
      peakOccupancy: Math.round(r.peakOccupancy ?? 0),
    }));

    // Hourly pattern: fixed 24h window regardless of range for pattern analysis
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    const patternRaw = await this.eventModel.aggregate([
      { $match: { ...filter, ts: { $gte: yesterday.getTime() } } },
      {
        $group: {
          _id: { $hour: '$tsDate' },
          avgValue: { $avg: { $ifNull: ['$count', { $ifNull: ['$countIn', 0] }] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const patternData = patternRaw.map((r) => ({
      time: `${r._id}:00`,
      avgValue: Math.round(r.avgValue),
    }));

    return { trendData, patternData };
  }

  async getCameraAnalytics(tenantId: string, cameraId: string, allowedCameraIds?: string[]) {
    const requestedCameraKeys = new Set<string>(expandCameraUnitHistoryKeys(cameraId));
    if (typeof this.cameraModel?.findOne === 'function') {
      const resolvedCamera = await this.cameraModel
        .findOne({
          tenantId,
          $or: [
            { id: { $in: [...requestedCameraKeys] } },
            { cameraId: { $in: [...requestedCameraKeys] } },
          ],
        })
        .select('id cameraId')
        .lean();

      for (const key of expandCameraUnitHistoryKeys(resolvedCamera?.id ?? '')) {
        requestedCameraKeys.add(key);
      }
      for (const key of expandCameraUnitHistoryKeys(resolvedCamera?.cameraId ?? '')) {
        requestedCameraKeys.add(key);
      }
    }

    const cameraKeys = this.limitCameraIdentityKeysToAllowed(
      [...requestedCameraKeys],
      allowedCameraIds,
    );
    if (cameraKeys.length === 0) {
      return this.emptyCameraAnalytics(cameraId);
    }

    const perimeters = await this.perimeterModel
      .find({
        tenantId,
        cameraId: { $in: cameraKeys },
      })
      .lean();

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const alertBuckets = await this.alertModel.aggregate<CameraLensAlertBucket>([
      {
        $match: {
          tenantId,
          cameraId: { $in: cameraKeys },
          ts: { $gte: startOfToday.getTime() },
        },
      },
      {
        $group: {
          _id: {
            hour: { $hour: { $toDate: '$ts' } },
            type: { $ifNull: ['$category', '$type'] },
          },
          total: { $sum: 1 },
        },
      },
      { $sort: { '_id.hour': 1 } },
    ]);

    const configItems = perimeters.map((item) => ({
      id: String(item.id ?? ''),
      label: String(item.label ?? item.slug ?? item.id ?? ''),
      type: item.type === 'perimeter' ? 'Perimeter' : 'Tripwire',
      category: this.cameraLensCategory(item),
      zoneName: String(item.zoneName ?? item.zoneId ?? ''),
    }));

    const directionalFlow = perimeters
      .filter((item) => item.type === 'footfall')
      .map((item) => {
        const totalIn = Number(item.totalIn ?? 0) || 0;
        const totalOut = Number(item.totalOut ?? 0) || 0;
        const net = totalIn - totalOut;
        return {
          id: String(item.id ?? ''),
          name: String(item.label ?? item.slug ?? item.id ?? ''),
          category: this.cameraLensCategory(item),
          totalIn,
          totalOut,
          net,
          direction: net > 0 ? 'inbound' : net < 0 ? 'outbound' : 'balanced',
        };
      });

    const livePerimeters = perimeters
      .filter((item) => item.type === 'perimeter')
      .map((item) => ({
        id: String(item.id ?? ''),
        name: String(item.label ?? item.slug ?? item.id ?? ''),
        category: this.cameraLensCategory(item),
        zoneName: String(item.zoneName ?? item.zoneId ?? ''),
        liveCount: Number(item.latestCount ?? 0) || 0,
        isStale: isStale(item.lastUpdated),
        ...(item.lastUpdated ? { lastUpdated: item.lastUpdated } : {}),
      }));

    return {
      cameraId,
      configSummary: {
        totalPerimeters: livePerimeters.length,
        totalLines: directionalFlow.length,
        items: configItems,
      },
      directionalFlow,
      livePerimeters,
      alertDensity: this.buildCameraLensAlertDensity(alertBuckets),
    };
  }

  private emptyCameraAnalytics(cameraId: string) {
    return {
      cameraId,
      configSummary: {
        totalPerimeters: 0,
        totalLines: 0,
        items: [],
      },
      directionalFlow: [],
      livePerimeters: [],
      alertDensity: this.buildCameraLensAlertDensity([]),
    };
  }

  /**
   * Hourly/Daily/Monthly trend aggregation for charts.
   */
  async getTrends(
    tenantId: string,
    range: string = 'day',
    perimeterId?: string,
    agentId?: string,
    allowedCameraIds?: string[],
  ) {
    const now = new Date();
    let startDate: Date;
    let groupExpr: Record<string, unknown>;

    switch (range) {
      case 'week':
        // 7-day window: group by day-of-week (1=Sun…7=Sat).
        // Within 7 days, each dayOfWeek is unique — no collision.
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 7);
        groupExpr = { $dayOfWeek: '$tsDate' };
        break;
      case 'month':
        // 30-day window: group by ISO date string 'YYYY-MM-DD'.
        // Using $dayOfMonth alone causes collision when the window
        // spans two calendar months (e.g. day 22 of Jan AND Feb both → 22).
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 30);
        groupExpr = { $dateToString: { format: '%Y-%m-%d', date: '$tsDate' } };
        break;
      case 'day':
      default:
        startDate = new Date(now);
        startDate.setHours(0, 0, 0, 0);
        groupExpr = { $hour: '$tsDate' };
        break;
    }

    const filter: Record<string, unknown> = {
      tenantId,
      ts: { $gte: startDate.getTime() },
    };
    if (perimeterId) filter.perimeterId = perimeterId;
    if (agentId) filter.agentId = agentId;
    Object.assign(filter, this.buildAllowedCameraFilter(allowedCameraIds));

    // If no specific unit is requested, we only want to show global/floor arrivals on the graph
    // (mall entries for all floors, floor entries for specific floors).
    const flowFilter: Record<string, unknown> = { ...filter, type: 'footfall' };
    if (!perimeterId) {
      const boundaryLineFilter: Record<string, unknown> = { tenantId, type: 'footfall' };
      if (agentId) {
        boundaryLineFilter.is_floor_entry = true;
        boundaryLineFilter.agentId = agentId;
      } else {
        boundaryLineFilter.is_mall_entry = true;
      }
      Object.assign(boundaryLineFilter, this.buildAllowedCameraFilter(allowedCameraIds));
      const boundaryPerimeters = await this.perimeterModel
        .find(boundaryLineFilter)
        .select('id')
        .lean();
      const boundaryIds = boundaryPerimeters.map((p) => p.id);
      if (boundaryIds.length > 0) {
        flowFilter.perimeterId = { $in: boundaryIds };
      } else {
        flowFilter.perimeterId = { $in: [] }; // Prevent summing irrelevant lines
      }
    }

    // Flow and entries/exits come from footfall events;
    // occupancy comes from perimeter events.
    // Run two aggregations to avoid mixing event semantics.
    const [flowData, occData] = await Promise.all([
      this.eventModel.aggregate<TrendFlowBucket>([
        { $match: flowFilter },
        {
          $group: {
            _id: groupExpr,
            entries: { $sum: { $ifNull: ['$countIn', 0] } },
            exits: { $sum: { $ifNull: ['$countOut', 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      this.eventModel.aggregate<TrendOccupancyBucket>([
        { $match: { ...filter, type: 'perimeter' } },
        {
          $group: {
            _id: groupExpr,
            avg_occupancy: { $avg: '$count' },
            peak_occupancy: { $max: '$count' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    // Merge the two result sets by _id
    const occMap = new Map(occData.map((o) => [String(o._id), o]));
    const data: TrendDataRow[] = flowData.map((f) => {
      const occ = occMap.get(String(f._id));
      return {
        _id: f._id,
        entries: f.entries,
        exits: f.exits,
        avg_occupancy: occ?.avg_occupancy ?? 0,
        peak_occupancy: occ?.peak_occupancy ?? 0,
      };
    });
    // Include any occupancy-only buckets not in flow data
    const flowIds = new Set(flowData.map((f) => String(f._id)));
    for (const occ of occData) {
      if (!flowIds.has(String(occ._id))) {
        data.push({
          _id: occ._id,
          entries: 0,
          exits: 0,
          avg_occupancy: occ.avg_occupancy ?? 0,
          peak_occupancy: occ.peak_occupancy ?? 0,
        });
      }
    }
    data.sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));

    return { range, data };
  }

  /**
   * Traffic grouped by floor (agent_id).
   */
  async getFloorTraffic(tenantId: string, allowedCameraIds?: string[]) {
    // Only aggregate footfall lines flagged as floor entries (escalators/elevators)
    // These are the true inter-floor traffic indicators.
    const data = await this.perimeterModel.aggregate([
      {
        $match: {
          tenantId,
          type: 'footfall',
          is_floor_entry: true,
          ...this.buildAllowedCameraFilter(allowedCameraIds),
        },
      },
      {
        $group: {
          _id: '$agentId',
          totalIn: { $sum: { $ifNull: ['$totalIn', 0] } },
          totalOccupancy: { $sum: '$latestCount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { totalIn: -1 } },
    ]);

    return { data };
  }

  // ════════════════════════════════════════════════════════════════
  //  V3 ENDPOINTS — Infrastructure, Leaderboards, Hot/Cold, Conversion, Directory
  // ════════════════════════════════════════════════════════════════

  /**
   * Infrastructure stats — floors, stores, avg stores/floor, alerts grouped by floor/zone.
   */
  async getInfrastructure(tenantId: string, agentId?: string, allowedCameraIds?: string[]) {
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    // Floors: distinct agent IDs
    const floorIds = await this.perimeterModel.distinct('agentId', baseFilter);
    const floors = floorIds.filter(Boolean).length;

    const agents = await this.agentModel.find({ tenantId }).select('id name').lean();
    const agentNameMap = new Map<string, string>();
    for (const a of agents) agentNameMap.set(a.id, a.name ?? a.id);

    // Per-floor counts: count distinct zoneNames per agentId then sum
    const storeZoneCounts = await this.perimeterModel.aggregate([
      { $match: { ...baseFilter, $or: [{ is_stall: true }, { is_stall_entry: true }] } },
      { $group: { _id: { agentId: '$agentId', zoneName: '$zoneName' } } },
      { $count: 'total' },
    ]);
    const stores = storeZoneCounts[0]?.total ?? 0;
    const storesPerFloor = floors > 0 ? Math.round(stores / floors) : 0;

    const alertMatchBase: Record<string, unknown> = {
      tenantId,
      status: { $ne: 'resolved' },
    };
    if (agentId) alertMatchBase.agentId = agentId;
    Object.assign(alertMatchBase, this.buildAllowedCameraFilter(allowedCameraIds));

    const normalizedCategoryProjection = {
      $cond: [{ $in: ['$category', VALID_ALERT_CATEGORIES] }, '$category', null],
    };

    // Alerts by floor/category
    const alertsByFloor = await this.alertModel.aggregate([
      { $match: alertMatchBase },
      {
        $group: {
          _id: {
            name: { $ifNull: ['$floorName', '$floorId'] },
            category: normalizedCategoryProjection,
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
    ]);

    // Alerts by zone/category
    const alertsByZone = await this.alertModel.aggregate([
      { $match: alertMatchBase },
      {
        $group: {
          _id: {
            name: { $ifNull: ['$zoneName', '$zoneId'] },
            category: normalizedCategoryProjection,
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
    ]);

    return {
      floors,
      stores,
      storesPerFloor,
      alertsByFloor: alertsByFloor
        .filter(
          (a) =>
            a?._id?.name &&
            typeof a?._id?.category === 'string' &&
            VALID_ALERT_CATEGORIES.includes(a._id.category),
        )
        .map((a) => ({
          name: agentNameMap.get(a._id.name) ?? a._id.name,
          count: a.count,
          category: a._id.category,
        })),
      alertsByZone: alertsByZone
        .filter(
          (a) =>
            a?._id?.name &&
            typeof a?._id?.category === 'string' &&
            VALID_ALERT_CATEGORIES.includes(a._id.category),
        )
        .map((a) => ({
          name: a._id.name,
          count: a.count,
          category: a._id.category,
        })),
    };
  }

  async getQueueBreaches(
    tenantId: string,
    query: QueueBreachesQuery = {},
    allowedCameraIds?: string[],
  ) {
    const from = this.parseTimestamp(query.from, this.startOfLocalDay());
    const to = this.parseTimestamp(query.to, Date.now());
    const match: Record<string, unknown> = {
      tenantId,
      type: 'ai_rule_queue_threshold',
      ts: { $gte: from, $lte: to },
    };

    if (query.siteId?.trim()) match.siteId = query.siteId.trim();
    if (query.floorId?.trim()) match.floorId = query.floorId.trim();
    if (query.agentId?.trim()) match.agentId = query.agentId.trim();
    if (query.zoneId?.trim()) match.zoneId = query.zoneId.trim();
    if (query.ruleIntent?.trim()) match['payload.aiRule.intent'] = query.ruleIntent.trim();
    if (query.ruleId?.trim()) match['payload.aiRule.ruleId'] = query.ruleId.trim();
    if (query.geometryId?.trim()) match['payload.aiRule.geometryId'] = query.geometryId.trim();

    const calibrationVersion = Number(query.calibrationVersion);
    if (Number.isFinite(calibrationVersion)) {
      match['payload.aiRule.calibrationVersion'] = calibrationVersion;
    }

    if (query.cameraId?.trim()) {
      const cameraIds = this.limitToAllowedCameraIds([query.cameraId.trim()], allowedCameraIds);
      match.cameraId = cameraIds.length > 0 ? { $in: cameraIds } : { $in: [] };
    } else {
      Object.assign(match, this.buildAllowedCameraFilter(allowedCameraIds));
    }

    const [facet = {}] = await this.alertModel.aggregate<QueueBreachesFacet>([
      { $match: match },
      { $sort: { ts: -1 } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                openTotal: {
                  $sum: {
                    $cond: [{ $in: ['$status', ['open', 'active', 'new']] }, 1, 0],
                  },
                },
              },
            },
          ],
          byFloor: [
            {
              $group: {
                _id: { id: '$floorId', name: '$floorName' },
                count: { $sum: 1 },
              },
            },
            { $project: { _id: 0, id: '$_id.id', name: '$_id.name', count: 1 } },
            { $sort: { count: -1, name: 1 } },
          ],
          byZone: [
            {
              $group: {
                _id: { id: '$zoneId', name: '$zoneName' },
                count: { $sum: 1 },
              },
            },
            { $project: { _id: 0, id: '$_id.id', name: '$_id.name', count: 1 } },
            { $sort: { count: -1, name: 1 } },
          ],
          byCamera: [
            {
              $group: {
                _id: { id: '$cameraId', name: '$cameraName' },
                count: { $sum: 1 },
              },
            },
            { $project: { _id: 0, id: '$_id.id', name: '$_id.name', count: 1 } },
            { $sort: { count: -1, name: 1 } },
          ],
          byRule: [
            {
              $group: {
                _id: {
                  ruleId: '$payload.aiRule.ruleId',
                  ruleName: '$payload.aiRule.ruleName',
                  ruleIntent: '$payload.aiRule.intent',
                  geometryId: '$payload.aiRule.geometryId',
                  calibrationVersion: '$payload.aiRule.calibrationVersion',
                },
                count: { $sum: 1 },
              },
            },
            {
              $project: {
                _id: 0,
                ruleId: '$_id.ruleId',
                ruleName: '$_id.ruleName',
                ruleIntent: '$_id.ruleIntent',
                geometryId: '$_id.geometryId',
                calibrationVersion: '$_id.calibrationVersion',
                count: 1,
              },
            },
            { $sort: { count: -1, ruleName: 1, ruleId: 1 } },
          ],
          items: [
            { $limit: 50 },
            {
              $project: {
                _id: 0,
                id: { $ifNull: ['$id', { $toString: '$_id' }] },
                ts: 1,
                status: 1,
                severity: 1,
                siteId: 1,
                floorId: 1,
                floorName: 1,
                zoneId: 1,
                zoneName: 1,
                cameraId: 1,
                cameraName: 1,
                payload: 1,
              },
            },
          ],
        },
      },
    ]);

    const totals = facet.totals?.[0] ?? {};
    return {
      total: Number(totals.total ?? 0),
      openTotal: Number(totals.openTotal ?? 0),
      from,
      to,
      byFloor: this.compactCountRows(facet.byFloor),
      byZone: this.compactCountRows(facet.byZone),
      byCamera: this.compactCountRows(facet.byCamera),
      byRule: (facet.byRule ?? []).map((row) => ({
        ruleId: row.ruleId,
        ruleName: row.ruleName,
        ruleIntent: row.ruleIntent,
        geometryId: row.geometryId,
        calibrationVersion: row.calibrationVersion,
        count: Number(row.count ?? 0),
      })),
      items: (facet.items ?? []).map((item) => this.serializeQueueBreachAlert(item)),
    };
  }

  /**
   * Leaderboards — top stores by conversion, flow, density, and dwell.
   */
  async getLeaderboards(tenantId: string, agentId?: string, allowedCameraIds?: string[]) {
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    // Top Flow: passages sorted by totalIn desc
    const topPassagesRaw = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_passage: true })
      .sort({ totalIn: -1 })
      .limit(5)
      .select('label totalIn')
      .lean();
    const topPassages = topPassagesRaw.map((p) => ({
      name: p.label,
      val: `${((p.totalIn ?? 0) / 1000).toFixed(1)}k/day`,
    }));

    // Most Crowded (Density): perimeters sorted by latestCount desc
    const crowdedRaw = await this.perimeterModel
      .find({ ...baseFilter, type: 'perimeter' })
      .sort({ latestCount: -1 })
      .limit(5)
      .select('label latestCount')
      .lean();
    const crowdedZones = crowdedRaw.map((p) => ({
      name: p.label,
      val: `${p.latestCount ?? 0} ppl`,
    }));

    // Top Stores by visitor count
    const topStoresRaw = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_stall_entry: true })
      .sort({ totalIn: -1 })
      .limit(5)
      .select('label totalIn agentId zoneName')
      .lean();

    // Conversion is measured per store against passage flow on that store's own floor.
    // One mall-wide passage sum would give every store the same denominator, flattering
    // stores on quiet floors and punishing stores on busy ones.
    const allPassages = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_passage: true })
      .select('agentId totalIn zoneName')
      .lean();
    const topStores = topStoresRaw.map((s) => {
      // Find passages on the same floor (agentId), fallback to all passages
      const samFloorPassages = allPassages.filter((p) => p.agentId === s.agentId);
      const passagePool = samFloorPassages.length > 0 ? samFloorPassages : allPassages;
      const floorPassageFlow = Math.max(
        passagePool.reduce((sum, p) => sum + (p.totalIn ?? 0), 0),
        1,
      );
      return {
        name: s.label,
        val: `${Math.min(((s.totalIn ?? 0) / floorPassageFlow) * 100, 100).toFixed(1)}%`,
      };
    });

    // Top Dwell via Little's Law
    const stallPerimeters = await this.perimeterModel
      .find({ ...baseFilter, type: 'perimeter', is_stall: true })
      .select('label latestCount zoneName cameraId')
      .lean();
    const stallFootfall = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_stall_entry: true })
      .select('label totalIn zoneName cameraId')
      .lean();
    const dwellList: { name: string; val: string; dwellMins: number }[] = [];
    for (const peri of stallPerimeters) {
      // Pair by cameraId — each camera's perimeter maps to that camera's footfall line.
      // zoneName can be shared across cameras; cameraId is unique.
      const ff =
        stallFootfall.find((f) => f.cameraId === peri.cameraId && f.zoneName === peri.zoneName) ??
        stallFootfall.find((f) => f.zoneName === peri.zoneName);
      const flow = Math.max(ff?.totalIn ?? 1, 1);
      // Arrival rate is flow divided by hours open so far, against an assumed 08:00-24:00
      // IST trading day. Clamped to [1, 16] so a read before opening cannot divide by
      // zero or a negative, and one after midnight cannot stretch past a full day.
      const nowIST = new Date(Date.now() + 5.5 * 3600000);
      const activeHours = Math.min(Math.max(nowIST.getUTCHours() - 8, 1), 16);
      const arrivalRate = flow / activeHours;
      const dwellMins =
        arrivalRate > 0 ? Math.round(((peri.latestCount ?? 0) / arrivalRate) * 60) : 0;
      dwellList.push({ name: peri.label, val: `${dwellMins}m`, dwellMins });
    }
    dwellList.sort((a, b) => b.dwellMins - a.dwellMins);
    const topDwell = dwellList.slice(0, 5).map((d) => ({ name: d.name, val: d.val }));

    return { topStores, crowdedZones, topPassages, topDwell };
  }

  /**
   * Hot/Cold zone detection — find zones significantly above/below floor average.
   */
  async getHotColdZones(tenantId: string, agentId?: string, allowedCameraIds?: string[]) {
    // Hot/cold zone detection uses passage + floor-entry footfall lines only.
    // Mall-entry and store-entry lines are not "zones" — they are functional
    // traffic counters. Promoting them as hot/cold zones is misleading.
    const baseFilter: Record<string, unknown> = {
      tenantId,
      type: 'footfall',
      $or: [{ is_passage: true }, { is_floor_entry: true }],
    };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    const allFootfall = await this.perimeterModel
      .find(baseFilter)
      .select('id label totalIn agentId')
      .lean();

    if (allFootfall.length === 0) {
      return { hot: null, cold: null };
    }

    const totalFlow = allFootfall.reduce((s, p) => s + (p.totalIn ?? 0), 0);
    const avg = totalFlow / allFootfall.length;

    // Hot: highest above average
    const sorted = [...allFootfall].sort((a, b) => (b.totalIn ?? 0) - (a.totalIn ?? 0));
    const hotItem = sorted[0];
    const coldItem = sorted[sorted.length - 1];

    const hotPct = avg > 0 ? Math.round((((hotItem?.totalIn ?? 0) - avg) / avg) * 100) : 0;
    const coldPct = avg > 0 ? Math.round(((avg - (coldItem?.totalIn ?? 0)) / avg) * 100) : 0;

    // Events are keyed by perimeterId. The display slug is not unique across cameras, so
    // querying peak day/month by slug would merge two unrelated lines into one peak.
    const buildPeakData = async (perimeterId: string) => {
      const thirtyDaysAgo = Date.now() - 30 * 24 * 3600000;
      const events = await this.eventModel.aggregate([
        {
          $match: {
            tenantId,
            perimeterId,
            ts: { $gte: thirtyDaysAgo },
            countIn: { $exists: true },
          },
        },
        {
          $group: { _id: { $dayOfWeek: '$tsDate' }, total: { $sum: { $ifNull: ['$countIn', 0] } } },
        },
        { $sort: { total: -1 } },
        { $limit: 1 },
      ]);
      const dayNames = [
        '',
        'Sunday',
        'Monday',
        'Tuesday',
        'Wednesday',
        'Thursday',
        'Friday',
        'Saturday',
      ];
      const peakDay = dayNames[events[0]?._id] ?? 'N/A';

      const monthEvents = await this.eventModel.aggregate([
        { $match: { tenantId, perimeterId, countIn: { $exists: true } } },
        { $group: { _id: { $month: '$tsDate' }, total: { $sum: { $ifNull: ['$countIn', 0] } } } },
        { $sort: { total: -1 } },
        { $limit: 1 },
      ]);
      const monthNames = [
        '',
        'January',
        'February',
        'March',
        'April',
        'May',
        'June',
        'July',
        'August',
        'September',
        'October',
        'November',
        'December',
      ];
      const peakMonth = monthNames[monthEvents[0]?._id] ?? 'N/A';
      return { peakDay, peakMonth };
    };

    const [hotPeaks, coldPeaks] = await Promise.all([
      buildPeakData(hotItem?.id ?? ''),
      buildPeakData(coldItem?.id ?? ''),
    ]);

    return {
      hot: hotItem
        ? {
            name: hotItem.label,
            traffic: (hotItem.totalIn ?? 0).toLocaleString(),
            peakDay: hotPeaks.peakDay,
            peakMonth: hotPeaks.peakMonth,
            insight: `${hotPct}% above average. High density sustained.`,
          }
        : null,
      cold:
        coldItem && coldItem !== hotItem
          ? {
              name: coldItem.label,
              traffic: (coldItem.totalIn ?? 0).toLocaleString(),
              peakDay: coldPeaks.peakDay,
              peakMonth: coldPeaks.peakMonth,
              insight: `${coldPct}% below average flow. Recommend pop-up retail placement.`,
            }
          : null,
    };
  }

  /**
   * Conversion Engine — compare passage flow vs store entries hourly.
   */
  async getConversion(
    tenantId: string,
    sourceId: string,
    targetId: string,
    range: string = 'day',
    allowedCameraIds?: string[],
  ) {
    const now = new Date();
    let startDate: Date;
    let groupExpr: Record<string, unknown>;
    let labelFn: (id: AggregationBucketId) => string;

    switch (range.toLowerCase()) {
      case 'week':
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 7);
        groupExpr = { $dayOfWeek: '$tsDate' };
        // $dayOfWeek buckets are 1-7; a bucket id can arrive as a string, so index by number.
        labelFn = (id) =>
          ['', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][Number(id)] ?? `${id}`;
        break;
      case 'month':
        // ISO date string prevents day-of-month collision across month boundaries
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 30);
        groupExpr = { $dateToString: { format: '%Y-%m-%d', date: '$tsDate' } };
        labelFn = (id) => `Day ${parseInt(String(id).split('-')[2] ?? '0', 10)}`;
        break;
      case 'day':
      default:
        startDate = new Date(now);
        startDate.setHours(0, 0, 0, 0);
        groupExpr = { $hour: '$tsDate' };
        labelFn = (id) => `${id}:00`;
        break;
    }

    const matchBase = {
      tenantId,
      ts: { $gte: startDate.getTime() },
      ...this.buildAllowedCameraFilter(allowedCameraIds),
    };

    const [sourceData, targetData] = await Promise.all([
      this.eventModel.aggregate<TotalInBucket>([
        { $match: { ...matchBase, perimeterId: sourceId } },
        { $group: { _id: groupExpr, totalIn: { $sum: { $ifNull: ['$countIn', 0] } } } },
        { $sort: { _id: 1 } },
      ]),
      this.eventModel.aggregate<TotalInBucket>([
        { $match: { ...matchBase, perimeterId: targetId } },
        { $group: { _id: groupExpr, totalIn: { $sum: { $ifNull: ['$countIn', 0] } } } },
        { $sort: { _id: 1 } },
      ]),
    ]);

    // Merge by bucket — keys are ISO strings for month, numbers for day/week
    // Use string sort (localeCompare) so month ISO dates sort correctly
    const sourceMap = new Map(sourceData.map((s) => [String(s._id), s.totalIn]));
    const targetMap = new Map(targetData.map((t) => [String(t._id), t.totalIn]));
    const allBuckets = Array.from(new Set([...sourceMap.keys(), ...targetMap.keys()])).sort(
      (a, b) => a.localeCompare(b, undefined, { numeric: true }),
    );
    const result = allBuckets.map((bucket) => {
      const passageFlow = sourceMap.get(bucket) ?? 0;
      const storeEntries = targetMap.get(bucket) ?? 0;
      const conversionRate =
        passageFlow > 0 ? parseFloat(((storeEntries / passageFlow) * 100).toFixed(1)) : 0;
      return { label: labelFn(bucket), passageFlow, storeEntries, conversionRate };
    });

    return { data: result };
  }

  /**
   * Directory — stores, passages, perimeters table data.
   */
  async getDirectory(tenantId: string, agentId?: string, allowedCameraIds?: string[]) {
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    const agents = await this.agentModel.find({ tenantId }).select('id name').lean();
    const agentNameMap = new Map<string, string>();
    for (const a of agents) agentNameMap.set(a.id, a.name ?? a.id);

    // Stores: stall entries (footfall) + stall perimeters
    const stallEntries = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_stall_entry: true })
      .lean();
    const stallPerimeters = await this.perimeterModel
      .find({ ...baseFilter, type: 'perimeter', is_stall: true })
      .lean();

    // Hours open so far against an assumed 08:00-24:00 IST trading day, clamped to
    // [1, 16] so a read before opening cannot divide by zero and one after midnight
    // cannot stretch past a full day.
    const nowIST = new Date(Date.now() + 5.5 * 3600000);
    const activeHours = Math.min(Math.max(nowIST.getUTCHours() - 8, 1), 16);

    const stores = stallEntries.map((se) => {
      // Pair store entry (footfall) with store perimeter by cameraId + zoneName.
      // Using zoneName alone can mispair stores sharing a zone name on the same floor.
      const peri =
        stallPerimeters.find((sp) => sp.cameraId === se.cameraId && sp.zoneName === se.zoneName) ??
        stallPerimeters.find((sp) => sp.zoneName === se.zoneName);
      const occupancy = peri?.latestCount ?? 0;
      // Floor area is NEVER inferred. This used to divide by a hardcoded 40 sqm for every
      // store, on every floor, of every tenant, and render the result to customers as
      // "N ppl/sqm" — inventing a physical unit from a plain headcount, which is the one
      // thing this product must not do (a real area is either supplied by the customer or
      // confirmed by the provider's calibration; 40 was neither). Until a drawn area
      // carries a real areaSqm the figure is withheld rather than fabricated, and the
      // moment one does, this starts reporting a true density with no further change.
      const areaSqm = Number((peri as { areaSqm?: unknown } | undefined)?.areaSqm);
      const hasRealArea = Number.isFinite(areaSqm) && areaSqm > 0;
      const totalIn = se.totalIn ?? 0;
      const arrivalRate = totalIn / activeHours;
      const dwellMins = arrivalRate > 0 ? Math.round((occupancy / arrivalRate) * 60) : 0;
      return {
        id: se.id,
        name: se.label,
        floor: agentNameMap.get(se.agentId) ?? se.agentId,
        visitorCount: totalIn,
        occupancy,
        density: hasRealArea && occupancy > 0 ? `${(occupancy / areaSqm).toFixed(1)} ppl/sqm` : '—',
        dwell: dwellMins > 0 ? `${dwellMins}m` : '—',
        calibrationCorrelation: projectCalibrationCorrelation(se as Record<string, unknown>),
      };
    });

    // A perimeter row carries running totals only, never a per-hour breakdown, so peak
    // hour has to be aggregated per passage from today's events.
    const passageItems = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_passage: true })
      .lean();

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const passagePeakMap = new Map<string, string>();
    if (passageItems.length > 0) {
      const peakResults = await this.eventModel.aggregate([
        {
          $match: {
            tenantId,
            perimeterId: { $in: passageItems.map((p) => p.id) },
            ts: { $gte: startOfToday.getTime() },
            countIn: { $exists: true },
          },
        },
        {
          $group: {
            _id: { perimeterId: '$perimeterId', hour: { $hour: '$tsDate' } },
            total: { $sum: { $ifNull: ['$countIn', 0] } },
          },
        },
        { $sort: { '_id.perimeterId': 1, total: -1 } },
      ]);
      // For each passage, take the hour with max flow
      for (const r of peakResults) {
        const pid = r._id.perimeterId as string;
        if (!passagePeakMap.has(pid)) passagePeakMap.set(pid, `${r._id.hour}:00`);
      }
    }

    const passages = passageItems.map((p) => {
      const totalFlow = p.totalIn ?? 0;
      return {
        id: p.id,
        name: p.label,
        floor: agentNameMap.get(p.agentId) ?? p.agentId,
        flowRate: `${Math.round(totalFlow / activeHours).toLocaleString()}/hr`,
        totalFlow,
        peakHour: passagePeakMap.get(p.id) ?? '—',
        calibrationCorrelation: projectCalibrationCorrelation(p as Record<string, unknown>),
      };
    });

    // Dwell is Little's Law over the last hour of events, not the lifetime totals stored
    // on the perimeter row, so it reflects the floor as it is now.
    const perimeterItems = await this.perimeterModel
      .find({
        ...baseFilter,
        type: 'perimeter',
        $or: [{ is_stall: false }, { is_stall: { $exists: false } }],
      })
      .lean();

    // Directory perimeters avgDwell: perimeter events have occupancy count while
    // arrivals come from footfall line IDs (not perimeter IDs). Map lines by
    // camera/zone so entry totals align with each perimeter polygon.
    const oneHourAgo = Date.now() - 3600000;
    const periIds = perimeterItems.map((p) => p.id);
    const allFootfallLines = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall' })
      .select('id cameraId agentId zoneName')
      .lean();

    const lineIdsByPerimeter = new Map<string, string[]>();
    const uniqueLineIds = new Set<string>();
    for (const peri of perimeterItems) {
      const exactMatches = allFootfallLines.filter(
        (f) => f.cameraId === peri.cameraId && f.zoneName === peri.zoneName,
      );
      const cameraFallback =
        exactMatches.length > 0
          ? exactMatches
          : allFootfallLines.filter((f) => f.cameraId === peri.cameraId);
      const floorZoneFallback =
        cameraFallback.length > 0
          ? cameraFallback
          : allFootfallLines.filter(
              (f) => f.agentId === peri.agentId && f.zoneName === peri.zoneName,
            );
      const selected = floorZoneFallback.map((f) => f.id).filter(Boolean);
      lineIdsByPerimeter.set(peri.id, selected);
      for (const lineId of selected) uniqueLineIds.add(lineId);
    }

    const [periOccResults, periEntryResults] = await Promise.all([
      this.eventModel.aggregate<PerimeterAverageOccupancyBucket>([
        {
          $match: {
            tenantId,
            perimeterId: { $in: periIds },
            ts: { $gte: oneHourAgo },
            type: 'perimeter',
          },
        },
        { $group: { _id: '$perimeterId', avgOcc: { $avg: '$count' }, samples: { $sum: 1 } } },
      ]),
      this.eventModel.aggregate<TotalInBucket>([
        {
          $match: {
            tenantId,
            perimeterId: { $in: Array.from(uniqueLineIds) },
            ts: { $gte: oneHourAgo },
            type: 'footfall',
          },
        },
        { $group: { _id: '$perimeterId', totalIn: { $sum: { $ifNull: ['$countIn', 0] } } } },
      ]),
    ]);

    const footfallEntryByLineId = new Map(periEntryResults.map((r) => [String(r._id), r.totalIn]));
    const periEntryMap = new Map<string, number>();
    for (const peri of perimeterItems) {
      const lineIds = lineIdsByPerimeter.get(peri.id) ?? [];
      const entryTotal = lineIds.reduce(
        (sum, lineId) => sum + (footfallEntryByLineId.get(lineId) ?? 0),
        0,
      );
      periEntryMap.set(peri.id, entryTotal);
    }

    const periDwellMap = new Map(
      periOccResults.map((r) => [
        r._id,
        periEntryMap.get(r._id) && periEntryMap.get(r._id)! > 0
          ? Math.round((r.avgOcc / periEntryMap.get(r._id)!) * 60)
          : 0,
      ]),
    );

    const perimeters = perimeterItems.map((p) => ({
      id: p.id,
      name: p.label,
      floor: agentNameMap.get(p.agentId) ?? p.agentId,
      density: p.latestCount ?? 0,
      avgDwell:
        periDwellMap.has(p.id) && periDwellMap.get(p.id)! > 0 ? `${periDwellMap.get(p.id)}m` : '—',
      type: 'Common Area',
      calibrationCorrelation: projectCalibrationCorrelation(p as Record<string, unknown>),
    }));

    return { stores, passages, perimeters };
  }

  /**
   * Delete a perimeter/footfall entry and all its history.
   * Admin only — used to clean up stale auto-discovered areas.
   */
  async getLnprEvents(
    tenantId: string,
    cameraId?: string,
    from?: string,
    to?: string,
    page?: string,
    limit?: string,
    allowedCameraIds?: string[],
    agentId?: string,
  ) {
    const pageNumber = Math.max(Number(page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const cameraFilter = this.buildLnprCameraFilter(cameraId, allowedCameraIds, agentId);
    if (cameraFilter === null) {
      return {
        data: [],
        meta: {
          page: pageNumber,
          limit: pageSize,
          total: 0,
        },
      };
    }

    const filter: Record<string, unknown> = { tenantId };
    Object.assign(filter, cameraFilter);
    if (from || to) {
      const tsFilter: NumberRangeFilter = {};
      if (from) tsFilter.$gte = Number(from);
      if (to) tsFilter.$lte = Number(to);
      filter.ts = tsFilter;
    }

    const total = await this.lnprEventModel.countDocuments(filter);
    const items = await this.lnprEventModel
      .find(filter)
      .sort({ ts: -1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .lean<LnprEventListRow[]>();

    return {
      data: items.map((item) => ({
        id: String(item.id ?? item._id ?? `${item.cameraId}-${item.ts}`),
        tenantId: item.tenantId,
        cameraId: item.cameraId,
        cameraName: item.cameraName,
        agentId: item.agentId,
        zoneId: item.zoneId,
        zoneName: item.zoneName,
        ts: new Date(item.ts).toISOString(),
        plateText: item.plateText,
        confidence: item.confidence,
        direction: item.direction,
        bbox: item.bbox,
        watchlistStatus: item.watchlistStatus,
        watchlistLabel: item.watchlistLabel,
        vehicleClass: item.vehicleClass,
      })),
      meta: {
        page: pageNumber,
        limit: pageSize,
        total,
      },
    };
  }

  async getLnprStats(
    tenantId: string,
    cameraId?: string,
    from?: string,
    to?: string,
    allowedCameraIds?: string[],
    agentId?: string,
  ) {
    const cameraFilter = this.buildLnprCameraFilter(cameraId, allowedCameraIds, agentId);
    if (cameraFilter === null) {
      return this.emptyLnprStats();
    }

    const filter: Record<string, unknown> = { tenantId };
    Object.assign(filter, cameraFilter);
    if (from || to) {
      const tsFilter: NumberRangeFilter = {};
      if (from) tsFilter.$gte = Number(from);
      if (to) tsFilter.$lte = Number(to);
      filter.ts = tsFilter;
    }

    const [result] = await this.lnprEventModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalDetections: { $sum: 1 },
          uniquePlates: { $addToSet: '$plateText' },
          watchlistHits: {
            $sum: {
              $cond: [{ $eq: ['$watchlistStatus', 'blacklisted'] }, 1, 0],
            },
          },
          whitelisted: {
            $sum: {
              $cond: [{ $eq: ['$watchlistStatus', 'whitelisted'] }, 1, 0],
            },
          },
          unknown: {
            $sum: {
              $cond: [{ $eq: ['$watchlistStatus', 'unknown'] }, 1, 0],
            },
          },
          inbound: {
            $sum: {
              $cond: [{ $eq: ['$direction', 'inbound'] }, 1, 0],
            },
          },
          outbound: {
            $sum: {
              $cond: [{ $eq: ['$direction', 'outbound'] }, 1, 0],
            },
          },
          unknownDirection: {
            $sum: {
              $cond: [{ $eq: ['$direction', 'unknown'] }, 1, 0],
            },
          },
          cameraIds: { $addToSet: '$cameraId' },
        },
      },
      {
        $project: {
          _id: 0,
          totalDetections: 1,
          uniquePlates: { $size: '$uniquePlates' },
          watchlistHits: 1,
          whitelisted: 1,
          unknown: 1,
          inbound: 1,
          outbound: 1,
          unknownDirection: 1,
          cameraCount: { $size: '$cameraIds' },
        },
      },
    ]);

    if (!result) {
      return this.emptyLnprStats();
    }

    return {
      totalDetections: result.totalDetections ?? 0,
      uniquePlates: result.uniquePlates ?? 0,
      watchlistHits: result.watchlistHits ?? 0,
      whitelisted: result.whitelisted ?? 0,
      unknown: result.unknown ?? 0,
      inbound: result.inbound ?? 0,
      outbound: result.outbound ?? 0,
      unknownDirection: result.unknownDirection ?? 0,
      cameraCount: result.cameraCount ?? 0,
    };
  }

  async getLprVisitSessions(
    tenantId: string,
    cameraId?: string,
    plateText?: string,
    from?: string,
    to?: string,
    page?: string,
    limit?: string,
    allowedCameraIds?: string[],
    agentId?: string,
  ) {
    const pageNumber = Math.max(Number(page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const cameraFilter = this.buildLnprCameraFilter(cameraId, allowedCameraIds, agentId);
    if (cameraFilter === null) {
      return {
        data: [],
        meta: { page: pageNumber, limit: pageSize, total: 0 },
      };
    }

    const filter: Record<string, unknown> = { tenantId };
    Object.assign(filter, cameraFilter);
    if (from || to) {
      const entryAtFilter: NumberRangeFilter = {};
      if (from) entryAtFilter.$gte = Number(from);
      if (to) entryAtFilter.$lte = Number(to);
      filter.entryAt = entryAtFilter;
    }
    if (plateText?.trim()) {
      const normalizedPlateText = normalizePlateText(plateText);
      if (normalizedPlateText) {
        filter.normalizedPlateText = {
          $regex: escapeRegExp(normalizedPlateText),
          $options: 'i',
        };
      }
    }

    const total = await this.lprVisitSessionModel.countDocuments(filter);
    const items = await this.lprVisitSessionModel
      .find(filter)
      .sort({ entryAt: -1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .lean();

    return {
      data: items.map((item) => this.serializeVisitSession(item)),
      meta: {
        page: pageNumber,
        limit: pageSize,
        total,
      },
    };
  }

  async getLprVisitSession(tenantId: string, id: string, allowedCameraIds?: string[]) {
    const filter: Record<string, unknown> = {
      tenantId,
      $or: [{ id }, { _id: id }],
      ...this.buildAllowedCameraFilter(allowedCameraIds),
    };
    const item = await this.lprVisitSessionModel.findOne(filter).lean();
    if (!item) {
      throw new NotFoundException(`LPR visit session "${id}" not found`);
    }
    return this.serializeVisitSession(item);
  }

  async getLprVisitSummary(
    tenantId: string,
    cameraId?: string,
    from?: string,
    to?: string,
    allowedCameraIds?: string[],
    agentId?: string,
  ) {
    const cameraFilter = this.buildLnprCameraFilter(cameraId, allowedCameraIds, agentId);
    if (cameraFilter === null) {
      return {
        totalVisits: 0,
        uniqueVehicles: 0,
        monitoredHits: 0,
        restrictedHits: 0,
        averageDwellMinutes: 0,
      };
    }

    const filter: Record<string, unknown> = { tenantId };
    Object.assign(filter, cameraFilter);
    if (from || to) {
      const entryAtFilter: NumberRangeFilter = {};
      if (from) entryAtFilter.$gte = Number(from);
      if (to) entryAtFilter.$lte = Number(to);
      filter.entryAt = entryAtFilter;
    }

    const [result] = await this.lprVisitSessionModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalVisits: { $sum: 1 },
          uniqueVehicles: { $addToSet: '$normalizedPlateText' },
          monitoredHits: {
            $sum: {
              $cond: [{ $eq: ['$policyStatus', 'monitor'] }, 1, 0],
            },
          },
          restrictedHits: {
            $sum: {
              $cond: [{ $eq: ['$policyStatus', 'restrict'] }, 1, 0],
            },
          },
          avgDwellSeconds: {
            $avg: {
              $cond: [{ $gt: ['$durationSeconds', 0] }, '$durationSeconds', '$$REMOVE'],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          totalVisits: 1,
          uniqueVehicles: { $size: '$uniqueVehicles' },
          monitoredHits: 1,
          restrictedHits: 1,
          averageDwellMinutes: {
            $round: [{ $divide: [{ $ifNull: ['$avgDwellSeconds', 0] }, 60] }, 1],
          },
        },
      },
    ]);

    return {
      totalVisits: result?.totalVisits ?? 0,
      uniqueVehicles: result?.uniqueVehicles ?? 0,
      monitoredHits: result?.monitoredHits ?? 0,
      restrictedHits: result?.restrictedHits ?? 0,
      averageDwellMinutes: result?.averageDwellMinutes ?? 0,
    };
  }

  async listLprVehiclePolicies(
    tenantId: string,
    query?: { q?: string; mode?: string; enabled?: string },
  ) {
    const filter: Record<string, unknown> = { tenantId };
    if (query?.mode && POLICY_MODES.includes(query.mode as (typeof POLICY_MODES)[number])) {
      filter.mode = query.mode;
    }
    if (query?.enabled === 'true' || query?.enabled === 'false') {
      filter.enabled = query.enabled === 'true';
    }
    if (query?.q?.trim()) {
      const normalizedPlateText = normalizePlateText(query.q);
      filter.$or = [
        { normalizedPlateText: { $regex: normalizedPlateText, $options: 'i' } },
        { plateText: { $regex: query.q.trim(), $options: 'i' } },
      ];
    }

    const items = await this.lprVehiclePolicyModel
      .find(filter)
      .sort({ updatedAt: -1, plateText: 1 })
      .lean();
    return {
      data: items.map((item) => this.serializePolicy(item)),
    };
  }

  async upsertLprVehiclePolicy(tenantId: string, input: Record<string, unknown>) {
    const plateText = String(input.plateText || '')
      .trim()
      .toUpperCase();
    if (!plateText) {
      throw new BadRequestException('plateText is required');
    }
    const normalizedPlateText = normalizePlateText(plateText);
    const id = typeof input.id === 'string' ? input.id.trim() : '';
    const existing = await this.lprVehiclePolicyModel
      .findOne(id ? { tenantId, $or: [{ _id: id }, { id }] } : { tenantId, normalizedPlateText })
      .lean();
    const policyState = this.resolvePolicyToggleState(input, existing);
    const mode = this.deriveLegacyPolicyMode(policyState);
    const update = {
      tenantId,
      plateText,
      normalizedPlateText,
      mode,
      enabled: input.enabled !== false,
      alertOnDetection: policyState.alertOnDetection,
      automateGateAccess: policyState.automateGateAccess,
      restrictEntry: policyState.restrictEntry,
      alertTypeKey:
        typeof input.alertTypeKey === 'string' && input.alertTypeKey.trim()
          ? input.alertTypeKey.trim()
          : policyState.restrictEntry
            ? 'lpr_restricted_vehicle'
            : policyState.alertOnDetection
              ? 'lpr_monitored_vehicle'
              : undefined,
      severity:
        typeof input.severity === 'string' ? input.severity.trim().toLowerCase() : undefined,
      notes: typeof input.notes === 'string' ? input.notes.trim() : undefined,
      expiresAt: input.expiresAt ? Date.parse(String(input.expiresAt)) : undefined,
      createdBy: typeof input.actorDisplayName === 'string' ? input.actorDisplayName : undefined,
      updatedBy: typeof input.actorDisplayName === 'string' ? input.actorDisplayName : undefined,
    };

    const doc = await this.lprVehiclePolicyModel
      .findOneAndUpdate(
        id ? { tenantId, $or: [{ _id: id }, { id }] } : { tenantId, normalizedPlateText },
        {
          $set: update,
          $setOnInsert: { createdBy: update.createdBy },
        },
        {
          new: true,
          upsert: true,
        },
      )
      .lean();
    return this.serializePolicy(doc);
  }

  async deleteLprVehiclePolicy(tenantId: string, id: string) {
    const deleted = await this.lprVehiclePolicyModel.findOneAndDelete({
      tenantId,
      $or: [{ _id: id }, { id }],
    });
    if (!deleted) {
      throw new NotFoundException(`LPR vehicle policy "${id}" not found`);
    }
    return { id, deleted: true };
  }

  async listLprPurposes(tenantId: string) {
    const items = await this.lprPurposeModel
      .find({ tenantId })
      .sort({ sortOrder: 1, label: 1 })
      .lean();
    return {
      data: items.map((item) => this.serializePurpose(item)),
    };
  }

  async replaceLprPurposes(tenantId: string, items: Array<Record<string, unknown>>) {
    await this.lprPurposeModel.deleteMany({ tenantId });
    const docs = items
      .map((item, index) => ({
        tenantId,
        label: String(item.label || '').trim(),
        enabled: item.enabled !== false,
        sortOrder: Number(item.sortOrder) || index,
      }))
      .filter((item) => item.label);

    if (docs.length > 0) {
      await this.lprPurposeModel.insertMany(docs, { ordered: false });
    }
    return this.listLprPurposes(tenantId);
  }

  async appendLprVisitorLog(
    tenantId: string,
    sessionId: string,
    input: Record<string, unknown>,
    allowedCameraIds?: string[],
  ) {
    const query: Record<string, unknown> = {
      tenantId,
      $or: [{ _id: sessionId }, { id: sessionId }],
      ...this.buildAllowedCameraFilter(allowedCameraIds),
    };
    const session = await this.lprVisitSessionModel.findOne(query).lean();
    if (!session) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }

    const visitorEntry = {
      id: `${Date.now()}`,
      purpose: typeof input.purpose === 'string' ? input.purpose.trim() : undefined,
      destination: typeof input.destination === 'string' ? input.destination.trim() : undefined,
      passengerCount: Number(input.passengerCount) || undefined,
      expectedDuration:
        typeof input.expectedDuration === 'string' ? input.expectedDuration.trim() : undefined,
      contactName: typeof input.contactName === 'string' ? input.contactName.trim() : undefined,
      contactPhone: typeof input.contactPhone === 'string' ? input.contactPhone.trim() : undefined,
      badgeRef: typeof input.badgeRef === 'string' ? input.badgeRef.trim() : undefined,
      notes: typeof input.notes === 'string' ? input.notes.trim() : undefined,
      createdAt: Date.now(),
      createdBy:
        typeof input.actorDisplayName === 'string' ? input.actorDisplayName.trim() : undefined,
      createdBySubject: typeof input.actorId === 'string' ? input.actorId.trim() : undefined,
    };

    await this.lprVisitSessionModel.updateOne(
      { _id: session._id, tenantId },
      { $push: { visitorLog: visitorEntry } },
    );

    const updated = await this.lprVisitSessionModel.findOne({ _id: session._id, tenantId }).lean();
    if (!updated) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }
    return this.serializeVisitSession(updated);
  }

  async recordLprVisitDecision(
    tenantId: string,
    sessionId: string,
    input: Record<string, unknown>,
    allowedCameraIds?: string[],
  ) {
    const decision = typeof input.decision === 'string' ? input.decision.trim() : '';
    if (!isLprVisitDecision(decision)) {
      throw new BadRequestException('valid visit decision is required');
    }

    const query: Record<string, unknown> = {
      tenantId,
      $or: [{ _id: sessionId }, { id: sessionId }],
      ...this.buildAllowedCameraFilter(allowedCameraIds),
    };
    const session = await this.lprVisitSessionModel.findOne(query).lean();
    if (!session) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }

    const actionEntry = {
      id: randomUUID(),
      action: 'visit_decision',
      decision,
      approvedByName:
        typeof input.approvedByName === 'string' ? input.approvedByName.trim() : undefined,
      approvedByRole:
        typeof input.approvedByRole === 'string' ? input.approvedByRole.trim() : undefined,
      approvalNote: typeof input.approvalNote === 'string' ? input.approvalNote.trim() : undefined,
      approvalExpiresAt:
        typeof input.approvalExpiresAt === 'string'
          ? Date.parse(input.approvalExpiresAt)
          : undefined,
      notes: typeof input.notes === 'string' ? input.notes.trim() : undefined,
      createdAt: Date.now(),
      createdBy:
        typeof input.actorDisplayName === 'string' ? input.actorDisplayName.trim() : undefined,
      createdBySubject: typeof input.actorId === 'string' ? input.actorId.trim() : undefined,
    };

    await this.lprVisitSessionModel.updateOne(
      { _id: session._id, tenantId },
      { $push: { operatorActions: actionEntry } },
    );

    const updated = await this.lprVisitSessionModel.findOne({ _id: session._id, tenantId }).lean();
    if (!updated) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }
    await this.analyticsService.notifyLprVisitDecision({
      tenantId,
      session: updated,
      decision,
      decisionLabel: formatLprVisitDecisionLabel(decision),
      actionId: actionEntry.id,
      createdAt: actionEntry.createdAt,
      approvedByName: actionEntry.approvedByName,
      approvedByRole: actionEntry.approvedByRole,
      approvalNote: actionEntry.approvalNote,
      notes: actionEntry.notes,
      actorId: actionEntry.createdBySubject,
      actorDisplayName: actionEntry.createdBy,
    });
    return this.serializeVisitSession(updated);
  }

  async flagLprVisitToAuthorities(
    tenantId: string,
    sessionId: string,
    input: Record<string, unknown>,
    allowedCameraIds?: string[],
  ) {
    const query: Record<string, unknown> = {
      tenantId,
      $or: [{ _id: sessionId }, { id: sessionId }],
      ...this.buildAllowedCameraFilter(allowedCameraIds),
    };
    const session = await this.lprVisitSessionModel.findOne(query).lean();
    if (!session) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }

    const actionEntry = {
      id: randomUUID(),
      action: 'authority_flag',
      reason: typeof input.reason === 'string' ? input.reason.trim() : undefined,
      notes: typeof input.notes === 'string' ? input.notes.trim() : undefined,
      createdAt: Date.now(),
      createdBy:
        typeof input.actorDisplayName === 'string' ? input.actorDisplayName.trim() : undefined,
      createdBySubject: typeof input.actorId === 'string' ? input.actorId.trim() : undefined,
    };

    await this.lprVisitSessionModel.updateOne(
      { _id: session._id, tenantId },
      { $push: { operatorActions: actionEntry } },
    );

    await this.analyticsService.notifyLprAuthorityFlag({
      tenantId,
      session: session as Partial<LprVisitSessionEntity>,
      reason: actionEntry.reason,
      notes: actionEntry.notes,
      actorId: actionEntry.createdBySubject,
      actorDisplayName: actionEntry.createdBy,
    });

    const updated = await this.lprVisitSessionModel.findOne({ _id: session._id, tenantId }).lean();
    if (!updated) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }
    return this.serializeVisitSession(updated);
  }

  async deletePerimeter(tenantId: string, id: string, allowedCameraIds?: string[]) {
    if (Array.isArray(allowedCameraIds)) {
      const allowedPerimeter = await this.perimeterModel
        .findOne({
          tenantId,
          id,
          ...this.buildAllowedCameraFilter(allowedCameraIds),
        })
        .select('id')
        .lean();
      if (!allowedPerimeter) {
        throw new NotFoundException(`Perimeter "${id}" not found`);
      }
    }
    const deleted = await this.analyticsService.deletePerimeter(id, tenantId);
    if (!deleted) {
      throw new NotFoundException(`Perimeter "${id}" not found`);
    }
  }

  /**
   * Reset analytics (counts/totals) for a specific camera.
   */
  async resetCamera(tenantId: string, cameraId: string, allowedCameraIds?: string[]) {
    if (Array.isArray(allowedCameraIds)) {
      const normalizedAllowedCameraIds = new Set(
        this.limitToAllowedCameraIds(allowedCameraIds, allowedCameraIds),
      );
      if (!normalizedAllowedCameraIds.has(cameraId.trim())) {
        throw new NotFoundException(`Camera "${cameraId}" not found`);
      }
    }
    await this.analyticsService.resetCamera(cameraId, tenantId);
  }

  private emptyLnprStats() {
    return {
      totalDetections: 0,
      uniquePlates: 0,
      watchlistHits: 0,
      whitelisted: 0,
      unknown: 0,
      inbound: 0,
      outbound: 0,
      unknownDirection: 0,
      cameraCount: 0,
    };
  }

  private buildLnprCameraFilter(
    cameraId?: string,
    allowedCameraIds?: string[],
    agentId?: string,
  ): Record<string, unknown> | null {
    if (cameraId) {
      const scopedCameraIds = this.limitToAllowedCameraIds([cameraId], allowedCameraIds);
      if (Array.isArray(allowedCameraIds) && scopedCameraIds.length === 0) {
        return null;
      }
      return {
        cameraId: { $in: scopedCameraIds },
        ...(agentId ? { agentId } : {}),
      };
    }

    return {
      ...this.buildAllowedCameraFilter(allowedCameraIds),
      ...(agentId ? { agentId } : {}),
    };
  }

  private compactCountRows(rows?: Array<{ id?: string; name?: string; count?: number }>) {
    return (rows ?? [])
      .filter((row) => row.id || row.name)
      .map((row) => ({
        id: row.id,
        name: row.name ?? row.id,
        count: Number(row.count ?? 0),
      }));
  }

  private serializeQueueBreachAlert(item: Record<string, unknown>) {
    const payload =
      item.payload && typeof item.payload === 'object'
        ? (item.payload as Record<string, unknown>)
        : {};
    const aiRule =
      payload.aiRule && typeof payload.aiRule === 'object'
        ? (payload.aiRule as Record<string, unknown>)
        : {};
    const metrics =
      aiRule.metrics && typeof aiRule.metrics === 'object'
        ? (aiRule.metrics as Record<string, unknown>)
        : {};

    return {
      id: String(item.id ?? item._id ?? ''),
      ts: Number(item.ts ?? 0),
      status: item.status,
      severity: item.severity,
      siteId: item.siteId,
      floorId: item.floorId,
      floorName: item.floorName,
      zoneId: item.zoneId,
      zoneName: item.zoneName,
      cameraId: item.cameraId,
      cameraName: item.cameraName,
      ruleIntent: aiRule.intent,
      ruleId: aiRule.ruleId,
      ruleName: aiRule.ruleName,
      geometryId: aiRule.geometryId,
      calibrationVersion: aiRule.calibrationVersion,
      criteriaHash: aiRule.criteriaHash,
      criteriaSummary: aiRule.criteriaSummary,
      queueDepth: metrics.queueDepth,
      occupancy: metrics.occupancy,
      subjectCount: metrics.subjectCount,
    };
  }

  private parseTimestamp(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private startOfLocalDay() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }

  private buildAllowedCameraFilter(allowedCameraIds?: string[]) {
    const expandedAllowedCameraIds = this.limitToAllowedCameraIds(
      allowedCameraIds,
      allowedCameraIds,
    );
    if (!Array.isArray(allowedCameraIds)) {
      return {};
    }
    return {
      cameraId:
        expandedAllowedCameraIds.length > 0 ? { $in: expandedAllowedCameraIds } : { $in: [] },
    };
  }

  private limitToAllowedCameraIds(
    cameraIds: string[] | undefined,
    allowedCameraIds?: string[],
  ): string[] {
    const expandedCameraIds = this.expandCameraIds(cameraIds);
    if (!Array.isArray(allowedCameraIds)) {
      return expandedCameraIds;
    }
    const allowedSet = new Set(this.expandCameraIds(allowedCameraIds));
    return expandedCameraIds.filter((cameraId) => allowedSet.has(cameraId));
  }

  private limitCameraIdentityKeysToAllowed(
    cameraIds: string[] | undefined,
    allowedCameraIds?: string[],
  ): string[] {
    const expandedCameraIds = this.expandCameraIdentityKeys(cameraIds);
    if (!Array.isArray(allowedCameraIds)) {
      return expandedCameraIds;
    }
    const requestedSet = new Set(expandedCameraIds);
    const queryKeys = new Set<string>();
    for (const allowedCameraId of allowedCameraIds) {
      const expandedAllowedCameraIds = this.expandCameraIdentityKeys([allowedCameraId]);
      if (!expandedAllowedCameraIds.some((cameraKey) => requestedSet.has(cameraKey))) {
        continue;
      }
      for (const cameraKey of expandedCameraIds) {
        queryKeys.add(cameraKey);
      }
      for (const cameraKey of expandedAllowedCameraIds) {
        queryKeys.add(cameraKey);
      }
    }
    return [...queryKeys];
  }

  private expandCameraIdentityKeys(cameraIds?: string[]): string[] {
    if (!Array.isArray(cameraIds)) {
      return [];
    }
    const expanded = new Set<string>();
    for (const value of cameraIds) {
      for (const key of expandCameraUnitHistoryKeys(value ?? '')) {
        expanded.add(key);
      }
    }
    return [...expanded];
  }

  private expandCameraIds(cameraIds?: string[]): string[] {
    if (!Array.isArray(cameraIds)) {
      return [];
    }
    const expanded = new Set<string>();
    for (const value of cameraIds) {
      const trimmed = value?.trim();
      if (!trimmed) {
        continue;
      }
      expanded.add(trimmed);
      const normalized = normalizeId(trimmed);
      if (normalized) {
        expanded.add(normalized);
      }
    }
    return [...expanded];
  }

  private cameraLensCategory(item: Partial<PerimeterEntity>) {
    if (item.type === 'footfall') {
      if (item.is_mall_entry) return 'Mall Entry';
      if (item.is_stall_entry) return 'Store Entry';
      if (item.is_passage) return 'Passage';
      if (item.is_floor_entry) return 'Floor Entry';
      return 'Line Crossing';
    }
    if (item.is_stall) return 'Store';
    if (item.category === 'entry') return 'Entry';
    return 'Common Area';
  }

  private buildCameraLensAlertDensity(buckets: CameraLensAlertBucket[]) {
    const byHour = new Map<number, { total: number; byType: Record<string, number> }>();
    for (let hour = 0; hour < 24; hour += 1) {
      byHour.set(hour, { total: 0, byType: {} });
    }
    for (const bucket of buckets) {
      const hour = Number(bucket._id?.hour);
      if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
        continue;
      }
      const type = String(bucket._id?.type ?? 'unknown') || 'unknown';
      const total = Number(bucket.total ?? 0) || 0;
      const row = byHour.get(hour) ?? { total: 0, byType: {} };
      row.total += total;
      row.byType[type] = (row.byType[type] ?? 0) + total;
      byHour.set(hour, row);
    }
    return Array.from(byHour.entries()).map(([hour, row]) => ({
      hour,
      label: `${hour}:00`,
      total: row.total,
      byType: row.byType,
    }));
  }

  private serializePurpose(item: Partial<LprPurposeEntity> & { _id?: unknown; id?: unknown }) {
    return {
      id: String(item.id ?? item._id ?? ''),
      label: String(item.label ?? ''),
      enabled: item.enabled !== false,
      sortOrder: Number(item.sortOrder ?? 0) || 0,
    };
  }

  private serializePolicy(
    item: Partial<LprVehiclePolicyEntity> & {
      _id?: unknown;
      id?: unknown;
      createdAt?: unknown;
      updatedAt?: unknown;
    },
  ) {
    return {
      id: String(item.id ?? item._id ?? ''),
      plateText: String(item.plateText ?? ''),
      normalizedPlateText: String(item.normalizedPlateText ?? ''),
      mode: this.deriveLegacyPolicyMode({
        alertOnDetection: item.alertOnDetection === true || item.mode === 'monitor',
        automateGateAccess: item.automateGateAccess === true || item.mode === 'auto_allow',
        restrictEntry: item.restrictEntry === true || item.mode === 'restrict',
      }),
      enabled: item.enabled !== false,
      alertOnDetection: item.alertOnDetection === true || item.mode === 'monitor',
      automateGateAccess: item.automateGateAccess === true || item.mode === 'auto_allow',
      restrictEntry: item.restrictEntry === true || item.mode === 'restrict',
      alertTypeKey:
        typeof item.alertTypeKey === 'string' && item.alertTypeKey.trim()
          ? item.alertTypeKey
          : undefined,
      severity:
        typeof item.severity === 'string' && item.severity.trim() ? item.severity : undefined,
      notes: typeof item.notes === 'string' && item.notes.trim() ? item.notes : undefined,
      expiresAt:
        typeof item.expiresAt === 'number' && Number.isFinite(item.expiresAt)
          ? new Date(item.expiresAt).toISOString()
          : undefined,
      createdBy:
        typeof item.createdBy === 'string' && item.createdBy.trim() ? item.createdBy : undefined,
      updatedBy:
        typeof item.updatedBy === 'string' && item.updatedBy.trim() ? item.updatedBy : undefined,
      createdAt:
        item.createdAt instanceof Date
          ? item.createdAt.toISOString()
          : typeof item.createdAt === 'number'
            ? new Date(item.createdAt).toISOString()
            : undefined,
      updatedAt:
        item.updatedAt instanceof Date
          ? item.updatedAt.toISOString()
          : typeof item.updatedAt === 'number'
            ? new Date(item.updatedAt).toISOString()
            : undefined,
    };
  }

  private serializeVisitSession(
    item: Partial<LprVisitSessionEntity> & {
      _id?: unknown;
      id?: unknown;
      createdAt?: unknown;
      updatedAt?: unknown;
    },
  ) {
    const snapshots = Array.isArray(item.snapshots)
      ? item.snapshots
          .map((snapshot) => {
            if (!snapshot || typeof snapshot !== 'object') {
              return null;
            }
            const value = snapshot as unknown as Record<string, unknown>;
            const imageUrl = typeof value.imageUrl === 'string' ? value.imageUrl.trim() : '';
            const ts = Number(value.ts);
            const tag = typeof value.tag === 'string' ? value.tag.trim() : '';
            if (!imageUrl || !Number.isFinite(ts) || !['entry', 'exit', 'pass'].includes(tag)) {
              return null;
            }
            return {
              tag,
              ts: new Date(ts).toISOString(),
              imageUrl,
            };
          })
          .filter(Boolean)
      : [];

    const entrySnapshot = snapshots.find((snapshot) => snapshot?.tag === 'entry') ?? undefined;
    const exitSnapshot = snapshots.find((snapshot) => snapshot?.tag === 'exit') ?? undefined;
    const firstDetectionAtValue = Number(item.firstDetectionAt ?? item.entryAt);
    const latestDetectionAtValue = Number(item.latestDetectionAt ?? item.exitAt ?? item.entryAt);
    const detectionCountValue = Number(item.detectionCount);
    const fallbackDetectionCount = snapshots.length > 0 ? snapshots.length : 1;
    const recording =
      item.recording && typeof item.recording === 'object'
        ? (item.recording as unknown as Record<string, unknown>)
        : undefined;
    const visitorLogEntries = Array.isArray(item.visitorLog)
      ? item.visitorLog.map((entry) => entry as unknown as Record<string, unknown>)
      : [];
    const operatorActionEntries = Array.isArray(item.operatorActions)
      ? item.operatorActions.map((entry) => entry as unknown as Record<string, unknown>)
      : [];
    const operatorActions = operatorActionEntries.map((entry) => ({
      id: String(entry?.id ?? ''),
      action: typeof entry?.action === 'string' ? entry.action : '',
      reason: typeof entry?.reason === 'string' ? entry.reason : undefined,
      notes: typeof entry?.notes === 'string' ? entry.notes : undefined,
      decision: typeof entry?.decision === 'string' ? entry.decision : undefined,
      approvedByName: typeof entry?.approvedByName === 'string' ? entry.approvedByName : undefined,
      approvedByRole: typeof entry?.approvedByRole === 'string' ? entry.approvedByRole : undefined,
      approvalNote: typeof entry?.approvalNote === 'string' ? entry.approvalNote : undefined,
      approvalExpiresAt:
        typeof entry?.approvalExpiresAt === 'number'
          ? new Date(entry.approvalExpiresAt).toISOString()
          : undefined,
      createdAt:
        typeof entry?.createdAt === 'number'
          ? new Date(entry.createdAt).toISOString()
          : new Date().toISOString(),
      createdBy: typeof entry?.createdBy === 'string' ? entry.createdBy : undefined,
      createdBySubject:
        typeof entry?.createdBySubject === 'string' ? entry.createdBySubject : undefined,
    }));
    const visitDecisions = operatorActions
      .filter(
        (entry) =>
          entry.action === 'visit_decision' &&
          typeof entry.decision === 'string' &&
          isLprVisitDecision(entry.decision),
      )
      .map((entry) => ({
        id: entry.id,
        decision: entry.decision,
        approvalNote: entry.approvalNote,
        approvedByName: entry.approvedByName,
        approvedByRole: entry.approvedByRole,
        approvalExpiresAt: entry.approvalExpiresAt,
        notes: entry.notes,
        createdAt: entry.createdAt,
        createdBy: entry.createdBy,
        createdBySubject: entry.createdBySubject,
      }));

    return {
      id: String(item.id ?? item._id ?? ''),
      siteId: typeof item.siteId === 'string' && item.siteId.trim() ? item.siteId : undefined,
      plateText: String(item.plateText ?? ''),
      normalizedPlateText: String(item.normalizedPlateText ?? ''),
      cameraId: String(item.cameraId ?? ''),
      cameraName:
        typeof item.cameraName === 'string' && item.cameraName.trim() ? item.cameraName : undefined,
      agentId: String(item.agentId ?? ''),
      zoneId: typeof item.zoneId === 'string' && item.zoneId.trim() ? item.zoneId : undefined,
      zoneName:
        typeof item.zoneName === 'string' && item.zoneName.trim() ? item.zoneName : undefined,
      entryAt: new Date(Number(item.entryAt ?? Date.now())).toISOString(),
      firstDetectionAt: Number.isFinite(firstDetectionAtValue)
        ? new Date(firstDetectionAtValue).toISOString()
        : undefined,
      latestDetectionAt: Number.isFinite(latestDetectionAtValue)
        ? new Date(latestDetectionAtValue).toISOString()
        : undefined,
      detectionCount:
        Number.isFinite(detectionCountValue) && detectionCountValue > 0
          ? Math.round(detectionCountValue)
          : fallbackDetectionCount,
      exitAt:
        typeof item.exitAt === 'number' && Number.isFinite(item.exitAt)
          ? new Date(item.exitAt).toISOString()
          : undefined,
      durationSeconds:
        typeof item.durationSeconds === 'number' && Number.isFinite(item.durationSeconds)
          ? item.durationSeconds
          : undefined,
      status: String(item.status ?? 'open'),
      policyStatus: String(item.policyStatus ?? 'unconfigured'),
      policyId:
        typeof item.policyId === 'string' && item.policyId.trim() ? item.policyId : undefined,
      alertOnDetection: item.alertOnDetection === true,
      automateGateAccess: item.automateGateAccess === true,
      restrictEntry: item.restrictEntry === true,
      alertTypeKey:
        typeof item.alertTypeKey === 'string' && item.alertTypeKey.trim()
          ? item.alertTypeKey
          : undefined,
      severity:
        typeof item.severity === 'string' && item.severity.trim() ? item.severity : undefined,
      policyNotes:
        typeof item.policyNotes === 'string' && item.policyNotes.trim()
          ? item.policyNotes
          : undefined,
      policyExpiresAt:
        typeof item.policyExpiresAt === 'number' && Number.isFinite(item.policyExpiresAt)
          ? new Date(item.policyExpiresAt).toISOString()
          : undefined,
      confidence: Number(item.confidence ?? 0) || 0,
      direction: String(item.direction ?? 'unknown'),
      vehicleClass:
        typeof item.vehicleClass === 'string' && item.vehicleClass.trim()
          ? item.vehicleClass
          : undefined,
      aiRuleId:
        typeof item.aiRuleId === 'string' && item.aiRuleId.trim() ? item.aiRuleId : undefined,
      aiRuleGeometryId:
        typeof item.aiRuleGeometryId === 'string' && item.aiRuleGeometryId.trim()
          ? item.aiRuleGeometryId
          : undefined,
      aiRuleLineId:
        typeof item.aiRuleLineId === 'string' && item.aiRuleLineId.trim()
          ? item.aiRuleLineId
          : undefined,
      criteriaHash:
        typeof item.criteriaHash === 'string' && item.criteriaHash.trim()
          ? item.criteriaHash
          : undefined,
      criteriaRevisionId:
        typeof item.criteriaRevisionId === 'string' && item.criteriaRevisionId.trim()
          ? item.criteriaRevisionId
          : undefined,
      sourceEventId:
        typeof item.sourceEventId === 'string' && item.sourceEventId.trim()
          ? item.sourceEventId
          : undefined,
      calibrationVersion:
        typeof item.calibrationVersion === 'number' && Number.isFinite(item.calibrationVersion)
          ? item.calibrationVersion
          : undefined,
      topologyCursor:
        typeof item.topologyCursor === 'string' && item.topologyCursor.trim()
          ? item.topologyCursor
          : undefined,
      watchlistStatus:
        typeof item.watchlistStatus === 'string' && item.watchlistStatus.trim()
          ? item.watchlistStatus
          : 'unknown',
      watchlistLabel:
        typeof item.watchlistLabel === 'string' && item.watchlistLabel.trim()
          ? item.watchlistLabel
          : undefined,
      lastSeenCameraId:
        typeof item.lastSeenCameraId === 'string' && item.lastSeenCameraId.trim()
          ? item.lastSeenCameraId
          : undefined,
      pairingReason:
        typeof item.pairingReason === 'string' && item.pairingReason.trim()
          ? item.pairingReason
          : undefined,
      entrySnapshot,
      exitSnapshot,
      snapshots,
      recording: recording
        ? {
            source: typeof recording.source === 'string' ? recording.source : 'ai-service',
            url: String(recording.url ?? ''),
            playable: recording.playable !== false,
            downloadable: recording.downloadable !== false,
            mimeType: typeof recording.mimeType === 'string' ? recording.mimeType : undefined,
            durationSeconds:
              typeof recording.durationSeconds === 'number' ? recording.durationSeconds : undefined,
          }
        : undefined,
      visitorLog: visitorLogEntries.map((entry) => ({
        id: String(entry.id ?? ''),
        plateText: String(item.plateText ?? ''),
        cameraId: String(item.cameraId ?? ''),
        visitId: String(item.id ?? item._id ?? ''),
        purpose: typeof entry.purpose === 'string' ? entry.purpose : undefined,
        destination: typeof entry.destination === 'string' ? entry.destination : undefined,
        passengerCount: typeof entry.passengerCount === 'number' ? entry.passengerCount : undefined,
        expectedDuration:
          typeof entry.expectedDuration === 'string' ? entry.expectedDuration : undefined,
        contactName: typeof entry.contactName === 'string' ? entry.contactName : undefined,
        contactPhone: typeof entry.contactPhone === 'string' ? entry.contactPhone : undefined,
        badgeRef: typeof entry.badgeRef === 'string' ? entry.badgeRef : undefined,
        notes: typeof entry.notes === 'string' ? entry.notes : undefined,
        createdAt:
          typeof entry.createdAt === 'number'
            ? new Date(entry.createdAt).toISOString()
            : new Date().toISOString(),
        createdBy: typeof entry.createdBy === 'string' ? entry.createdBy : undefined,
        createdBySubject:
          typeof entry.createdBySubject === 'string' ? entry.createdBySubject : undefined,
      })),
      operatorActions,
      visitDecisions,
      latestVisitDecision: visitDecisions[0],
      createdAt:
        item.createdAt instanceof Date
          ? item.createdAt.toISOString()
          : typeof item.createdAt === 'number'
            ? new Date(item.createdAt).toISOString()
            : undefined,
      updatedAt:
        item.updatedAt instanceof Date
          ? item.updatedAt.toISOString()
          : typeof item.updatedAt === 'number'
            ? new Date(item.updatedAt).toISOString()
            : undefined,
    };
  }

  private resolvePolicyToggleState(
    input: Record<string, unknown>,
    existing?: Partial<LprVehiclePolicyEntity> | null,
  ) {
    const seededFromExisting = {
      alertOnDetection: existing?.alertOnDetection === true || existing?.mode === 'monitor',
      automateGateAccess: existing?.automateGateAccess === true || existing?.mode === 'auto_allow',
      restrictEntry: existing?.restrictEntry === true || existing?.mode === 'restrict',
    };
    const mode = typeof input.mode === 'string' ? input.mode.trim().toLowerCase() : '';
    if (mode && !POLICY_MODES.includes(mode as (typeof POLICY_MODES)[number])) {
      throw new BadRequestException('valid mode is required');
    }

    let nextState = { ...seededFromExisting };
    if (mode) {
      nextState = this.policyStateFromLegacyMode(mode as (typeof POLICY_MODES)[number]);
    }
    if (typeof input.alertOnDetection === 'boolean') {
      nextState.alertOnDetection = input.alertOnDetection;
    }
    if (typeof input.automateGateAccess === 'boolean') {
      nextState.automateGateAccess = input.automateGateAccess;
    }
    if (typeof input.restrictEntry === 'boolean') {
      nextState.restrictEntry = input.restrictEntry;
    }
    if (nextState.automateGateAccess && nextState.restrictEntry) {
      throw new BadRequestException('automateGateAccess and restrictEntry cannot both be true');
    }
    return nextState;
  }

  private policyStateFromLegacyMode(mode: (typeof POLICY_MODES)[number]) {
    if (mode === 'monitor') {
      return { alertOnDetection: true, automateGateAccess: false, restrictEntry: false };
    }
    if (mode === 'restrict') {
      return { alertOnDetection: true, automateGateAccess: false, restrictEntry: true };
    }
    if (mode === 'auto_allow') {
      return { alertOnDetection: false, automateGateAccess: true, restrictEntry: false };
    }
    return { alertOnDetection: false, automateGateAccess: false, restrictEntry: false };
  }

  private deriveLegacyPolicyMode(state: {
    alertOnDetection: boolean;
    automateGateAccess: boolean;
    restrictEntry: boolean;
  }) {
    if (state.restrictEntry) {
      return 'restrict';
    }
    if (state.automateGateAccess) {
      return 'auto_allow';
    }
    if (state.alertOnDetection) {
      return 'monitor';
    }
    return 'log_only';
  }

  /**
   * `analytics.tenant.purge` machinery. Owned collections per `TENANT_PURGE_OWNED_COLLECTIONS`:
   * `perimeters` and `perimeterEvents`. Both deletes are scoped on the indexed `tenantId` alone.
   *
   * `analyticsRollups` WAS DECLARED HERE UNTIL 2026-08-19 AND NEVER EXISTED. It had no model and no
   * collection anywhere in this service, so this handler reported a hard-coded `0` for it — not to
   * describe a purge, but because omitting a declared name is exactly the shape `readPurgeResult`
   * refuses. A declared name nothing owns is worse than a missing one: it makes the reply-shape
   * check pass on a fiction. It is gone from the data-authority inventory, from
   * `TENANT_PURGE_OWNED_COLLECTIONS` and from this reply together, because
   * `tools/contracts/tenancy-contract-set.test.mjs` requires the purge list to be exactly the
   * owner's declared set — the three move as one or that gate goes red, correctly.
   * See `docs/adr/ADR-009-drawing-measurement-v2-contract-lock.md` decision 7.
   *
   * KNOWN RESIDUE, RECORDED HERE BECAUSE THIS IS WHERE SOMEBODY WILL LOOK FOR IT. `veyviz_analytics`
   * also holds this service's OWN `tenantId`-indexed copies of `lnpr_events`, `lpr_visit_sessions`,
   * `lpr_vehicle_policies` and `lpr_purpose_catalog` (`src/models/lnpr-event.model.ts` and
   * siblings). They are in NO owner's declared set -- `database-authority.ts` gives analytics only
   * `perimeters`/`perimeterEvents`, and the same four logical names are declared
   * owned by `lpr.tenant.purge` against the LPR service's own database. So a completed purge answers
   * `ok` for every owner while a deleted customer's NUMBER-PLATE TEXT -- personal data under this
   * repo's standing constraint -- stays in `veyviz_analytics`, and the console has told the operator
   * plates were erased everywhere.
   *
   * NOT CLOSED HERE ON PURPOSE, because it is a data-authority decision rather than a purge bug and
   * both ways of closing it need that decision first. Declaring these four here would make two
   * services authorities for the same logical collections, which is the invariant
   * `validate-mongodb-authority` exists to hold; deleting the models is a behaviour change in a
   * service the gateway still routes LPR reads through conditionally
   * (`api-gateway/src/api/lpr/lpr-authority-routing.service.ts`). That router sends every `/api/lpr`
   * operation to the native owner today, so this copy is a stale duplicate -- settle that it is
   * meant to stay stale, then either retire the models or declare them under their own key names.
   */
  async purgeTenant(tenantId: string) {
    const [perimeters, perimeterEvents] = await Promise.all([
      this.perimeterModel.deleteMany({ tenantId }).exec(),
      this.eventModel.deleteMany({ tenantId }).exec(),
    ]);
    return {
      perimeters: perimeters?.deletedCount ?? 0,
      perimeterEvents: perimeterEvents?.deletedCount ?? 0,
    };
  }
}
