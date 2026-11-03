import { createHash } from 'node:crypto';
import { mongo, type Connection } from 'mongoose';
import { historyRequestProfile } from '../operator-facts/history-request-profile';

/** Internal R1A core only: no provider contract, handler, worker or module registration. */
export const EXACT_CROSSING_COLLECTION = 'operator_first_exact_crossings';
// v2 corrects the unregistered draft: camera/boundary are immutable content, not source identity.
export const EXACT_CROSSING_FORMAT = 'operator-first.exact-crossing.v2';

export type CrossingAssignment = { cameraId: string; boundaryId: string };
export type CrossingInput = CrossingAssignment & {
  tenantId: string;
  publisherId: string;
  producerGeneration: string;
  contractVersion: number;
  eventFamily: 'crossing';
  sourceEventId: string;
  observedAt: string;
  entryDelta: number;
  exitDelta: number;
};

/** Supplied by an authenticated owner adapter, never copied from the event body. */
export type CrossingWriterAccess = CrossingAssignment & {
  tenantId: string;
  publisherId: string;
  activeProducerGeneration: string;
  allowedContractVersions: readonly number[];
};
export type CrossingReaderAccess = {
  tenantId: string;
  allowedAssignments: readonly CrossingAssignment[];
};
export type CrossingRange = {
  tenantId: string;
  assignments: readonly CrossingAssignment[];
  fromInclusive: string;
  toExclusive: string;
};
export type CrossingPageRequest = CrossingRange & { pageSize: number; cursor?: string };

/** These are explicit application bounds, not supplier capacity/retention promises. */
export type CrossingLedgerLimits = {
  maxIdentityBytes: number;
  maxAssignments: number;
  maxRangeMs: number;
  maxPageSize: number;
  maxAggregateEvents: number;
  queryTimeoutMs: number;
};

export type CrossingReceipt = {
  ledgerId: string;
  contentDigest: string;
  acceptedAt: string;
};
export type AcceptedCrossing = CrossingInput & CrossingReceipt;
export type CrossingLedgerDocument = Omit<
  CrossingInput,
  'observedAt' | 'entryDelta' | 'exitDelta'
> & {
  _id: string;
  format: typeof EXACT_CROSSING_FORMAT;
  contentDigest: string;
  canonicalContent: string;
  observedAt: Date;
  acceptedAt: Date;
  // BSON int64 preserves every accepted safe integer before Decimal128 aggregation.
  entryDelta: mongo.Long | number;
  exitDelta: mongo.Long | number;
};

export type CrossingErrorCode =
  | 'invalid_input'
  | 'forbidden'
  | 'content_conflict'
  | 'persistence_unavailable'
  | 'invalid_cursor'
  | 'query_limit'
  | 'unsafe_total';

export class ExactCrossingError extends Error {
  constructor(
    readonly code: CrossingErrorCode,
    readonly retryable = false,
  ) {
    // Never put a Mongo error (which may contain the document) in outward messages.
    super(`Exact crossing ledger: ${code}`);
    this.name = 'ExactCrossingError';
  }
}

const HASH = /^[a-f0-9]{64}$/;
const INPUT_KEYS = [
  'tenantId',
  'publisherId',
  'producerGeneration',
  'contractVersion',
  'eventFamily',
  'sourceEventId',
  'cameraId',
  'boundaryId',
  'observedAt',
  'entryDelta',
  'exitDelta',
];
const MAJORITY_READ = {
  readConcern: { level: 'majority' as const },
  readPreference: 'primary' as const,
};
const SIMPLE_COLLATION = { locale: 'simple' };

