import { createHash } from 'node:crypto';
import { mongo, type Connection } from 'mongoose';
import { historyRequestProfile } from './history-request-profile';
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
  siteId: string;
  format: typeof CROSSING_PROGRESS_VERSION;
  digest: string;
  acceptedAt: Date;
};
type ProgressRead = {
  rows: ProgressRow[];
  parsed?: { siteId: string; processedFrom: number; through: number; observations: CrossingInput[];
    records: { at: number; entryDelta: number; exitDelta: number }[] } | null;
  gaps?: { from: number; to: number }[] | null;
  receipts?: Promise<boolean>;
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
    private readonly reads?: Map<string, Promise<ProgressRead>>,
  ) {}

  /** The caller owns this reader for one request; no proof survives into another request. */
  forRead(): MongoCrossingProgressStore {
    return new MongoCrossingProgressStore(this.collection, this.ledger, this.limits, new Map());
  }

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

  async verifyReadiness(): Promise<void> {
    const indexes = await this.collection.listIndexes({ maxTimeMS: this.limits.queryTimeoutMs }).toArray();
    if (!indexes.some((index) => index.name === '_id_' &&
      JSON.stringify(index.key) === '{"_id":1}') ||
      indexes.some((index) => index.expireAfterSeconds !== undefined))
      throw new Error('Crossing progress index unavailable');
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

  private scope(access: CrossingWriterAccess) {
    const prefix = this.prefix(access);
    return { _id: { $gte: `${prefix}:`, $lt: `${prefix};` } };
  }

  private async snapshot(access: CrossingWriterAccess, siteId: string): Promise<ProgressRead> {
    const key = JSON.stringify([this.prefix(access), siteId, access.allowedContractVersions]);
    const existing = this.reads?.get(key);
    if (existing) { historyRequestProfile.count('progress_snapshot_memo_hits'); return existing; }
    const read = historyRequestProfile.phase('progress_fetch', async () => {
      const rows = await this.collection.find(this.scope(access), {
        readConcern: { level: 'majority' }, maxTimeMS: this.limits.queryTimeoutMs,
      }).sort({ _id: 1 }).limit(this.limits.maxAggregateEvents + 1).toArray();
      historyRequestProfile.count('progress_rows_fetched', rows.length);
      return { rows };
    });
    this.reads?.set(key, read);
    try {
      return await read;
    } catch (error) {
      if (this.reads?.get(key) === read) this.reads.delete(key);
      throw error;
    }
  }

  private gaps(snapshot: ProgressRead): { from: number; to: number }[] | null {
    if (snapshot.gaps !== undefined) return snapshot.gaps;
    return snapshot.gaps = historyRequestProfile.sync('progress_gap_union', () => {
      const gaps = new Map<string, { from: number; to: number }>(), seen = new Map<string, Set<string>>();
      let pairs = 0, uniquePairs = 0;
      for (const row of snapshot.rows) {
        for (const gap of row.progress.unknownIntervals) {
          pairs++;
          if (typeof gap?.fromInclusive !== 'string' || typeof gap?.toExclusive !== 'string') return null;
          let ends = seen.get(gap.fromInclusive);
          if (ends?.has(gap.toExclusive)) continue;
          const from = instant(gap.fromInclusive), to = instant(gap.toExclusive);
          if (from === null || to === null || from >= to) return null;
          if (!ends) seen.set(gap.fromInclusive, ends = new Set());
          ends.add(gap.toExclusive); uniquePairs++;
          gaps.set(`${from}:${to}`, { from, to });
        }
      }
      historyRequestProfile.count('progress_gap_pairs', pairs);
      historyRequestProfile.count('progress_unique_gap_pairs', uniquePairs);
      return [...gaps.values()];
    });
  }

  async latest(access: CrossingWriterAccess, siteId: string): Promise<string | null> {
    const snapshot = await this.snapshot(access, siteId);
    const { rows } = snapshot;
    if (!rows.length || rows.length > this.limits.maxAggregateEvents) return null;
    const first = rows[0], last = rows[rows.length - 1];
    let recoveredFrom = instant(first.progress.processedFrom);
    const cutoff = instant(last.progress.completeThrough);
    if (recoveredFrom === null || cutoff === null) return null;
    const gaps = this.gaps(snapshot);
    if (!gaps) return null;
    for (const gap of gaps) recoveredFrom = Math.max(recoveredFrom, gap.to);
    if (recoveredFrom >= cutoff) return null;
    // A recent cutoff attests only the recovered suffix; requested totals still check their full range.
    const verified = await this.readRows(access, {
      fromInclusive: new Date(recoveredFrom).toISOString(),
      toExclusive: last.progress.completeThrough,
    }, siteId, snapshot);
    return verified?.completeThrough ?? null;
  }

  async times(
    access: CrossingWriterAccess,
    siteId: string,
    range: { fromInclusive: string; toExclusive: string },
  ): Promise<string[]> {
    const { rows } = await this.snapshot(access, siteId);
    if (rows.length > this.limits.maxAggregateEvents) throw new Error('Crossing history limit');
    if (rows.some((row) => row.siteId !== siteId)) throw new Error('Crossing history scope');
    return rows.map((row) => row.progress.completeThrough)
      .filter((time) => time >= range.fromInclusive && time <= range.toExclusive);
  }

  /** Preserve only the proved interval beginning at this approved balance anchor. */
  async contiguousThrough(
    access: CrossingWriterAccess, siteId: string,
    range: { fromInclusive: string; toExclusive: string },
  ): Promise<string | null> {
    const from = instant(range.fromInclusive), requestedTo = instant(range.toExclusive);
    if (from === null || requestedTo === null || from >= requestedTo) return null;
    const snapshot = await this.snapshot(access, siteId), { rows } = snapshot;
    if (!rows.length || rows.length > this.limits.maxAggregateEvents) return null;
    const savedTo = instant(rows[rows.length - 1].progress.completeThrough);
    if (savedTo === null) return null;
    let to = Math.min(requestedTo, savedTo);
    const gaps = this.gaps(snapshot);
    if (!gaps) return null;
    for (const gap of gaps) if (gap.to > from && gap.from < to) to = Math.max(from, gap.from);
    if (from >= to) return null;
    const cutoff = new Date(to).toISOString();
    const proof = await this.readRows(access, { fromInclusive: range.fromInclusive, toExclusive: cutoff }, siteId, snapshot);
    return proof ? cutoff : null;
  }

  validate(event: CrossingInput, input: CrossingProgressInput) {
    const { observationSequence, progress } = input;
    const start = instant(progress?.processedFrom);
    const through = instant(progress?.completeThrough);
    const observed = instant(event.observedAt);
    if (
      !Number.isSafeInteger(observationSequence) || observationSequence < 1 ||
      start === null || through === null || observed === null ||
      start > observed || observed >= through ||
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
    siteId: string,
  ) {
    this.validate(event, input);
    if (!siteId || siteId !== siteId.trim()) throw new Error('Invalid crossing progress site');
    const { observationSequence } = input;
    const _id = `${this.prefix(access)}:${String(observationSequence).padStart(16, '0')}`;
    const content = { format: CROSSING_PROGRESS_VERSION, ...event, siteId, ...input };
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
    // Every sequence in this publisher scope writes one common transactional fence. Without
    // it, concurrent adjacent inserts could each miss the other and admit an invalid order.
    await this.collection.updateOne(
      { _id: `${this.prefix(access)}!fence` }, { $inc: { version: 1 } },
      { upsert: true, session, maxTimeMS: this.limits.queryTimeoutMs },
    );
    const prefix = this.prefix(access);
    const neighbors = async (direction: 1 | -1) => {
      const bound = direction === -1 ? { $gte: `${prefix}:`, $lt: _id } :
        { $gt: _id, $lt: `${prefix};` };
      const [found] = await this.collection.find({ _id: bound },
        { session, maxTimeMS: this.limits.queryTimeoutMs },
      ).sort({ _id: direction }).limit(1).toArray();
      return found;
    };
    const predecessor = await neighbors(-1);
    const successor = await neighbors(1);
    if (
      (observationSequence === 1 && predecessor) ||
      (predecessor && (
        predecessor.siteId !== siteId ||
        predecessor.progress.processedFrom !== input.progress.processedFrom ||
        predecessor.progress.completeThrough > event.observedAt ||
        predecessor.progress.completeThrough > input.progress.completeThrough
      )) ||
      (successor && (
        successor.siteId !== siteId ||
        successor.progress.processedFrom !== input.progress.processedFrom ||
        input.progress.completeThrough > successor.observedAt ||
        input.progress.completeThrough > successor.progress.completeThrough
      ))
    ) throw new Error('Crossing progress sequence or time gap');
    await this.collection.insertOne(row, { session, maxTimeMS: this.limits.queryTimeoutMs });
  }

  /** Null means the requested range is unknown, over limit, or its ledger receipts cannot be verified. */
  async read(
    access: CrossingWriterAccess,
    range: { fromInclusive: string; toExclusive: string },
    siteId: string,
  ): Promise<{ completeThrough: string; observationSequence: number } | null> {
    const from = instant(range.fromInclusive), to = instant(range.toExclusive);
    if (from === null || to === null || from >= to) return null;
    // ponytail: bounded generation scan; add a transactional contiguous checkpoint when
    // a generation exceeds maxAggregateEvents observations.
    return this.readRows(access, range, siteId, await this.snapshot(access, siteId));
  }

  /** Counts only persisted, receipt-verified observations; gaps remain explicitly incomplete. */
  async recorded(access: CrossingWriterAccess, range: { fromInclusive: string; toExclusive: string }, siteId: string) {
    const snapshot = await this.snapshot(access, siteId);
    const proof = await this.readRows(access, range, siteId, snapshot, false);
    if (!proof) return null;
    const from = instant(range.fromInclusive)!, to = instant(range.toExclusive)!;
    const records = snapshot.rows.filter(row => instant(row.observedAt)! >= from && instant(row.observedAt)! < to)
      .map(row => ({ observedAt: row.observedAt, entryDelta: row.entryDelta, exitDelta: row.exitDelta }));
    return { ...proof, records, complete: instant(snapshot.rows[0].progress.processedFrom)! <= from &&
      !this.gaps(snapshot)!.some(gap => gap.from < to && gap.to > from) };
  }

  private parseRows(snapshot: ProgressRead, siteId: string): NonNullable<ProgressRead['parsed']> | null {
    if (snapshot.parsed !== undefined) {
      historyRequestProfile.count('progress_validation_memo_hits');
      return snapshot.parsed?.siteId === siteId ? snapshot.parsed : null;
    }
    return snapshot.parsed = historyRequestProfile.sync('progress_validation_hash', () => {
      const { rows } = snapshot;
      if (!rows.length || rows.length > this.limits.maxAggregateEvents) return null;
      historyRequestProfile.count('progress_rows_considered', rows.length);
      const processedFrom = instant(rows[0].progress.processedFrom);
      if (processedFrom === null) return null;
      let through = -Infinity;
      const observations: CrossingInput[] = [];
      const records: NonNullable<ProgressRead['parsed']>['records'] = [];
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const completeThrough = instant(row.progress.completeThrough), observedAt = instant(row.observedAt);
        if (
          row.format !== CROSSING_PROGRESS_VERSION || row.siteId !== siteId ||
          row.observationSequence !== index + 1 ||
          (index > 0 && row.progress.processedFrom !== rows[0].progress.processedFrom) ||
          completeThrough === null || observedAt === null ||
          completeThrough < through || observedAt < through
        ) return null;
        through = completeThrough;
        const { _id, format, digest, acceptedAt, observationSequence, progress, siteId: rowSiteId, ...event } = row;
        if (digest !== hash({ format, ...event, siteId: rowSiteId, observationSequence, progress })) return null;
        observations.push(event);
        records.push({ at: observedAt, entryDelta: event.entryDelta, exitDelta: event.exitDelta });
      }
      return { siteId, processedFrom, through, observations, records };
    });
  }

  private async readRows(
    access: CrossingWriterAccess,
    range: { fromInclusive: string; toExclusive: string },
    siteId: string,
    snapshot: ProgressRead,
    requireCompleteCoverage = true,
  ): Promise<{ completeThrough: string; observationSequence: number } | null> {
    const from = instant(range.fromInclusive), to = instant(range.toExclusive);
    if (from === null || to === null || from >= to) return null;
    if (!snapshot.rows.length || snapshot.rows.length > this.limits.maxAggregateEvents) return null;
    const gaps = this.gaps(snapshot);
    if (!gaps || (requireCompleteCoverage && gaps.some(gap => gap.from < to && gap.to > from))) return null;
    const parsed = this.parseRows(snapshot, siteId);
    if (!parsed || (requireCompleteCoverage && parsed.processedFrom > from) || parsed.through < to) return null;
    const { acceptedEvents, entryCrossings, exitCrossings } = historyRequestProfile.sync('progress_range_fold', () => {
      historyRequestProfile.count('progress_range_rows_considered', parsed.records.length);
      let acceptedEvents = 0, entryCrossings = 0, exitCrossings = 0;
      for (const row of parsed.records) if ((row.entryDelta || row.exitDelta) && row.at >= from && row.at < to) {
        acceptedEvents++; entryCrossings += row.entryDelta; exitCrossings += row.exitDelta;
      }
      return { acceptedEvents, entryCrossings, exitCrossings };
    });
    if (snapshot.receipts) historyRequestProfile.count('receipt_memo_hits');
    const receipts = snapshot.receipts ??= this.ledger.verifyObservationReceipts(access, parsed.observations);
    try {
      if (!await receipts) return null;
    } catch (error) {
      if (snapshot.receipts === receipts) delete snapshot.receipts;
      throw error;
    }
    const totals = await this.ledger.totals(
      { tenantId: access.tenantId, allowedAssignments: [{ cameraId: access.cameraId, boundaryId: access.boundaryId }] },
      { tenantId: access.tenantId, assignments: [{ cameraId: access.cameraId, boundaryId: access.boundaryId }], ...range },
    );
    if (totals.acceptedEvents !== acceptedEvents || totals.entryCrossings !== entryCrossings || totals.exitCrossings !== exitCrossings)
      return null;
    return {
      completeThrough: new Date(parsed.through).toISOString(),
      observationSequence: snapshot.rows.length,
    };
  }
}
