/* eslint-disable @typescript-eslint/no-explicit-any -- This fixture is a stand-in
   Mongoose model: `AnyDoc` is an arbitrary document whose fields the mock query
   matcher inspects at runtime, and the trailing `as any` constructor arguments
   inject these mocks into ReportsService. Tightening `AnyDoc` to
   `Record<string, unknown>` was tried and produces 17 narrowing errors inside the
   mock matcher — a rewrite of test scaffolding with no product effect. The rule
   stays on for every non-fixture file in this service. */
import { ReportsService } from '../reports.service';
import { of, throwError } from 'rxjs';
import {
  deriveReportIncidentFacts,
  materializeReportIncidentFacts,
  reportIncidentIdentityEvidence,
} from '../report-incident-facts';
import type { ReportIncidentProjectionService } from '../report-incident-projection.service';
import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { REPORT_CAMERA_STATUS_PATH } from '@veyviz/contracts/dist/report-camera-status';

type AnyDoc = Record<string, any>;

const HOUR_MS = 60 * 60 * 1000;

export const FIXED_NOW = Date.UTC(2026, 2, 25, 12, 0, 0);
export const FIXED_FROM = FIXED_NOW - HOUR_MS;
export const FIXED_PREVIOUS = FIXED_FROM - HOUR_MS;

export const DEFAULT_REPORT_FIXTURE_DOCS = {
  agentDocs: [
    {
      id: 'floor-a',
      tenantId: 'tenant-1',
      name: 'Floor A',
      siteId: 'site-a',
      capacity: 10,
    },
    {
      id: 'floor-b',
      tenantId: 'tenant-1',
      name: 'Floor B',
      siteId: 'site-b',
      capacity: 90,
    },
  ],
  cameraDocs: [
    {
      id: 'floor-a-cam-a',
      tenantId: 'tenant-1',
      agentId: 'floor-a',
      cameraId: 'cam-a-1',
      siteId: 'site-a',
      name: 'A Cam 1',
      rtspUrl: 'rtsp://example/a',
    },
    {
      id: 'floor-b-cam-b',
      tenantId: 'tenant-1',
      agentId: 'floor-b',
      cameraId: 'cam-b-1',
      siteId: 'site-b',
      name: 'B Cam 1',
      rtspUrl: 'rtsp://example/b',
    },
  ],
  occupancyDocs: [
    {
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      floorId: 'floor-a',
      zoneName: 'A Zone',
      peopleCount: 12,
      ts: FIXED_FROM + 10 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      floorId: 'floor-a',
      zoneName: 'A Zone',
      peopleCount: 6,
      ts: FIXED_PREVIOUS + 10 * 60 * 1000,
    },
  ],
  alertDocs: [
    {
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      agentId: 'floor-a',
      siteId: 'site-a',
      floorId: 'floor-a',
      floorName: 'Floor A',
      zoneId: 'zone-a',
      zoneName: 'A Zone',
      category: 'operational',
      type: 'motion',
      severity: 'high',
      message: 'A alert',
      ts: FIXED_FROM + 15 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      cameraId: 'cam-b-1',
      agentId: 'floor-b',
      siteId: 'site-b',
      floorId: 'floor-b',
      floorName: 'Floor B',
      zoneId: 'zone-b',
      zoneName: 'B Zone',
      category: 'suspicious',
      type: 'motion',
      severity: 'critical',
      message: 'B alert',
      ts: FIXED_FROM + 15 * 60 * 1000,
    },
  ],
  liveStateDocs: [
    {
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      status: 'online',
      updatedAt: FIXED_NOW - 20 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      status: 'offline',
      updatedAt: FIXED_NOW - 5 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      cameraId: 'cam-b-1',
      status: 'offline',
      updatedAt: FIXED_NOW - 5 * 60 * 1000,
    },
  ],
  perimeterDocs: [
    {
      id: 'footfall-a',
      slug: 'footfall-a',
      label: 'A Footfall',
      tenantId: 'tenant-1',
      agentId: 'floor-a',
      cameraId: 'cam-a-1',
      type: 'footfall',
      totalIn: 100,
      totalOut: 30,
      category: 'entry',
      is_passage: true,
      latestCount: 6,
    },
    {
      id: 'perimeter-a',
      slug: 'perimeter-a',
      label: 'A Zone',
      tenantId: 'tenant-1',
      agentId: 'floor-a',
      cameraId: 'cam-a-1',
      type: 'perimeter',
      latestCount: 14,
    },
    {
      id: 'footfall-b',
      slug: 'footfall-b',
      label: 'B Footfall',
      tenantId: 'tenant-1',
      agentId: 'floor-b',
      cameraId: 'cam-b-1',
      type: 'footfall',
      totalIn: 200,
      totalOut: 55,
      category: 'store',
      is_stall_entry: true,
      latestCount: 9,
    },
    {
      id: 'perimeter-b',
      slug: 'perimeter-b',
      label: 'B Zone',
      tenantId: 'tenant-1',
      agentId: 'floor-b',
      cameraId: 'cam-b-1',
      type: 'perimeter',
      latestCount: 24,
    },
  ],
  perimeterEventDocs: [
    {
      tenantId: 'tenant-1',
      perimeterId: 'footfall-a',
      slug: 'footfall-a',
      type: 'footfall',
      agentId: 'floor-a',
      cameraId: 'cam-a-1',
      count: 8,
      countIn: 5,
      countOut: 2,
      ts: FIXED_FROM + 25 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      perimeterId: 'footfall-a',
      slug: 'footfall-a',
      type: 'footfall',
      agentId: 'floor-a',
      cameraId: 'cam-a-1',
      count: 10,
      countIn: 7,
      countOut: 3,
      ts: FIXED_FROM + 45 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      perimeterId: 'perimeter-a',
      slug: 'perimeter-a',
      type: 'perimeter',
      agentId: 'floor-a',
      cameraId: 'cam-a-1',
      count: 14,
      ts: FIXED_FROM + 30 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      perimeterId: 'footfall-b',
      slug: 'footfall-b',
      type: 'footfall',
      agentId: 'floor-b',
      cameraId: 'cam-b-1',
      count: 22,
      countIn: 18,
      countOut: 4,
      ts: FIXED_FROM + 25 * 60 * 1000,
    },
    {
      tenantId: 'tenant-1',
      perimeterId: 'perimeter-b',
      slug: 'perimeter-b',
      type: 'perimeter',
      agentId: 'floor-b',
      cameraId: 'cam-b-1',
      count: 33,
      ts: FIXED_FROM + 30 * 60 * 1000,
    },
  ],
  recordingsDocs: [
    {
      id: 'rec-a',
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      floorId: 'floor-a',
      tStart: FIXED_FROM + 1_000,
      tEnd: FIXED_FROM + 2_000,
      vaultKey: 'a',
    },
    {
      id: 'rec-b',
      tenantId: 'tenant-1',
      cameraId: 'cam-b-1',
      floorId: 'floor-b',
      tStart: FIXED_FROM + 1_000,
      tEnd: FIXED_FROM + 2_000,
      vaultKey: 'b',
    },
  ],
} as const;

