import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import {
  ReportIncidentTimeBucketEntity,
  ReportIncidentTimeBucketCursorEntity,
  ReportIncidentDetectionEntity,
  ReportIncidentMutationEntity,
  ReportIncidentProjectionCursorEntity,
} from '../models/incident-projection.model';
import {
  getReportIncidentBucketBounds,
  deriveReportIncidentBuckets,
  deriveReportIncidentFacts,
  materializeReportIncidentFacts,
  reportIncidentIdentityEvidence,
  AlertsIncidentSnapshotSchema,
  AlertsIncidentSnapshotPageSchema,
  ReportIncidentChangePageSchema,
  type ReportIncidentChange,
  type ReportIncidentFactsWithSnapshot,
  type ReportIncidentMetricEvent,
} from './report-incident-facts';
import type {ReportForecastHistory} from './report-forecast-owner-adapter';

type IncidentScope = {
  tenantId: string;
  siteId: string;
  cameraIds: string[];
  from: number;
  to: number;
  timezone: string;
};

export type ReportIncidentOwnerReader = {
  readPage: (input: {
    tenantId: string;
    afterRevision: number;
    limit: number;
    throughRevision?: number;
  }) => Promise<unknown>;
  readSnapshot: (tenantId: string) => Promise<unknown>;
  readSnapshotPage?: (input: { tenantId: string; limit: number; afterId?: string;
    throughRevision?: number; capturedAt?: string }) => Promise<unknown>;
};

const OWNER_PAGE_SIZE = 250;
const MAX_SYNC_PAGES = 10_000;
const MAX_SNAPSHOT_RECOVERY_PAGES = 2000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const METRIC = 'grouped_incidents';
const SOURCE_CONTRACT_VERSION = 'alerts.incidents.changes.page.v2';

@Injectable()
export class ReportIncidentProjectionService implements OnModuleInit {
  constructor(
    @InjectModel(ReportIncidentProjectionCursorEntity.name)
    private readonly cursorModel: Model<ReportIncidentProjectionCursorEntity>,
    @InjectModel(ReportIncidentDetectionEntity.name)
    private readonly detectionModel: Model<ReportIncidentDetectionEntity>,
    @InjectModel(ReportIncidentMutationEntity.name)
    private readonly mutationModel: Model<ReportIncidentMutationEntity>,
    @InjectModel(ReportIncidentTimeBucketEntity.name)
    private readonly bucketModel: Model<ReportIncidentTimeBucketEntity>,
    @InjectModel(ReportIncidentTimeBucketCursorEntity.name)
    private readonly bucketCursorModel: Model<ReportIncidentTimeBucketCursorEntity>,
  ) {}

  async onModuleInit() {
    await Promise.all([
      this.cursorModel.createIndexes(),
      this.detectionModel.createIndexes(),
      this.mutationModel.createIndexes(),
      this.bucketModel.createIndexes(),
      this.bucketCursorModel.createIndexes(),
    ]);
  }

