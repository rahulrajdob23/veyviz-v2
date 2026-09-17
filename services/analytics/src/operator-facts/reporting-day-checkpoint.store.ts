import { createHash } from 'node:crypto';
import { mongo, type Connection } from 'mongoose';
import {
  EXACT_CROSSING_COLLECTION,
  EXACT_CROSSING_FORMAT,
  type CrossingAssignment,
} from '../operator-first/exact-crossing-ledger';

export const REPORTING_DAY_CHECKPOINT_FORMAT = 'operator-first.reporting-day-checkpoint.v1';

export type ReportingDayCheckpointErrorCode =
  | 'invalid_input'
  | 'content_conflict'
  | 'late_event'
  | 'persistence_unavailable'
  | 'unsafe_total';

export class ReportingDayCheckpointError extends Error {
  constructor(
    readonly code: ReportingDayCheckpointErrorCode,
    readonly retryable = false,
  ) {
    super(`Reporting day checkpoint: ${code}`);
    this.name = 'ReportingDayCheckpointError';
  }
}

export type ReportingDayCheckpointScope = {
  tenantId: string;
  siteId: string;
  boundarySetId: string;
  assignments: CrossingAssignment[];
  timePolicyVersion: number;
  ianaTimezone: string;
  businessDayStartsAt: string;
  approvalConfirmedBy: string;
  approvalConfirmedAt: string;
  baselineValue: number;
  baselineAt: string;
};

export type ReportingDayCheckpoint = ReportingDayCheckpointScope & {
  businessDate: string;
  checkpointAt: string;
  previousCheckpointAt: string;
  startingBalance: number;
  openingBalance: number;
  acceptedEvents: number;
  entryCrossings: number;
  exitCrossings: number;
  evidenceObservedAt: string;
  exactMethodVersion: string;
};

export type ReportingDayCheckpointPort = {
  readLatest(
    scope: ReportingDayCheckpointScope,
    atOrBefore: string,
  ): Promise<ReportingDayCheckpoint | null>;
  seal(checkpoint: ReportingDayCheckpoint): Promise<ReportingDayCheckpoint>;
};

type CheckpointDocument = Omit<
  ReportingDayCheckpoint,
  | 'checkpointAt'
  | 'previousCheckpointAt'
  | 'evidenceObservedAt'
  | 'startingBalance'
  | 'openingBalance'
  | 'acceptedEvents'
  | 'entryCrossings'
  | 'exitCrossings'
> & {
  _id: string;
  recordKind: 'reporting_day_checkpoint';
  format: typeof REPORTING_DAY_CHECKPOINT_FORMAT;
  chainId: string;
  checkpointAt: Date;
  previousCheckpointAt: Date;
  evidenceObservedAt: Date;
  startingBalance: mongo.Long | number;
  openingBalance: mongo.Long | number;
  acceptedEvents: mongo.Long | number;
  entryCrossings: mongo.Long | number;
  exitCrossings: mongo.Long | number;
  canonicalContent: string;
  contentDigest: string;
  createdAt: Date;
};

type CheckpointLimits = {
  maxIdentityBytes: number;
  maxAssignments: number;
  queryTimeoutMs: number;
};

const PRIMARY_MAJORITY = {
  readConcern: { level: 'majority' as const },
  readPreference: 'primary' as const,
};
const SIMPLE_COLLATION = { locale: 'simple' };