export type ReportsServiceFixtureOptions = {
  now?: number;
  summaryText?: string | null;
  agentDocs?: AnyDoc[];
  cameraDocs?: AnyDoc[];
  occupancyDocs?: AnyDoc[];
  alertDocs?: AnyDoc[];
  liveStateDocs?: AnyDoc[];
  perimeterDocs?: AnyDoc[];
  perimeterEventDocs?: AnyDoc[];
  recordingsDocs?: AnyDoc[];
  /** Pass one store to two fixtures to model two replicas against one database. */
  scheduledTicks?: ReturnType<typeof createScheduledTickStore>;
  /**
   * The runtime tenant catalog reader (T1-1). Absent by default, which is the shape every cell runs
   * today: the tenant list comes from `REPORT_TENANT_CATALOG_JSON`.
   */
  tenantCatalog?: { refresh: () => Promise<void>; current: () => AnyDoc | undefined };
  operatorFacts?: unknown | ((request: AnyDoc) => unknown);
  operatorFactsError?: Error;
  cameraStates?: unknown;
  cameraStatesError?: Error;
  enableOwnerReads?: boolean;
};

function operatorFact(tenantId: string, metric: string, value: number, scope: AnyDoc) {
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId,
    metric,
    unit: metric.endsWith('_crossings') ? 'crossings' : 'people',
    calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
    scope,
    status: 'available',
    value,
    observedAt: new Date(FIXED_NOW).toISOString(),
    businessDate: '2026-03-25',
    timezone: 'Asia/Kolkata',
    timePolicyVersion: 1,
    quality: { state: 'good' },
    source: {
      perimeterOrBoundaryIds: [scope.id],
      methodVersion: 'fixture-v1',
      exactness: metric === 'area_people_count' ? 'direct_observation' : 'exact_post_cutover',
    },
  };
}