function fail(code: CrossingErrorCode): never {
  throw new ExactCrossingError(code);
}
function sha(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
function eventIdentity(event: CrossingInput) {
  return [
    EXACT_CROSSING_FORMAT,
    event.tenantId,
    event.publisherId,
    event.producerGeneration,
    event.contractVersion,
    event.eventFamily,
    event.sourceEventId,
  ];
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function integer(value: unknown, positive = false): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= (positive ? 1 : 0);
}

/** UTC only; Date.parse alone accepts impossible calendar dates by rolling them forward. */
function instant(value: unknown): Date {
  if (typeof value !== 'string') return fail('invalid_input');
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return fail('invalid_input');
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z`;
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== normalized)
    return fail('invalid_input');
  return date;
}

function storedDelta(value: mongo.Long | number): number {
  const result = typeof value === 'number' ? value : value.toNumber();
  if (!integer(result)) return fail('unsafe_total');
  return result;
}

/** Single immutable insert is the acceptance boundary; there is no second mutable counter. */
export class ExactCrossingLedger {
  private readonly limits: Readonly<CrossingLedgerLimits>;

  constructor(
    private readonly collection: mongo.Collection<CrossingLedgerDocument>,
    limits: CrossingLedgerLimits,
    private readonly clock: () => Date = () => new Date(),
    private readonly startSession?: () => Promise<mongo.ClientSession>,
  ) {
    for (const value of Object.values(limits)) if (!integer(value, true)) fail('invalid_input');
    for (const name of [
      'maxIdentityBytes',
      'maxAssignments',
      'maxRangeMs',
      'maxPageSize',
      'maxAggregateEvents',
      'queryTimeoutMs',
    ] as const) {
      if (!integer(limits[name], true)) fail('invalid_input');
    }
    if (
      limits.maxPageSize === Number.MAX_SAFE_INTEGER ||
      limits.maxAggregateEvents === Number.MAX_SAFE_INTEGER
    )
      fail('invalid_input');
    this.limits = Object.freeze({ ...limits });
  }

  /** Explicit owner connection; never falls back to another database or opens a new connection. */
  static fromConnection(
    connection: Connection,
    expectedDatabaseName: string,
    limits: CrossingLedgerLimits,
  ) {
    if (
      !expectedDatabaseName ||
      !connection.db ||
      connection.db.databaseName !== expectedDatabaseName
    ) {
      throw new ExactCrossingError('persistence_unavailable');
    }
    return new ExactCrossingLedger(
      connection.db.collection<CrossingLedgerDocument>(EXACT_CROSSING_COLLECTION),
      limits,
      undefined,
      () => connection.startSession(),
    );
  }

  /** For a separately authorized owner migration. No TTL; _id supplies Mongo's atomic unique key. */
  async ensureQueryIndex(): Promise<void> {
    await this.collection.createIndex(
      { tenantId: 1, cameraId: 1, boundaryId: 1, observedAt: 1, _id: 1 },
      { name: 'exact_crossing_scoped_order_v1', collation: SIMPLE_COLLATION },
    );
  }

  async accept(
    access: CrossingWriterAccess,
    input: unknown,
  ): Promise<{
    status: 'accepted' | 'replayed';
    receipt: CrossingReceipt;
  }> {
    const document = this.prepareDocument(access, input);
    const { _id: ledgerId, contentDigest, canonicalContent } = document;
    try {
      const result = await this.collection.insertOne(document, {
        writeConcern: { w: 'majority', j: true },
      });
      if (result.acknowledged !== true)
        throw new ExactCrossingError('persistence_unavailable', true);
      return { status: 'accepted', receipt: this.receipt(document) };
    } catch (error) {
      if (!record(error) || error.code !== 11000) {
        throw new ExactCrossingError('persistence_unavailable', true);
      }
      let existing: CrossingLedgerDocument | null;
      try {
        existing = await this.collection.findOne(
          { _id: ledgerId, tenantId: document.tenantId },
          { ...MAJORITY_READ, maxTimeMS: this.limits.queryTimeoutMs },
        );
      } catch {
        throw new ExactCrossingError('persistence_unavailable', true);
      }
      if (!existing) throw new ExactCrossingError('persistence_unavailable', true);
      if (
        existing.contentDigest !== contentDigest ||
        existing.canonicalContent !== canonicalContent
      )
        fail('content_conflict');
      return { status: 'replayed', receipt: this.receipt(existing) };
    }
  }

  /**
   * Read and verify one immutable receipt without creating it. Fixture coverage uses this after
   * its publisher is fenced; absence or changed content therefore keeps coverage unavailable.
   */
  async readReceipt(access: CrossingWriterAccess, input: unknown): Promise<CrossingReceipt | null> {
    const expected = this.prepareDocument(access, input);
    let existing: CrossingLedgerDocument | null;
    try {
      existing = await this.collection.findOne(
        { _id: expected._id, tenantId: expected.tenantId },
        { ...MAJORITY_READ, maxTimeMS: this.limits.queryTimeoutMs },
      );
    } catch {
      throw new ExactCrossingError('persistence_unavailable', true);
    }
    if (!existing) return null;
    if (
      existing.contentDigest !== expected.contentDigest ||
      existing.canonicalContent !== expected.canonicalContent
    )
      fail('content_conflict');
    return this.receipt(existing);
  }

  /** Verify the same immutable receipts/zero absences without one round trip per observation. */
  async verifyObservationReceipts(access: CrossingWriterAccess, inputs: readonly unknown[]): Promise<boolean> {
    if (!Array.isArray(inputs) || inputs.length > this.limits.maxAggregateEvents) fail('query_limit');
    const expected = historyRequestProfile.sync('receipt_prepare', () => inputs.map((input) => this.prepareDocument(access, input, true)));
    historyRequestProfile.count('receipt_inputs', inputs.length);
    for (let offset = 0; offset < expected.length; offset += 3000) {
      const batches = [0, 1000, 2000].filter(start => offset + start < expected.length)
        .map(start => expected.slice(offset + start, offset + start + 1000));
      // Drain the bounded group, then preserve the original batch order of failures and missing proof.
      const results = await Promise.allSettled(batches.map(batch => {
        historyRequestProfile.count('receipt_batches');
        return historyRequestProfile.phase('receipt_query', () => this.collection.find(
          { tenantId: access.tenantId, _id: { $in: batch.map((row) => row._id) } },
          { ...MAJORITY_READ, maxTimeMS: this.limits.queryTimeoutMs, hint: '_id_',
            projection: { _id: 1, contentDigest: 1, canonicalContent: 1, acceptedAt: 1 } },
        ).limit(batch.length).toArray());
      }));
      for (let index = 0; index < batches.length; index++) {
        const batch = batches[index], result = results[index];
        if (result.status === 'rejected') throw new ExactCrossingError('persistence_unavailable', true);
        const rows = result.value;
        historyRequestProfile.count('receipt_rows_returned', rows.length);
        const matches = historyRequestProfile.sync('receipt_compare', () => {
          const found = new Map(rows.map((row) => [row._id, row]));
          for (const document of batch) {
            const existing = found.get(document._id);
            if (document.entryDelta.toString() === '0' && document.exitDelta.toString() === '0') {
              if (existing) fail('content_conflict');
            } else {
              if (!existing) return false;
              if (existing.contentDigest !== document.contentDigest ||
                  existing.canonicalContent !== document.canonicalContent) fail('content_conflict');
              this.receipt(existing);
            }
          }
          return true;
        });
        if (!matches) return false;
      }
    }
    return true;
  }

  private prepareDocument(
    access: CrossingWriterAccess,
    input: unknown,
    allowZero = false,
  ): CrossingLedgerDocument {
    const event = this.validateInput(access, input, allowZero);
    // Arrays lock field order and avoid delimiter collisions; strings are not normalized or coerced.
    const identity = eventIdentity(event);
    const ledgerId = sha(JSON.stringify(identity));
    const canonicalContent = JSON.stringify([
      ...identity,
      event.cameraId,
      event.boundaryId,
      event.observedAt,
      event.entryDelta,
      event.exitDelta,
    ]);
    const contentDigest = sha(canonicalContent);
    const acceptedAt = this.clock();
    if (!(acceptedAt instanceof Date) || !Number.isFinite(acceptedAt.getTime()))
      fail('invalid_input');
    return {
      ...event,
      _id: ledgerId,
      format: EXACT_CROSSING_FORMAT,
      contentDigest,
      canonicalContent,
      observedAt: new Date(event.observedAt),
      acceptedAt,
      entryDelta: mongo.Long.fromNumber(event.entryDelta),
      exitDelta: mongo.Long.fromNumber(event.exitDelta),
    };
  }

  /** No writes at boot: prove the owner supports a snapshot transaction before reading Redis. */
  async verifyTransactions(): Promise<void> {
    await this.inTransaction(async (session) => {
      await this.collection.findOne(
        { _id: '__exact_crossing_readiness__' },
        { session, maxTimeMS: this.limits.queryTimeoutMs },
      );
    });
  }

  /** The message's entire write set commits together. A competing transaction is retried from Redis. */
  async acceptBatch(
    items: readonly { access: CrossingWriterAccess; event: CrossingInput }[],
    afterCrossings?: (session: mongo.ClientSession) => Promise<void>,
  ): Promise<void> {
    if (!items.length || items.length > this.limits.maxAssignments) fail('query_limit');
    const documents = items.map(({ access, event }) => this.prepareDocument(access, event, true));
    if (new Set(documents.map((row) => row._id)).size !== documents.length) fail('invalid_input');
    await this.inTransaction(async (session) => {
      for (const document of documents) {
        const existing = await this.collection.findOne(
          { _id: document._id, tenantId: document.tenantId },
          { session, maxTimeMS: this.limits.queryTimeoutMs },
        );
        const zero =
          storedDelta(document.entryDelta) === 0 && storedDelta(document.exitDelta) === 0;
        if (existing) {
          if (
            zero ||
            existing.canonicalContent !== document.canonicalContent ||
            existing.contentDigest !== document.contentDigest
          )
            fail('content_conflict');
        } else if (!zero) {
          const result = await this.collection.insertOne(document, {
            session,
            maxTimeMS: this.limits.queryTimeoutMs,
          });
          if (result.acknowledged !== true)
            throw new ExactCrossingError('persistence_unavailable', true);
        }
      }
      await afterCrossings?.(session);
    });
  }

  private async inTransaction(
    operation: (session: mongo.ClientSession) => Promise<void>,
  ): Promise<void> {
    let session: mongo.ClientSession | undefined;
    try {
      if (!this.startSession) throw new Error('Transaction owner required');
      session = await this.startSession();
      session.startTransaction({
        readConcern: { level: 'snapshot' },
        readPreference: 'primary',
        writeConcern: { w: 'majority', j: true, wtimeoutMS: this.limits.queryTimeoutMs },
        maxCommitTimeMS: this.limits.queryTimeoutMs,
      });
      await operation(session);
      await session.commitTransaction();
    } catch (error) {
      if (session?.inTransaction()) await session.abortTransaction().catch(() => undefined);
      if (error instanceof ExactCrossingError) throw error;
      // Unknown commit outcomes remain pending. A replay checks every immutable record.
      throw new ExactCrossingError('persistence_unavailable', true);
    } finally {
      await session?.endSession();
    }
  }

  /** Zero/zero creates no accepted identity or receipt, but cannot disguise a changed accepted event. */
  async assertNoCrossing(access: CrossingWriterAccess, input: unknown): Promise<void> {
    const event = this.validateInput(access, input, true);
    if (event.entryDelta !== 0 || event.exitDelta !== 0) fail('invalid_input');
    let existing: CrossingLedgerDocument | null;
    try {
      existing = await this.collection.findOne(
        { _id: sha(JSON.stringify(eventIdentity(event))), tenantId: event.tenantId },
        { ...MAJORITY_READ, maxTimeMS: this.limits.queryTimeoutMs },
      );
    } catch {
      throw new ExactCrossingError('persistence_unavailable', true);
    }
    if (existing) fail('content_conflict');
  }

  async list(
    access: CrossingReaderAccess,
    request: CrossingPageRequest,
  ): Promise<{
    items: AcceptedCrossing[];
    nextCursor: string | null;
  }> {
    const range = this.prepareRange(access, request);
    if (!integer(request.pageSize, true) || request.pageSize > this.limits.maxPageSize)
      fail('query_limit');
    const filter = request.cursor
      ? {
          $and: [
            range.filter,
            this.cursorFilter(request.cursor, range.scope, range.from, range.to),
          ],
        }
      : range.filter;
    let documents: CrossingLedgerDocument[];
    historyRequestProfile.count('ledger_list_queries');
    try {
      documents = await historyRequestProfile.phase('ledger_list_query', () => this.collection
        .find(filter, {
          ...MAJORITY_READ,
          maxTimeMS: this.limits.queryTimeoutMs,
          collation: SIMPLE_COLLATION,
        })
        .sort({ observedAt: 1, _id: 1 })
        .limit(request.pageSize + 1)
        .toArray());
    } catch {
      throw new ExactCrossingError('persistence_unavailable', true);
    }
    historyRequestProfile.count('ledger_list_rows_returned', documents.length);
    const page = documents.slice(0, request.pageSize);
    const last = page[page.length - 1];
    return {
      items: page.map((row) => this.event(row)),
      nextCursor:
        documents.length > request.pageSize && last
          ? Buffer.from(
              JSON.stringify([1, range.scope, last.observedAt.toISOString(), last._id]),
            ).toString('base64url')
          : null,
    };
  }

  /** Exact totals for accepted ledger rows in this scope/range; no assertion of provider completeness. */
  async totals(
    access: CrossingReaderAccess,
    request: CrossingRange,
  ): Promise<{
    acceptedEvents: number;
    entryCrossings: number;
    exitCrossings: number;
  }> {
    const { filter } = this.prepareRange(access, request);
    type AggregateRow = {
      acceptedEvents: number;
      entryCrossings: mongo.Decimal128;
      exitCrossings: mongo.Decimal128;
    };
    let rows: AggregateRow[];
    historyRequestProfile.count('totals_queries');
    try {
      rows = await historyRequestProfile.phase('totals_query', () => this.collection
        .aggregate<AggregateRow>(
          [
            { $match: filter },
            { $limit: this.limits.maxAggregateEvents + 1 },
            {
              $group: {
                _id: null,
                acceptedEvents: { $sum: 1 },
                entryCrossings: { $sum: { $toDecimal: '$entryDelta' } },
                exitCrossings: { $sum: { $toDecimal: '$exitDelta' } },
              },
            },
          ],
          { ...MAJORITY_READ, maxTimeMS: this.limits.queryTimeoutMs, collation: SIMPLE_COLLATION },
        )
        .toArray());
    } catch {
      throw new ExactCrossingError('persistence_unavailable', true);
    }
    historyRequestProfile.count('totals_rows_returned', rows.length);
    if (!rows.length) return { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 };
    const row = rows[0];
    if (!integer(row.acceptedEvents) || row.acceptedEvents > this.limits.maxAggregateEvents)
      fail('query_limit');
    const entryCrossings = Number(row.entryCrossings.toString());
    const exitCrossings = Number(row.exitCrossings.toString());
    if (!integer(entryCrossings) || !integer(exitCrossings)) fail('unsafe_total');
    return { acceptedEvents: row.acceptedEvents, entryCrossings, exitCrossings };
  }

  private identifier(value: unknown): string {
    if (
      typeof value !== 'string' ||
      !value ||
      value !== value.trim() ||
      /[\u0000-\u001f\u007f]/.test(value) ||
      // Unicode mode treats valid surrogate pairs as one code point; only lone halves match.
      /[\uD800-\uDFFF]/u.test(value) ||
      Buffer.byteLength(value, 'utf8') > this.limits.maxIdentityBytes
    )
      fail('invalid_input');
    return value;
  }

  private validateInput(
    access: CrossingWriterAccess,
    input: unknown,
    allowNoCrossing = false,
  ): CrossingInput {
    if (!record(input) || Object.keys(input).some((key) => !INPUT_KEYS.includes(key)))
      fail('invalid_input');
    const event: CrossingInput = {
      tenantId: this.identifier(input.tenantId),
      publisherId: this.identifier(input.publisherId),
      producerGeneration: this.identifier(input.producerGeneration),
      sourceEventId: this.identifier(input.sourceEventId),
      cameraId: this.identifier(input.cameraId),
      boundaryId: this.identifier(input.boundaryId),
      contractVersion: input.contractVersion as number,
      eventFamily: input.eventFamily as 'crossing',
      observedAt: instant(input.observedAt).toISOString(),
      entryDelta: input.entryDelta as number,
      exitDelta: input.exitDelta as number,
    };
    if (
      !integer(event.contractVersion, true) ||
      event.eventFamily !== 'crossing' ||
      !integer(event.entryDelta) ||
      !integer(event.exitDelta) ||
      (!event.entryDelta && !event.exitDelta && !allowNoCrossing)
    )
      fail('invalid_input');
    if (
      !access ||
      event.tenantId !== access.tenantId ||
      event.publisherId !== access.publisherId ||
      event.producerGeneration !== access.activeProducerGeneration ||
      event.cameraId !== access.cameraId ||
      event.boundaryId !== access.boundaryId ||
      !Array.isArray(access.allowedContractVersions) ||
      !access.allowedContractVersions.includes(event.contractVersion)
    )
      fail('forbidden');
    return event;
  }

  private prepareRange(access: CrossingReaderAccess, request: CrossingRange) {
    const tenantId = this.identifier(request.tenantId);
    if (!access || tenantId !== access.tenantId || !Array.isArray(access.allowedAssignments))
      fail('forbidden');
    if (
      !Array.isArray(request.assignments) ||
      !request.assignments.length ||
      request.assignments.length > this.limits.maxAssignments ||
      access.allowedAssignments.length > this.limits.maxAssignments
    )
      fail('query_limit');
    const assignments = request.assignments
      .map((item) => {
        if (!record(item)) fail('invalid_input');
        const pair = {
          cameraId: this.identifier(item.cameraId),
          boundaryId: this.identifier(item.boundaryId),
        };
        if (
          !access.allowedAssignments.some(
            (allowed) =>
              allowed.cameraId === pair.cameraId && allowed.boundaryId === pair.boundaryId,
          )
        )
          fail('forbidden');
        return pair;
      })
      .sort((a, b) => {
        const left = JSON.stringify([a.cameraId, a.boundaryId]),
          right = JSON.stringify([b.cameraId, b.boundaryId]);
        return left < right ? -1 : left > right ? 1 : 0;
      });
    const from = instant(request.fromInclusive),
      to = instant(request.toExclusive);
    if (to.getTime() <= from.getTime() || to.getTime() - from.getTime() > this.limits.maxRangeMs)
      fail('query_limit');
    const scope = sha(
      JSON.stringify([tenantId, assignments, from.toISOString(), to.toISOString()]),
    );
    const filter: mongo.Filter<CrossingLedgerDocument> = {
      tenantId,
      $or: assignments,
      observedAt: { $gte: from, $lt: to },
    };
    return { filter, scope, from, to };
  }

  private cursorFilter(
    cursor: string,
    scope: string,
    from: Date,
    to: Date,
  ): mongo.Filter<CrossingLedgerDocument> {
    // Protocol envelope bound only; not an event or provider throughput limit.
    if (typeof cursor !== 'string' || cursor.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(cursor))
      fail('invalid_cursor');
    try {
      const decoded: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (
        !Array.isArray(decoded) ||
        decoded.length !== 4 ||
        decoded[0] !== 1 ||
        decoded[1] !== scope ||
        typeof decoded[3] !== 'string' ||
        !HASH.test(decoded[3])
      )
        fail('invalid_cursor');
      const after = instant(decoded[2]);
      if (after < from || after >= to) fail('invalid_cursor');
      return {
        $or: [{ observedAt: { $gt: after } }, { observedAt: after, _id: { $gt: decoded[3] } }],
      };
    } catch {
      return fail('invalid_cursor');
    }
  }

  private receipt(row: CrossingLedgerDocument): CrossingReceipt {
    return {
      ledgerId: row._id,
      contentDigest: row.contentDigest,
      acceptedAt: row.acceptedAt.toISOString(),
    };
  }

  private event(row: CrossingLedgerDocument): AcceptedCrossing {
    return {
      tenantId: row.tenantId,
      publisherId: row.publisherId,
      producerGeneration: row.producerGeneration,
      contractVersion: row.contractVersion,
      eventFamily: row.eventFamily,
      sourceEventId: row.sourceEventId,
      cameraId: row.cameraId,
      boundaryId: row.boundaryId,
      observedAt: row.observedAt.toISOString(),
      entryDelta: storedDelta(row.entryDelta),
      exitDelta: storedDelta(row.exitDelta),
      ...this.receipt(row),
    };
  }
}
