import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import {
  AlertsIncidentJournalCursorEntity,
  AlertsIncidentJournalEntity,
} from '../models/alerts-incident-journal.model';

export type AppendAlertsIncidentJournalInput = {
  tenantId: string;
  sourceEventId: string;
  incidentId: string;
  occurredAt: number;
  cameraId: string;
  ledgerCameraId?: string;
  siteId?: string;
  floorId?: string;
  floorName?: string;
  zoneId?: string;
  zoneName?: string;
  type: string;
  category?: string;
  severity: string;
  testReplay?: boolean;
  actorId?: string;
  action?: string;
  ledgerFactDigest?: string;
  evidenceRefs?: Record<string, string>;
};

export type AlertsIncidentJournalPage = {
  events: AlertsIncidentJournalEntity[];
  afterRevision: number;
  nextCursor: number;
  highWatermark: number;
  retainedFromRevision: number;
  hasMore: boolean;
  resetRequired: boolean;
};

@Injectable()
export class AlertsIncidentJournalService {
  constructor(
    @InjectModel(AlertsIncidentJournalEntity.name)
    private readonly eventModel: Model<AlertsIncidentJournalEntity>,
    @InjectModel(AlertsIncidentJournalCursorEntity.name)
    private readonly cursorModel: Model<AlertsIncidentJournalCursorEntity>,
  ) {}

  ownerConnection() { return this.eventModel.db; }

  sharesConnection(connection: unknown) {
    return this.eventModel.db === connection && this.cursorModel.db === connection;
  }

  async readIncidentLedgerFacts(tenantId: string, incidentId: string, cameraId: string) {
    const rows = await this.eventModel.find({ tenantId, incidentId, cameraId, ledgerFactDigest: { $type: 'string' },
      type: { $in: ['operations.ledger.task.transition.v1', 'operations.ledger.action.overdue.v1', 'operations.ledger.task.acceptance-overdue.v1'] } })
      .sort({ revision: -1 }).limit(50).maxTimeMS(5000).lean().exec();
    return rows.reverse().map(row => ({ id: row.sourceEventId, occurredAt: row.occurredAt,
      action: row.action, actorId: row.actorId,
      ...(row.type==='operations.ledger.task.acceptance-overdue.v1'?{deadlineKind:'acceptance' as const}:row.type==='operations.ledger.action.overdue.v1'?{deadlineKind:'attendance' as const}:{}),
      ...(row.ledgerCameraId ? { ledgerCameraId: row.ledgerCameraId } : {}), hasEvidence: Boolean(row.evidenceRefs && Object.keys(row.evidenceRefs).length) }));
  }