  async readHistoryFacts(scope: IncidentScope, owner: ReportIncidentOwnerReader): Promise<ReportForecastHistory> {
    if (!scope.siteId || scope.siteId === 'all' || !scope.cameraIds.length || new Set(scope.cameraIds).size !== scope.cameraIds.length || scope.to <= scope.from)
      throw new Error('Forecast history requires an exact site/camera scope');
    const timezone = normalizeTimezone(scope.timezone);
    const snapshot = await this.readOwnerSnapshot(scope.tenantId, owner);
    this.requireOwnerContract(snapshot.sourceContractVersion);
    if (snapshot.tenantId !== scope.tenantId || snapshot.resetRequired || snapshot.overflow || !snapshot.baselineComplete)
      throw new Error('Forecast source snapshot is incomplete or belongs to another tenant');
    const checkpoint = snapshot.historyCoverage;
    const completeFrom = checkpoint ? Math.max(Date.parse(checkpoint.verifiedFrom), Date.parse(checkpoint.retentionFloor)) : NaN;
    if (checkpoint?.valid && (checkpoint.throughRevision !== snapshot.throughRevision ||
      checkpoint.completeThrough !== snapshot.capturedAt || completeFrom > Date.parse(checkpoint.completeThrough)))
      throw new Error('Forecast owner history coverage revision or interval is inconsistent');
    // The same native snapshot transaction pins both data and coverage at R. No second source read.
    const events = snapshot.detections.filter(event => event.siteId === scope.siteId && scope.cameraIds.includes(event.cameraId))
      .map(event => ({ ...event, tenantId: scope.tenantId }));
    const normalizedScope = { ...scope, timezone };
    const journalCursor = { fromRevision: 0, throughRevision: snapshot.throughRevision, baselineComplete: true };
    const facts = materializeReportIncidentFacts(deriveReportIncidentFacts({ events, scope: normalizedScope,
      generatedAt: snapshot.capturedAt, journalCursor }), normalizedScope, {
      source: SOURCE_CONTRACT_VERSION, schemaVersion: 'reports.incident-summary.v2',
      sourceContractVersion: SOURCE_CONTRACT_VERSION, capturedAt: snapshot.capturedAt,
      identityEvidence: reportIncidentIdentityEvidence(events, normalizedScope, SOURCE_CONTRACT_VERSION, journalCursor),
    });
    if (!checkpoint?.valid) return { facts }; // Explicit missing authority; the adapter returns unavailable.
    return { facts, coverage: { tenantId: scope.tenantId, siteId: scope.siteId, cameraIds: [...scope.cameraIds],
      throughRevision: snapshot.throughRevision, sourceContractVersion: SOURCE_CONTRACT_VERSION,
      completeFrom: new Date(completeFrom).toISOString(), completeThrough: checkpoint.completeThrough,
      claim: 'as_of_committed_owner_detections', provenance: { kind: 'durable_owner_checkpoint', checkpointId: checkpoint.checkpointId } } };
  }

  async readFacts(
    scope: IncidentScope,
    generatedAt: string,
    owner: ReportIncidentOwnerReader,
  ): Promise<ReportIncidentFactsWithSnapshot> {
    if (scope.to <= scope.from) throw new Error('Incident facts require a non-empty time range');
    scope = { ...scope, timezone: normalizeTimezone(scope.timezone) };
    await this.synchronize(scope.tenantId, owner);
    await this.ensureTimezoneBuckets(scope.tenantId, scope.timezone);
    const snapshot = await this.readProjection(scope);
    const facts = deriveReportIncidentFacts({
      events: snapshot.events,
      generatedAt,
      journalCursor: {
        fromRevision: snapshot.baselineRevision ?? 0,
        throughRevision: snapshot.ownerRevision,
        baselineComplete: snapshot.baselineComplete,
      },
      scope,
    });
    const recoveredBucketMismatch =
      snapshot.bucketRevision !== snapshot.ownerRevision ||
      snapshot.bucketContractVersion !== SOURCE_CONTRACT_VERSION;
    if (!recoveredBucketMismatch) {
      const hourly = resolvePeriodBuckets(
        snapshot.bucketRows,
        snapshot.events,
        scope,
        HOUR_MS,
        'hour',
      );
      const daily = resolvePeriodBuckets(
        snapshot.bucketRows,
        snapshot.events,
        scope,
        DAY_MS,
        'day',
      );
      facts.hourly = hourly.buckets;
      facts.daily = daily.buckets;
    }
    return materializeReportIncidentFacts(facts, scope, {
      source: 'alerts.incidents.changes.page.v2',
      schemaVersion: 'reports.incident-summary.v2',
      capturedAt: snapshot.capturedAt ?? generatedAt,
      sourceContractVersion: SOURCE_CONTRACT_VERSION,
      freshness: {
        status: recoveredBucketMismatch ? 'recomputed' : 'current',
        checkedAt: generatedAt,
        ownerRevision: snapshot.ownerRevision,
        ...(recoveredBucketMismatch
          ? { recoveryReason: 'bucket_projection_mismatch' as const }
          : {}),
      },
      missingData: snapshot.baselineComplete ? [] : ['alerts_baseline_incomplete'],
      identityEvidence:reportIncidentIdentityEvidence(snapshot.events,scope,SOURCE_CONTRACT_VERSION,facts.journalCursor),
    });
  }

