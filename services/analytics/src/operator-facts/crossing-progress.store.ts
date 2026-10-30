import { createHash } from 'node:crypto';
import { mongo, type Connection } from 'mongoose';
import {
  ExactCrossingLedger,
  ExactCrossingError,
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
  issuedConfiguration?: {
    calibrationVersion: number;
    projectionSeq: number;
    geometryId: string;
    geometryRevisionId: string;
    measurementBindingId: string;
    bindingRevisionId: string;
    bindingHash: string;
  };
};

class ConflictingCrossingProgressError extends ExactCrossingError {
  constructor() { super('content_conflict'); this.message = 'Conflicting crossing progress'; }
}

const ISSUED_KEYS = ['calibrationVersion', 'projectionSeq', 'geometryId', 'geometryRevisionId',
  'measurementBindingId', 'bindingRevisionId', 'bindingHash'].sort();
function validIssuedConfiguration(value: unknown, event: CrossingInput, maxIdentityBytes: number): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return JSON.stringify(Object.keys(row).sort()) === JSON.stringify(ISSUED_KEYS) &&
    ['calibrationVersion', 'projectionSeq'].every(key => {
      const value = row[key]; return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
    }) &&
    ['geometryId', 'geometryRevisionId', 'measurementBindingId', 'bindingRevisionId'].every(key => {
      const value = row[key]; return typeof value === 'string' && value.length > 0 && value.trim() === value &&
        Buffer.byteLength(value) <= maxIdentityBytes;
    }) &&
    row.geometryId === event.boundaryId && typeof row.bindingHash === 'string' && /^sha256:[0-9a-f]{64}$/.test(row.bindingHash);
}
type ProgressRow = CrossingInput & CrossingProgressInput & {
  _id: string;
  siteId: string;
  format: typeof CROSSING_PROGRESS_VERSION;
  digest: string;
  acceptedAt: Date;
};
type ProgressRead = {
  rows: ProgressRow[];
  integrity?: boolean;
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
    if (existing) return existing;
    const read = this.collection.find(this.scope(access), {
      readConcern: { level: 'majority' }, maxTimeMS: this.limits.queryTimeoutMs,
    }).sort({ _id: 1 }).limit(this.limits.maxAggregateEvents + 1).toArray()
      .then((rows) => ({ rows }));
    this.reads?.set(key, read);
    try {
      return await read;
    } catch (error) {
      if (this.reads?.get(key) === read) this.reads.delete(key);
      throw error;
    }
  }

  async latest(access: CrossingWriterAccess, siteId: string): Promise<string | null> {
    const snapshot = await this.snapshot(access, siteId);
    const { rows } = snapshot;
    if (!rows.length || rows.length > this.limits.maxAggregateEvents) return null;
    const first = rows[0], last = rows[rows.length - 1];
    let recoveredFrom = instant(first.progress.processedFrom);
    const cutoff = instant(last.progress.completeThrough);
    if (recoveredFrom === null || cutoff === null) return null;
    for (const row of rows) {
      for (const gap of row.progress.unknownIntervals) {
        const end = instant(gap.toExclusive);
        if (end === null) return null;
        recoveredFrom = Math.max(recoveredFrom, end);
      }
    }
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
    for (const row of rows) {
      for (const gap of row.progress.unknownIntervals) {
        const start = instant(gap.fromInclusive), end = instant(gap.toExclusive);
        if (start === null || end === null || start >= end) return null;
        if (end > from && start < to) to = Math.max(from, start);
      }
    }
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
      }) ||
      (input.issuedConfiguration !== undefined &&
        !validIssuedConfiguration(input.issuedConfiguration, event, this.limits.maxIdentityBytes))
    ) throw new Error('Invalid crossing progress');
  }

  private content(event: CrossingInput, input: CrossingProgressInput, siteId: string) {
    return { format: CROSSING_PROGRESS_VERSION, ...event, siteId,
      observationSequence: input.observationSequence, progress: input.progress,
      ...(input.issuedConfiguration === undefined ? {} : { issuedConfiguration: input.issuedConfiguration }) };
  }

  /** A known committed receipt survives later publication; no new event or configuration write occurs. */
  async acceptedReplay(access: CrossingWriterAccess, event: CrossingInput, input: CrossingProgressInput): Promise<boolean> {
    this.validate(event, input);
    const _id = `${this.prefix(access)}:${String(input.observationSequence).padStart(16, '0')}`;
    const prior = await this.collection.findOne({ _id }, {
      readConcern: { level: 'majority' }, maxTimeMS: this.limits.queryTimeoutMs,
    });
    if (!prior) return false;
    const { _id: savedId, format, digest, acceptedAt: _at, observationSequence, progress,
      issuedConfiguration, siteId, ...savedEvent } = prior;
    try {
      this.validate(savedEvent, { observationSequence, progress, issuedConfiguration });
      if (savedId !== _id || format !== CROSSING_PROGRESS_VERSION || !siteId || siteId.trim() !== siteId ||
          digest !== hash(this.content(savedEvent, { observationSequence, progress, issuedConfiguration }, siteId)))
        throw new Error('Invalid committed progress');
    } catch { throw new ExactCrossingError('persistence_unavailable', true); }
    if (digest !== hash(this.content(event, input, siteId))) throw new ConflictingCrossingProgressError();
    if (!await this.ledger.verifyObservationReceipts(access, [savedEvent]))
      throw new ExactCrossingError('persistence_unavailable', true);
    return true;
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
    const content = this.content(event, input, siteId);
    const row: ProgressRow = {
      _id, ...content, format: CROSSING_PROGRESS_VERSION,
      digest: hash(content), acceptedAt: new Date(),
    };
    const prior = await this.collection.findOne(
      { _id }, { session, maxTimeMS: this.limits.queryTimeoutMs },
    );
    if (prior) {
      if (prior.digest !== row.digest) throw new ConflictingCrossingProgressError();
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

  private async readRows(
    access: CrossingWriterAccess,
    range: { fromInclusive: string; toExclusive: string },
    siteId: string,
    snapshot: ProgressRead,
  ): Promise<{ completeThrough: string; observationSequence: number } | null> {
    const from = instant(range.fromInclusive), to = instant(range.toExclusive);
    if (from === null || to === null || from >= to) return null;
    const { rows } = snapshot;
    if (!rows.length || rows.length > this.limits.maxAggregateEvents) return null;
    if (snapshot.integrity === false) return null;
    let through = -Infinity;
    let acceptedEvents = 0, entryCrossings = 0, exitCrossings = 0;
    const observations: CrossingInput[] = [];
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (
        row.format !== CROSSING_PROGRESS_VERSION || row.siteId !== siteId ||
        row.observationSequence !== index + 1 ||
        row.progress.unknownIntervals.some((gap) =>
          instant(gap.fromInclusive)! < to && instant(gap.toExclusive)! > from) ||
        (index === 0 && instant(row.progress.processedFrom)! > from) ||
        (index > 0 && row.progress.processedFrom !== rows[0].progress.processedFrom) ||
        instant(row.progress.completeThrough)! < through ||
        instant(row.observedAt)! < through
      ) return null;
      through = instant(row.progress.completeThrough)!;
      const { _id, format, digest, acceptedAt, observationSequence, progress, issuedConfiguration, siteId: rowSiteId, ...event } = row;
      if (!snapshot.integrity) {
        try { this.validate(event, { observationSequence, progress, issuedConfiguration }); }
        catch { snapshot.integrity = false; return null; }
      }
      if (!snapshot.integrity &&
        digest !== hash(this.content(event, { observationSequence, progress, issuedConfiguration }, rowSiteId))) {
        snapshot.integrity = false;
        return null;
      }
      if (!snapshot.receipts) observations.push(event);
      if (event.entryDelta || event.exitDelta) {
        const at = instant(event.observedAt)!;
        if (at >= from && at < to) {
          acceptedEvents++;
          entryCrossings += event.entryDelta;
          exitCrossings += event.exitDelta;
        }
      }
    }
    if (through < to) return null;
    snapshot.integrity = true;
    const receipts = snapshot.receipts ??= this.ledger.verifyObservationReceipts(access, observations);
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
      completeThrough: new Date(through).toISOString(),
      observationSequence: rows.length,
    };
  }
}
