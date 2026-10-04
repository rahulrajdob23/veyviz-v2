import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AlertEntity } from '../models/alert.model';
import {
  AlertIncidentDetectionFacts,
  AlertsIncidentChangeCursorEntity,
  AlertsIncidentChangeEntity,
  AlertIncidentChangeOperation,
} from '../models/alerts-incident-change.model';

const ALERTS_INCIDENT_SNAPSHOT_BATCH_SIZE = 250;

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
  >,
  sourceEventId: string,
  incidentId = alert.incidentId,
): AlertIncidentDetectionFacts {
  if (!incidentId?.trim())
    throw new BadRequestException('incidentId is required');
  return {
    sourceEventId,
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
  };
}

export type AppendAlertsIncidentChangeInput = {
  tenantId: string;
  sourceEventId: string;
  operation: AlertIncidentChangeOperation;
  before: AlertIncidentDetectionFacts | null;
  after: AlertIncidentDetectionFacts | null;
};

export type AlertsIncidentChangePage = {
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
  ) {}

  async onModuleInit() {
    await Promise.all([
      this.eventModel.createIndexes(),
      this.cursorModel.createIndexes(),
    ]);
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
      return {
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
    return {
      events,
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
      tenantId: string;
      throughRevision: number;
      capturedAt: string;
      detections: AlertIncidentDetectionFacts[];
      totalAlerts: number;
      baselineComplete: boolean;
      overflow: boolean;
      resetRequired: boolean;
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
          const throughRevision = cursor?.revision ?? 0;
          const detections: AlertIncidentDetectionFacts[] = [];
          const rows = this.alertModel
            .find({
              tenantId,
              incidentId: { $type: 'string', $regex: /\S/ },
            })
            .select({
              _id: 1, id: 1, incidentId: 1, ts: 1, cameraId: 1, siteId: 1,
              floorId: 1, floorName: 1, zoneId: 1, zoneName: 1,
              type: 1, category: 1, severity: 1,
            })
            .sort({ ts: 1, _id: 1 })
            .session(session)
            .lean()
            .cursor({ batchSize: ALERTS_INCIDENT_SNAPSHOT_BATCH_SIZE });
          for await (const row of rows) {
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
            detections.push({
              sourceEventId,
              incidentId: row.incidentId,
              occurredAt: Number(row.ts),
              cameraId: row.cameraId,
              ...(row.siteId ? { siteId: row.siteId } : {}),
              ...(row.floorId ? { floorId: row.floorId } : {}),
              ...(row.floorName ? { floorName: row.floorName } : {}),
              ...(row.zoneId ? { zoneId: row.zoneId } : {}),
              ...(row.zoneName ? { zoneName: row.zoneName } : {}),
              type: row.type,
              ...(row.category ? { category: row.category } : {}),
              severity: row.severity,
            });
          }
          const overflow = false;
          result = {
            tenantId,
            throughRevision,
            capturedAt: new Date().toISOString(),
            detections,
            totalAlerts,
            baselineComplete:
              !overflow && linkedAlerts === totalAlerts && unlinkedAlerts === 0,
            overflow,
            resetRequired: overflow,
          };
        },
        { readConcern: { level: 'snapshot' }, readPreference: 'primary' },
      );
      return result;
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