  private async synchronize(tenantId: string, owner: ReportIncidentOwnerReader) {
    for (let recovery = 0; recovery < 3; recovery += 1) {
      let cursor = await this.cursorModel.findOne({ tenantId }).lean().exec();
      // ponytail: refresh the owner snapshot while an old/incomplete baseline is reported; use a
      // lightweight completeness endpoint if repeated incomplete tenants make this scan costly.
      if (!cursor || cursor.sourceContractVersion !== SOURCE_CONTRACT_VERSION || cursor.resetRequired || cursor.baselineComplete === false) {
        const reset = await this.recoverFromSnapshot(tenantId, owner);
        if (!reset) continue;
        cursor = await this.cursorModel.findOne({ tenantId }).lean().exec();
      }
      if (!cursor) throw new Error('Reports incident projection cursor is unavailable');

      let afterRevision = cursor.ownerRevision;
      let throughRevision: number | undefined;
      let restartFromSnapshot = false;
      for (let pageNumber = 0; pageNumber < MAX_SYNC_PAGES; pageNumber += 1) {
        const page = ReportIncidentChangePageSchema.parse(
          await owner.readPage({
            tenantId,
            afterRevision,
            limit: OWNER_PAGE_SIZE,
            ...(throughRevision === undefined ? {} : { throughRevision }),
          }),
        );
        this.requireOwnerContract(page.sourceContractVersion);
        if (page.resetRequired) {
          await this.markResetRequired(tenantId);
          restartFromSnapshot = true;
          break;
        }
        if (page.afterRevision !== afterRevision) {
          await this.markResetRequired(tenantId);
          restartFromSnapshot = true;
          break;
        }
        if (page.events.some((event) => event.tenantId !== tenantId)) {
          throw new Error('Alerts returned an incident change from another tenant');
        }
        if (throughRevision === undefined) throughRevision = page.highWatermark;
        if (page.highWatermark !== throughRevision) {
          throw new Error('Alerts change watermark changed during Reports sync');
        }
        const expectedNext = page.events.at(-1)?.revision ?? afterRevision;
        if (
          page.events.some((event, index) => event.revision !== afterRevision + index + 1) ||
          page.nextCursor !== expectedNext ||
          page.nextCursor > throughRevision ||
          (page.hasMore && page.nextCursor <= afterRevision) ||
          (!page.hasMore && page.nextCursor < throughRevision)
        ) {
          await this.markResetRequired(tenantId);
          restartFromSnapshot = true;
          break;
        }
        if (page.events.length) {
          let applied: boolean;
          try {
            applied = await this.applyPage(tenantId, afterRevision, page.events);
          } catch {
            await this.markResetRequired(tenantId);
            restartFromSnapshot = true;
            break;
          }
          if (!applied) {
            restartFromSnapshot = true;
            break;
          }
        }
        afterRevision = page.nextCursor;
        if (!page.hasMore) return;
        if (pageNumber === MAX_SYNC_PAGES - 1) {
          throw new Error('Alerts change journal exceeded the Reports sync safety bound');
        }
      }
      if (!restartFromSnapshot) return;
    }
    const cursor = await this.cursorModel.findOne({ tenantId }).lean().exec();
    if (!cursor || cursor.resetRequired) {
      throw new Error(
        'Alerts incident changes require snapshot recovery; Reports remains reset-required',
      );
    }
    throw new Error('Reports incident projection changed concurrently; retry the report run');
  }

