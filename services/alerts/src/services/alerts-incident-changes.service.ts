import { BadRequestException, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { alertsDailyHistoryRequestSchema, type AlertsDailyHistoryRequest, type AlertsDailyHistory,
  type AlertsHistoryCoverage } from '@veyviz/contracts/dist/alerts-incident-history';
import { AlertEntity } from '../models/alert.model';
import {
  AlertIncidentDetectionFacts,
  QueueIncidentDetectionFacts,
  AlertsIncidentChangeCursorEntity,
  AlertsIncidentChangeEntity,
  AlertIncidentChangeOperation,
} from '../models/alerts-incident-change.model';

import { queueIncidentDetectionFacts } from '../queue-provenance';
import { AlertIncidentEntity } from '../models/alert-incident.model';
const QUEUE_CONTRACT_VERSION = 'alerts.incidents.queue.v1' as const;
const ALERTS_INCIDENT_SNAPSHOT_BATCH_SIZE = 250;
// ponytail: refuse large tenant repairs; add paginated pinned snapshots if owners exceed this bound.
const ALERTS_INCIDENT_SNAPSHOT_MAX_ROWS = 10_000;
const SOURCE_CONTRACT_VERSION = 'alerts.incidents.changes.page.v2' as const;
const REPLAY_PROJECTION = { manualOrigin: 1, testReplay: 1, alertTags: 1, 'payload.testReplay': 1, 'payload.isTestReplay': 1,
  'payload.testContext.kind': 1, 'payload.title': 1, 'payload.message': 1, 'payload.summary': 1 } as const;

export function alertIncidentDetectionFacts(
  alert: Pick<
    AlertEntity,
    | 'id'
    | 'incidentId'
    | 'ts'
    | 'cameraId'
    | 'siteId'
    | 'floorId'
    | 'floorName'
    | 'zoneId'
    | 'zoneName'
    | 'type'
    | 'category'
    | 'severity'
  > & Partial<Pick<AlertEntity, 'testReplay' | 'payload' | 'alertTags' | 'manualOrigin'>>,
  sourceEventId: string,
  incidentId = alert.incidentId,
): AlertIncidentDetectionFacts {
  if (!incidentId?.trim())
    throw new BadRequestException('incidentId is required');
  return {
    sourceEventId,
    ...(alert.manualOrigin ? { sourceKind: 'manual' as const } : {}),
    incidentId: incidentId.trim(),
    occurredAt: Number(alert.ts),
    cameraId: alert.cameraId,
    ...(alert.siteId ? { siteId: alert.siteId } : {}),
    ...(alert.floorId ? { floorId: alert.floorId } : {}),
    ...(alert.floorName ? { floorName: alert.floorName } : {}),
    ...(alert.zoneId ? { zoneId: alert.zoneId } : {}),
    ...(alert.zoneName ? { zoneName: alert.zoneName } : {}),
    type: alert.type,
    ...(alert.category ? { category: alert.category } : {}),
    severity: alert.severity,
    ...(isTestReplay(alert) || isTestReplay({ payload: alert.payload instanceof Map ? Object.fromEntries(alert.payload) : alert.payload }) ? { testReplay: true } : {}),
  };
}

export type AppendAlertsIncidentChangeInput = {
  tenantId: string;
  sourceEventId: string;
  operation: AlertIncidentChangeOperation;
  before: AlertIncidentDetectionFacts | null;
  after: AlertIncidentDetectionFacts | null;
  queueOperation?: 'detection' | 'incident_status' | 'no_queue_change';
  queueBefore?: QueueIncidentDetectionFacts | null;
  queueAfter?: QueueIncidentDetectionFacts | null;
};

export type AlertsIncidentChangePage = {
  sourceContractVersion: typeof SOURCE_CONTRACT_VERSION;
  queueContractVersion: typeof QUEUE_CONTRACT_VERSION;
  events: AlertsIncidentChangeEntity[];
  afterRevision: number;
  nextCursor: number;
  highWatermark: number;
  retainedFromRevision: number;
  hasMore: boolean;
  resetRequired: boolean;
};

@Injectable()
export class AlertsIncidentChangesService implements OnModuleInit {
  constructor(
    @InjectModel(AlertsIncidentChangeEntity.name)
    private readonly eventModel: Model<AlertsIncidentChangeEntity>,
    @InjectModel(AlertsIncidentChangeCursorEntity.name)
    private readonly cursorModel: Model<AlertsIncidentChangeCursorEntity>,
    @InjectModel(AlertEntity.name)
    private readonly alertModel: Model<AlertEntity>,
    @Optional() @InjectModel(AlertIncidentEntity.name) private readonly incidents?: Model<AlertIncidentEntity>,
  ) {}

  async onModuleInit() {
    await Promise.all([
      this.eventModel.createIndexes(),
      this.cursorModel.createIndexes(),
    ]);
  }

  /** Called before the first source insert in the same owner transaction. */
  async beginNewHistoryInSession(tenantIdValue: unknown, session: ClientSession) {
    const tenantId = this.requireText(tenantIdValue, 'tenantId');
    if (await this.cursorModel.findOne({ tenantId }).session(session).lean().exec()) return;
    if (await this.alertModel.countDocuments({ tenantId }).session(session).exec()) return;
    if (await this.eventModel.countDocuments({ tenantId }).session(session).exec()) return;
    const start = new Date();
    await this.cursorModel.create([{ tenantId, revision: 0, historyCheckpointId: randomUUID(),
      historyVerifiedFrom: start, historyRetentionFloor: start, historyValid: true }], { session });
  }

  async appendInSession(
    input: AppendAlertsIncidentChangeInput,
    session: ClientSession,
  ) {
    const tenantId = this.requireText(input.tenantId, 'tenantId');
    const sourceEventId = this.requireText(
      input.sourceEventId,
      'sourceEventId',
    );
    this.validateMutationFacts(
      sourceEventId,
      input.before,
      input.after,
      input.operation,
    );

    if (input.queueOperation === 'no_queue_change') {
      if (input.operation === 'reassign' || [input.before, input.after].some(fact => fact && (fact.sourceKind !== 'manual' || fact.type !== 'manual_incident')) || input.queueBefore !== null || input.queueAfter !== null)
        throw new BadRequestException('Manual source requires explicit no-queue change');
    } else if ([input.before, input.after].some(fact => fact?.sourceKind === 'manual')) {
      throw new BadRequestException('Manual source requires explicit no-queue change');
    } else if (input.queueOperation) {
      if (input.queueBefore === undefined || input.queueAfter === undefined)
        throw new BadRequestException('Queue facts require both before and after');
      this.validateMutationFacts(sourceEventId, input.queueBefore, input.queueAfter, input.operation);
      const keys = ['sourceEventId', 'incidentId', 'occurredAt', 'cameraId', 'siteId', 'floorId', 'floorName',
        'zoneId', 'zoneName', 'type', 'category', 'severity', 'testReplay'] as const;
      if (keys.some(key => input.before?.[key] !== input.queueBefore?.[key] || input.after?.[key] !== input.queueAfter?.[key]))
        throw new BadRequestException('Queue facts conflict with original detection facts');
      if (input.queueOperation === 'incident_status' && (!input.queueBefore || !input.queueAfter ||
        input.queueBefore.incidentId !== input.queueAfter.incidentId || input.queueBefore.cameraId !== input.queueAfter.cameraId ||
        !['active', 'closed'].includes(input.queueAfter.status ?? '') || !isDeepStrictEqual(input.before, input.after)))
        throw new BadRequestException('Incident status requires unchanged detection facts and one incident');
    }
    const cursor = await this.cursorModel
      .findOneAndUpdate(
        { tenantId },
        { $inc: { revision: 1 } },
        { upsert: true, new: true, session, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();
    if (!cursor) throw new Error('Incident change revision was not allocated');

    // The cursor increment rolls back with the source transaction, so a retried mutation reuses
    // its revision while a later, identical state transition receives a new identity.
    const eventId = `alerts-incident-mutation:${cursor.revision}`;
    const [event] = await this.eventModel.create(
      [
        {
          tenantId,
          eventId,
          revision: cursor.revision,
          sourceEventId,
          operation: input.operation,
          before: input.before,
          after: input.after,
          ...(input.queueOperation ? { queueContractVersion: QUEUE_CONTRACT_VERSION, queueOperation: input.queueOperation,
            queueBefore: input.queueBefore, queueAfter: input.queueAfter } : {}),
        },
      ],
      { session },
    );
    return event.toObject();
  }

  async readPage(
    tenantIdValue: unknown,
    afterRevisionValue = 0,
    limitValue = 100,
    throughRevisionValue?: number,
  ): Promise<AlertsIncidentChangePage> {
    const tenantId = this.requireText(tenantIdValue, 'tenantId');
    const afterRevision = this.requireRevision(
      afterRevisionValue,
      'afterRevision',
    );
    const limit = Math.max(
      1,
      Math.min(250, Math.trunc(Number(limitValue) || 100)),
    );
    const cursor = await this.cursorModel.findOne({ tenantId }).lean().exec();
    const currentRevision = cursor?.revision ?? 0;
    const highWatermark =
      throughRevisionValue === undefined
        ? currentRevision
        : this.requireRevision(throughRevisionValue, 'throughRevision');
    if (highWatermark > currentRevision) {
      throw new BadRequestException(
        'throughRevision is beyond the current change journal',
      );
    }
    if (afterRevision > highWatermark) {
      throw new BadRequestException(
        'afterRevision is beyond the requested change watermark',
      );
    }

    const retainedFromRevision = highWatermark > 0 ? 1 : 0;
    if (afterRevision < retainedFromRevision - 1) {
      return {
        sourceContractVersion: SOURCE_CONTRACT_VERSION, queueContractVersion: QUEUE_CONTRACT_VERSION,
        events: [],
        afterRevision,
        nextCursor: afterRevision,
        highWatermark,
        retainedFromRevision,
        hasMore: false,
        resetRequired: true,
      };
    }

    const rows = await this.eventModel
      .find({ tenantId, revision: { $gt: afterRevision, $lte: highWatermark } })
      .sort({ revision: 1 })
      .limit(limit + 1)
      .lean()
      .exec();
    const hasMore = rows.length > limit;
    const events = rows.slice(0, limit) as AlertsIncidentChangeEntity[];
    const pageEndRevision = events.at(-1)?.revision ?? afterRevision;
    const gapIndex = events.findIndex(
      (event, index) =>
        event.revision !== afterRevision + index + 1 ||
        (index > 0 && event.revision <= events[index - 1].revision),
    );
    const missingTail = !hasMore && pageEndRevision < highWatermark;
    if (
      gapIndex >= 0 ||
      missingTail ||
      (!events.length && afterRevision < highWatermark)
    ) {
      if (cursor?.historyCheckpointId) {
        await this.cursorModel.updateOne({ tenantId, historyCheckpointId: cursor.historyCheckpointId },
          { $set: { historyValid: false } }).exec();
      }
      return {
        sourceContractVersion: SOURCE_CONTRACT_VERSION, queueContractVersion: QUEUE_CONTRACT_VERSION,
        events: [],
        afterRevision,
        nextCursor: afterRevision,
        highWatermark,
        retainedFromRevision: Math.max(
          retainedFromRevision,
          events[gapIndex]?.revision ?? highWatermark + 1,
        ),
        hasMore: false,
        resetRequired: true,
      };
    }
    const sourceIds = [...new Set(events.filter((event) =>
      (event.before && event.before.testReplay !== true) || (event.after && event.after.testReplay !== true),
    ).map((event) => event.sourceEventId))];
    const replayIds = new Set<string>();
    if (sourceIds.length) {
      const sources = await this.alertModel.find({ tenantId, $or: [
        { id: { $in: sourceIds } },
        { _id: { $in: sourceIds.filter(Types.ObjectId.isValid).map((id) => new Types.ObjectId(id)) } },
      ] }).select({ id: 1, ...REPLAY_PROJECTION }).limit(sourceIds.length).lean().exec();
      for (const source of sources) if (isTestReplay(source)) replayIds.add(source.id ?? source._id.toString());
    }
    return {
      sourceContractVersion: SOURCE_CONTRACT_VERSION, queueContractVersion: QUEUE_CONTRACT_VERSION,
      events: events.map((event) => replayIds.has(event.sourceEventId) ? { ...event,
        before: event.before ? { ...event.before, testReplay: true } : null,
        after: event.after ? { ...event.after, testReplay: true } : null,
        ...(event.queueOperation ? {
          queueBefore: event.queueBefore ? { ...event.queueBefore, testReplay: true } : null,
          queueAfter: event.queueAfter ? { ...event.queueAfter, testReplay: true } : null,
        } : {}),
      } : event),
      afterRevision,
      nextCursor: events.at(-1)?.revision ?? afterRevision,
      highWatermark,
      retainedFromRevision,
      hasMore,
      resetRequired: false,
    };
  }

  async readSnapshot(tenantIdValue: unknown) {
    const tenantId = this.requireText(tenantIdValue, 'tenantId');
    const session = await this.alertModel.db.startSession();
    let result!: {
      sourceContractVersion: typeof SOURCE_CONTRACT_VERSION;
      tenantId: string;
      throughRevision: number;
      capturedAt: string;
      detections: AlertIncidentDetectionFacts[];
      totalAlerts: number;
      baselineComplete: boolean;
      overflow: boolean;
      resetRequired: boolean;
      historyCoverage?: {
        checkpointId: string; verifiedFrom: string; retentionFloor: string;
        completeThrough: string; throughRevision: number; valid: boolean;
        sourceContractVersion: 'alerts.incidents.changes.page.v2';
      };
    };
    try {
      await session.withTransaction(
        async () => {
          // MongoDB does not support parallel commands inside a transaction session.
          const cursor = await this.cursorModel
            .findOne({ tenantId })
            .session(session)
            .lean()
            .exec();
          const totalAlerts = await this.alertModel
            .countDocuments({ tenantId })
            .session(session)
            .exec();
          const throughRevision = cursor?.revision ?? 0;
          const overflowResult = () => ({ sourceContractVersion: SOURCE_CONTRACT_VERSION, tenantId,
            throughRevision, capturedAt: new Date().toISOString(), detections: [], totalAlerts,
            baselineComplete: false, overflow: true, resetRequired: true });
          if (totalAlerts > ALERTS_INCIDENT_SNAPSHOT_MAX_ROWS) {
            result = overflowResult();
            return;
          }
          const linkedAlerts = await this.alertModel
            .countDocuments({
              tenantId,
              incidentId: { $type: 'string', $regex: /\S/ },
            })
            .session(session)
            .exec();
          const unlinkedAlerts = await this.alertModel
            .countDocuments({
              tenantId,
              $nor: [{ incidentId: { $type: 'string', $regex: /\S/ } }],
            })
            .session(session)
            .exec();
          const detections: AlertIncidentDetectionFacts[] = [];
          const rows = this.alertModel
            .find({
              tenantId,
              incidentId: { $type: 'string', $regex: /\S/ },
            })
            .select({
              _id: 1, id: 1, incidentId: 1, ts: 1, cameraId: 1, siteId: 1,
              floorId: 1, floorName: 1, zoneId: 1, zoneName: 1,
              type: 1, category: 1, severity: 1, ...REPLAY_PROJECTION,
            })
            .sort({ ts: 1, _id: 1 })
            .limit(ALERTS_INCIDENT_SNAPSHOT_MAX_ROWS + 1)
            .session(session)
            .lean()
            .cursor({ batchSize: ALERTS_INCIDENT_SNAPSHOT_BATCH_SIZE });
          for await (const row of rows) {
            if (detections.length >= ALERTS_INCIDENT_SNAPSHOT_MAX_ROWS) {
              result = overflowResult();
              return;
            }
            const sourceEventId =
              (typeof row.id === 'string' && row.id.trim()) ||
              row._id?.toString?.();
            if (
              !sourceEventId ||
              typeof row.incidentId !== 'string' ||
              !row.incidentId.trim()
            ) {
              throw new Error(
                'Incident snapshot row is missing its owner identity',
              );
            }
            detections.push(alertIncidentDetectionFacts(row, sourceEventId));
          }
          const overflow = false;
          const capturedAt = new Date().toISOString();
          const historyCoverage = await this.certifyHistoryInSession(tenantId, cursor, throughRevision, capturedAt,
            session, detections, totalAlerts, linkedAlerts, unlinkedAlerts);
          result = {
            sourceContractVersion: SOURCE_CONTRACT_VERSION,
            tenantId,
            throughRevision,
            capturedAt,
            detections,
            totalAlerts,
            baselineComplete:
              !overflow && linkedAlerts === totalAlerts && unlinkedAlerts === 0,
            overflow,
            resetRequired: overflow,
            ...(historyCoverage ? { historyCoverage } : {}),
          };
        },
        { readConcern: { level: 'snapshot' }, readPreference: 'primary' },
      );
      return result;
    } finally {
      await session.endSession();
    }
  }

  async readDailyHistory(input: AlertsDailyHistoryRequest): Promise<AlertsDailyHistory> {
    const parsed = alertsDailyHistoryRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid daily history scope, revision or calendar bounds');
    const { expectedRevision, ...scope } = parsed.data;
    const { tenantId } = scope;
    const session = await this.alertModel.db.startSession();
    try {
      const result = await session.withTransaction(async (): Promise<AlertsDailyHistory> => {
        const cursor = await this.cursorModel.findOne({ tenantId }).session(session).lean().exec();
        const throughRevision = cursor?.revision ?? 0;
        const capturedAt = new Date().toISOString();
        const base = { sourceContractVersion: SOURCE_CONTRACT_VERSION, scope, throughRevision, capturedAt };
        const unavailable = (reason: string, historyCoverage?: AlertsHistoryCoverage): AlertsDailyHistory => ({
          ...base, status: 'unavailable', reason, daily: [], ...(historyCoverage ? { historyCoverage } : {}),
        });
        if (throughRevision !== expectedRevision) return unavailable('history_revision_changed');
        if (!cursor?.historyCheckpointId || !(cursor.historyVerifiedFrom instanceof Date) ||
            !(cursor.historyRetentionFloor instanceof Date) || cursor.historyValid !== true)
          return unavailable('history_coverage_unavailable');
        if (Math.max(cursor.historyVerifiedFrom.getTime(), cursor.historyRetentionFloor.getTime()) > scope.from ||
            Date.parse(capturedAt) < scope.to) return unavailable('history_coverage_insufficient');
        const totalAlerts = await this.alertModel.countDocuments({ tenantId }).session(session).exec();
        const linkedFilter = { tenantId, incidentId: { $type: 'string', $regex: /\S/ } };
        const linkedAlerts = await this.alertModel.countDocuments(linkedFilter).session(session).exec();
        const unlinkedAlerts = await this.alertModel.countDocuments({ tenantId,
          $nor: [{ incidentId: { $type: 'string', $regex: /\S/ } }] }).session(session).exec();
        const rows = this.alertModel.find(linkedFilter).select({ _id: 1, id: 1, incidentId: 1, ts: 1,
          cameraId: 1, siteId: 1, floorId: 1, floorName: 1, zoneId: 1, zoneName: 1, type: 1, category: 1, severity: 1, ...REPLAY_PROJECTION })
          .session(session).lean().cursor({ batchSize: ALERTS_INCIDENT_SNAPSHOT_BATCH_SIZE });
        async function* detections() {
          for await (const row of rows) {
            const sourceEventId = (typeof row.id === 'string' && row.id.trim()) || row._id?.toString();
            if (!sourceEventId) throw new Error('Incident history row is missing its owner identity');
            if (typeof row.ts !== 'number' || !Number.isSafeInteger(row.ts) || row.ts < 0)
              throw new Error('Incident history row has an invalid numeric event time');
            yield { ...alertIncidentDetectionFacts(row, sourceEventId), incidentId: row.incidentId! };
          }
        }
        const historyCoverage = await this.certifyHistoryInSession(tenantId, cursor, throughRevision, capturedAt,
          session, detections(), totalAlerts, linkedAlerts, unlinkedAlerts);
        if (!historyCoverage?.valid) return unavailable('history_coverage_unavailable', historyCoverage);
        const daily = await this.alertModel.aggregate<{ from: number; to: number; detectionCount: number }>([
          { $match: { ...linkedFilter, manualOrigin: { $exists: false }, siteId: scope.siteId, cameraId: { $in: scope.cameraIds },
            ts: { $type: 'number', $gte: scope.from, $lt: scope.to } } },
          { $group: { _id: { $dateTrunc: { date: { $toDate: '$ts' }, unit: 'day', timezone: scope.timezone } },
            detectionCount: { $sum: 1 } } },
          { $sort: { _id: 1 } },
          { $project: { _id: 0, from: { $toLong: '$_id' },
            to: { $toLong: { $dateTrunc: {
              date: { $dateAdd: { startDate: '$_id', unit: 'day', amount: 1, timezone: scope.timezone } },
              unit: 'day', timezone: scope.timezone,
            } } },
            detectionCount: 1 } },
        ]).session(session).exec();
        if (daily.length > 84) throw new Error('Incident daily history exceeded its calendar bound');
        return { ...base, status: 'available', daily, historyCoverage };
      }, { readConcern: { level: 'snapshot' }, readPreference: 'primary' });
      if (!result) throw new Error('Incident daily history transaction did not complete');
      return result;
    } finally { await session.endSession(); }
  }

  private async certifyHistoryInSession(tenantId: string, cursor: AlertsIncidentChangeCursorEntity | null,
    throughRevision: number, capturedAt: string, session: ClientSession,
    detections: Iterable<AlertIncidentDetectionFacts> | AsyncIterable<AlertIncidentDetectionFacts>,
    totalAlerts: number, linkedAlerts: number, unlinkedAlerts: number): Promise<AlertsHistoryCoverage | undefined> {
    if (!cursor?.historyCheckpointId || !(cursor.historyVerifiedFrom instanceof Date) ||
        !(cursor.historyRetentionFloor instanceof Date)) return undefined;
    const ownerState = new Map<string, AlertIncidentDetectionFacts>();
    let revision = 0, continuous = true;
    // shortcut: replay the certified journal and compare every retained fact; a durable owner digest needs separate proof.
    const changes = this.eventModel.find({ tenantId, revision: { $lte: throughRevision } })
      .sort({ revision: 1 }).session(session).lean().cursor({ batchSize: ALERTS_INCIDENT_SNAPSHOT_BATCH_SIZE });
    for await (const change of changes) {
      if (change.revision !== ++revision || !isDeepStrictEqual(ownerState.get(change.sourceEventId) ?? null, change.before)) continuous = false;
      if (change.after) ownerState.set(change.sourceEventId, change.after); else ownerState.delete(change.sourceEventId);
    }
    const expectedCount = ownerState.size;
    let count = 0, equal = true;
    for await (const detection of detections) {
      count++;
      if (!isDeepStrictEqual(ownerState.get(detection.sourceEventId), detection)) equal = false;
      ownerState.delete(detection.sourceEventId);
    }
    const valid = cursor.historyValid === true && continuous && revision === throughRevision && equal &&
      expectedCount === count && ownerState.size === 0 && linkedAlerts === totalAlerts && unlinkedAlerts === 0;
    if (!valid && cursor.historyValid === true) {
      await this.cursorModel.updateOne({ tenantId, historyCheckpointId: cursor.historyCheckpointId },
        { $set: { historyValid: false } }, { session }).exec();
    }
    return { checkpointId: cursor.historyCheckpointId, verifiedFrom: cursor.historyVerifiedFrom.toISOString(),
      retentionFloor: cursor.historyRetentionFloor.toISOString(), completeThrough: capturedAt, throughRevision, valid,
      sourceContractVersion: SOURCE_CONTRACT_VERSION };
  }

  async readSnapshotPage(tenantIdValue: unknown, input: {
    afterId?: string; throughRevision?: number; capturedAt?: string; limit?: number;
  } = {}) {
    const tenantId = this.requireText(tenantIdValue, 'tenantId');
    if (input.afterId !== undefined && (!/^[a-f0-9]{24}$/i.test(input.afterId) ||
      input.throughRevision === undefined || input.capturedAt === undefined)) {
      throw new BadRequestException('Snapshot cursor requires an ObjectId, revision and capture time');
    }
    if (input.capturedAt !== undefined && (!Number.isFinite(Date.parse(input.capturedAt)) ||
      new Date(input.capturedAt).toISOString() !== input.capturedAt)) {
      throw new BadRequestException('Snapshot capture time must be an ISO instant');
    }
    const limit = Math.max(1, Math.min(ALERTS_INCIDENT_SNAPSHOT_BATCH_SIZE, Math.trunc(Number(input.limit) || 250)));
    const session = await this.alertModel.db.startSession();
    try {
      return await session.withTransaction(async () => {
        const cursor = await this.cursorModel.findOne({ tenantId }).session(session).lean().exec();
        const throughRevision = cursor?.revision ?? 0;
        if (input.throughRevision !== undefined &&
          this.requireRevision(input.throughRevision, 'throughRevision') !== throughRevision) {
          throw new BadRequestException('Incident snapshot changed during recovery; restart pagination');
        }
        const totalAlerts = await this.alertModel.countDocuments({ tenantId }).session(session).exec();
        const linkedFilter = { tenantId, incidentId: { $type: 'string', $regex: /\S/ } };
        const linkedAlerts = await this.alertModel.countDocuments(linkedFilter).session(session).exec();
        const rows = await this.alertModel.find({ ...linkedFilter,
          ...(input.afterId ? { _id: { $gt: new Types.ObjectId(input.afterId) } } : {}) })
          .select({ _id: 1, id: 1, incidentId: 1, ts: 1, cameraId: 1, siteId: 1,
            floorId: 1, floorName: 1, zoneId: 1, zoneName: 1, type: 1, category: 1, severity: 1, ...REPLAY_PROJECTION,
            queueProvenance: 1, incidentStatus: 1, incidentFirstSeenAt: 1, receivedAt: 1, originalEventType: 1,
            cameraName: 1, agentId: 1, ruleEpisodeOperation: 1, 'payload.aiRule': 1 })
          .sort({ _id: 1 }).limit(limit + 1).session(session).lean().exec();
        const page = rows.slice(0, limit);
        const detections = page.map(row => {
          const sourceEventId = (typeof row.id === 'string' && row.id.trim()) || row._id?.toString();
          if (!sourceEventId) throw new Error('Incident snapshot row is missing its owner identity');
          return alertIncidentDetectionFacts(row, sourceEventId);
        });
        const incidentIds = [...new Set(page.map(row => row.incidentId))];
        const incidentRows = this.incidents ? await this.incidents.find({ tenantId, id: { $in: incidentIds } })
          .select({ id: 1, cameraId: 1, firstSeenAt: 1, status: 1 }).session(session).lean().exec() : [];
        const incidents = new Map(incidentRows.map(row => [row.id, row]));
        const queueDetections = page.map((row, index) => {
          const incident = incidents.get(row.incidentId!);
          if (incident && incident.cameraId !== row.cameraId) throw new Error('Incident snapshot camera provenance conflicts');
          return { ...queueIncidentDetectionFacts(row, detections[index]),
            ...(incident ? { incidentFirstSeenAt: incident.firstSeenAt, status: incident.status } : {}) };
        }).filter((_fact, index) => !page[index].manualOrigin);
        // shortcut: pinned journal revision detects owner mutations; out-of-band edits require journal repair.
        return { sourceContractVersion: SOURCE_CONTRACT_VERSION, tenantId, throughRevision,
          capturedAt: input.capturedAt ?? new Date().toISOString(), detections, totalAlerts, linkedAlerts,
          queueContractVersion: QUEUE_CONTRACT_VERSION, queueDetections,
          baselineComplete: linkedAlerts === totalAlerts, overflow: false, resetRequired: false,
          hasMore: rows.length > limit, nextCursor: rows.length > limit ? page.at(-1)!._id.toString() : null };
      }, { readConcern: { level: 'snapshot' }, readPreference: 'primary' });
    } finally {
      await session.endSession();
    }
  }

  async purgeTenant(tenantIdValue: unknown) {
    const tenantId = this.requireText(tenantIdValue, 'tenantId');
    const [events, cursors] = await Promise.all([
      this.eventModel.deleteMany({ tenantId }).exec(),
      this.cursorModel.deleteMany({ tenantId }).exec(),
    ]);
    return {
      events: events.deletedCount ?? 0,
      cursors: cursors.deletedCount ?? 0,
    };
  }

  private validateMutationFacts(
    sourceEventId: string,
    before: AlertIncidentDetectionFacts | null,
    after: AlertIncidentDetectionFacts | null,
    operation: AlertIncidentChangeOperation,
  ) {
    if (
      before?.sourceEventId !== undefined &&
      before.sourceEventId !== sourceEventId
    ) {
      throw new BadRequestException(
        'before.sourceEventId must match sourceEventId',
      );
    }
    if (
      after?.sourceEventId !== undefined &&
      after.sourceEventId !== sourceEventId
    ) {
      throw new BadRequestException(
        'after.sourceEventId must match sourceEventId',
      );
    }
    if (operation === 'create' && (before !== null || after === null)) {
      throw new BadRequestException(
        'create changes require before=null and after facts',
      );
    }
    if (
      (operation === 'correct' || operation === 'reassign') &&
      (before === null || after === null)
    ) {
      throw new BadRequestException(
        `${operation} changes require before and after facts`,
      );
    }
    if (operation === 'delete' && (before === null || after !== null)) {
      throw new BadRequestException(
        'delete changes require before facts and after=null',
      );
    }
  }

  private requireText(value: unknown, name: string) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new BadRequestException(`${name} is required`);
    }
    return value.trim();
  }

  private requireRevision(value: unknown, name: string) {
    const revision = Number(value);
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new BadRequestException(`${name} must be a nonnegative integer`);
    }
    return revision;
  }
}
