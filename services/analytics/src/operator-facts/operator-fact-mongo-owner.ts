import { mongo, type Connection } from 'mongoose';
import {
  EXACT_CROSSING_COLLECTION,
  EXACT_CROSSING_FORMAT,
  ExactCrossingError,
  ExactCrossingLedger,
  type CrossingLedgerDocument,
  type CrossingLedgerLimits,
  type CrossingRange,
} from '../operator-first/exact-crossing-ledger';
import type { DirectAreaObservation, LatestCrossingObservation } from './fact-query-core';
import type { OperatorFactDataOwner } from './operator-fact-site-reader';
import { MeasurementV2Service, type MeasurementAnalyticsReading } from '../services/measurement-v2.service';
import {
  MongoReportingDayCheckpointStore,
  type ReportingDayCheckpointPort,
} from './reporting-day-checkpoint.store';

const PRIMARY_MAJORITY = {
  readConcern: { level: 'majority' as const },
  readPreference: 'primary' as const,
};

type DirectAreaRow = {
  observationConflict?: boolean;
  latestCount?: unknown;
  lastUpdated?: unknown;
  polygonCalibrationId?: unknown;
  calibrationVersion?: unknown;
};

/** Reads the normal Analytics-owned named-area projection without activating exact crossings. */
export class MongoDirectAreaFactOwner implements Pick<OperatorFactDataOwner, 'direct'> {
  readonly direct = { read: this.readDirect.bind(this) };
  private readonly pendingMeasurements = new Map<string, Promise<MeasurementAnalyticsReading[]>>();

  private constructor(
    private readonly database: mongo.Db,
    private readonly queryTimeoutMs: number,
    private readonly measurements: Pick<MeasurementV2Service, 'readLastRecordedAnalytics'>,
  ) {}

  static fromConnection(
    connection: Connection,
    expectedDatabaseName: string,
    queryTimeoutMs: number,
    measurements: Pick<MeasurementV2Service, 'readLastRecordedAnalytics'> = new MeasurementV2Service(connection),
  ): MongoDirectAreaFactOwner {
    if (!Number.isSafeInteger(queryTimeoutMs) || queryTimeoutMs <= 0)
      throw new ExactCrossingError('invalid_input');
    if (
      !expectedDatabaseName ||
      !connection.db ||
      connection.db.databaseName !== expectedDatabaseName
    ) {
      throw new ExactCrossingError('persistence_unavailable');
    }
    return new MongoDirectAreaFactOwner(connection.db, queryTimeoutMs, measurements);
  }

  private async readDirect(target: Parameters<OperatorFactDataOwner['direct']['read']>[0]): Promise<DirectAreaObservation | null> {
    try {
      if (target.measurementV2) {
        const binding = target.measurementV2;
        const key = JSON.stringify([target.tenantId, target.cameraId]);
        let pending = this.pendingMeasurements.get(key);
        if (!pending) {
          pending = this.measurements.readLastRecordedAnalytics(target.tenantId, [target.cameraId])
            .finally(() => { this.pendingMeasurements.delete(key); });
          this.pendingMeasurements.set(key, pending);
        }
        const readings = await pending;
        const matches = readings.filter(reading => reading.registryId === target.cameraId &&
          reading.siteId === target.siteId && reading.geometryId === target.areaId &&
          reading.measurementBindingId === binding.measurementBindingId &&
          reading.bindingRevisionId === binding.bindingRevisionId && reading.bindingHash === binding.bindingHash &&
          reading.projectionSeq === binding.projectionSeq && reading.calibrationVersion === target.calibrationVersion &&
          reading.objectClass === 'person' && reading.measurementKind === 'occupancy');
        if (matches.length !== 1) return null;
        const reading = matches[0];
        if (!reading.enabled || !reading.currentAnalyticsEnabled || reading.value === null ||
          !Number.isSafeInteger(reading.value) || reading.value < 0 ||
          typeof reading.occurredAt !== 'number' || !Number.isFinite(reading.occurredAt) ||
          (target.effectiveFrom && reading.occurredAt < Date.parse(target.effectiveFrom))) return null;
        return { ...target, value: reading.value, observedAt: new Date(reading.occurredAt).toISOString(),
          quality: reading.quality ?? 'good', methodVersion: 'analytics.measurement-v2.direct-area.v1' };
      }
      const row = await this.database.collection<DirectAreaRow>('perimeters').findOne(
        {
          tenantId: target.tenantId,
          cameraId: target.cameraId,
          ...(target.calibrationVersion !== undefined
            ? {
                calibrationVersion: target.calibrationVersion,
                polygonCalibrationId: target.calibrationId,
                objectClass: 'person',
                aiRuleIntent: 'count_zone',
                siteId: target.siteId,
              }
            : { id: target.areaId }),
          type: 'perimeter',
          ...(target.effectiveFrom ? { lastUpdated: { $gte: Date.parse(target.effectiveFrom) } } : {}),
        },
        { ...PRIMARY_MAJORITY, maxTimeMS: this.queryTimeoutMs, sort: { lastUpdated: -1, _id: -1 } },
      );
      if (!row) return null;
      const timestamp = Number(row.lastUpdated);
      const observedAt = new Date(timestamp);
      return {
        ...target,
        value: row.latestCount as number,
        observedAt: observedAt.toISOString(),
        quality: row.observationConflict ? 'unknown' : 'good',
        methodVersion: directMethod(row),
        ...(Number.isSafeInteger(row.calibrationVersion)
          ? { calibrationVersion: row.calibrationVersion as number }
          : {}),
        ...(typeof row.polygonCalibrationId === 'string'
          ? { calibrationId: row.polygonCalibrationId }
          : {}),
      };
    } catch {
      throw new ExactCrossingError('persistence_unavailable', true);
    }
  }
}