  /** Returns false when a concurrent sync advanced the cursor before this page committed. */
  private async applyPage(
    tenantId: string,
    afterRevision: number,
    events: ReportIncidentChange[],
  ): Promise<boolean> {
    return this.withTransaction(async (session) => {
      const cursor = await this.cursorModel.findOne({ tenantId }).session(session).lean().exec();
      if (!cursor || cursor.sourceContractVersion !== SOURCE_CONTRACT_VERSION || cursor.ownerRevision !== afterRevision || cursor.resetRequired) return false;
      const bucketCursors = await this.bucketCursorModel
        .find({ tenantId })
        .session(session)
        .lean()
        .exec();
      for (const event of events) {
        const receipt = await this.mutationModel
          .findOne({ tenantId, eventId: event.eventId })
          .session(session)
          .lean()
          .exec();
        if (receipt) {
          if (receipt.revision !== event.revision) {
            throw new Error('Reports incident mutation identity was reused at another revision');
          }
          throw new Error('Reports cursor is behind an already-applied incident mutation');
        }
        const current = await this.detectionModel
          .findOne({ tenantId, sourceEventId: event.sourceEventId })
          .session(session)
          .lean()
          .exec();
        assertBeforeMatches(current, event);
        for (const bucketCursor of bucketCursors) {
          if (
            bucketCursor.sourceRevision !== afterRevision ||
            bucketCursor.sourceContractVersion !== SOURCE_CONTRACT_VERSION
          ) {
            continue;
          }
          if (event.before) {
            await this.applyBucketDelta(tenantId, bucketCursor.timezone, event.before, -1, session);
          }
          if (event.after) {
            await this.applyBucketDelta(tenantId, bucketCursor.timezone, event.after, 1, session);
          }
        }
        if (event.after) {
          await this.detectionModel
            .replaceOne(
              { tenantId, sourceEventId: event.sourceEventId },
              { tenantId, ...event.after },
              { upsert: true, session },
            )
            .exec();
        } else {
          await this.detectionModel
            .deleteOne({ tenantId, sourceEventId: event.sourceEventId }, { session })
            .exec();
        }
        await this.mutationModel.create(
          [{ tenantId, eventId: event.eventId, revision: event.revision }],
          { session },
        );
      }
      const last = events.at(-1);
      if (!last) return true;
      const updated = await this.cursorModel
        .updateOne(
          { tenantId, ownerRevision: afterRevision },
          { $set: { ownerRevision: last.revision } },
          { session },
        )
        .exec();
      if (updated.modifiedCount !== 1) return false;
      await this.bucketCursorModel
        .updateMany(
          {
            tenantId,
            sourceRevision: afterRevision,
            sourceContractVersion: SOURCE_CONTRACT_VERSION,
          },
          { $set: { sourceRevision: last.revision } },
          { session },
        )
        .exec();
      return true;
    });
  }

  /** Replaces the projection from an Alerts-owned snapshot pinned to its cursor revision. */
  private async recoverFromSnapshot(tenantId: string, owner: ReportIncidentOwnerReader) {
    const snapshot = await this.readOwnerSnapshot(tenantId, owner);
    this.requireOwnerContract(snapshot.sourceContractVersion);
    if (snapshot.tenantId !== tenantId) {
      throw new Error('Alerts returned an incident snapshot for another tenant');
    }
    if (snapshot.overflow || snapshot.resetRequired) {
      await this.markResetRequired(tenantId);
      throw new Error('Alerts incident snapshot exceeded its safe recovery bound');
    }
    const applied = await this.withTransaction(async (session) => {
      const current = await this.cursorModel.findOne({ tenantId }).session(session).lean().exec();
      if (current?.sourceContractVersion === SOURCE_CONTRACT_VERSION && current.ownerRevision > snapshot.throughRevision) return false;
      await this.detectionModel.deleteMany({ tenantId }, { session }).exec();
      await this.mutationModel.deleteMany({ tenantId }, { session }).exec();
      await this.bucketModel.deleteMany({ tenantId }, { session }).exec();
      await this.bucketCursorModel
        .updateMany({ tenantId }, { $set: { sourceRevision: -1 } }, { session })
        .exec();
      for (let offset = 0; offset < snapshot.detections.length; offset += OWNER_PAGE_SIZE) {
        await this.detectionModel.insertMany(
          snapshot.detections.slice(offset, offset + OWNER_PAGE_SIZE).map((detection) => ({ tenantId, ...detection })),
          { session, ordered: true },
        );
      }
      await this.cursorModel
        .updateOne(
          { tenantId },
          {
            $set: {
              ownerRevision: snapshot.throughRevision,
              baselineRevision: snapshot.throughRevision,
              baselineComplete: snapshot.baselineComplete,
              resetRequired: false,
              snapshotCapturedAt: snapshot.capturedAt,
              sourceContractVersion: SOURCE_CONTRACT_VERSION,
            },
          },
          { upsert: true, session },
        )
        .exec();
      return true;
    });
    return applied;
  }