  async append(input: AppendAlertsIncidentJournalInput) {
    const tenantId = this.requireText(input.tenantId, 'tenantId');
    const sourceEventId = this.requireText(
      input.sourceEventId,
      'sourceEventId',
    );
    const existing = await this.findSourceEvent(tenantId, sourceEventId);
    if (existing) return { created: false, event: existing };

    const session = await this.eventModel.db.startSession();
    let event: AlertsIncidentJournalEntity | undefined;
    let created = false;
    try {
      await session.withTransaction(async () => {
        const result = await this.appendInSession(
          { ...input, tenantId, sourceEventId },
          session,
        );
        event = result.event;
        created = result.created;
      });
      if (!event)
        throw new Error('Incident journal transaction returned no event');
      return { created, event };
    } catch (error) {
      if (!this.isDuplicateKey(error)) throw error;
      const winner = await this.findSourceEvent(tenantId, sourceEventId);
      if (winner) return { created: false, event: winner };
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async appendInSession(
    input: AppendAlertsIncidentJournalInput,
    session: ClientSession,
  ) {
    const tenantId = this.requireText(input.tenantId, 'tenantId');
    const sourceEventId = this.requireText(
      input.sourceEventId,
      'sourceEventId',
    );
    const occurredAt = Number(input.occurredAt);
    if (!Number.isFinite(occurredAt)) {
      throw new BadRequestException('occurredAt must be a finite timestamp');
    }
    const existing = await this.eventModel
      .findOne({ tenantId, sourceEventId })
      .session(session)
      .lean()
      .exec();
    if (existing) return { created: false, event: existing };

    const cursor = await this.cursorModel
      .findOneAndUpdate(
        { tenantId },
        { $inc: { revision: 1 } },
        { upsert: true, new: true, session, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();
    if (!cursor) throw new Error('Incident journal revision was not allocated');
    const [created] = await this.eventModel.create(
      [
        {
          tenantId,
          revision: cursor.revision,
          sourceEventId,
          incidentId: this.requireText(input.incidentId, 'incidentId'),
          occurredAt,
          cameraId: this.requireText(input.cameraId, 'cameraId'),
          ...(input.ledgerCameraId ? { ledgerCameraId: this.requireText(input.ledgerCameraId, 'ledgerCameraId') } : {}),
          ...(input.siteId ? { siteId: input.siteId } : {}),
          ...(input.floorId ? { floorId: input.floorId } : {}),
          ...(input.floorName ? { floorName: input.floorName } : {}),
          ...(input.zoneId ? { zoneId: input.zoneId } : {}),
          ...(input.zoneName ? { zoneName: input.zoneName } : {}),
          type: this.requireText(input.type, 'type'),
          ...(input.category ? { category: input.category } : {}),
          severity: this.requireText(input.severity, 'severity'),
          ...(input.testReplay === true ? { testReplay: true } : {}),
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.action ? { action: input.action } : {}),
          ...(input.ledgerFactDigest ? { ledgerFactDigest: input.ledgerFactDigest } : {}),
          ...(input.evidenceRefs ? { evidenceRefs: input.evidenceRefs } : {}),
        },
      ],
      { session },
    );
    return { created: true, event: created.toObject() };
  }

  async readPage(
    tenantIdValue: unknown,
    afterRevisionValue = 0,
    limitValue = 100,
    throughRevisionValue?: number,
  ) {
    const tenantId = this.requireText(tenantIdValue, 'tenantId');
    const afterRevision = Number(afterRevisionValue);
    if (!Number.isSafeInteger(afterRevision) || afterRevision < 0) {
      throw new BadRequestException(
        'afterRevision must be a nonnegative integer',
      );
    }
    const limit = Math.max(
      1,
      Math.min(250, Math.trunc(Number(limitValue) || 100)),
    );
    const cursor = await this.cursorModel.findOne({ tenantId }).lean().exec();
    const currentRevision = cursor?.revision ?? 0;
    const highWatermark =
      throughRevisionValue === undefined
        ? currentRevision
        : Number(throughRevisionValue);
    if (
      !Number.isSafeInteger(highWatermark) ||
      highWatermark < 0 ||
      highWatermark > currentRevision
    ) {
      throw new BadRequestException(
        'throughRevision must be within the current journal',
      );
    }
    if (afterRevision > highWatermark) {
      throw new BadRequestException(
        'afterRevision is beyond the requested journal watermark',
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
      } satisfies AlertsIncidentJournalPage;
    }

    const rows = await this.eventModel
      .find({ tenantId, revision: { $gt: afterRevision, $lte: highWatermark } })
      .sort({ revision: 1 })
      .limit(limit + 1)
      .lean()
      .exec();
    const hasMore = rows.length > limit;
    const events = rows.slice(0, limit) as AlertsIncidentJournalEntity[];
    const pageEndRevision = events.at(-1)?.revision ?? afterRevision;
    const gapIndex = events.findIndex(
      (event, index) => event.revision !== afterRevision + index + 1,
    );
    const hasMissingTail = !hasMore && pageEndRevision < highWatermark;
    if (
      gapIndex >= 0 ||
      hasMissingTail ||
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
      } satisfies AlertsIncidentJournalPage;
    }
    return {
      events,
      afterRevision,
      nextCursor: events.at(-1)?.revision ?? afterRevision,
      highWatermark,
      retainedFromRevision,
      hasMore,
      resetRequired: false,
    } satisfies AlertsIncidentJournalPage;
  }

  private findSourceEvent(tenantId: string, sourceEventId: string) {
    return this.eventModel.findOne({ tenantId, sourceEventId }).lean().exec();
  }

  private requireText(value: unknown, name: string) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new BadRequestException(`${name} is required`);
    }
    return value.trim();
  }

  private isDuplicateKey(error: unknown) {
    return (error as { code?: number } | null)?.code === 11000;
  }
}