function defaultOperatorFacts(request: AnyDoc) {
  const boundaryScope = { kind: 'boundary', id: 'main-door', label: 'Main Door' };
  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId: request.tenantId,
    siteId: request.siteId,
    siteLabel: request.siteId,
    reportingTime: {
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      window: {
        businessDate: '2026-03-25',
        startInclusive: new Date(FIXED_FROM).toISOString(),
        endExclusive: new Date(FIXED_NOW).toISOString(),
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 1,
      },
    },
    areas: [
      operatorFact(request.tenantId, 'area_people_count', 12, {
        kind: 'named_area',
        id: 'food-court',
        label: 'Food Court',
      }),
    ],
    boundaries: [
      {
        boundarySetId: 'main-door',
        label: 'Main Door',
        latestActivity: {
          entries: operatorFact(request.tenantId, 'entry_crossings', 3, boundaryScope),
          exits: operatorFact(request.tenantId, 'exit_crossings', 1, boundaryScope),
        },
        businessDayTotals: {
          entries: operatorFact(request.tenantId, 'entry_crossings', 12, boundaryScope),
          exits: operatorFact(request.tenantId, 'exit_crossings', 3, boundaryScope),
        },
        mallOccupancyEstimate: operatorFact(request.tenantId, 'mall_occupancy_estimate', 12, {
          kind: 'site',
          id: request.siteId,
          label: request.siteId,
        }),
      },
    ],
  };
}