  private async readOwnerSnapshot(tenantId: string, owner: ReportIncidentOwnerReader) {
    const original = AlertsIncidentSnapshotSchema.parse(await owner.readSnapshot(tenantId));
    this.requireOwnerContract(original.sourceContractVersion);
    if (original.tenantId !== tenantId) throw new Error('Alerts returned an incident snapshot for another tenant');
    if (!original.overflow || !owner.readSnapshotPage) return original;
    let pinned: ReturnType<typeof AlertsIncidentSnapshotPageSchema.parse> | undefined;
    let afterId: string | undefined;
    const detections: typeof original.detections = [];
    const identities = new Set<string>();
    for (let pageNumber = 0; pageNumber < MAX_SNAPSHOT_RECOVERY_PAGES; pageNumber += 1) {
      const page = AlertsIncidentSnapshotPageSchema.parse(await owner.readSnapshotPage({
        tenantId, limit: OWNER_PAGE_SIZE, ...(afterId ? { afterId } : {}),
        ...(pinned ? { throughRevision: pinned.throughRevision, capturedAt: pinned.capturedAt } : {}),
      }));
      this.requireOwnerContract(page.sourceContractVersion);
      if (page.tenantId !== tenantId || page.overflow || page.resetRequired ||
        page.linkedAlerts > page.totalAlerts || page.linkedAlerts > MAX_SNAPSHOT_RECOVERY_PAGES * OWNER_PAGE_SIZE ||
        page.baselineComplete !== (page.linkedAlerts === page.totalAlerts) ||
        (pinned && (page.throughRevision !== pinned.throughRevision || page.capturedAt !== pinned.capturedAt ||
          page.totalAlerts !== pinned.totalAlerts || page.linkedAlerts !== pinned.linkedAlerts ||
          page.baselineComplete !== pinned.baselineComplete))) {
        throw new Error('Alerts snapshot page changed or is incomplete during Reports recovery');
      }
      pinned ??= page;
      for (const detection of page.detections) {
        if (identities.has(detection.sourceEventId)) throw new Error('Alerts snapshot page repeated an owner identity');
        identities.add(detection.sourceEventId);
        detections.push(detection);
      }
      if (detections.length > pinned.linkedAlerts) throw new Error('Alerts snapshot page exceeded its declared count');
      if (!page.hasMore) {
        if (page.nextCursor !== null || detections.length !== pinned.linkedAlerts) {
          throw new Error('Alerts snapshot page ended before its declared count');
        }
        return AlertsIncidentSnapshotSchema.parse({ ...pinned, detections });
      }
      if (!page.detections.length || !page.nextCursor || (afterId && page.nextCursor <= afterId)) {
        throw new Error('Alerts snapshot page cursor did not advance');
      }
      afterId = page.nextCursor;
    }
    throw new Error('Alerts incident snapshot exceeded the Reports paginated recovery bound');
  }

  private async markResetRequired(tenantId: string) {
    await this.cursorModel
      .updateOne({ tenantId }, { $set: { resetRequired: true } }, { upsert: true })
      .exec();
  }

  private requireOwnerContract(version: string | undefined) {
    if (version !== SOURCE_CONTRACT_VERSION) throw new Error('Alerts incident owner contract is unknown or incompatible');
  }