/** Reads only Analytics-owned collections through its already-established owner connection. */
export class MongoOperatorFactDataOwner implements OperatorFactDataOwner {
  readonly direct: OperatorFactDataOwner['direct'];
  readonly crossings: Pick<ExactCrossingLedger, 'totals'>;
  readonly latestCrossing = { read: this.readLatestCrossing.bind(this) };
  readonly checkpoints: ReportingDayCheckpointPort;

  private constructor(
    private readonly connection: Connection,
    directOwner: MongoDirectAreaFactOwner,
    ledger: ExactCrossingLedger,
    checkpoints: ReportingDayCheckpointPort,
    private readonly queryTimeoutMs: number,
  ) {
    this.direct = directOwner.direct;
    this.crossings = { totals: ledger.totals.bind(ledger) };
    this.checkpoints = checkpoints;
  }

  static fromConnection(
    connection: Connection,
    expectedDatabaseName: string,
    limits: CrossingLedgerLimits,
  ): MongoOperatorFactDataOwner {
    if (!Number.isSafeInteger(limits.queryTimeoutMs) || limits.queryTimeoutMs <= 0)
      throw new ExactCrossingError('invalid_input');
    const ledger = ExactCrossingLedger.fromConnection(connection, expectedDatabaseName, limits);
    const checkpoints = MongoReportingDayCheckpointStore.fromConnection(
      connection,
      expectedDatabaseName,
      limits,
    );
    const directOwner = MongoDirectAreaFactOwner.fromConnection(
      connection,
      expectedDatabaseName,
      limits.queryTimeoutMs,
    );
    return new MongoOperatorFactDataOwner(
      connection,
      directOwner,
      ledger,
      checkpoints,
      limits.queryTimeoutMs,
    );
  }

  private async readLatestCrossing(
    range: CrossingRange,
  ): Promise<LatestCrossingObservation | null> {
    try {
      const row = await this.database()
        .collection<CrossingLedgerDocument>(EXACT_CROSSING_COLLECTION)
        .findOne(
          {
            tenantId: range.tenantId,
            $or: range.assignments.map((assignment) => ({ ...assignment })),
            observedAt: {
              $gte: new Date(range.fromInclusive),
              $lt: new Date(range.toExclusive),
            },
          },
          {
            ...PRIMARY_MAJORITY,
            maxTimeMS: this.queryTimeoutMs,
            sort: { observedAt: -1, _id: -1 },
            collation: { locale: 'simple' },
          },
        );
      if (!row) return null;
      return {
        range: {
          ...range,
          assignments: range.assignments.map((assignment) => ({ ...assignment })),
        },
        observedAt: row.observedAt.toISOString(),
        entryDelta: this.delta(row.entryDelta),
        exitDelta: this.delta(row.exitDelta),
        methodVersion: EXACT_CROSSING_FORMAT,
      };
    } catch (error) {
      if (error instanceof ExactCrossingError) throw error;
      throw new ExactCrossingError('persistence_unavailable', true);
    }
  }

  private database(): mongo.Db {
    if (!this.connection.db) throw new ExactCrossingError('persistence_unavailable', true);
    return this.connection.db;
  }

  private delta(value: mongo.Long | number): number {
    const number = typeof value === 'number' ? value : value.toNumber();
    if (!Number.isSafeInteger(number) || number < 0) throw new ExactCrossingError('unsafe_total');
    return number;
  }
}

function directMethod(row: DirectAreaRow): string {
  const calibrationId =
    typeof row.polygonCalibrationId === 'string' ? row.polygonCalibrationId.trim() : '';
  if (calibrationId) return `analytics.direct-area.${calibrationId}`;
  const version = Number(row.calibrationVersion);
  return Number.isSafeInteger(version) && version > 0
    ? `analytics.direct-area.calibration-${version}`
    : 'analytics.direct-area.legacy-v1';
}
