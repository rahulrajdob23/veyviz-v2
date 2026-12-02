import { RECORDED_CROSSING_ACTIVITY_READER, RecordedCrossingActivityReader } from '../operator-facts/recorded-crossing-activity';
import { BadRequestException, Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { FilterQuery, Model, PipelineStage } from 'mongoose';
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
import { LEGACY_ANALYTICS_REPLAY_COLLECTION } from './legacy-analytics-replay';
import { QueueIncidentProjectionService } from '../queue-provenance/queue-projection.service';
import { MeasurementConfigProjectionService } from './measurement-config-projection.service';
import {MeasurementV2Service,type MeasurementAnalyticsReading,type MeasurementAnalyticsHistoryReading} from './measurement-v2.service';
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
const SAVED_REPORTING_WINDOW_REQUIRED = 'saved_site_reporting_window_required' as const;

function unavailableLegacyCrossingTotals() {
  return {
    status: 'unavailable' as const,
    reason: SAVED_REPORTING_WINDOW_REQUIRED,
    source: 'operator_facts_required' as const,
  };
}

function legacySampledHistory() {
  return {
    status: 'legacy_sampled' as const,
    reason: 'exact_saved_reporting_window_not_applied' as const,
  };
}

function isStale(lastUpdated?: number): boolean {
  if (!lastUpdated) return false;
  return Date.now() - lastUpdated > STALE_THRESHOLD_MS;
}

function finiteNonNegative(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

function currentObservation(value: unknown, lastUpdated: unknown): number | null {
  const observedAt = finiteNonNegative(lastUpdated);
  if (observedAt === null || observedAt === 0 || isStale(observedAt)) return null;
  return finiteNonNegative(value);
}

async function measurementHistorySeries(rows:AsyncIterable<MeasurementAnalyticsHistoryReading>|undefined,range:string,from:number,patternFrom:number) {
  const grouped=new Map<string,{label:string;row:MeasurementAnalyticsHistoryReading;sum:number;count:number;peak:number;at:number}>();
  const hourly=new Map<string,{time:string;row:MeasurementAnalyticsHistoryReading;sum:number;count:number}>();
  for await(const row of rows??[]){
    if(row.value===null||typeof row.occurredAt!=='number')continue;
    const date=new Date(row.occurredAt),hour=date.getUTCHours();
    const provenance=`${row.id}:${row.geometryId}:${row.measurementKind}:${row.objectClass}:${row.bindingRevisionId}:${row.bindingHash}`;
    if(row.occurredAt>=from){
      const bucket=range==='day'?`${hour}:00`:date.toISOString().slice(0,10);
      const label=range==='month'?`Day ${date.getUTCDate()}`:bucket;
      const key=`${provenance}:${bucket}`;
      const entry=grouped.get(key)??{label,row,sum:0,count:0,peak:0,at:row.occurredAt};
      entry.sum+=row.value;entry.count++;entry.peak=Math.max(entry.peak,row.value);grouped.set(key,entry);
    }
    if(row.occurredAt>=patternFrom){
      const key=`${provenance}:${hour}`;
      const entry=hourly.get(key)??{time:`${hour}:00`,row,sum:0,count:0};
      entry.sum+=row.value;entry.count++;hourly.set(key,entry);
    }
  }
  const provenance=(row:MeasurementAnalyticsHistoryReading)=>({registryId:row.registryId,geometryId:row.geometryId,measurementBindingId:row.measurementBindingId,measurementKind:row.measurementKind,objectClass:row.objectClass,bindingRevisionId:row.bindingRevisionId,bindingHash:row.bindingHash});
  return {
    trendData:[...grouped.values()].sort((a,b)=>a.at-b.at).map(({label,row,sum,count,peak})=>({label,entries:null,exits:null,directReading:Math.round(sum/count),peakDirectReading:peak,...provenance(row)})),
    patternData:[...hourly.values()].map(({time,row,sum,count})=>({time,averageDirectReading:Math.round(sum/count),...provenance(row)})),
  };
}

function unavailableLegacyCounter(): number | null {
  return null;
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
  entries: number | null;
  exits: number | null;
  avg_occupancy: number | null;
  peak_occupancy: number | null;
};
type TotalInBucket = { _id: AggregationBucketId; totalIn: number };
type PerimeterAverageOccupancyBucket = { _id: string; avgOcc: number | null; samples?: number };

function estimatedDwellMinutes(averageOccupancy: number | null | undefined, entries: number | null, hours: number) {
  return typeof averageOccupancy === 'number' && Number.isFinite(averageOccupancy) && entries !== null && entries > 0
    ? Math.round((averageOccupancy / entries) * hours * 60)
    : null;
}
type FootfallTotalBucket = {
  _id: string;
  entries: number;
  exits: number;
  entrySamples: number;
  exitSamples: number;
  samples: number;
};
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
  unclassified?: Array<{ detectionTotal?: number; incidentTotal?: number }>;
  totals?: Array<{
    total?: number;
    detectionTotal?: number;
    newTotal?: number;
    ongoingTotal?: number;
    openTotal?: number;
    unknownFirstSeenTotal?: number;
  }>;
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
    @Optional() private readonly measurementConfiguration?: MeasurementConfigProjectionService,
    @Optional() private readonly measurementV2?: MeasurementV2Service,
    @Optional() @Inject(RECORDED_CROSSING_ACTIVITY_READER) private readonly recordedCrossings?: RecordedCrossingActivityReader,
    @Optional() private readonly queueProjection?: QueueIncidentProjectionService,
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

    const storedItems = await this.perimeterModel.find(filter).lean();
    const items = storedItems.map((item) =>
      item.type === 'footfall'
        ? {
            ...item,
            // These mutable fields span the lifetime of the legacy row. Without the saved site
            // reporting window they must not be presented as today's entries, exits or occupancy.
            totalIn: null,
            totalOut: null,
            latestCount: null,
            crossingTotals: unavailableLegacyCrossingTotals(),
          }
        : item,
    );
    return { items, crossingTotals: unavailableLegacyCrossingTotals() };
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

    // Active zones
    const activeZones = await this.perimeterModel.distinct('zoneName', baseFilter);
    const totalZones = activeZones.filter(Boolean).length;

    return {
      totalVisitors: null,
      currentOccupancy: null,
      avgDwellMinutes: null,
      activeZones: totalZones,
      crossingTotals: unavailableLegacyCrossingTotals(),
    };
  }

  /**
   * Current direct-area reading coverage.
   *
   * Perimeter polygons can overlap, so their readings are never added here. This endpoint
   * reports how many configured areas have a current observation and leaves site population
   * estimates to the operator-facts contract, where boundary topology is explicit.
   */
  async getGlobalKpis(tenantId: string, agentId?: string, allowedCameraIds?: string[], siteId?: string) {
    allowedCameraIds = await this.siteCameraIds(tenantId, siteId, allowedCameraIds);
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    const allPerimeters = await this.perimeterModel
      .find({ ...baseFilter, type: 'perimeter' })
      .select('latestCount is_stall lastUpdated')
      .lean();

    const coverageFor = (rows: typeof allPerimeters) => {
      const available = rows.filter(
        (row) => currentObservation(row.latestCount, row.lastUpdated) !== null,
      ).length;
      return {
        configured: rows.length,
        available,
        unavailable: rows.length - available,
      };
    };

    const stores = allPerimeters.filter((row) => row.is_stall === true);
    const commonAreas = allPerimeters.filter((row) => row.is_stall !== true);

    return {
      directAreaReadings: {
        ...coverageFor(allPerimeters),
        stores: coverageFor(stores),
        commonAreas: coverageFor(commonAreas),
      },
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
        // A rolling week can include parts of two dates with the same weekday.
        groupExpr = { $dateToString: { format: '%Y-%m-%d', date: '$tsDate' } };
        labelFn = (id) => String(id);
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

    const v2Cameras=await this.measurementCameras(tenantId,allowedCameraIds,type==='camera'?unitId:undefined);
    const v2Current=this.measurementV2?await this.measurementV2.readCurrentAnalytics(tenantId,v2Cameras.map(c=>c.id)):[];
    const yesterdayForV2=now.getTime()-24*60*60*1000;
    const v2History=this.measurementV2?.readAnalyticsHistory(tenantId,v2Cameras.map(c=>c.id),Math.min(startDate.getTime(),yesterdayForV2),now.getTime(),type==='camera'?undefined:unitId);
    const v2Series=await measurementHistorySeries(v2History,range.toLowerCase(),startDate.getTime(),yesterdayForV2);
    if(type!=='camera'&&(unitId.startsWith('measurement-v2:')||v2Series.trendData.length>0||v2Series.patternData.length>0||v2Current.some(r=>r.id===unitId||r.measurementBindingId===unitId)))return v2Series;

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
        filter.cameraId = {
          $in: this.limitToAllowedCameraIds(resolvedKeys, allowedCameraIds),
        };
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
          entries: {
            $sum: { $cond: [{ $eq: ['$type', 'footfall'] }, { $ifNull: ['$countIn', 0] }, 0] },
          },
          exits: {
            $sum: { $cond: [{ $eq: ['$type', 'footfall'] }, { $ifNull: ['$countOut', 0] }, 0] },
          },
          entrySamples: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$type', 'footfall'] },
                    { $ne: [{ $ifNull: ['$countIn', null] }, null] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          exitSamples: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$type', 'footfall'] },
                    { $ne: [{ $ifNull: ['$countOut', null] }, null] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          // A perimeter event is a point-in-time direct area observation. Mongo ignores
          // nulls in $avg/$max, which keeps boundary crossing deltas out of these series.
          directReading: { $avg: { $cond: [{ $eq: ['$type', 'perimeter'] }, '$count', null] } },
          peakDirectReading: {
            $max: { $cond: [{ $eq: ['$type', 'perimeter'] }, '$count', null] },
          },
          directSamples: {
            $sum: { $cond: [{ $eq: ['$type', 'perimeter'] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const trendData = raw.map((r) => ({
      label: labelFn(r._id as number),
      entries:
        finiteNonNegative(r.entrySamples) !== null && Number(r.entrySamples) > 0
          ? Math.round(Number(r.entries))
          : null,
      exits:
        finiteNonNegative(r.exitSamples) !== null && Number(r.exitSamples) > 0
          ? Math.round(Number(r.exits))
          : null,
      directReading:
        finiteNonNegative(r.directSamples) !== null && Number(r.directSamples) > 0
          ? finiteNonNegative(Math.round(Number(r.directReading)))
          : null,
      peakDirectReading:
        finiteNonNegative(r.directSamples) !== null && Number(r.directSamples) > 0
          ? finiteNonNegative(Math.round(Number(r.peakDirectReading)))
          : null,
    }));

    // Hourly pattern: fixed 24h window regardless of range for pattern analysis
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    const patternRaw = await this.eventModel.aggregate([
      { $match: { ...filter, ts: { $gte: yesterday.getTime() } } },
      {
        $group: {
          _id: { $hour: '$tsDate' },
          averageDirectReading: {
            $avg: { $cond: [{ $eq: ['$type', 'perimeter'] }, '$count', null] },
          },
          directSamples: {
            $sum: { $cond: [{ $eq: ['$type', 'perimeter'] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const patternData = patternRaw.map((r) => ({
      time: `${r._id}:00`,
      averageDirectReading:
        finiteNonNegative(r.directSamples) !== null && Number(r.directSamples) > 0
          ? finiteNonNegative(Math.round(Number(r.averageDirectReading)))
          : null,
    }));

    return { trendData:[...trendData,...v2Series.trendData], patternData:[...patternData,...v2Series.patternData] };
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

    const storedPerimeters = await this.perimeterModel
      .find({
        tenantId,
        cameraId: { $in: cameraKeys },
      })
      .lean();
    const v2Cameras=await this.measurementCameras(tenantId,allowedCameraIds,cameraId);
    const v2Readings=this.measurementV2?await this.measurementV2.readCurrentAnalytics(tenantId,v2Cameras.map(c=>c.id)):[];
    const perimeters=storedPerimeters.filter(item=>!this.measurementOwnsLegacy(item,v2Readings));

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
        const totalIn = unavailableLegacyCounter();
        const totalOut = unavailableLegacyCounter();
        const net = totalIn === null || totalOut === null ? null : totalIn - totalOut;
        return {
          id: String(item.id ?? ''),
          name: String(item.label ?? item.slug ?? item.id ?? ''),
          category: this.cameraLensCategory(item),
          totalIn,
          totalOut,
          net,
          direction:
            net === null ? 'unavailable' : net > 0 ? 'inbound' : net < 0 ? 'outbound' : 'balanced',
        };
      });

    const legacyLivePerimeters = perimeters
      .filter((item) => item.type === 'perimeter')
      .map((item) => {
        const metrics = item as typeof item & Record<string, unknown>;
        return {
        id: String(item.id ?? ''),
        name: String(item.label ?? item.slug ?? item.id ?? ''),
        category: this.cameraLensCategory(item),
        zoneName: String(item.zoneName ?? item.zoneId ?? ''),
        directReading: currentObservation(item.latestCount, item.lastUpdated),
        unit: item.objectClass === 'person' ? 'people' as const : item.objectClass === 'vehicle' ? 'vehicles' as const : null,
        aiRuleIntent: item.aiRuleIntent,
        // Last measured fields retain their common source time; status governs current availability.
        occupancy: finiteNonNegative(metrics.occupancy),
        queueDepth: finiteNonNegative(metrics.queueDepth),
        subjectCount: finiteNonNegative(metrics.subjectCount),
        dwellSeconds: finiteNonNegative(metrics.dwellSeconds),
        status:
          currentObservation(item.latestCount, item.lastUpdated) === null
            ? ('unavailable' as const)
            : ('available' as const),
        isStale: !item.lastUpdated || isStale(item.lastUpdated),
        ...(item.lastUpdated ? { lastUpdated: item.lastUpdated } : {}),
        };
      });
    const v2LivePerimeters=v2Readings.map(row=>{
      const camera=v2Cameras.find(c=>c.id===row.registryId);
      return {id:row.id,name:this.measurementName(row,storedPerimeters),category:'Common Area',zoneName:camera?.zoneLabel??camera?.zoneId??'',
        directReading:row.value,unit:row.objectClass==='person'?'people' as const:row.objectClass==='vehicle'?'vehicles' as const:null,
        aiRuleIntent:row.intent,occupancy:finiteNonNegative(row.observation?.occupancy),queueDepth:finiteNonNegative(row.observation?.queueDepth),
        subjectCount:finiteNonNegative(row.observation?.subjectCount),dwellSeconds:null,
        status:row.value===null?'unavailable' as const:'available' as const,isStale:!row.occurredAt||Date.now()-row.occurredAt>(row.freshnessThresholdSeconds??0)*1000,
        ...(row.occurredAt?{lastUpdated:row.occurredAt}:{}),registryId:row.registryId,geometryId:row.geometryId,
        measurementBindingId:row.measurementBindingId,bindingRevisionId:row.bindingRevisionId,bindingHash:row.bindingHash,projectionSeq:row.projectionSeq};
    });
    const livePerimeters=[...legacyLivePerimeters,...v2LivePerimeters];
    configItems.push(...v2LivePerimeters.map(row=>({id:row.id,label:row.name,type:'Perimeter',category:row.category,zoneName:row.zoneName})));

    return {
      cameraId,
      crossingTotals: unavailableLegacyCrossingTotals(),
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
      crossingTotals: unavailableLegacyCrossingTotals(),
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
    siteId?: string,
  ) {
    allowedCameraIds = await this.siteCameraIds(tenantId, siteId, allowedCameraIds);
    const recordedRead = siteId && !agentId && !perimeterId && this.recordedCrossings
      ? this.recordedCrossings.read({ tenantId, siteId, allowedCameraIds }, range).catch(() => ({
          responseVersion: 'analytics.recorded-crossings.v1' as const, status: 'unavailable' as const, tenantId, siteId, reason: 'recorded_activity_unavailable',
        })) : null;
    const now = new Date();
    let startDate: Date;
    let groupExpr: Record<string, unknown>;

    switch (range) {
      case 'week':
        // Preserve calendar dates at both ends of the rolling seven-day window.
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 7);
        groupExpr = { $dateToString: { format: '%Y-%m-%d', date: '$tsDate' } };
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
        avg_occupancy: occ?.avg_occupancy ?? null,
        peak_occupancy: occ?.peak_occupancy ?? null,
      };
    });
    // Include any occupancy-only buckets not in flow data
    const flowIds = new Set(flowData.map((f) => String(f._id)));
    for (const occ of occData) {
      if (!flowIds.has(String(occ._id))) {
        data.push({
          _id: occ._id,
          entries: null,
          exits: null,
          avg_occupancy: occ.avg_occupancy ?? null,
          peak_occupancy: occ.peak_occupancy ?? null,
        });
      }
    }
    data.sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));

    return { range, data, quality: legacySampledHistory(), ...(recordedRead ? { recordedActivity: await recordedRead } : {}) };
  }

  /**
   * Traffic grouped by floor (agent_id).
   */
  async getFloorTraffic(tenantId: string, allowedCameraIds?: string[]) {
    const to = Date.now();
    const from = to - 24 * 60 * 60 * 1000;
    const lines = await this.perimeterModel
      .find({
        tenantId,
        type: 'footfall',
        is_floor_entry: true,
        ...this.buildAllowedCameraFilter(allowedCameraIds),
      })
      .select('id agentId')
      .lean();
    const totals = await this.sampledFootfallTotals(
      tenantId,
      lines.map((line) => line.id),
      from,
      to,
    );
    const agents = await this.agentModel.find({ tenantId }).select('id name').lean();
    const names = new Map(agents.map((agent) => [agent.id, agent.name ?? agent.id]));
    const byFloor = new Map<
      string,
      { entries: number; exits: number; entrySamples: number; exitSamples: number }
    >();
    for (const line of lines) {
      const measured = totals.get(line.id);
      if (!measured) continue;
      const current = byFloor.get(line.agentId) ?? {
        entries: 0,
        exits: 0,
        entrySamples: 0,
        exitSamples: 0,
      };
      if (measured.entrySamples > 0) {
        current.entries += measured.entries;
        current.entrySamples += measured.entrySamples;
      }
      if (measured.exitSamples > 0) {
        current.exits += measured.exits;
        current.exitSamples += measured.exitSamples;
      }
      byFloor.set(line.agentId, current);
    }

    return {
      metric: 'sampled_floor_entry_crossings' as const,
      sampledWindow: { from, to, basis: 'rolling_24h_event_time' as const },
      data: [...byFloor].map(([agentId, totals]) => ({
        agentId,
        name: names.get(agentId) ?? agentId,
        entries: totals.entrySamples > 0 ? totals.entries : null,
        exits: totals.exitSamples > 0 ? totals.exits : null,
        unit: 'crossings' as const,
      })),
      crossingTotals: unavailableLegacyCrossingTotals(),
    };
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
    const hasIncidentId = {
      $and: [{ $eq: [{ $type: '$incidentId' }, 'string'] }, { $ne: ['$incidentId', ''] }],
    };
    const incidentIdentity = {
      $cond: [
        hasIncidentId,
        { $concat: ['incident:', '$incidentId'] },
        { $concat: ['alert:', { $toString: { $ifNull: ['$id', '$_id'] } }] },
      ],
    };
    const incidentDimension = (scope: 'floor' | 'zone'): PipelineStage[] => [
      { $match: alertMatchBase },
      { $sort: { ts: -1, _id: -1 } },
      {
        $group: {
          _id: incidentIdentity,
          name: { $first: { $ifNull: [`$${scope}Name`, `$${scope}Id`] } },
          category: { $first: normalizedCategoryProjection },
        },
      },
      {
        $group: {
          _id: { name: '$name', category: '$category' },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
    ];

    const [alertsByFloor, alertsByZone] = await Promise.all([
      this.alertModel.aggregate(incidentDimension('floor')),
      this.alertModel.aggregate(incidentDimension('zone')),
    ]);

    return {
      floors,
      stores,
      storesPerFloor,
      alertCountMetric: 'grouped_incidents' as const,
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
    const match: FilterQuery<AlertEntity> = {
      tenantId,
      $or: [
        { type: 'ai_rule_queue_threshold' },
        {
          'payload.aiRule.thresholdType': 'ai_rule_queue_threshold',
        },
      ],
      ts: { $gte: from, $lte: to },
    };
    if (this.queueProjection) match.ts = { $gte: from, $lt: to };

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

    const hasIncidentId = {
      $and: [{ $eq: [{ $type: '$incidentId' }, 'string'] }, { $ne: ['$incidentId', ''] }],
    };
    const incidentGroupId = {
      $cond: [
        hasIncidentId,
        { $concat: ['incident:', '$incidentId'] },
        { $concat: ['alert:', { $toString: { $ifNull: ['$id', '$_id'] } }] },
      ],
    };
    const countDistinctIncidentsBy = (
      id: string,
      name: string,
    ): PipelineStage.FacetPipelineStage[] => [
      {
        $group: {
          _id: { incidentId: incidentGroupId, id, name },
        },
      },
      {
        $group: {
          _id: { id: '$_id.id', name: '$_id.name' },
          count: { $sum: 1 },
        },
      },
      { $project: { _id: 0, id: '$_id.id', name: '$_id.name', count: 1 } },
      { $sort: { count: -1, name: 1 } },
    ];

    const pipeline: PipelineStage[] = [
      { $match: match },
      { $sort: { ts: -1, _id: -1 } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: incidentGroupId,
                detectionCountInRange: { $sum: 1 },
                status: { $first: '$status' },
                incidentFirstSeenAt: { $first: '$incidentFirstSeenAt' },
              },
            },
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                detectionTotal: { $sum: '$detectionCountInRange' },
                newTotal: {
                  $sum: { $cond: [this.queueProjection ? { $and: [
                    { $gte: ['$incidentFirstSeenAt', from] }, { $lt: ['$incidentFirstSeenAt', to] },
                  ] } : { $eq: ['$status', 'new'] }, 1, 0] },
                },
                ongoingTotal: {
                  $sum: { $cond: [this.queueProjection ? { $and: [
                    { $isNumber: '$incidentFirstSeenAt' }, { $lt: ['$incidentFirstSeenAt', from] },
                  ] } : { $in: ['$status', ['open', 'active']] }, 1, 0] },
                },
                unknownFirstSeenTotal: { $sum: { $cond: [{ $isNumber: '$incidentFirstSeenAt' }, 0, 1] } },
                openTotal: {
                  $sum: {
                    $cond: [{ $in: ['$status', ['open', 'active', 'new']] }, 1, 0],
                  },
                },
              },
            },
          ],
          byFloor: countDistinctIncidentsBy('$floorId', '$floorName'),
          byZone: countDistinctIncidentsBy('$zoneId', '$zoneName'),
          byCamera: countDistinctIncidentsBy('$cameraId', '$cameraName'),
          byRule: [
            {
              $group: {
                _id: {
                  incidentId: incidentGroupId,
                  ruleId: '$payload.aiRule.ruleId',
                  ruleName: '$payload.aiRule.ruleName',
                  ruleIntent: '$payload.aiRule.intent',
                  geometryId: '$payload.aiRule.geometryId',
                  calibrationVersion: '$payload.aiRule.calibrationVersion',
                },
              },
            },
            {
              $group: {
                _id: {
                  ruleId: '$_id.ruleId',
                  ruleName: '$_id.ruleName',
                  ruleIntent: '$_id.ruleIntent',
                  geometryId: '$_id.geometryId',
                  calibrationVersion: '$_id.calibrationVersion',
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
            {
              $group: {
                _id: incidentGroupId,
                incidentId: {
                  $first: { $cond: [hasIncidentId, '$incidentId', null] },
                },
                latest: { $first: '$$ROOT' },
                detectionCountInRange: { $sum: 1 },
              },
            },
            {
              $project: {
                _id: 0,
                id: {
                  $ifNull: [
                    '$incidentId',
                    { $ifNull: ['$latest.id', { $toString: '$latest._id' }] },
                  ],
                },
                incidentId: 1,
                detectionCountInRange: 1,
                ts: '$latest.ts',
                status: '$latest.status',
                severity: '$latest.severity',
                siteId: '$latest.siteId',
                floorId: '$latest.floorId',
                floorName: '$latest.floorName',
                zoneId: '$latest.zoneId',
                zoneName: '$latest.zoneName',
                cameraId: '$latest.cameraId',
                cameraName: '$latest.cameraName',
                payload: '$latest.payload',
              },
            },
            { $sort: { ts: -1, id: 1 } },
            { $limit: 50 },
          ],
        },
      },
    ];

    let facet: QueueBreachesFacet = {};
    let ownerRevision: number | undefined;
    if (this.queueProjection) {
      const verifiedQueue = { $or: [
        { 'queueProvenance.classification': 'verified_queue' },
        { queueProvenance: { $exists: false }, $or: match.$or },
      ] };
      const scope = { ...match };
      delete scope.$or;
      const unknownRuleScope: Record<string, unknown>[] = [];
      for (const key of ['payload.aiRule.intent', 'payload.aiRule.ruleId', 'payload.aiRule.geometryId', 'payload.aiRule.calibrationVersion']) {
        if (!(key in scope)) continue;
        // Missing predicate identity cannot prove an unknown observation belongs to another rule.
        unknownRuleScope.push({ $or: [{ [key]: scope[key] }, { [key]: null }] });
        delete scope[key];
      }
      const originalFacets = (pipeline[2] as PipelineStage.Facet).$facet;
      const verifiedFacets = Object.fromEntries(Object.entries(originalFacets).map(([name, stages]) =>
        [name, [{ $match: { ...match, ...verifiedQueue } }, ...stages]]));
      const result = await this.queueProjection.read<QueueBreachesFacet>(tenantId,
        state => [
          { $match: { ...scope, deleted: { $ne: true }, generation: state.generation } },
          pipeline[1],
          { $facet: { ...verifiedFacets, unclassified: [
            { $match: { $nor: [verifiedQueue], ...(unknownRuleScope.length ? { $and: unknownRuleScope } : {}) } },
            { $group: { _id: incidentGroupId, detectionTotal: { $sum: 1 } } },
            { $group: { _id: null, incidentTotal: { $sum: 1 }, detectionTotal: { $sum: '$detectionTotal' } } },
          ] } },
        ]);
      facet = result.rows[0] ?? {};
      ownerRevision = result.revision;
    } else {
      [facet = {}] = await this.alertModel.aggregate<QueueBreachesFacet>(pipeline);
    }

    const totals = facet.totals?.[0] ?? {};
    const unclassifiedDetectionTotal = Number(facet.unclassified?.[0]?.detectionTotal ?? 0);
    const unclassifiedIncidentTotal = Number(facet.unclassified?.[0]?.incidentTotal ?? 0);
    if (this.queueProjection && Number(totals.unknownFirstSeenTotal ?? 0) > 0)
      throw new ServiceUnavailableException({ message: 'Queue incident opening history is unavailable',
        quality: { status: 'unavailable', reason: 'incident_first_seen_unavailable', throughRevision: ownerRevision } });
    return {
      total: Number(totals.total ?? 0),
      detectionTotal: Number(totals.detectionTotal ?? 0),
      newTotal: Number(totals.newTotal ?? 0),
      ongoingTotal: Number(totals.ongoingTotal ?? 0),
      openTotal: Number(totals.openTotal ?? 0),
      metric: 'grouped_incidents' as const,
      timeBasis: 'detection_event_time' as const,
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
      ...(ownerRevision === undefined ? {} : { quality: {
        status: unclassifiedDetectionTotal > 0 ? 'incomplete' : 'available',
        ...(unclassifiedDetectionTotal > 0 ? { reason: 'unclassified_incidents_present' } : {}),
        knownCountsOnly: unclassifiedDetectionTotal > 0, unclassifiedDetectionTotal, unclassifiedIncidentTotal,
        source: 'alerts.incidents.queue.v1',
        revisionBasis: 'alerts.incidents.changes.page.v2', throughRevision: ownerRevision,
      } }),
    };
  }

  /** Leaderboards for boundary activity, named direct readings, conversion, and dwell estimates. */
  async getLeaderboards(tenantId: string, agentId?: string, allowedCameraIds?: string[], siteId?: string, range?: string) {
    allowedCameraIds = await this.siteCameraIds(tenantId, siteId, allowedCameraIds);
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    // These are independent point-in-time area readings. They are ranked but never summed or
    // described as density because no physical area or disjoint-area proof is available here.
    const directReadingRaw = await this.perimeterModel
      .find({ ...baseFilter, type: 'perimeter' })
      .select('label latestCount lastUpdated')
      .lean();
    const directAreaReadings = directReadingRaw
      .map((p) => ({
        name: p.label,
        value: currentObservation(p.latestCount, p.lastUpdated),
        unit: 'people' as const,
      }))
      .sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
      .slice(0, 5);
    const directory = await this.getDirectory(tenantId, agentId, allowedCameraIds, siteId, range);
    const topStores = directory.stores
      .flatMap((row) =>
        row.storeEntries === null
          ? []
          : [{ name: row.name, value: row.storeEntries, unit: 'crossings' as const }],
      )
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
    const topPassages = directory.passages
      .flatMap((row) =>
        row.entries === null
          ? []
          : [{ name: row.name, value: row.entries, unit: 'crossings' as const }],
      )
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
    const topDwell = [...directory.stores, ...directory.perimeters]
      .flatMap((row) =>
        row.dwellMinutes === null
          ? []
          : [{ name: row.name, value: row.dwellMinutes, unit: 'minutes' as const }],
      )
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);

    return {
      topStores,
      directAreaReadings,
      topPassages,
      topDwell,
      sampledWindow: directory.sampledWindow,
      crossingTotals: unavailableLegacyCrossingTotals(),
    };
  }

  /**
   * Hot/Cold zone detection — find zones significantly above/below floor average.
   */
  async getHotColdZones(tenantId: string, agentId?: string, allowedCameraIds?: string[], siteId?: string) {
    // Hot/cold zone detection uses passage + floor-entry footfall lines only.
    // Mall-entry and store-entry lines are not "zones" — they are functional
    // traffic counters. Promoting them as hot/cold zones is misleading.
    allowedCameraIds = await this.siteCameraIds(tenantId, siteId, allowedCameraIds);
    const baseFilter: Record<string, unknown> = {
      tenantId,
      type: 'footfall',
      $or: [{ is_passage: true }, { is_floor_entry: true }],
    };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));

    const allFootfall = await this.perimeterModel
      .find(baseFilter)
      .select('id label agentId')
      .lean();

    const to = Date.now();
    const from = to - 24 * 60 * 60 * 1000;
    const totals = await this.sampledFootfallTotals(
      tenantId,
      allFootfall.map((item) => item.id),
      from,
      to,
    );
    const observedFootfall = allFootfall.flatMap((item) => {
      const row = totals.get(item.id);
      return row?.entrySamples ? [{ item, entries: row.entries }] : [];
    });

    if (observedFootfall.length === 0) {
      return {
        hot: null,
        cold: null,
        sampledWindow: { from, to, basis: 'rolling_24h_event_time' as const },
        crossingTotals: unavailableLegacyCrossingTotals(),
      };
    }

    const averageEntries =
      observedFootfall.reduce((sum, observation) => sum + observation.entries, 0) /
      observedFootfall.length;

    // Hot: highest above average
    const sorted = [...observedFootfall].sort((a, b) => b.entries - a.entries);
    const hot = sorted[0];
    const cold = sorted[sorted.length - 1];

    const hotPct =
      averageEntries > 0 ? Math.round(((hot.entries - averageEntries) / averageEntries) * 100) : 0;
    const coldPct =
      averageEntries > 0 ? Math.round(((averageEntries - cold.entries) / averageEntries) * 100) : 0;

    // Events are keyed by perimeterId. The display slug is not unique across cameras, so
    // querying peak day/month by slug would merge two unrelated lines into one peak.
    const buildPeakData = async (perimeterId: string) => {
      const thirtyDaysAgo = Date.now() - 30 * 24 * 3600000;
      const peakTo = Date.now();
      const events = await this.eventModel.aggregate([
        {
          $match: {
            tenantId,
            perimeterId,
            type: 'footfall',
            ts: { $gte: thirtyDaysAgo, $lte: peakTo },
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
        {
          $match: {
            tenantId,
            perimeterId,
            type: 'footfall',
            ts: { $gte: thirtyDaysAgo, $lte: peakTo },
            countIn: { $exists: true },
          },
        },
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
      buildPeakData(hot.item.id),
      buildPeakData(cold.item.id),
    ]);

    return {
      crossingTotals: unavailableLegacyCrossingTotals(),
      sampledWindow: { from, to, basis: 'rolling_24h_event_time' as const },
      hot: {
        name: hot.item.label,
        traffic: hot.entries.toLocaleString(),
        peakDay: hotPeaks.peakDay,
        peakMonth: hotPeaks.peakMonth,
        insight: `${hotPct}% above the observed boundary-entry average.`,
      },
      cold:
        cold.item !== hot.item
          ? {
              name: cold.item.label,
              traffic: cold.entries.toLocaleString(),
              peakDay: coldPeaks.peakDay,
              peakMonth: coldPeaks.peakMonth,
              insight: `${coldPct}% below the observed boundary-entry average.`,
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
      const passageFlow = finiteNonNegative(sourceMap.get(bucket));
      const storeEntries = finiteNonNegative(targetMap.get(bucket));
      const conversionRate =
        passageFlow !== null && passageFlow > 0 && storeEntries !== null
          ? parseFloat(((storeEntries / passageFlow) * 100).toFixed(1))
          : null;
      return { label: labelFn(bucket), passageFlow, storeEntries, conversionRate };
    });

    return { data: result, quality: legacySampledHistory() };
  }

  /**
   * Directory — stores, passages, perimeters table data.
   */
  async getDirectory(tenantId: string, agentId?: string, allowedCameraIds?: string[], siteId?: string, range = 'day') {
    const sampleHours = range === 'day' ? 24 : range === 'week' ? 168 : range === 'month' ? 720 : null;
    if (sampleHours === null) throw new BadRequestException('Invalid Analytics directory range');
    allowedCameraIds = await this.siteCameraIds(tenantId, siteId, allowedCameraIds);
    const baseFilter: Record<string, unknown> = { tenantId };
    if (agentId) baseFilter.agentId = agentId;
    Object.assign(baseFilter, this.buildAllowedCameraFilter(allowedCameraIds));
    const v2Cameras=await this.measurementCameras(tenantId,allowedCameraIds,undefined,agentId,siteId);
    const v2Readings=this.measurementV2?await this.measurementV2.readCurrentAnalytics(tenantId,v2Cameras.map(c=>c.id)):[];

    const agents = await this.agentModel.find({ tenantId }).select('id name').lean();
    const agentNameMap = new Map<string, string>();
    for (const a of agents) agentNameMap.set(a.id, a.name ?? a.id);

    // Stores: stall entries (footfall) + stall perimeters
    const stallEntries = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_stall_entry: true })
      .lean();
    const storedStallPerimeters = await this.perimeterModel
      .find({ ...baseFilter, type: 'perimeter', is_stall: true })
      .lean();
    const stallPerimeters=storedStallPerimeters.filter(p=>!this.measurementOwnsLegacy(p,v2Readings));

    // A perimeter row carries running totals only, never a time breakdown. Use the same
    // rolling sample window as the entry totals for the peak-hour calculation.
    const passageItems = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall', is_passage: true })
      .lean();

    const sampleTo = Date.now();
    const sampleFrom = sampleTo - sampleHours * 60 * 60 * 1000;
    const sampledOccupancy = (ids: string[]) => ids.length
      ? this.eventModel.aggregate<PerimeterAverageOccupancyBucket>([
          { $match: { tenantId, perimeterId: { $in: ids }, ts: { $gte: sampleFrom, $lte: sampleTo }, type: 'perimeter' } },
          { $group: { _id: '$perimeterId', avgOcc: { $avg: '$count' }, samples: { $sum: 1 } } },
        ])
      : Promise.resolve([]);
    const [sampledFootfall, storeOccupancy] = await Promise.all([
      this.sampledFootfallTotals(tenantId, [...stallEntries, ...passageItems].map((line) => line.id), sampleFrom, sampleTo),
      sampledOccupancy(stallPerimeters.map((perimeter) => perimeter.id)),
    ]);
    const storeOccupancyById = new Map(storeOccupancy.map((row) => [row._id, row.avgOcc]));

    const stores = stallEntries.map((se) => {
      const matches = stallPerimeters.filter(
        (sp) => se.zoneName && se.cameraId && sp.agentId === se.agentId &&
          sp.cameraId === se.cameraId && sp.zoneName === se.zoneName,
      );
      const peri = matches.length === 1 ? matches[0] : undefined;
      const directReading = peri ? currentObservation(peri.latestCount, peri.lastUpdated) : null;
      const storeTotals = sampledFootfall.get(se.id);
      const storeEntries = storeTotals?.entrySamples ? storeTotals.entries : null;
      const dwellMinutes = estimatedDwellMinutes(peri && storeOccupancyById.get(peri.id), storeEntries, sampleHours);
      return {
        id: se.id,
        name: se.label,
        floor: agentNameMap.get(se.agentId) ?? se.agentId,
        storeEntries,
        directReading,
        dwellMinutes,
        cameraId: se.cameraId,
        ...(peri?.lastUpdated ? { directReadingObservedAt: peri.lastUpdated } : {}),
        calibrationCorrelation: projectCalibrationCorrelation(se as Record<string, unknown>),
      };
    });

    const passagePeakMap = new Map<string, string>();
    if (passageItems.length > 0) {
      const peakResults = await this.eventModel.aggregate([
        {
          $match: {
            tenantId,
            perimeterId: { $in: passageItems.map((p) => p.id) },
            type: 'footfall',
            ts: { $gte: sampleFrom, $lte: sampleTo },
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
      const totals = sampledFootfall.get(p.id);
      const entries = totals?.entrySamples ? totals.entries : null;
      const exits = totals?.exitSamples ? totals.exits : null;
      return {
        id: p.id,
        name: p.label,
        floor: agentNameMap.get(p.agentId) ?? p.agentId,
        entries,
        exits,
        entriesPerHour: entries === null ? null : Math.round((entries / sampleHours) * 10) / 10,
        peakHour: passagePeakMap.get(p.id) ?? null,
        cameraId: p.cameraId,
        calibrationCorrelation: projectCalibrationCorrelation(p as Record<string, unknown>),
      };
    });

    // Dwell is a sample-window Little's Law estimate, never a lifetime-counter calculation.
    const perimeterItems = await this.perimeterModel
      .find({
        ...baseFilter,
        type: 'perimeter',
        $or: [{ is_stall: false }, { is_stall: { $exists: false } }],
      })
      .lean();

    // Directory perimeters avgDwell: perimeter events have occupancy count while
    // Arrivals come from the exact camera and named area. Repeated area names on the
    // same camera are ambiguous without an explicit lineage link.
    const periIds = perimeterItems.map((p) => p.id);
    const allFootfallLines = await this.perimeterModel
      .find({ ...baseFilter, type: 'footfall' })
      .select('id cameraId agentId zoneName')
      .lean();

    const lineIdsByPerimeter = new Map<string, string[]>();
    const uniqueLineIds = new Set<string>();
    for (const peri of perimeterItems) {
      if (!peri.cameraId || !peri.zoneName || !peri.agentId || perimeterItems.some(
        (other) => other.id !== peri.id && other.cameraId === peri.cameraId &&
          other.agentId === peri.agentId && other.zoneName === peri.zoneName,
      )) continue;
      const exactMatches = allFootfallLines.filter(
        (f) => f.cameraId === peri.cameraId && f.agentId === peri.agentId && f.zoneName === peri.zoneName,
      );
      const selected = exactMatches.map((f) => f.id).filter(Boolean);
      lineIdsByPerimeter.set(peri.id, selected);
      for (const lineId of selected) uniqueLineIds.add(lineId);
    }

    const [periOccResults, periEntryResults] = await Promise.all([
      sampledOccupancy(periIds),
      this.eventModel.aggregate<TotalInBucket>([
        {
          $match: {
            tenantId,
            perimeterId: { $in: Array.from(uniqueLineIds) },
            ts: { $gte: sampleFrom, $lte: sampleTo },
            type: 'footfall',
            countIn: { $exists: true },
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

    const periDwellMap = new Map<string, number | null>(
      periOccResults.map((r) => [
        r._id,
        estimatedDwellMinutes(r.avgOcc, periEntryMap.get(r._id) ?? null, sampleHours),
      ]),
    );

    const perimeters = perimeterItems.filter(p=>!this.measurementOwnsLegacy(p,v2Readings)).map((p) => ({
      id: p.id,
      name: p.label,
      floor: agentNameMap.get(p.agentId) ?? p.agentId,
      directReading: currentObservation(p.latestCount, p.lastUpdated),
      dwellMinutes: periDwellMap.get(p.id) ?? null,
      type: 'common_area',
      cameraId: p.cameraId,
      ...(p.lastUpdated ? { directReadingObservedAt: p.lastUpdated } : {}),
      calibrationCorrelation: projectCalibrationCorrelation(p as Record<string, unknown>),
    }));
    const measurementPerimeters=v2Readings.map(row=>{
      const camera=v2Cameras.find(c=>c.id===row.registryId);
      return {id:row.id,name:this.measurementName(row,perimeterItems),floor:camera?agentNameMap.get(camera.agentId)??camera.agentId:'',directReading:row.value,dwellMinutes:null,
        type:'common_area',cameraId:row.registryId,...(row.occurredAt?{directReadingObservedAt:row.occurredAt}:{}),
        calibrationCorrelation:{registryId:row.registryId,calibrationVersion:row.calibrationVersion,polygonId:row.geometryId,measurementBindingId:row.measurementBindingId,bindingRevisionId:row.bindingRevisionId,bindingHash:row.bindingHash,projectionSeq:row.projectionSeq}};
    });

    return {
      stores,
      passages,
      perimeters:[...perimeters,...measurementPerimeters],
      sampledWindow: { from: sampleFrom, to: sampleTo,
        basis: sampleHours === 24 ? 'rolling_24h_event_time' as const : 'rolling_selected_event_time' as const },
      crossingTotals: unavailableLegacyCrossingTotals(),
    };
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
      ...(typeof item.incidentId === 'string' && item.incidentId
        ? { incidentId: item.incidentId }
        : {}),
      detectionCountInRange: finiteNonNegative(item.detectionCountInRange),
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
      queueDepth: finiteNonNegative(metrics.queueDepth),
      directReading: finiteNonNegative(metrics.occupancy),
      subjectCount: finiteNonNegative(metrics.subjectCount),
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

  private async siteCameraIds(tenantId: string, siteId: string | undefined, allowedCameraIds?: string[]) {
    const requestedSite = siteId?.trim();
    if (!requestedSite) return allowedCameraIds;
    if (!Array.isArray(allowedCameraIds) || allowedCameraIds.length === 0) return [];
    const cameras = await this.cameraModel.find({ tenantId }).select('id cameraId siteId').lean();
    const owners = new Map<string, string | null>();
    // Legacy queries match normalized keys too, so check for collisions across the tenant.
    for (const camera of cameras) {
      for (const key of [camera.id, camera.cameraId]) {
        const normalized = normalizeId(key);
        if (!normalized) continue;
        const owner = owners.get(normalized);
        owners.set(normalized, owner === undefined || owner === camera.id ? camera.id : null);
      }
    }
    const allowed = new Set(allowedCameraIds);
    return cameras.filter((camera) => camera.siteId === requestedSite).flatMap((camera) => {
      const keys = [...new Set([camera.id, camera.cameraId])].filter(
        (key) => owners.get(normalizeId(key) ?? '') === camera.id,
      );
      return keys.some((key) => allowed.has(key)) ? keys : [];
    });
  }

  private async measurementCameras(tenantId:string,allowedCameraIds?:string[],target?:string,agentId?:string,siteId?:string) {
    if(!this.measurementV2)return [];
    const cameras=await this.cameraModel.find({tenantId}).select('id cameraId siteId agentId zoneId zoneLabel').lean();
    const aliases=new Map<string,number>();const canonicalIds=new Set(cameras.map(c=>c.id));
    for(const camera of cameras)aliases.set(camera.cameraId,(aliases.get(camera.cameraId)??0)+1);
    const allowed=allowedCameraIds===undefined?undefined:new Set(allowedCameraIds);
    const exactTarget=target?cameras.find(c=>c.id===target):undefined;
    return cameras.filter(camera=>{
      const uniqueAlias=aliases.get(camera.cameraId)===1&&(!canonicalIds.has(camera.cameraId)||camera.cameraId===camera.id);
      return (!allowed||allowed.has(camera.id)||(uniqueAlias&&allowed.has(camera.cameraId)))&&
        (!target||(exactTarget?camera.id===target:uniqueAlias&&camera.cameraId===target))&&(!agentId||camera.agentId===agentId)&&(!siteId||camera.siteId===siteId);
    });
  }

  private measurementOwnsLegacy(item:Partial<PerimeterEntity>,readings:MeasurementAnalyticsReading[]) {
    return readings.some(row=>{
      const sameCamera=(item.registryId??item.cameraId)===row.registryId;
      const sameGeometry=(item.polygonId??item.polygonCalibrationId)===row.geometryId;
      const encoded=String(item.id??'').startsWith(`ai:${encodeURIComponent(row.registryId)}:${encodeURIComponent(row.geometryId)}:`);
      return (sameCamera&&sameGeometry||encoded)&&(!row.objectClass||!item.objectClass||item.objectClass===row.objectClass);
    });
  }
  private measurementName(row:MeasurementAnalyticsReading,legacy:Partial<PerimeterEntity>[]) {
    const label=legacy.find(item=>this.measurementOwnsLegacy(item,[row]))?.label?.trim();
    return label||(row.measurementKind==='queue_depth'?'Queue depth':row.objectClass==='vehicle'?'Vehicle count':'People count');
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

  private async sampledFootfallTotals(
    tenantId: string,
    perimeterIds: string[],
    from: number,
    to: number,
  ) {
    const ids = [...new Set(perimeterIds.filter(Boolean))];
    if (ids.length === 0) return new Map<string, FootfallTotalBucket>();

    const rows = await this.eventModel.aggregate<FootfallTotalBucket>([
      {
        $match: {
          tenantId,
          type: 'footfall',
          perimeterId: { $in: ids },
          ts: { $gte: from, $lte: to },
        },
      },
      {
        $group: {
          _id: '$perimeterId',
          entries: { $sum: { $ifNull: ['$countIn', 0] } },
          exits: { $sum: { $ifNull: ['$countOut', 0] } },
          entrySamples: {
            $sum: {
              $cond: [{ $ne: [{ $ifNull: ['$countIn', null] }, null] }, 1, 0],
            },
          },
          exitSamples: {
            $sum: {
              $cond: [{ $ne: [{ $ifNull: ['$countOut', null] }, null] }, 1, 0],
            },
          },
          samples: { $sum: 1 },
        },
      },
    ]);
    return new Map(rows.map((row) => [String(row._id), row]));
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
    if (!this.measurementConfiguration) throw new Error('Measurement projection purge owner is unavailable');
    if (!this.measurementV2) throw new Error('Measurement V2 purge owner is unavailable');
    if (!this.queueProjection) throw new Error('Queue incident projection purge owner is unavailable');
    await this.measurementV2.markTenantPurged(tenantId);
    const [perimeters, perimeterEvents, measurementConfigPurge, analyticsLegacyReplay] = await Promise.all([
      this.perimeterModel.deleteMany({ tenantId }).exec(),
      this.eventModel.deleteMany({ tenantId }).exec(),
      this.measurementConfiguration.purgeTenantDetailed(tenantId),
      this.perimeterModel.db.collection(LEGACY_ANALYTICS_REPLAY_COLLECTION).deleteMany({ tenantId }),
    ]);
    return {
      perimeters: perimeters?.deletedCount ?? 0,
      perimeterEvents: perimeterEvents?.deletedCount ?? 0,
      measurementConfigProjections: measurementConfigPurge.projections,
      measurementConfigHandoffReceipts: measurementConfigPurge.receipts,
      analyticsLegacyReplay: analyticsLegacyReplay.deletedCount,
      ...await this.measurementV2.purgeTenant(tenantId),
      ...await this.queueProjection.purgeTenant(tenantId),
    };
  }
}