  private async readProjection(scope: IncidentScope) {
    return this.withTransaction(async (session) => {
      const cursor = await this.cursorModel
        .findOne({ tenantId: scope.tenantId })
        .session(session)
        .lean()
        .exec();
      if (!cursor || cursor.sourceContractVersion !== SOURCE_CONTRACT_VERSION || cursor.resetRequired) {
        throw new Error('Reports incident projection is not synchronized');
      }
      const match: Record<string, unknown> = {
        tenantId: scope.tenantId,
        occurredAt: { $gte: scope.from, $lt: scope.to },
      };
      if (scope.siteId !== 'all') {
        match.$or = [{ siteId: scope.siteId }, { cameraId: { $in: scope.cameraIds } }];
      }
      const detections = await this.detectionModel
        .find(match)
        .sort({ occurredAt: 1, sourceEventId: 1 })
        .session(session)
        .lean()
        .exec();
      const bucketMatch: Record<string, unknown> = {
        tenantId: scope.tenantId,
        metric: METRIC,
        timezone: scope.timezone,
        sourceContractVersion: SOURCE_CONTRACT_VERSION,
        from: {
          $gte: getReportIncidentBucketBounds(scope.from, scope.timezone, 'day').from,
          $lt: scope.to,
        },
      };
      if (scope.siteId !== 'all') {
        bucketMatch.$or = [{ siteId: scope.siteId }, { cameraId: { $in: scope.cameraIds } }];
      }
      const bucketRows = await this.bucketModel.find(bucketMatch).session(session).lean().exec();
      const bucketCursor = await this.bucketCursorModel
        .findOne({ tenantId: scope.tenantId, timezone: scope.timezone })
        .session(session)
        .lean()
        .exec();
      return {
        ownerRevision: cursor.ownerRevision,
        baselineRevision: cursor.baselineRevision ?? 0,
        baselineComplete: cursor.baselineComplete,
        capturedAt: cursor.snapshotCapturedAt,
        events: detections.map((detection) => ({
          tenantId: scope.tenantId,
          sourceEventId: detection.sourceEventId,
          incidentId: detection.incidentId,
          occurredAt: detection.occurredAt,
          cameraId: detection.cameraId,
          ...(detection.siteId ? { siteId: detection.siteId } : {}),
          ...(detection.floorId ? { floorId: detection.floorId } : {}),
          ...(detection.floorName ? { floorName: detection.floorName } : {}),
          ...(detection.zoneId ? { zoneId: detection.zoneId } : {}),
          ...(detection.zoneName ? { zoneName: detection.zoneName } : {}),
          type: detection.type,
          ...(detection.category ? { category: detection.category } : {}),
          severity: detection.severity,
        })),
        bucketRows,
        bucketRevision: bucketCursor?.sourceRevision ?? -1,
        bucketContractVersion: bucketCursor?.sourceContractVersion,
      };
    });
  }

  private async applyBucketDelta(
    tenantId: string,
    timezone: string,
    facts: ReportIncidentChange['before'],
    delta: -1 | 1,
    session: ClientSession,
  ) {
    if (!facts) return;
    for (const key of bucketKeys(tenantId, timezone, facts)) {
      if (delta > 0) {
        await this.bucketModel
          .updateOne(
            key,
            { $inc: { detectionCount: 1 }, $setOnInsert: key },
            { upsert: true, session },
          )
          .exec();
        continue;
      }
      const current = await this.bucketModel.findOne(key).session(session).lean().exec();
      if (!current || current.detectionCount < 1) {
        throw new Error('Reports incident bucket is missing the detection being removed');
      }
      if (current.detectionCount === 1) {
        await this.bucketModel.deleteOne(key, { session }).exec();
      } else {
        await this.bucketModel.updateOne(key, { $inc: { detectionCount: -1 } }, { session }).exec();
      }
    }
  }