function cloneDocs<T extends AnyDoc>(docs: ReadonlyArray<T>): T[] {
  return docs.map((doc) => ({ ...doc }));
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function matchesQuery(doc: AnyDoc, query: AnyDoc): boolean {
  if (!query || Object.keys(query).length === 0) return true;

  return Object.entries(query).every(([key, value]) => {
    if (key === '$or') {
      return Array.isArray(value) && value.some((clause: AnyDoc) => matchesQuery(doc, clause));
    }

    const actual = doc[key];
    if (isPlainObject(value)) {
      if (Array.isArray((value as AnyDoc).$in)) {
        return (value as AnyDoc).$in.includes(actual);
      }
      const hasRange = '$gte' in value || '$gt' in value || '$lte' in value || '$lt' in value;
      if (hasRange) {
        const minInclusive = (value as AnyDoc).$gte;
        const minExclusive = (value as AnyDoc).$gt;
        const maxInclusive = (value as AnyDoc).$lte;
        const maxExclusive = (value as AnyDoc).$lt;
        const minOkay =
          minInclusive !== undefined
            ? actual >= minInclusive
            : minExclusive !== undefined
              ? actual > minExclusive
              : true;
        const maxOkay =
          maxInclusive !== undefined
            ? actual <= maxInclusive
            : maxExclusive !== undefined
              ? actual < maxExclusive
              : true;
        return minOkay && maxOkay;
      }
    }

    return actual === value;
  });
}

function aggregateResult(type: string, pipeline: AnyDoc[], docs: AnyDoc[]) {
  const matchStage = pipeline.find((stage) => stage.$match)?.$match ?? {};
  const matched = docs.filter((doc) => matchesQuery(doc, matchStage));

  if (type === 'occupancy') {
    const groups = new Map<
      string,
      { floorId: string; hour: string; sum: number; count: number; peak: number }
    >();
    matched.forEach((doc) => {
      const hour = new Date(doc.ts).toISOString().slice(0, 13) + ':00:00Z';
      const key = `${doc.floorId}|${hour}`;
      const current = groups.get(key) ?? {
        floorId: doc.floorId,
        hour,
        sum: 0,
        count: 0,
        peak: 0,
      };
      current.sum += doc.peopleCount ?? 0;
      current.count += 1;
      current.peak = Math.max(current.peak, doc.peopleCount ?? 0);
      groups.set(key, current);
    });
    return Array.from(groups.values()).map((group) => ({
      _id: { floorId: group.floorId, hour: group.hour },
      avg: group.count ? group.sum / group.count : 0,
      peak: group.peak,
    }));
  }

  if (type === 'alerts') {
    const groups = new Map<string, { category?: string; severity?: string; count: number }>();
    matched.forEach((doc) => {
      const key = `${doc.category ?? ''}|${doc.severity ?? ''}`;
      const current = groups.get(key) ?? {
        category: doc.category,
        severity: doc.severity,
        count: 0,
      };
      current.count += 1;
      groups.set(key, current);
    });
    return Array.from(groups.values()).map((group) => ({
      _id: { category: group.category, severity: group.severity },
      count: group.count,
    }));
  }

  if (type === 'liveState') {
    const groups = new Map<string, number>();
    matched.forEach((doc) => {
      groups.set(doc.status, (groups.get(doc.status) ?? 0) + 1);
    });
    return Array.from(groups.entries()).map(([status, count]) => ({
      _id: status,
      count,
    }));
  }

  if (type === 'recordings') {
    return [{ _id: null, total: matched.length }];
  }

  return matched;
}

/**
 * A stand-in for the `report_scheduled_ticks` collection that keeps the one property
 * the scheduling lock rests on: `report_scheduled_tick_tenant_key_unique`. An upsert
 * whose filter does not match the stored row is pushed into an insert, and that insert
 * fails with a duplicate key error — exactly what MongoDB does, and the whole reason two
 * replicas cannot both run one firing.
 *
 * Shared between service instances on purpose: two ReportsService objects holding one
 * store is two pods holding one database.
 */
export function createScheduledTickStore() {
  const docs = new Map<string, AnyDoc>();
  const keyOf = (filter: AnyDoc) => `${filter.tenantId}::${filter.tickKey}`;
  // A collection with no unique index yet is not a lock, and modelling that is the point:
  // a fresh deployment where the tick runs before the index is built has nothing stopping
  // two replicas. The store only refuses a second claim once createIndexes() has run.
  let indexBuilt = false;

  function matchesTick(doc: AnyDoc, filter: AnyDoc): boolean {
    return Object.entries(filter).every(([field, condition]) => {
      if (field === '$or') {
        return (condition as AnyDoc[]).some((clause) => matchesTick(doc, clause));
      }
      if (isPlainObject(condition)) {
        if ('$exists' in condition) {
          return (doc[field] !== undefined) === condition.$exists;
        }
        if ('$lte' in condition) {
          return doc[field] !== undefined && doc[field] <= condition.$lte;
        }
        if ('$gt' in condition) {
          return doc[field] !== undefined && doc[field] > condition.$gt;
        }
      }
      return doc[field] === condition;
    });
  }

  function applyTickUpdate(doc: AnyDoc, update: AnyDoc) {
    Object.assign(doc, update.$set ?? {});
    for (const field of Object.keys(update.$unset ?? {})) delete doc[field];
  }

  const model = {
    docs,
    createIndexes: jest.fn(async () => {
      indexBuilt = true;
    }),
    find: jest.fn((filter: AnyDoc) => {
      let order: AnyDoc = {},
        limit = Number.MAX_SAFE_INTEGER;
      type TickQuery = {
        sort: (value: AnyDoc) => TickQuery;
        limit: (value: number) => TickQuery;
        lean: () => TickQuery;
        exec: () => Promise<AnyDoc[]>;
      };
      const chain: TickQuery = {
        sort: jest.fn((value) => {
          order = value;
          return chain;
        }),
        limit: jest.fn((value) => {
          limit = value;
          return chain;
        }),
        lean: () => chain,
        exec: async () =>
          Array.from(docs.values())
            .filter((doc) => matchesTick(doc, filter))
            .sort((left, right) => {
              for (const [field, direction] of Object.entries(order)) {
                if (left[field] < right[field]) return -Number(direction);
                if (left[field] > right[field]) return Number(direction);
              }
              return 0;
            })
            .slice(0, limit)
            .map((doc) => ({ ...doc })),
      };
      return chain;
    }),
    findOneAndUpdate: jest.fn((filter: AnyDoc, update: AnyDoc, options?: AnyDoc) => {
      const key = keyOf(filter);
      const existing = docs.get(key);
      if (existing && matchesTick(existing, filter)) {
        applyTickUpdate(existing, update);
        return leanChain({ ...existing });
      }
      if (!options?.upsert) return leanChain(null);
      if (existing && indexBuilt) {
        // The unique index refuses the insert the upsert falls back to.
        return leanChain(
          null,
          Object.assign(new Error('E11000 duplicate key error'), { code: 11000 }),
        );
      }
      if (existing) {
        // No index: the second writer simply wins the row, which is the duplicate report.
        applyTickUpdate(existing, update);
        return leanChain({ ...existing });
      }
      const created: AnyDoc = { ...(update.$setOnInsert ?? {}) };
      applyTickUpdate(created, update);
      docs.set(key, created);
      return leanChain({ ...created });
    }),
    updateOne: jest.fn((filter: AnyDoc, update: AnyDoc) => {
      const doc = docs.get(keyOf(filter));
      if (!doc || !matchesTick(doc, filter)) {
        return leanChain({ acknowledged: true, modifiedCount: 0 });
      }
      applyTickUpdate(doc, update);
      return leanChain({ acknowledged: true, modifiedCount: 1 });
    }),
  };

  return model;
}

function leanChain(value: unknown, failure?: Error) {
  const chain = {
    lean: () => chain,
    exec: async () => {
      if (failure) throw failure;
      return value;
    },
  };
  return chain;
}

// Mongoose query chains are self-referential (`select()`/`lean()` return the
// chain), so the mock needs a declared type — inference alone is circular.
type ModelQueryChain = {
  select: () => ModelQueryChain;
  lean: () => ModelQueryChain;
  exec: () => Promise<AnyDoc[]>;
};

function makeModelMock(type: string, docs: AnyDoc[]) {
  const findCalls: AnyDoc[] = [];
  const aggregateCalls: AnyDoc[][] = [];
  const model = {
    find: jest.fn((query: AnyDoc = {}) => {
      findCalls.push(query);
      const chain: ModelQueryChain = {
        select: jest.fn(() => chain),
        lean: jest.fn(() => chain),
        exec: jest.fn(async () => docs.filter((doc) => matchesQuery(doc, query))),
      };
      return chain;
    }),
    aggregate: jest.fn((pipeline: AnyDoc[]) => {
      aggregateCalls.push(pipeline);
      return {
        exec: jest.fn(async () => aggregateResult(type, pipeline, docs)),
      };
    }),
  };

  return { model, findCalls, aggregateCalls };
}

export function createReportsServiceFixture(options: ReportsServiceFixtureOptions = {}) {
  process.env.INTERNAL_SERVICE_TOKEN ??= 'reports-test-internal-token';
  const agentDocs = cloneDocs(options.agentDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.agentDocs);
  const cameraDocs = cloneDocs(options.cameraDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.cameraDocs);
  const occupancyDocs = cloneDocs(
    options.occupancyDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.occupancyDocs,
  );
  const alertDocs = cloneDocs(options.alertDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.alertDocs);
  const liveStateDocs = cloneDocs(
    options.liveStateDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.liveStateDocs,
  );
  const perimeterDocs = cloneDocs(
    options.perimeterDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.perimeterDocs,
  );
  const perimeterEventDocs = cloneDocs(
    options.perimeterEventDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.perimeterEventDocs,
  );
  const recordingsDocs = cloneDocs(
    options.recordingsDocs ?? DEFAULT_REPORT_FIXTURE_DOCS.recordingsDocs,
  );

  const occupancy = makeModelMock('occupancy', occupancyDocs);
  const alerts = makeModelMock('alerts', alertDocs);
  const liveStates = makeModelMock('liveState', liveStateDocs);
  const recordings = makeModelMock('recordings', recordingsDocs);
  const agents = makeModelMock('agents', agentDocs);
  const cameras = makeModelMock('cameras', cameraDocs);
  const perimeters = makeModelMock('perimeters', perimeterDocs);
  const perimeterEvents = makeModelMock('perimeterEvents', perimeterEventDocs);

  const reportSummaryLlm = {
    generateSummary: jest.fn(async (): Promise<string | null> => options.summaryText ?? null),
  };

  const scheduledTicks = options.scheduledTicks ?? createScheduledTickStore();
  const snapshots = new Map<string, AnyDoc>();
  const reportSnapshots = {
    readRun: jest.fn(async (tenantId: string, reportRunId: string) =>
      snapshots.get(`${tenantId}:${reportRunId}`),
    ),
    read: jest.fn(async (tenantId: string, reportRunId: string, scope: string) => {
      const row = snapshots.get(`${tenantId}:${reportRunId}`);
      if (row && row.scope !== scope)
        throw new Error('Report retry key belongs to a different report scope');
      return row ?? null;
    }),
    freeze: jest.fn(
      async (tenantId: string, reportRunId: string, scope: string, snapshot: AnyDoc) => {
        const key = `${tenantId}:${reportRunId}`;
        if (!snapshots.has(key))
          snapshots.set(key, { tenantId, reportRunId, scope, snapshot: structuredClone(snapshot) });
        return snapshots.get(key);
      },
    ),
    saveSummary: jest.fn(async (tenantId: string, reportRunId: string, summary: string) => {
      const row = snapshots.get(`${tenantId}:${reportRunId}`)!;
      row.summary ??= summary;
      return row;
    }),
  };

  // Synthetic owner projection for service tests; the product still fails closed if it is absent.
  const incidentProjection = {
    readFacts: jest.fn(
      async (
        scope: Parameters<ReportIncidentProjectionService['readFacts']>[0],
        generatedAt: string,
      ) => {
        const journalCursor = {
          fromRevision: 0,
          throughRevision: revisionsByTenant.get(scope.tenantId) ?? 0,
          baselineComplete: true,
        };
        const source = 'alerts.incidents.changes.page.v2';
        return materializeReportIncidentFacts(
          deriveReportIncidentFacts({
            events: incidentJournalEvents,
            scope,
            generatedAt,
            journalCursor,
          }),
          scope,
          {
            source,
            schemaVersion: 'reports.incident-summary.v2',
            sourceContractVersion: source,
            capturedAt: generatedAt,
            identityEvidence: reportIncidentIdentityEvidence(
              incidentJournalEvents,
              scope,
              source,
              journalCursor,
            ),
          },
        );
      },
    ),
  };
  const service = new ReportsService(
    occupancy.model as any,
    alerts.model as any,
    liveStates.model as any,
    recordings.model as any,
    agents.model as any,
    cameras.model as any,
    perimeters.model as any,
    perimeterEvents.model as any,
    scheduledTicks as any,
    {} as any,
    {} as any,
    reportSummaryLlm as any,
    reportSnapshots as any,
    undefined,
    undefined,
    options.tenantCatalog as any,
    incidentProjection as any,
  );
  (
    service as unknown as {
      resolveAuthoritativeCameras: (site: string, tenantId: string) => Promise<unknown>;
    }
  ).resolveAuthoritativeCameras = jest.fn(async (site, tenantId) => {
    const selected = cameraDocs.filter(
      (camera) => camera.tenantId === tenantId && (site === 'all' || camera.siteId === site),
    );
    return {
      // Explicit configured name, intentionally code-like; it is not an ID fallback.
      siteName: site,
      siteIds: [...new Set(selected.map(camera => camera.siteId))].sort(),
      cameraSites: new Map(selected.map(camera => [camera.cameraId, camera.siteId])),
      aliases: new Map(selected.map((camera) => [camera.cameraId, camera.cameraId])),
      keys: new Map(selected.map((camera) => [camera.cameraId, [camera.cameraId]])),
      cameras: new Map(selected.map((camera) => [camera.cameraId, {name: camera.name, agentId: camera.agentId, zoneId: camera.zoneId}])),
    };
  });
  const cameraStatusRead = jest.fn(async (request: AnyDoc) => {
      if (options.cameraStatesError) throw options.cameraStatesError;
      const latest = new Map<string, AnyDoc>();
      for (const state of liveStateDocs.filter(row => row.tenantId === request.tenantId)) {
        if (!latest.has(state.cameraId) || (state.updatedAt ?? 0) >= (latest.get(state.cameraId)?.updatedAt ?? 0)) latest.set(state.cameraId, state);
      }
      const rows = options.cameraStates ?? cameraDocs.filter(camera => camera.tenantId === request.tenantId &&
        (request.siteId === 'all' || camera.siteId === request.siteId)).map(camera => {
        const status = latest.get(camera.cameraId)?.status ?? 'unknown';
        return { id: camera.cameraId, site: camera.siteId, status: status === 'degraded' ? 'error' : status };
      });
      return { tenantId: request.tenantId, siteId: request.siteId,
        capturedAt: new Date(options.now ?? FIXED_NOW).toISOString(),
        cameras: Array.isArray(rows) ? rows.filter(row => request.siteId === 'all' || row.site === request.siteId)
          .map(row => ({ id: row.id, status: row.status })) : rows };
  });
  const gatewayRead = (service as any).readGatewayReport.bind(service);
  const cameraGatewayRead = jest.spyOn(service as any, 'readGatewayReport').mockImplementation((path: any, request: any) =>
    path === REPORT_CAMERA_STATUS_PATH ? cameraStatusRead(request) : gatewayRead(path, request));
  const operatorFactsSend = jest.fn((_pattern: { cmd: string }, request: AnyDoc) => {
    if (options.operatorFactsError) {
      return throwError(() => options.operatorFactsError);
    }
    const response =
      typeof options.operatorFacts === 'function'
        ? options.operatorFacts(request)
        : (options.operatorFacts ?? defaultOperatorFacts(request));
    return of(response);
  });
  if (!options.enableOwnerReads) {
    (service as unknown as { readSiteOwner: unknown }).readSiteOwner = jest.fn(async (_owner: string, command: string, request: AnyDoc) => {
      if (command === 'alert-types.list') return [];
      if (command === 'agents.list') return {data: agentDocs.filter(agent => agent.tenantId === request.tenantId && agent.siteId === request.query.siteId), meta: {page: 1, limit: 200}};
      if (command === 'zones.list') return alertDocs.filter(alert => alert.tenantId === request.tenantId && alert.zoneId && alert.floorId)
        .filter((alert, index, all) => all.findIndex(row => row.zoneId === alert.zoneId) === index)
        .map(alert => ({id: alert.zoneId, floorId: alert.floorId, name: alert.zoneName}));
      throw new Error('Site owner facts unavailable in this fixture');
    });
  }
  (service as unknown as { analyticsFactsClient: unknown }).analyticsFactsClient = {
    send: operatorFactsSend,
    close: jest.fn(),
  };
  const revisionsByTenant = new Map<string, number>();
  const incidentJournalEvents = alertDocs.map((row, index) => {
    const revision = (revisionsByTenant.get(row.tenantId) ?? 0) + 1;
    revisionsByTenant.set(row.tenantId, revision);
    return {
      tenantId: row.tenantId,
      revision,
      sourceEventId: row.id ?? `fixture-alert-${index + 1}`,
      incidentId: row.incidentId ?? `fixture-incident-${index + 1}`,
      occurredAt: row.ts,
      cameraId: row.cameraId,
      ...(row.siteId ? { siteId: row.siteId } : {}),
      ...(row.floorId ? { floorId: row.floorId } : {}),
      ...(row.floorName ? { floorName: row.floorName } : {}),
      ...(row.zoneId ? { zoneId: row.zoneId } : {}),
      ...(row.zoneName ? { zoneName: row.zoneName } : {}),
      type: row.type,
      ...(row.category ? { category: row.category } : {}),
      severity: row.severity,
      ...(isTestReplay(row) ? {testReplay: true} : {}),
    };
  });
  const incidentFactsSend = jest.fn((_: unknown, request: AnyDoc) => {
    const afterRevision = Number(request.afterRevision ?? 0);
    const tenantEvents = incidentJournalEvents.filter(
      (event) => event.tenantId === request.tenantId,
    );
    const highWatermark = Number(
      request.throughRevision ?? revisionsByTenant.get(request.tenantId) ?? 0,
    );
    const rows = tenantEvents
      .filter((event) => event.revision > afterRevision && event.revision <= highWatermark)
      .sort((left, right) => left.revision - right.revision);
    const limit = Number(request.limit ?? 100);
    const pageEvents = rows.slice(0, limit);
    const nextCursor = pageEvents.at(-1)?.revision ?? afterRevision;
    return of({
      events: pageEvents,
      afterRevision,
      nextCursor,
      highWatermark,
      retainedFromRevision: highWatermark > 0 ? 1 : 0,
      hasMore: rows.length > limit,
      resetRequired: false,
      ...(afterRevision === 0 ? { baselineComplete: true } : {}),
    });
  });
  (service as unknown as { alertsFactsClient: unknown }).alertsFactsClient = {
    send: incidentFactsSend,
    close: jest.fn(),
  };

  return {
    now: options.now ?? FIXED_NOW,
    service,
    scheduledTicks,
    reportSummaryLlm,
    reportSnapshots,
    operatorFactsSend,
    cameraStatusRead,
    cameraGatewayRead,
    incidentFactsSend,
    incidentProjection,
    occupancy,
    alerts,
    liveStates,
    recordings,
    agents,
    cameras,
    perimeters,
    perimeterEvents,
    docs: {
      agentDocs,
      cameraDocs,
      occupancyDocs,
      alertDocs,
      liveStateDocs,
      perimeterDocs,
      perimeterEventDocs,
      recordingsDocs,
    },
  };
}