function sha(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function storedCount(value: mongo.Long | number): number {
  const result = typeof value === 'number' ? value : value.toNumber();
  if (!safeCount(result)) throw new ReportingDayCheckpointError('unsafe_total');
  return result;
}

function instant(value: unknown): Date {
  if (typeof value !== 'string') throw new ReportingDayCheckpointError('invalid_input');
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) throw new ReportingDayCheckpointError('invalid_input');
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z`;
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== normalized)
    throw new ReportingDayCheckpointError('invalid_input');
  return date;
}

function businessDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new ReportingDayCheckpointError('invalid_input');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new ReportingDayCheckpointError('invalid_input');
  return value;
}

/** Immutable day-opening balances derived only from the approved baseline and exact ledger. */
export class MongoReportingDayCheckpointStore implements ReportingDayCheckpointPort {
  private constructor(
    private readonly collection: mongo.Collection<CheckpointDocument>,
    private readonly limits: Readonly<CheckpointLimits>,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  static fromConnection(
    connection: Connection,
    expectedDatabaseName: string,
    limits: CheckpointLimits,
  ) {
    if (
      !connection.db ||
      connection.db.databaseName !== expectedDatabaseName ||
      !safeCount(limits.maxIdentityBytes) ||
      limits.maxIdentityBytes === 0 ||
      !safeCount(limits.maxAssignments) ||
      limits.maxAssignments === 0 ||
      !safeCount(limits.queryTimeoutMs) ||
      limits.queryTimeoutMs === 0
    )
      throw new ReportingDayCheckpointError('persistence_unavailable');
    return new MongoReportingDayCheckpointStore(
      connection.db.collection<CheckpointDocument>(EXACT_CROSSING_COLLECTION),
      Object.freeze({ ...limits }),
    );
  }

  /** Explicit owner migration; never creates a TTL or deletes exact history. */
  async ensureQueryIndex(): Promise<void> {
    await this.collection.createIndex(
      { recordKind: 1, tenantId: 1, chainId: 1, checkpointAt: -1 },
      { name: 'reporting_day_checkpoint_chain_v1', collation: SIMPLE_COLLATION },
    );
  }

  async readLatest(
    scopeInput: ReportingDayCheckpointScope,
    atOrBeforeInput: string,
  ): Promise<ReportingDayCheckpoint | null> {
    const scope = this.scope(scopeInput);
    const atOrBefore = instant(atOrBeforeInput);
    const baselineAt = instant(scope.baselineAt);
    if (atOrBefore < baselineAt) throw new ReportingDayCheckpointError('invalid_input');
    let row: CheckpointDocument | null;
    try {
      row = await this.collection.findOne(
        {
          recordKind: 'reporting_day_checkpoint',
          format: REPORTING_DAY_CHECKPOINT_FORMAT,
          tenantId: scope.tenantId,
          chainId: this.chainId(scope),
          checkpointAt: { $gte: baselineAt, $lte: atOrBefore },
        },
        {
          ...PRIMARY_MAJORITY,
          maxTimeMS: this.limits.queryTimeoutMs,
          sort: { checkpointAt: -1, _id: -1 },
          collation: SIMPLE_COLLATION,
        },
      );
    } catch {
      throw new ReportingDayCheckpointError('persistence_unavailable', true);
    }
    if (!row) return null;
    const checkpoint = this.fromDocument(row);
    if (this.chainId(checkpoint) !== this.chainId(scope))
      throw new ReportingDayCheckpointError('content_conflict');
    await this.assertNotInvalidated(checkpoint, row.createdAt);
    return checkpoint;
  }

  async seal(input: ReportingDayCheckpoint): Promise<ReportingDayCheckpoint> {
    const checkpoint = this.checkpoint(input);
    const chainId = this.chainId(checkpoint);
    const canonicalContent = this.canonical(checkpoint);
    const createdAt = this.now();
    if (createdAt < instant(checkpoint.checkpointAt))
      throw new ReportingDayCheckpointError('invalid_input');
    const document: CheckpointDocument = {
      ...checkpoint,
      _id: sha(JSON.stringify([REPORTING_DAY_CHECKPOINT_FORMAT, chainId, checkpoint.checkpointAt])),
      recordKind: 'reporting_day_checkpoint',
      format: REPORTING_DAY_CHECKPOINT_FORMAT,
      chainId,
      checkpointAt: instant(checkpoint.checkpointAt),
      previousCheckpointAt: instant(checkpoint.previousCheckpointAt),
      evidenceObservedAt: instant(checkpoint.evidenceObservedAt),
      startingBalance: mongo.Long.fromNumber(checkpoint.startingBalance),
      openingBalance: mongo.Long.fromNumber(checkpoint.openingBalance),
      acceptedEvents: mongo.Long.fromNumber(checkpoint.acceptedEvents),
      entryCrossings: mongo.Long.fromNumber(checkpoint.entryCrossings),
      exitCrossings: mongo.Long.fromNumber(checkpoint.exitCrossings),
      canonicalContent,
      contentDigest: sha(canonicalContent),
      createdAt,
    };
    await this.assertPredecessor(checkpoint);
    await this.assertNotInvalidated(checkpoint, createdAt);
    try {
      const result = await this.collection.insertOne(document, {
        writeConcern: { w: 'majority', j: true },
      });
      if (result.acknowledged !== true)
        throw new ReportingDayCheckpointError('persistence_unavailable', true);
      return checkpoint;
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 11000) {
        if (error instanceof ReportingDayCheckpointError) throw error;
        throw new ReportingDayCheckpointError('persistence_unavailable', true);
      }
      let existing: CheckpointDocument | null;
      try {
        existing = await this.collection.findOne(
          { _id: document._id, tenantId: checkpoint.tenantId },
          { ...PRIMARY_MAJORITY, maxTimeMS: this.limits.queryTimeoutMs },
        );
      } catch {
        throw new ReportingDayCheckpointError('persistence_unavailable', true);
      }
      if (
        !existing ||
        existing.canonicalContent !== canonicalContent ||
        existing.contentDigest !== document.contentDigest
      )
        throw new ReportingDayCheckpointError('content_conflict');
      const replayed = this.fromDocument(existing);
      await this.assertNotInvalidated(replayed, existing.createdAt);
      return replayed;
    }
  }

  private scope(input: ReportingDayCheckpointScope): ReportingDayCheckpointScope {
    const assignments = input.assignments
      .map((assignment) => ({
        cameraId: this.id(assignment.cameraId),
        boundaryId: this.id(assignment.boundaryId),
      }))
      .sort((left, right) => {
        const leftKey = JSON.stringify(left);
        const rightKey = JSON.stringify(right);
        return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
      });
    if (
      assignments.length === 0 ||
      assignments.length > this.limits.maxAssignments ||
      new Set(assignments.map((assignment) => assignment.boundaryId)).size !== assignments.length ||
      !safeCount(input.timePolicyVersion) ||
      input.timePolicyVersion === 0 ||
      !safeCount(input.baselineValue)
    )
      throw new ReportingDayCheckpointError('invalid_input');
    return {
      tenantId: this.id(input.tenantId),
      siteId: this.id(input.siteId),
      boundarySetId: this.id(input.boundarySetId),
      assignments,
      timePolicyVersion: input.timePolicyVersion,
      ianaTimezone: this.id(input.ianaTimezone),
      businessDayStartsAt: this.id(input.businessDayStartsAt),
      approvalConfirmedBy: this.id(input.approvalConfirmedBy),
      approvalConfirmedAt: instant(input.approvalConfirmedAt).toISOString(),
      baselineValue: input.baselineValue,
      baselineAt: instant(input.baselineAt).toISOString(),
    };
  }

  private checkpoint(input: ReportingDayCheckpoint): ReportingDayCheckpoint {
    const scope = this.scope(input);
    const normalizedBusinessDate = businessDate(input.businessDate);
    const checkpointAt = instant(input.checkpointAt);
    const previousCheckpointAt = instant(input.previousCheckpointAt);
    const evidenceObservedAt = instant(input.evidenceObservedAt);
    const expectedOpening = input.startingBalance + input.entryCrossings - input.exitCrossings;
    if (
      previousCheckpointAt < instant(scope.baselineAt) ||
      checkpointAt <= previousCheckpointAt ||
      evidenceObservedAt > checkpointAt ||
      !safeCount(input.startingBalance) ||
      !safeCount(input.openingBalance) ||
      !safeCount(input.acceptedEvents) ||
      !safeCount(input.entryCrossings) ||
      !safeCount(input.exitCrossings) ||
      (input.acceptedEvents === 0 && (input.entryCrossings !== 0 || input.exitCrossings !== 0)) ||
      !safeCount(expectedOpening) ||
      expectedOpening !== input.openingBalance
    )
      throw new ReportingDayCheckpointError('invalid_input');
    return {
      ...scope,
      businessDate: normalizedBusinessDate,
      checkpointAt: checkpointAt.toISOString(),
      previousCheckpointAt: previousCheckpointAt.toISOString(),
      startingBalance: input.startingBalance,
      openingBalance: input.openingBalance,
      acceptedEvents: input.acceptedEvents,
      entryCrossings: input.entryCrossings,
      exitCrossings: input.exitCrossings,
      evidenceObservedAt: evidenceObservedAt.toISOString(),
      exactMethodVersion: this.id(input.exactMethodVersion),
    };
  }

  private fromDocument(row: CheckpointDocument): ReportingDayCheckpoint {
    if (
      row.recordKind !== 'reporting_day_checkpoint' ||
      row.format !== REPORTING_DAY_CHECKPOINT_FORMAT ||
      !(row.createdAt instanceof Date) ||
      !Number.isFinite(row.createdAt.getTime()) ||
      !(row.checkpointAt instanceof Date) ||
      row.createdAt < row.checkpointAt
    )
      throw new ReportingDayCheckpointError('content_conflict');
    const checkpoint = this.checkpoint({
      ...row,
      checkpointAt: row.checkpointAt.toISOString(),
      previousCheckpointAt: row.previousCheckpointAt.toISOString(),
      evidenceObservedAt: row.evidenceObservedAt.toISOString(),
      startingBalance: storedCount(row.startingBalance),
      openingBalance: storedCount(row.openingBalance),
      acceptedEvents: storedCount(row.acceptedEvents),
      entryCrossings: storedCount(row.entryCrossings),
      exitCrossings: storedCount(row.exitCrossings),
    });
    const canonicalContent = this.canonical(checkpoint);
    if (
      row.chainId !== this.chainId(checkpoint) ||
      row.canonicalContent !== canonicalContent ||
      row.contentDigest !== sha(canonicalContent)
    )
      throw new ReportingDayCheckpointError('content_conflict');
    return checkpoint;
  }

  private chainId(scope: ReportingDayCheckpointScope) {
    const normalized = this.scope(scope);
    return sha(
      JSON.stringify([
        REPORTING_DAY_CHECKPOINT_FORMAT,
        normalized.tenantId,
        normalized.siteId,
        normalized.boundarySetId,
        normalized.assignments,
        normalized.timePolicyVersion,
        normalized.ianaTimezone,
        normalized.businessDayStartsAt,
        normalized.approvalConfirmedBy,
        normalized.approvalConfirmedAt,
        normalized.baselineValue,
        normalized.baselineAt,
      ]),
    );
  }

  private canonical(checkpoint: ReportingDayCheckpoint) {
    return JSON.stringify([
      REPORTING_DAY_CHECKPOINT_FORMAT,
      this.chainId(checkpoint),
      checkpoint.checkpointAt,
      checkpoint.previousCheckpointAt,
      checkpoint.businessDate,
      checkpoint.startingBalance,
      checkpoint.openingBalance,
      checkpoint.acceptedEvents,
      checkpoint.entryCrossings,
      checkpoint.exitCrossings,
      checkpoint.evidenceObservedAt,
      checkpoint.exactMethodVersion,
    ]);
  }

  private async assertPredecessor(checkpoint: ReportingDayCheckpoint): Promise<void> {
    if (checkpoint.previousCheckpointAt === checkpoint.baselineAt) {
      if (checkpoint.startingBalance !== checkpoint.baselineValue)
        throw new ReportingDayCheckpointError('content_conflict');
      return;
    }
    let row: CheckpointDocument | null;
    try {
      row = await this.collection.findOne(
        {
          recordKind: 'reporting_day_checkpoint',
          format: REPORTING_DAY_CHECKPOINT_FORMAT,
          tenantId: checkpoint.tenantId,
          chainId: this.chainId(checkpoint),
          checkpointAt: instant(checkpoint.previousCheckpointAt),
        },
        { ...PRIMARY_MAJORITY, maxTimeMS: this.limits.queryTimeoutMs, collation: SIMPLE_COLLATION },
      );
    } catch {
      throw new ReportingDayCheckpointError('persistence_unavailable', true);
    }
    if (!row) throw new ReportingDayCheckpointError('content_conflict');
    const predecessor = this.fromDocument(row);
    if (predecessor.openingBalance !== checkpoint.startingBalance)
      throw new ReportingDayCheckpointError('content_conflict');
    await this.assertNotInvalidated(predecessor, row.createdAt);
  }

  /** A completed day is immutable. A later accepted event is surfaced as a conflict, never hidden. */
  private async assertNotInvalidated(
    checkpoint: ReportingDayCheckpoint,
    sealedAtInput: Date,
  ): Promise<void> {
    const baselineAt = instant(checkpoint.baselineAt);
    const previousCheckpointAt = instant(checkpoint.previousCheckpointAt);
    const checkpointAt = instant(checkpoint.checkpointAt);
    if (!(sealedAtInput instanceof Date) || !Number.isFinite(sealedAtInput.getTime()))
      throw new ReportingDayCheckpointError('content_conflict');
    const clauses: Record<string, unknown>[] = [
      {
        observedAt: { $gte: previousCheckpointAt, $lt: checkpointAt },
        acceptedAt: { $gte: checkpointAt },
      },
    ];
    if (previousCheckpointAt > baselineAt) {
      clauses.push({
        observedAt: { $gte: baselineAt, $lt: previousCheckpointAt },
        acceptedAt: { $gte: sealedAtInput },
      });
    }
    let late: Record<string, unknown> | null;
    try {
      const records = this.collection as unknown as mongo.Collection<Record<string, unknown>>;
      late = await records.findOne(
        {
          format: EXACT_CROSSING_FORMAT,
          tenantId: checkpoint.tenantId,
          $and: [
            { $or: checkpoint.assignments.map((assignment) => ({ ...assignment })) },
            { $or: clauses },
          ],
        },
        { ...PRIMARY_MAJORITY, maxTimeMS: this.limits.queryTimeoutMs, collation: SIMPLE_COLLATION },
      );
    } catch {
      throw new ReportingDayCheckpointError('persistence_unavailable', true);
    }
    if (late) throw new ReportingDayCheckpointError('late_event');
  }

  private id(value: unknown) {
    if (
      typeof value !== 'string' ||
      !value ||
      value !== value.trim() ||
      /[\u0000-\u001f\u007f]/u.test(value) ||
      /[\uD800-\uDFFF]/u.test(value) ||
      Buffer.byteLength(value, 'utf8') > this.limits.maxIdentityBytes
    )
      throw new ReportingDayCheckpointError('invalid_input');
    return value;
  }

  private now() {
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
      throw new ReportingDayCheckpointError('persistence_unavailable', true);
    return now;
  }
}