  private async ensureTimezoneBuckets(tenantId: string, timezone: string) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const cursor = await this.cursorModel.findOne({ tenantId }).lean().exec();
      if (!cursor || cursor.sourceContractVersion !== SOURCE_CONTRACT_VERSION || cursor.resetRequired) {
        throw new Error('Reports incident projection is not synchronized');
      }
      const bucketCursor = await this.bucketCursorModel
        .findOne({ tenantId, timezone })
        .lean()
        .exec();
      if (
        bucketCursor?.sourceRevision === cursor.ownerRevision &&
        bucketCursor.sourceContractVersion === SOURCE_CONTRACT_VERSION
      ) {
        return;
      }
      await this.withTransaction(async (session) => {
        const current = await this.cursorModel.findOne({ tenantId }).session(session).lean().exec();
        if (!current || current.sourceContractVersion !== SOURCE_CONTRACT_VERSION || current.resetRequired) {
          throw new Error('Reports incident projection is not synchronized');
        }
        const detections = await this.detectionModel
          .find({ tenantId })
          .session(session)
          .lean()
          .exec();
        await this.bucketModel.deleteMany({ tenantId, timezone }, { session }).exec();
        const rows = snapshotBucketRows(
          tenantId,
          timezone,
          detections.map((detection) => ({
            sourceEventId: detection.sourceEventId,
            incidentId: detection.incidentId,
            occurredAt: detection.occurredAt,
            cameraId: detection.cameraId,
            ...(detection.siteId ? { siteId: detection.siteId } : {}),
            ...(detection.floorId ? { floorId: detection.floorId } : {}),
            ...(detection.floorName ? { floorName: detection.floorName } : {}),
            ...(detection.zoneId ? { zoneId: detection.zoneId } : {}),
            ...(detection.zoneName ? { zoneName: detection.zoneName } : {}),
            type: detection.type,
            ...(detection.category ? { category: detection.category } : {}),
            severity: detection.severity,
          })),
        );
        for (let offset = 0; offset < rows.length; offset += OWNER_PAGE_SIZE) {
          await this.bucketModel.insertMany(rows.slice(offset, offset + OWNER_PAGE_SIZE), { session, ordered: true });
        }
        await this.bucketCursorModel
          .updateOne(
            { tenantId, timezone },
            {
              $set: {
                tenantId,
                timezone,
                sourceRevision: current.ownerRevision,
                sourceContractVersion: SOURCE_CONTRACT_VERSION,
              },
            },
            { upsert: true, session },
          )
          .exec();
      });
    }
    const cursor = await this.cursorModel.findOne({ tenantId }).lean().exec();
    const bucketCursor = await this.bucketCursorModel.findOne({ tenantId, timezone }).lean().exec();
    if (
      !cursor ||
      cursor.sourceContractVersion !== SOURCE_CONTRACT_VERSION ||
      cursor.resetRequired ||
      bucketCursor?.sourceRevision !== cursor.ownerRevision ||
      bucketCursor.sourceContractVersion !== SOURCE_CONTRACT_VERSION
    ) {
      throw new Error('Reports incident buckets changed concurrently; retry the report run');
    }
  }

  private async withTransaction<T>(operation: (session: ClientSession) => Promise<T>) {
    const connection = this.cursorModel.db;
    const session = await connection.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        result = await operation(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }
}

function assertBeforeMatches(
  current: (Record<string, unknown> & { sourceEventId: string }) | null,
  event: ReportIncidentChange,
) {
  if (event.before === null) {
    if (current) throw new Error('Alerts create change conflicts with the Reports projection');
    return;
  }
  if (!current) throw new Error('Alerts correction references a missing Reports detection');
  const fields = [
    'sourceEventId',
    'incidentId',
    'occurredAt',
    'cameraId',
    'siteId',
    'floorId',
    'floorName',
    'zoneId',
    'zoneName',
    'type',
    'category',
    'severity',
  ];
  for (const field of fields) {
    const expected = event.before[field as keyof typeof event.before];
    const actual = current[field];
    if ((expected ?? undefined) !== (actual ?? undefined)) {
      throw new Error(`Alerts ${event.operation} before facts disagree at ${field}`);
    }
  }
}

function normalizeTimezone(value: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Incident facts require an explicit report timezone');
  }
  return new Intl.DateTimeFormat('en-US', { timeZone: value.trim() }).resolvedOptions().timeZone;
}

