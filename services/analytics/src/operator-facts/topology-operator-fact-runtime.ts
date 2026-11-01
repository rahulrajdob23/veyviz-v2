import { RecordedCrossingActivityReader } from './recorded-crossing-activity';
import type { Connection } from 'mongoose';
import {
  loadExactCrossingAdapterConfig,
  type ExactCrossingAdapterConfig,
} from '../operator-first/exact-crossing-bridge-adapter';
import {
  ExactCrossingError,
  ExactCrossingLedger,
  type CrossingAssignment,
  type CrossingRange,
} from '../operator-first/exact-crossing-ledger';
import type { CrossingEvidence, FactQueryLimits } from './fact-query-core';
import { ANALYTICS_DEFAULT_DATABASE } from '../config/analytics-database';
import { MongoOccupancyCorrectionStore } from './occupancy-correction.store';
import { MongoCrossingProgressStore } from './crossing-progress.store';
import { CrossingCoverageOwner } from './crossing-coverage.owner';
import { SiteEstimateHistoryReader } from './site-estimate-history-reader';
import { MongoDirectAreaFactOwner, MongoOperatorFactDataOwner } from './operator-fact-mongo-owner';
import {
  OperatorFactSiteReader,
  type OperatorFactConfigurationOwner,
  type OperatorFactDataOwner,
} from './operator-fact-site-reader';

// These bound only request/configuration parsing while the exact data path is disabled. They are
// application safety limits, not supplier throughput, retention, coverage or freshness promises.
const DISABLED_RUNTIME_LIMITS: FactQueryLimits = {
  maxIdentityBytes: 256,
  maxNamedScopes: 256,
  maxAssignments: 256,
  maxCrossingRangeMs: 24 * 60 * 60 * 1_000,
  // Matches the existing current-state reader's stale threshold for normal named-area projections.
  directFreshnessMs: 5 * 60 * 1_000,
};

// A normal named-area projection must stay readable independently of the optional exact-crossing
// fixture. This is an application query bound, not a supplier capacity or retention promise.
const DIRECT_AREA_QUERY_TIMEOUT_MS = 3_000;

const unavailableExactDataOwner: Pick<
  OperatorFactDataOwner,
  'crossings' | 'latestCrossing' | 'checkpoints'
> = {
  crossings: {
    totals: async () => {
      throw new ExactCrossingError('persistence_unavailable', true);
    },
  },
  latestCrossing: {
    read: async () => {
      throw new ExactCrossingError('persistence_unavailable', true);
    },
  },
  checkpoints: {
    readLatest: async () => {
      throw new ExactCrossingError('persistence_unavailable', true);
    },
    seal: async () => {
      throw new ExactCrossingError('persistence_unavailable', true);
    },
  },
};

function limits(config: ExactCrossingAdapterConfig | null): FactQueryLimits {
  if (!config) return { ...DISABLED_RUNTIME_LIMITS };
  return {
    maxIdentityBytes: config.limits.maxIdentityBytes,
    maxNamedScopes: config.registryMaxEntries,
    maxAssignments: config.limits.maxAssignments,
    maxCrossingRangeMs: config.limits.maxRangeMs,
    directFreshnessMs: DISABLED_RUNTIME_LIMITS.directFreshnessMs,
  };
}

function sameAssignments(
  left: readonly CrossingAssignment[],
  right: readonly CrossingAssignment[],
) {
  return (
    left.length === right.length &&
    left.every((item) =>
      right.some(
        (candidate) =>
          candidate.cameraId === item.cameraId && candidate.boundaryId === item.boundaryId,
      ),
    )
  );
}

