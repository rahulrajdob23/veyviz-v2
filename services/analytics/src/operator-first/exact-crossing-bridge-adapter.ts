import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { Connection, ClientSession, Model } from 'mongoose';
import {
  ExactCrossingObservationV1Schema,
  type ExactCrossingObservationV1,
  type ExactCrossingObservationReceiptV1,
} from '@veyviz/shared/dist/domain/exact-crossing-observation';
import { MeasurementConfigProjectionEntity } from '../models/measurement-v2.model';
import { validateMeasurementProjection } from '../services/measurement-config-projection.service';
import type { MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import {
  MongoCrossingProgressStore,
  type CrossingProgressInput,
} from '../operator-facts/crossing-progress.store';
import {
  validExactConsumerConfig,
  type ExactCrossingConsumerConfig,
} from './exact-crossing-consumer';
import {
  EXACT_CROSSING_COLLECTION,
  ExactCrossingLedger,
  type CrossingInput,
  type CrossingLedgerLimits,
  type CrossingWriterAccess,
} from './exact-crossing-ledger';

export class ExactCrossingAdapterError extends Error {
  constructor(
    readonly code:
      | 'invalid_config'
      | 'activation_unavailable'
      | 'invalid_stamps'
      | 'invalid_item'
      | 'unresolved_scope'
      | 'configuration_unavailable'
      | 'configuration_stale'
      | 'configuration_invalid',
  ) {
    super(`Exact crossing adapter: ${code}`);
    this.name = 'ExactCrossingAdapterError';
  }
}

type Assignment = {
  tenantId: string;
  publisherId: string;
  publisherGeneration: string;
  sourceStream: string;
  canonicalCameraId: string;
  itemKey: string;
  boundaryId: string;
  allowedContractVersions: number[];
  requireIssuedConfiguration?: true;
};
export type ExactFixtureCoverageReceipt = {
  sourceEventId: string;
  cameraId: string;
  boundaryId: string;
  observedAt: string;
  entryDelta: number;
  exitDelta: number;
};
export type ExactFixtureCoverageConfig = {
  contractVersion: 'r1a.finite-fixture-coverage.v1';
  status: 'collecting' | 'sealed';
  fixtureRunId: string;
  approvalDigest: string;
  tenantId: string;
  siteId: string;
  timePolicyVersion: number;
  fromInclusive: string;
  publisherId: string;
  publisherGeneration: string;
  sourceStream: string;
  consumerStartId: string;
  expectedReceipts: ExactFixtureCoverageReceipt[];
  seal: null | {
    sealedAt: string;
    publisherFence: { status: 'revoked'; observedAt: string; credentialRejected: true };
    consumerDrain: {
      observedAt: string;
      pendingCount: 0;
      lastDeliveredId: string;
      tailId: string;
    };
  };
};
export type ExactCrossingAdapterConfig = {
  ownerDatabaseName: string;
  contractVersion: number;
  maxItemsPerMessage: number;
  registryMaxEntries: number;
  limits: CrossingLedgerLimits;
  assignments: Assignment[];
  consumer: ExactCrossingConsumerConfig;
  coverage?: ExactFixtureCoverageConfig;
};
type Stamps = {
  publisher_id: string;
  publisher_generation: string;
  source_stream: string;
  source_message_id: string;
};
type PreparedCrossing = { access: CrossingWriterAccess; event: CrossingInput };
type PreparedProgress = PreparedCrossing & { input: CrossingProgressInput };
type PreparedObservation = PreparedProgress & { body: ExactCrossingObservationV1 };
const STAMPS = [
  'publisher_id',
  'publisher_generation',
  'source_stream',
  'source_message_id',
] as const;
const LIMIT_KEYS = [
  'maxIdentityBytes',
  'maxAssignments',
  'maxRangeMs',
  'maxPageSize',
  'maxAggregateEvents',
  'queryTimeoutMs',
] as const;
const COVERAGE_KEYS = [
  'contractVersion',
  'status',
  'fixtureRunId',
  'approvalDigest',
  'tenantId',
  'siteId',
  'timePolicyVersion',
  'fromInclusive',
  'publisherId',
  'publisherGeneration',
  'sourceStream',
  'consumerStartId',
  'expectedReceipts',
  'seal',
] as const;
const COVERAGE_RECEIPT_KEYS = [
  'sourceEventId',
  'cameraId',
  'boundaryId',
  'observedAt',
  'entryDelta',
  'exitDelta',
] as const;
const REDIS_ID = /^(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/u;

function fail(code: ExactCrossingAdapterError['code']): never {
  throw new ExactCrossingAdapterError(code);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function identifier(value: unknown, maxBytes: number): value is string {
  return (
    typeof value === 'string' &&
    !!value &&
    value === value.trim() &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    !/[\uD800-\uDFFF]/u.test(value) &&
    Buffer.byteLength(value, 'utf8') <= maxBytes
  );
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}
function utcInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/u.exec(value);
  if (!match) return false;
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z`;
  return (
    Number.isFinite(Date.parse(normalized)) && new Date(normalized).toISOString() === normalized
  );
}

/** File-first, parsed once by AnalyticsService at construction. No inline or secret config. */
export function loadExactCrossingAdapterConfig(
  env: NodeJS.ProcessEnv,
  readFile: (path: string, maxBytes: number) => Buffer = readBoundedConfig,
): ExactCrossingAdapterConfig | null {
  if (
    env.ANALYTICS_EXACT_CROSSING_ENABLED === undefined ||
    env.ANALYTICS_EXACT_CROSSING_ENABLED === 'false'
  )
    return null;
  if (env.ANALYTICS_EXACT_CROSSING_ENABLED !== 'true') fail('invalid_config');
  try {
    const path = env.ANALYTICS_EXACT_CROSSING_CONFIG_FILE;
    const byteLimitText = env.ANALYTICS_EXACT_CROSSING_CONFIG_MAX_BYTES;
    const maxBytes = Number(byteLimitText);
    const ownerDatabaseName = env.ANALYTICS_MONGO_DB;
    if (
      !path?.trim() ||
      !byteLimitText ||
      !/^[1-9][0-9]*$/.test(byteLimitText) ||
      !positive(maxBytes) ||
      !ownerDatabaseName?.trim() ||
      ownerDatabaseName !== ownerDatabaseName.trim()
    )
      fail('invalid_config');
    const bytes = readFile(path, maxBytes);
    if (bytes.length > maxBytes) fail('invalid_config');
    const config: unknown = JSON.parse(bytes.toString('utf8'));
    if (
      !record(config) ||
      !exactKeys(config, [
        'contractVersion',
        'maxItemsPerMessage',
        'registryMaxEntries',
        'limits',
        'assignments',
        'consumer',
        ...(config.contractVersion === 1 ? ['coverage'] : []),
      ])
    )
      fail('invalid_config');
    if (
      (config.contractVersion !== 1 && config.contractVersion !== 2) ||
      !positive(config.maxItemsPerMessage) ||
      !positive(config.registryMaxEntries)
    )
      fail('invalid_config');
    if (
      !record(config.limits) ||
      !exactKeys(config.limits, LIMIT_KEYS) ||
      !LIMIT_KEYS.every((key) =>
        positive(config.limits && (config.limits as Record<string, unknown>)[key]),
      )
    )
      fail('invalid_config');
    const limits = config.limits as unknown as CrossingLedgerLimits;
    if (
      !validExactConsumerConfig(config.consumer) ||
      config.maxItemsPerMessage > limits.maxAssignments
    )
      fail('invalid_config');
    if (
      limits.maxPageSize === Number.MAX_SAFE_INTEGER ||
      limits.maxAggregateEvents === Number.MAX_SAFE_INTEGER
    )
      fail('invalid_config');
    if (
      !Array.isArray(config.assignments) ||
      !config.assignments.length ||
      config.assignments.length > config.registryMaxEntries
    )
      fail('invalid_config');
    const lookupKeys = new Set<string>(),
      boundaryOwners = new Set<string>();
    const generations = new Map<string, string>();
    for (const row of config.assignments) {
      if (
        !record(row) ||
        !exactKeys(row, [
          'tenantId',
          'publisherId',
          'publisherGeneration',
          'sourceStream',
          'canonicalCameraId',
          'itemKey',
          'boundaryId',
          'allowedContractVersions',
          ...('requireIssuedConfiguration' in row ? ['requireIssuedConfiguration'] : []),
        ]) ||
        ('requireIssuedConfiguration' in row && (config.contractVersion !== 2 || row.requireIssuedConfiguration !== true))
      )
        fail('invalid_config');
      for (const key of [
        'tenantId',
        'publisherId',
        'publisherGeneration',
        'sourceStream',
        'canonicalCameraId',
        'itemKey',
        'boundaryId',
      ]) {
        if (!identifier(row[key], limits.maxIdentityBytes)) fail('invalid_config');
      }
      // Only configured publisher-scoped source keys qualify; Analytics' internal stream is not an identity.
      if (
        !(row.sourceStream as string).startsWith(`tenant:${row.tenantId}:publisher:`) ||
        !(row.sourceStream as string).endsWith(':analytics:footfall')
      )
        fail('invalid_config');
      if (
        !Array.isArray(row.allowedContractVersions) ||
        !row.allowedContractVersions.length ||
        row.allowedContractVersions.length > limits.maxAssignments ||
        !row.allowedContractVersions.every(positive) ||
        new Set(row.allowedContractVersions).size !== row.allowedContractVersions.length ||
        !row.allowedContractVersions.includes(config.contractVersion)
      )
        fail('invalid_config');
      const lookup = JSON.stringify([
        row.publisherId,
        row.publisherGeneration,
        row.sourceStream,
        row.tenantId,
        row.canonicalCameraId,
        row.itemKey,
      ]);
      const boundary = JSON.stringify([row.tenantId, row.canonicalCameraId, row.boundaryId]);
      const publisher = JSON.stringify([row.tenantId, row.publisherId]);
      if (
        lookupKeys.has(lookup) ||
        boundaryOwners.has(boundary) ||
        (generations.has(publisher) && generations.get(publisher) !== row.publisherGeneration)
      )
        fail('invalid_config');
      lookupKeys.add(lookup);
      boundaryOwners.add(boundary);
      generations.set(publisher, row.publisherGeneration as string);
    }
    if (config.contractVersion === 2) return { ...config, ownerDatabaseName } as ExactCrossingAdapterConfig;
    const coverage = config.coverage;
    if (
      !record(coverage) ||
      !exactKeys(coverage, COVERAGE_KEYS) ||
      coverage.contractVersion !== 'r1a.finite-fixture-coverage.v1' ||
      (coverage.status !== 'collecting' && coverage.status !== 'sealed') ||
      !identifier(coverage.fixtureRunId, limits.maxIdentityBytes) ||
      !(coverage.fixtureRunId as string).startsWith('r1a-') ||
      typeof coverage.approvalDigest !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(coverage.approvalDigest) ||
      !identifier(coverage.tenantId, limits.maxIdentityBytes) ||
      !identifier(coverage.siteId, limits.maxIdentityBytes) ||
      !positive(coverage.timePolicyVersion) ||
      !utcInstant(coverage.fromInclusive) ||
      !identifier(coverage.publisherId, limits.maxIdentityBytes) ||
      !identifier(coverage.publisherGeneration, limits.maxIdentityBytes) ||
      !identifier(coverage.sourceStream, limits.maxIdentityBytes) ||
      typeof coverage.consumerStartId !== 'string' ||
      !REDIS_ID.test(coverage.consumerStartId) ||
      coverage.consumerStartId !== (config.consumer as ExactCrossingConsumerConfig).startId ||
      !Array.isArray(coverage.expectedReceipts) ||
      !coverage.expectedReceipts.length ||
      coverage.expectedReceipts.length > limits.maxAssignments
    )
      fail('invalid_config');
    const coverageAssignment = (config.assignments as Assignment[]).find(
      (row) =>
        row.tenantId === coverage.tenantId &&
        row.publisherId === coverage.publisherId &&
        row.publisherGeneration === coverage.publisherGeneration &&
        row.sourceStream === coverage.sourceStream,
    );
    if (!coverageAssignment) fail('invalid_config');
    const receiptIds = new Set<string>();
    for (const receipt of coverage.expectedReceipts) {
      if (
        !record(receipt) ||
        !exactKeys(receipt, COVERAGE_RECEIPT_KEYS) ||
        !identifier(receipt.sourceEventId, limits.maxIdentityBytes) ||
        receiptIds.has(receipt.sourceEventId as string) ||
        receipt.cameraId !== coverageAssignment.canonicalCameraId ||
        receipt.boundaryId !== coverageAssignment.boundaryId ||
        !utcInstant(receipt.observedAt) ||
        Date.parse(receipt.observedAt as string) < Date.parse(coverage.fromInclusive as string) ||
        typeof receipt.entryDelta !== 'number' ||
        !Number.isSafeInteger(receipt.entryDelta) ||
        receipt.entryDelta < 0 ||
        typeof receipt.exitDelta !== 'number' ||
        !Number.isSafeInteger(receipt.exitDelta) ||
        receipt.exitDelta < 0 ||
        (receipt.entryDelta === 0 && receipt.exitDelta === 0)
      )
        fail('invalid_config');
      receiptIds.add(receipt.sourceEventId as string);
    }
    if (coverage.status === 'collecting') {
      if (coverage.seal !== null) fail('invalid_config');
    } else {
      const seal = coverage.seal;
      if (
        !record(seal) ||
        !exactKeys(seal, ['sealedAt', 'publisherFence', 'consumerDrain']) ||
        !utcInstant(seal.sealedAt) ||
        !record(seal.publisherFence) ||
        !exactKeys(seal.publisherFence, ['status', 'observedAt', 'credentialRejected']) ||
        seal.publisherFence.status !== 'revoked' ||
        seal.publisherFence.credentialRejected !== true ||
        !utcInstant(seal.publisherFence.observedAt) ||
        !record(seal.consumerDrain) ||
        !exactKeys(seal.consumerDrain, [
          'observedAt',
          'pendingCount',
          'lastDeliveredId',
          'tailId',
        ]) ||
        !utcInstant(seal.consumerDrain.observedAt) ||
        seal.consumerDrain.pendingCount !== 0 ||
        typeof seal.consumerDrain.lastDeliveredId !== 'string' ||
        !REDIS_ID.test(seal.consumerDrain.lastDeliveredId) ||
        typeof seal.consumerDrain.tailId !== 'string' ||
        !REDIS_ID.test(seal.consumerDrain.tailId) ||
        seal.consumerDrain.lastDeliveredId !== seal.consumerDrain.tailId ||
        Date.parse(seal.publisherFence.observedAt) > Date.parse(seal.sealedAt) ||
        Date.parse(seal.consumerDrain.observedAt) > Date.parse(seal.sealedAt) ||
        (coverage.expectedReceipts as ExactFixtureCoverageReceipt[]).some(
          (receipt) => Date.parse(receipt.observedAt) > Date.parse(seal.sealedAt as string),
        )
      )
        fail('invalid_config');
    }
    // This is an explicit Veyviz-side owner gate pending a Topology-owned assignment feed.
    // All bounds are application safety limits, not supplier capacity or retention promises.
    return { ...config, ownerDatabaseName } as ExactCrossingAdapterConfig;
  } catch {
    return fail('invalid_config');
  }
}

function readBoundedConfig(path: string, maxBytes: number): Buffer {
  const descriptor = openSync(path, 'r');
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > maxBytes) fail('invalid_config');
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (!read) fail('invalid_config');
      offset += read;
    }
    // Refuse a config that grew while being read without allocating its unbounded tail.
    if (readSync(descriptor, Buffer.alloc(1), 0, 1, null)) fail('invalid_config');
    return bytes;
  } finally {
    closeSync(descriptor);
  }
}

/** Gated exact writer. Reader and data-retention activation remain separate gates. */
export class ExactCrossingBridgeAdapter {
  private constructor(
    private readonly ledger: ExactCrossingLedger,
    private readonly config: ExactCrossingAdapterConfig,
    private readonly progress: MongoCrossingProgressStore,
    private readonly connection?: Connection,
  ) {}

  static async initialize(
    config: ExactCrossingAdapterConfig,
    connection?: Connection,
  ): Promise<ExactCrossingBridgeAdapter> {
    try {
      if (
        !connection ||
        connection.readyState !== 1 ||
        !connection.db ||
        connection.db.databaseName !== config.ownerDatabaseName
      )
        fail('activation_unavailable');
      const collection = connection.db.collection(EXACT_CROSSING_COLLECTION);
      // Readiness only: the owner migration must provision these indexes; boot installs no index or TTL.
      const indexes = await collection
        .listIndexes({ maxTimeMS: config.limits.queryTimeoutMs })
        .toArray();
      const idIndex = indexes.some(
        (index) => index.name === '_id_' && JSON.stringify(index.key) === '{"_id":1}',
      );
      const queryIndex = indexes.some(
        (index) =>
          index.name === 'exact_crossing_scoped_order_v1' &&
          JSON.stringify(index.key) ===
            '{"tenantId":1,"cameraId":1,"boundaryId":1,"observedAt":1,"_id":1}' &&
          (!index.collation || index.collation.locale === 'simple') &&
          !index.hidden &&
          !index.sparse &&
          !index.partialFilterExpression,
      );
      if (
        !idIndex ||
        !queryIndex ||
        indexes.some((index) => index.expireAfterSeconds !== undefined)
      )
        fail('activation_unavailable');
      const ledger = ExactCrossingLedger.fromConnection(
        connection,
        config.ownerDatabaseName,
        config.limits,
      );
      await ledger.verifyTransactions();
      const progress = MongoCrossingProgressStore.fromConnection(
        connection, config.ownerDatabaseName, ledger, config.limits,
      );
      if (config.contractVersion === 2) await progress.verifyReadiness();
      return new ExactCrossingBridgeAdapter(ledger, config, progress, connection);
    } catch {
      return fail('activation_unavailable');
    }
  }

  /**
   * The exact worker shares the internal footfall stream with the normal analytics reader. It
   * claims only the publisher generation and publisher-scoped source stream named by this run.
   * A claimed delivery is still validated in full by acceptFootfallItems; this prefilter only
   * keeps unrelated customer traffic out of this run's retry queue.
   */
  claimsFootfallDelivery(fields: string[]): boolean {
    const values = new Map<(typeof STAMPS)[number], string[]>();
    for (let index = 0; index + 1 < fields.length; index += 2) {
      const key = fields[index] as (typeof STAMPS)[number];
      if (!STAMPS.includes(key) || key === 'source_message_id') continue;
      values.set(key, [...(values.get(key) ?? []), fields[index + 1]]);
    }
    return this.config.assignments.some(
      (assignment) =>
        values.get('publisher_id')?.includes(assignment.publisherId) === true &&
        values.get('publisher_generation')?.includes(assignment.publisherGeneration) === true &&
        values.get('source_stream')?.includes(assignment.sourceStream) === true,
    );
  }

  async acceptFootfallItems(
    fields: string[],
    scope: { tenantId: string; canonicalCameraId: string; siteId?: string },
    items: unknown,
    timestamp: unknown,
  ): Promise<void> {
    const stamps = this.stamps(fields);
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > this.config.maxItemsPerMessage ||
      typeof timestamp !== 'number' ||
      !Number.isSafeInteger(timestamp) ||
      timestamp < 0 ||
      !Number.isFinite(new Date(timestamp).getTime())
    )
      fail('invalid_item');
    const prepared: PreparedCrossing[] = [];
    const progressRows: PreparedProgress[] = [];
    const issued: PreparedObservation[] = [];
    const hasIssuedObservations = items.some(item => record(item) && 'exactObservation' in item);
    if (hasIssuedObservations && this.config.contractVersion !== 2) fail('invalid_item');
    const keys = new Set<string>();
    const sourceEventIds = new Set<string>();
    for (const item of items) {
      if (!record(item)) fail('invalid_item');
      const rawKey = item.line_entrance_id;
      const key =
        typeof rawKey === 'number' && Number.isSafeInteger(rawKey) && rawKey >= 0
          ? String(rawKey)
          : rawKey;
      if (!identifier(key, this.config.limits.maxIdentityBytes) || keys.has(key))
        fail('invalid_item');
      keys.add(key);
      const assignment = this.config.assignments.find(
        (row) =>
          row.publisherId === stamps.publisher_id &&
          row.publisherGeneration === stamps.publisher_generation &&
          row.sourceStream === stamps.source_stream &&
          row.tenantId === scope.tenantId &&
          row.canonicalCameraId === scope.canonicalCameraId &&
          row.itemKey === key,
      );
      if (!assignment) fail('unresolved_scope');
      if (assignment.requireIssuedConfiguration && !hasIssuedObservations) fail('invalid_item');
      const entryDelta = item.in,
        exitDelta = item.out;
      if (
        typeof entryDelta !== 'number' ||
        !Number.isSafeInteger(entryDelta) ||
        entryDelta < 0 ||
        typeof exitDelta !== 'number' ||
        !Number.isSafeInteger(exitDelta) ||
        exitDelta < 0
      )
        fail('invalid_item');
      const sourceEventId = item.sourceEventId;
      if (
        !identifier(sourceEventId, this.config.limits.maxIdentityBytes) ||
        sourceEventIds.has(sourceEventId)
      )
        fail('invalid_item');
      sourceEventIds.add(sourceEventId);
      if (hasIssuedObservations) {
        const parsed = ExactCrossingObservationV1Schema.safeParse(item.exactObservation);
        if (!parsed.success) fail('invalid_item');
        const body = parsed.data;
        if (body.sourceEventId !== sourceEventId || Date.parse(body.observedAt) !== timestamp ||
            body.entryDelta !== entryDelta || body.exitDelta !== exitDelta ||
            (item.observationSequence !== undefined && item.observationSequence !== body.observationSequence) ||
            (item.progress !== undefined && !isDeepStrictEqual(item.progress, body.progress))) fail('invalid_item');
        issued.push(this.prepareObservation(assignment, body));
        continue;
      }
      const access: CrossingWriterAccess = {
        tenantId: assignment.tenantId,
        publisherId: assignment.publisherId,
        activeProducerGeneration: assignment.publisherGeneration,
        allowedContractVersions: assignment.allowedContractVersions,
        cameraId: assignment.canonicalCameraId,
        boundaryId: assignment.boundaryId,
      };
      prepared.push({
        access,
        event: {
          tenantId: scope.tenantId,
          publisherId: stamps.publisher_id,
          producerGeneration: stamps.publisher_generation,
          contractVersion: this.config.contractVersion,
          eventFamily: 'crossing',
          sourceEventId,
          cameraId: scope.canonicalCameraId,
          boundaryId: assignment.boundaryId,
          observedAt: new Date(timestamp).toISOString(),
          entryDelta,
          exitDelta,
        },
      });
      if (this.config.contractVersion === 2) {
        if (!identifier(scope.siteId, this.config.limits.maxIdentityBytes)) fail('unresolved_scope');
        const input = { observationSequence: item.observationSequence, progress: item.progress } as CrossingProgressInput;
        try {
          this.progress.validate(prepared[prepared.length - 1].event, input);
        } catch {
          fail('invalid_item');
        }
        progressRows.push({ ...prepared[prepared.length - 1], input });
      }
    }
    if (hasIssuedObservations) {
      if (!identifier(scope.siteId, this.config.limits.maxIdentityBytes)) fail('unresolved_scope');
      await this.persistIssuedObservations(issued, scope.siteId);
      return;
    }
    await this.persist(prepared, progressRows, scope.siteId);
  }

  /** Machine identity comes from the authenticated owner command, never from HTTP body stamps. */
  async acceptMachineObservation(
    authority: { tenantId: string; publisherId: string },
    input: unknown,
  ): Promise<ExactCrossingObservationReceiptV1> {
    const parsed = ExactCrossingObservationV1Schema.safeParse(input);
    if (!parsed.success || this.config.contractVersion !== 2) fail('invalid_item');
    const body = parsed.data;
    if (!identifier(authority.tenantId, this.config.limits.maxIdentityBytes) ||
        !identifier(authority.publisherId, this.config.limits.maxIdentityBytes)) fail('unresolved_scope');
    const assignments = this.config.assignments.filter(row =>
      row.tenantId === authority.tenantId && row.publisherId === authority.publisherId &&
      row.canonicalCameraId === body.registryId && row.boundaryId === body.boundaryId &&
      row.allowedContractVersions.includes(2));
    if (assignments.length !== 1) fail('unresolved_scope');
    await this.persistIssuedObservations([this.prepareObservation(assignments[0], body)]);
    return {
      contractVersion: 'analytics.crossing-observation.receipt.v1', status: 'accepted',
      sourceEventId: body.sourceEventId, registryId: body.registryId, boundaryId: body.boundaryId,
      observationSequence: body.observationSequence, observedAt: body.observedAt,
      completeThrough: body.progress.completeThrough,
    };
  }

  private prepareObservation(assignment: Assignment, body: ExactCrossingObservationV1): PreparedObservation {
    // Topology derives exterior boundary identities from the published entrance-line geometry ID.
    if (body.registryId !== assignment.canonicalCameraId || body.boundaryId !== assignment.boundaryId ||
        body.geometryId !== assignment.boundaryId || !assignment.allowedContractVersions.includes(2)) fail('unresolved_scope');
    if (Date.parse(body.observedAt) > Date.now() + 120_000 ||
        Date.parse(body.progress.completeThrough) > Date.now() + 120_000) fail('invalid_item');
    const access: CrossingWriterAccess = {
      tenantId: assignment.tenantId, publisherId: assignment.publisherId,
      activeProducerGeneration: assignment.publisherGeneration,
      allowedContractVersions: assignment.allowedContractVersions,
      cameraId: assignment.canonicalCameraId, boundaryId: assignment.boundaryId,
    };
    const event: CrossingInput = {
      tenantId: assignment.tenantId, publisherId: assignment.publisherId,
      producerGeneration: assignment.publisherGeneration, contractVersion: 2,
      eventFamily: 'crossing', sourceEventId: body.sourceEventId,
      cameraId: assignment.canonicalCameraId, boundaryId: assignment.boundaryId,
      observedAt: body.observedAt, entryDelta: body.entryDelta, exitDelta: body.exitDelta,
    };
    const progress: CrossingProgressInput = {
      observationSequence: body.observationSequence, progress: body.progress,
      issuedConfiguration: {
        calibrationVersion: body.calibrationVersion, projectionSeq: body.projectionSeq,
        geometryId: body.geometryId, geometryRevisionId: body.geometryRevisionId,
        measurementBindingId: body.measurementBindingId, bindingRevisionId: body.bindingRevisionId,
        bindingHash: body.bindingHash,
      },
    };
    try { this.progress.validate(event, progress); } catch { fail('invalid_item'); }
    return { access, event, input: progress, body };
  }

  private async persistIssuedObservations(observations: PreparedObservation[], siteId?: string) {
    const pending: PreparedObservation[] = [];
    for (const observation of observations) {
      const { access, event, input } = observation;
      if (!await this.progress.acceptedReplay(access, event, input)) pending.push(observation);
    }
    if (!pending.length) return;
    let configurationRejection: ExactCrossingAdapterError | undefined;
    try {
      await this.persist(pending, pending, undefined,
        async session => {
          try {
            let ownerSiteId = siteId;
            for (const { access, body } of pending) {
              const fencedSiteId = await this.fenceMachineConfiguration(access.tenantId, body, session);
              if (ownerSiteId !== undefined && ownerSiteId !== fencedSiteId) fail('unresolved_scope');
              ownerSiteId = fencedSiteId;
            }
            return ownerSiteId!;
          } catch (error) {
            if (error instanceof ExactCrossingAdapterError) configurationRejection = error;
            throw error;
          }
        });
    } catch (error) {
      // The ledger aborts before this known owner rejection is translated for the public caller.
      throw configurationRejection ?? error;
    }
  }

  private async fenceMachineConfiguration(
    tenantId: string, body: ExactCrossingObservationV1, session: ClientSession,
  ): Promise<string> {
    const model: Model<MeasurementConfigProjectionEntity> | undefined =
      this.connection?.models[MeasurementConfigProjectionEntity.name];
    if (!model) fail('configuration_unavailable');
    const row = await model.findOne({ tenantId, registryId: body.registryId }, null,
      { session, maxTimeMS: this.config.limits.queryTimeoutMs }).lean().exec();
    if (!row || row.activeAvailable === false) fail('configuration_unavailable');
    let projection: MeasurementConfigProjectionV2;
    try { projection = validateMeasurementProjection(tenantId, row.projection); }
    catch { return fail('configuration_invalid'); }
    if (projection.registryId !== body.registryId || projection.calibrationVersion !== body.calibrationVersion ||
        projection.projectionSeq !== body.projectionSeq || row.projectionSeq !== body.projectionSeq ||
        row.calibrationVersion !== body.calibrationVersion) fail('configuration_stale');
    const binding = projection.bindings.find(item => item.measurementBindingId === body.measurementBindingId);
    const geometry = projection.geometries.find(item => item.geometryRevisionId === body.geometryRevisionId);
    if (!binding || !geometry || !binding.enabled || !binding.currentAnalyticsEnabled ||
        binding.measurementKind !== 'line_crossing' || binding.objectClass !== 'person' ||
        !['entry_line', 'exit_line', 'passage_line'].includes(binding.intent) ||
        binding.bindingRevisionId !== body.bindingRevisionId || binding.bindingHash !== body.bindingHash ||
        binding.geometryId !== body.geometryId || geometry.geometryId !== body.geometryId ||
        geometry.geometryType !== 'line' ||
        projection.geometryRevisionIdByMeasurementBindingId[binding.measurementBindingId] !== body.geometryRevisionId)
      fail('configuration_stale');
    // This writes the same configuration fence as V2 frames and conflicts with concurrent publication.
    const result = await model.updateOne({ _id: row._id, tenantId, registryId: body.registryId,
      projectionSeq: body.projectionSeq, calibrationVersion: body.calibrationVersion },
    { $inc: { executionFence: 1 } }, { session, maxTimeMS: this.config.limits.queryTimeoutMs });
    if (result.matchedCount !== 1) fail('configuration_stale');
    return projection.siteId;
  }

  private async persist(
    prepared: PreparedCrossing[], progressRows: PreparedProgress[], siteId?: string,
    fence?: (session: ClientSession) => Promise<string>,
  ): Promise<void> {
    await this.ledger.acceptBatch(prepared, progressRows.length || fence
      ? async (session) => {
          const ownerSiteId = fence ? await fence(session) : siteId;
          for (const row of progressRows.slice().sort((left, right) =>
            left.input.observationSequence - right.input.observationSequence))
            await this.progress.accept(row.access, row.event, row.input, session, ownerSiteId!);
        }
      : undefined);
  }

  private stamps(fields: string[]): Stamps {
    if (fields.length % 2) fail('invalid_stamps');
    const result: Partial<Stamps> = {};
    for (let index = 0; index < fields.length; index += 2) {
      const key = fields[index] as (typeof STAMPS)[number];
      if (!STAMPS.includes(key)) continue;
      if (
        result[key] !== undefined ||
        !identifier(fields[index + 1], this.config.limits.maxIdentityBytes)
      )
        fail('invalid_stamps');
      result[key] = fields[index + 1];
    }
    if (
      !STAMPS.every((key) => result[key] !== undefined) ||
      !/^(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/.test(result.source_message_id!)
    )
      fail('invalid_stamps');
    return result as Stamps;
  }
}