function bucketKeys(
  tenantId: string,
  timezone: string,
  facts: NonNullable<ReportIncidentChange['before']>,
) {
  const dimensions = {
    cameraId: facts.cameraId,
    ...(facts.floorId ? { floorId: facts.floorId } : {}),
    ...(facts.floorName ? { floorName: facts.floorName } : {}),
    ...(facts.zoneId ? { zoneId: facts.zoneId } : {}),
    ...(facts.zoneName ? { zoneName: facts.zoneName } : {}),
    ...(facts.category ? { category: facts.category } : {}),
    type: facts.type,
    severity: facts.severity,
  };
  const dimensionsKey = JSON.stringify(dimensions);
  return (['hour', 'day'] as const).map((period) => {
    const bounds = getReportIncidentBucketBounds(facts.occurredAt, timezone, period);
    return {
      tenantId,
      siteId: facts.siteId ?? 'unknown',
      cameraId: facts.cameraId,
      timezone,
      period,
      from: bounds.from,
      to: bounds.to,
      metric: METRIC,
      dimensions,
      dimensionsKey,
      incidentId: facts.incidentId,
      sourceContractVersion: SOURCE_CONTRACT_VERSION,
    };
  });
}

function snapshotBucketRows(
  tenantId: string,
  timezone: string,
  detections: Array<NonNullable<ReportIncidentChange['before']>>,
) {
  const rows = new Map<
    string,
    ReturnType<typeof bucketKeys>[number] & { detectionCount: number }
  >();
  for (const detection of detections) {
    for (const key of bucketKeys(tenantId, timezone, detection)) {
      const identity = JSON.stringify(key);
      const current = rows.get(identity);
      if (current) current.detectionCount += 1;
      else rows.set(identity, { ...key, detectionCount: 1 });
    }
  }
  return [...rows.values()];
}

function summarizePersistedBucketRows(
  rows: Array<{
    from: number;
    to: number;
    incidentId: string;
    detectionCount: number;
    period: string;
  }>,
  period: 'hour' | 'day',
) {
  const grouped = new Map<number, { to: number; incidents: Set<string>; detectionCount: number }>();
  for (const row of rows) {
    if (row.period !== period) continue;
    const bucket = grouped.get(row.from) ?? {
      to: row.to,
      incidents: new Set<string>(),
      detectionCount: 0,
    };
    bucket.incidents.add(row.incidentId);
    bucket.detectionCount += row.detectionCount;
    grouped.set(row.from, bucket);
  }
  return new Map(
    [...grouped.entries()].map(([from, bucket]) => [
      from,
      {
        from,
        to: bucket.to,
        incidentCount: bucket.incidents.size,
        detectionCount: bucket.detectionCount,
      },
    ]),
  );
}

function resolvePeriodBuckets(
  persistedRows: Array<{
    from: number;
    to: number;
    incidentId: string;
    detectionCount: number;
    period: string;
  }>,
  events: ReportIncidentMetricEvent[],
  scope: IncidentScope,
  duration: number,
  period: 'hour' | 'day',
) {
  const edgeEvents = events.filter((event) => {
    const bounds = getReportIncidentBucketBounds(event.occurredAt, scope.timezone, period);
    return bounds.from < scope.from || bounds.to > scope.to;
  });
  const edgeBuckets = new Map(
    deriveReportIncidentBuckets(edgeEvents, duration, scope.timezone).map((bucket) => [
      bucket.from,
      bucket,
    ]),
  );
  const persisted = summarizePersistedBucketRows(persistedRows, period);
  const result = new Map<
    number,
    { from: number; to: number; incidentCount: number; detectionCount: number }
  >();
  for (const start of new Set([...edgeBuckets.keys(), ...persisted.keys()])) {
    const bucketBounds = getReportIncidentBucketBounds(start, scope.timezone, period);
    const fullyCovered = start >= scope.from && bucketBounds.to <= scope.to;
    const selected = fullyCovered ? persisted.get(start) : edgeBuckets.get(start);
    if (selected) result.set(start, selected);
  }
  return {
    buckets: [...result.values()].sort((left, right) => left.from - right.from),
  };
}
