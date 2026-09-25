import { createHash } from 'node:crypto';
import { mongo, type Connection } from 'mongoose';
import {
  ExactCrossingLedger,
  type CrossingInput,
  type CrossingLedgerLimits,
  type CrossingWriterAccess,
} from '../operator-first/exact-crossing-ledger';

export const CROSSING_PROGRESS_COLLECTION = 'operator_first_crossing_progress';
export const CROSSING_PROGRESS_VERSION = 'veyviz.crossing-progress.v1';

export type CrossingProgressInput = {
  observationSequence: number;
  progress: {
    processedFrom: string;
    completeThrough: string;
    unknownIntervals: { fromInclusive: string; toExclusive: string }[];
  };
};
type ProgressRow = CrossingInput & CrossingProgressInput & {
  _id: string;
  format: typeof CROSSING_PROGRESS_VERSION;
  digest: string;
  acceptedAt: Date;
};

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const instant = (value: unknown): number | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))
    return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : null;
};

/** One immutable receipt per publisher generation, camera, boundary and observation sequence. */
export class MongoCrossingProgressStore {
  constructor(
    private readonly collection: mongo.Collection<ProgressRow>,
    private readonly ledger: ExactCrossingLedger,
    private readonly limits: CrossingLedgerLimits,
  ) {}

  static fromConnection(
    connection: Connection,
    databaseName: string,
    ledger: ExactCrossingLedger,
    limits: CrossingLedgerLimits,
  ) {
    if (!connection.db || connection.db.databaseName !== databaseName)
      throw new Error('Crossing progress owner unavailable');
    return new MongoCrossingProgressStore(
      connection.db.collection<ProgressRow>(CROSSING_PROGRESS_COLLECTION),
      ledger,
      limits,
    );
  }

  private prefix(access: CrossingWriterAccess) {
    return hash([
      access.tenantId,
      access.publisherId,
      access.activeProducerGeneration,
      access.cameraId,
      access.boundaryId,
    ]);
  }

  validate(event: CrossingInput, input: CrossingProgressInput) {
    const { observationSequence, progress } = input;
    const start = instant(progress?.processedFrom);
    const through = instant(progress?.completeThrough);
    const observed = instant(event.observedAt);
    if (
      !Number.isSafeInteger(observationSequence) || observationSequence < 1 ||
      start === null || through === null || observed === null ||
      start > observed || observed > through ||
      !Array.isArray(progress.unknownIntervals) ||
      progress.unknownIntervals.length > this.limits.maxAssignments ||
      progress.unknownIntervals.some((gap) => {
        const from = instant(gap?.fromInclusive), to = instant(gap?.toExclusive);
        return from === null || to === null || from < start || to > through || from >= to;
      })
    ) throw new Error('Invalid crossing progress');
  }

  async accept(
    access: CrossingWriterAccess,
    event: CrossingInput,
    input: CrossingProgressInput,
    session: mongo.ClientSession,
  ) {
    this.validate(event, input);
    const { observationSequence } = input;
    const _id = `${this.prefix(access)}:${String(observationSequence).padStart(16, '0')}`;
    const content = { format: CROSSING_PROGRESS_VERSION, ...event, ...input };
    const row: ProgressRow = {
      _id, ...content, format: CROSSING_PROGRESS_VERSION,
      digest: hash(content), acceptedAt: new Date(),
    };
    const prior = await this.collection.findOne(
      { _id }, { session, maxTimeMS: this.limits.queryTimeoutMs },
    );
    if (prior) {
      if (prior.digest !== row.digest) throw new Error('Conflicting crossing progress');
      return;
    }
    await this.collection.insertOne(row, { session, maxTimeMS: this.limits.queryTimeoutMs });
  }

  /** Null means missing, gapped, unknown, over limit, or ledger receipts that cannot be verified. */
  async read(
    access: CrossingWriterAccess,
    range: { fromInclusive: string; toExclusive: string },
  ): Promise<{ completeThrough: string; observationSequence: number } | null> {
    const from = instant(range.fromInclusive), to = instant(range.toExclusive);
    if (from === null || to === null || from >= to) return null;
    const prefix = this.prefix(access);
    // ponytail: bounded generation scan; add a transactional contiguous checkpoint when
    // a generation exceeds maxAggregateEvents observations.
    const rows = await this.collection.find(
      { _id: { $gte: `${prefix}:`, $lt: `${prefix};` } },
      { readConcern: { level: 'majority' }, maxTimeMS: this.limits.queryTimeoutMs },
    ).sort({ _id: 1 }).limit(this.limits.maxAggregateEvents + 1).toArray();
    if (!rows.length || rows.length > this.limits.maxAggregateEvents) return null;
    let through = -Infinity;
    let acceptedEvents = 0, entryCrossings = 0, exitCrossings = 0;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (
        row.format !== CROSSING_PROGRESS_VERSION || row.observationSequence !== index + 1 ||
        row.progress.unknownIntervals.length ||
        (index === 0 && instant(row.progress.processedFrom)! > from) ||
        (index > 0 && row.progress.processedFrom !== rows[0].progress.processedFrom) ||
        instant(row.progress.completeThrough)! < through
      ) return null;
      through = instant(row.progress.completeThrough)!;
      const { _id, format, digest, acceptedAt, observationSequence, progress, ...event } = row;
      if (digest !== hash({ format, ...event, observationSequence, progress })) return null;
      if (event.entryDelta || event.exitDelta) {
        if (!await this.ledger.readReceipt(access, event)) return null;
        const at = instant(event.observedAt)!;
        if (at >= from && at < to) {
          acceptedEvents++;
          entryCrossings += event.entryDelta;
          exitCrossings += event.exitDelta;
        }
      } else {
        await this.ledger.assertNoCrossing(access, event);
      }
    }
    if (through < to) return null;
    const totals = await this.ledger.totals(
      { tenantId: access.tenantId, allowedAssignments: [{ cameraId: access.cameraId, boundaryId: access.boundaryId }] },
      { tenantId: access.tenantId, assignments: [{ cameraId: access.cameraId, boundaryId: access.boundaryId }], ...range },
    );
    if (totals.acceptedEvents !== acceptedEvents || totals.entryCrossings !== entryCrossings || totals.exitCrossings !== exitCrossings)
      return null;
    return {
      completeThrough: new Date(through).toISOString(),
      observationSequence: rows.length,
    };
  }
}