function utcInstant(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/u.exec(value);
  if (!match) return null;
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z`;
  const time = Date.parse(normalized);
  return Number.isFinite(time) && new Date(time).toISOString() === normalized ? time : null;
}

/**
 * Positive coverage exists only for a finite R1A fixture whose publisher was fenced and whose
 * consumer was drained. Every read rechecks the immutable Mongo receipts and the exact total, so
 * a missing, changed, or extra accepted event makes the customer value unavailable.
 */
export class SealedR1aFixtureCoverageOwner {
  constructor(
    private readonly ledger: ExactCrossingLedger,
    private readonly config: ExactCrossingAdapterConfig,
  ) {}

  async read(
    request: CrossingRange & { siteId: string; timePolicyVersion: number },
  ): Promise<CrossingEvidence | null> {
    const coverage = this.config.coverage;
    const seal = coverage?.seal;
    if (
      !coverage ||
      coverage.status !== 'sealed' ||
      !seal ||
      seal.publisherFence.status !== 'revoked' ||
      seal.publisherFence.credentialRejected !== true ||
      seal.consumerDrain.pendingCount !== 0 ||
      (seal.consumerDrain.tailId !== null &&
        seal.consumerDrain.lastDeliveredId !== seal.consumerDrain.tailId)
    )
      return null;
    const assignmentRows = this.config.assignments.filter(
      (item) =>
        item.tenantId === coverage.tenantId &&
        item.publisherId === coverage.publisherId &&
        item.publisherGeneration === coverage.publisherGeneration &&
        item.sourceStream === coverage.sourceStream,
    );
    const approvedAssignments = assignmentRows.map(({ canonicalCameraId, boundaryId }) => ({
      cameraId: canonicalCameraId,
      boundaryId,
    }));
    const requestedFrom = utcInstant(request.fromInclusive);
    const requestedTo = utcInstant(request.toExclusive);
    const coverageFrom = utcInstant(coverage.fromInclusive);
    const sealedAt = utcInstant(seal.sealedAt);
    const publisherFencedAt = utcInstant(seal.publisherFence.observedAt);
    const consumerDrainedAt = utcInstant(seal.consumerDrain.observedAt);
    if (
      request.tenantId !== coverage.tenantId ||
      request.siteId !== coverage.siteId ||
      request.timePolicyVersion !== coverage.timePolicyVersion ||
      !sameAssignments(request.assignments, approvedAssignments) ||
      requestedFrom === null ||
      requestedTo === null ||
      coverageFrom === null ||
      sealedAt === null ||
      publisherFencedAt === null ||
      consumerDrainedAt === null ||
      requestedTo <= requestedFrom ||
      requestedFrom < coverageFrom ||
      requestedTo < sealedAt ||
      publisherFencedAt > sealedAt ||
      consumerDrainedAt > sealedAt
    )
      return null;

    try {
      const expectedInRange = [] as typeof coverage.expectedReceipts;
      for (const expected of coverage.expectedReceipts) {
        const expectedObservedAt = utcInstant(expected.observedAt);
        if (
          expectedObservedAt === null ||
          expectedObservedAt < coverageFrom ||
          expectedObservedAt > sealedAt
        )
          return null;
        const assignment = assignmentRows.find(
          (item) =>
            item.canonicalCameraId === expected.cameraId && item.boundaryId === expected.boundaryId,
        );
        if (!assignment) return null;
        const receipt = await this.ledger.readReceipt(
          {
            tenantId: assignment.tenantId,
            publisherId: assignment.publisherId,
            activeProducerGeneration: assignment.publisherGeneration,
            allowedContractVersions: assignment.allowedContractVersions,
            cameraId: assignment.canonicalCameraId,
            boundaryId: assignment.boundaryId,
          },
          {
            tenantId: assignment.tenantId,
            publisherId: assignment.publisherId,
            producerGeneration: assignment.publisherGeneration,
            contractVersion: this.config.contractVersion,
            eventFamily: 'crossing',
            sourceEventId: expected.sourceEventId,
            cameraId: expected.cameraId,
            boundaryId: expected.boundaryId,
            observedAt: expected.observedAt,
            entryDelta: expected.entryDelta,
            exitDelta: expected.exitDelta,
          },
        );
        if (!receipt) return null;
        if (expectedObservedAt >= requestedFrom && expectedObservedAt < requestedTo)
          expectedInRange.push(expected);
      }
      const totals = await this.ledger.totals(
        { tenantId: coverage.tenantId, allowedAssignments: approvedAssignments },
        {
          tenantId: coverage.tenantId,
          assignments: approvedAssignments,
          fromInclusive: request.fromInclusive,
          toExclusive: request.toExclusive,
        },
      );
      const expectedEntries = expectedInRange.reduce((total, item) => total + item.entryDelta, 0);
      const expectedExits = expectedInRange.reduce((total, item) => total + item.exitDelta, 0);
      if (
        totals.acceptedEvents !== expectedInRange.length ||
        totals.entryCrossings !== expectedEntries ||
        totals.exitCrossings !== expectedExits
      )
        return null;
    } catch {
      return null;
    }

    return {
      range: {
        tenantId: request.tenantId,
        assignments: request.assignments.map((item) => ({ ...item })),
        fromInclusive: request.fromInclusive,
        toExclusive: request.toExclusive,
      },
      siteId: request.siteId,
      timePolicyVersion: request.timePolicyVersion,
      observedAt: request.toExclusive,
      completeThrough: request.toExclusive,
      quality: 'good',
      methodVersion: coverage.contractVersion,
    };
  }
}

/** Builds the runtime reader without activating, registering or mutating either owner store. */
export function buildTopologyBackedOperatorFactReader(
  configurationOwner: OperatorFactConfigurationOwner,
  connection: Connection,
  env: NodeJS.ProcessEnv = process.env,
  configOverride?: ExactCrossingAdapterConfig,
) {
  const config = configOverride ?? loadExactCrossingAdapterConfig(env);
  const directOwner = MongoDirectAreaFactOwner.fromConnection(
    connection,
    ANALYTICS_DEFAULT_DATABASE,
    config?.limits.queryTimeoutMs ?? DIRECT_AREA_QUERY_TIMEOUT_MS,
  );
  const corrections = new MongoOccupancyCorrectionStore(
    connection.db!.collection('occupancy_corrections'),
  );
  if (!config) {
    return new OperatorFactSiteReader(
      configurationOwner,
      { direct: directOwner.direct, ...unavailableExactDataOwner },
      limits(config),
      undefined,
      corrections,
    );
  }
  if (config.ownerDatabaseName !== ANALYTICS_DEFAULT_DATABASE) {
    throw new ExactCrossingError('persistence_unavailable');
  }
  const dataOwner = MongoOperatorFactDataOwner.fromConnection(
    connection,
    ANALYTICS_DEFAULT_DATABASE,
    config.limits,
  );
  if (config.contractVersion === 2) {
    const ledger = ExactCrossingLedger.fromConnection(
      connection, ANALYTICS_DEFAULT_DATABASE, config.limits,
    );
    const progress = MongoCrossingProgressStore.fromConnection(
      connection, ANALYTICS_DEFAULT_DATABASE, ledger, config.limits,
    );
    const coverage = new CrossingCoverageOwner(config, progress);
    return new OperatorFactSiteReader(
      { read: (request) => configurationOwner.read(request), coverage },
      dataOwner, limits(config), undefined, corrections,
    );
  }
  // A finite v1 fixture cannot attest an ongoing customer stream.
  return new OperatorFactSiteReader(
    configurationOwner,
    dataOwner,
    limits(config),
    undefined,
    corrections,
  );
}

/** Returns null until a v2 source is configured; controller registration stays with the coordinator. */
export function buildSiteEstimateHistoryReader(
  configurationOwner: OperatorFactConfigurationOwner,
  connection: Connection,
  env: NodeJS.ProcessEnv = process.env,
): SiteEstimateHistoryReader | null {
  const config = loadExactCrossingAdapterConfig(env);
  if (!config || config.contractVersion !== 2) return null;
  if (config.ownerDatabaseName !== ANALYTICS_DEFAULT_DATABASE)
    throw new ExactCrossingError('persistence_unavailable');
  const ledger = ExactCrossingLedger.fromConnection(connection, ANALYTICS_DEFAULT_DATABASE, config.limits);
  const progress = MongoCrossingProgressStore.fromConnection(
    connection, ANALYTICS_DEFAULT_DATABASE, ledger, config.limits,
  );
  return new SiteEstimateHistoryReader(
    buildTopologyBackedOperatorFactReader(configurationOwner, connection, env, config),
    configurationOwner,
    new MongoOccupancyCorrectionStore(connection.db!.collection('occupancy_corrections')),
    ledger,
    new CrossingCoverageOwner(config, progress),
    config,
  );
}

export function buildRecordedCrossingActivityReader(configurationOwner: OperatorFactConfigurationOwner, connection: Connection,
  env: NodeJS.ProcessEnv = process.env): RecordedCrossingActivityReader | null {
  const config = loadExactCrossingAdapterConfig(env);
  if (!config || config.contractVersion !== 2) return null;
  if (config.ownerDatabaseName !== ANALYTICS_DEFAULT_DATABASE) throw new ExactCrossingError('persistence_unavailable');
  const ledger = ExactCrossingLedger.fromConnection(connection, ANALYTICS_DEFAULT_DATABASE, config.limits);
  return new RecordedCrossingActivityReader(configurationOwner,
    MongoCrossingProgressStore.fromConnection(connection, ANALYTICS_DEFAULT_DATABASE, ledger, config.limits), config);
}
