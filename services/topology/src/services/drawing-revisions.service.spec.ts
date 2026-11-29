import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import { DrawingRevisionsService } from './drawing-revisions.service';
import { TaxonomyFenceService } from './taxonomy-fence.service';

/**
 * Pack-14 Phase B. These tests run against an in-memory store rather than mock call-recorders,
 * because three of the four things this lane owes are about what SURVIVES a write, not about which
 * method was called: a rolled-back activation, an untouched shared geometry, a tenant-scoped read.
 * A `jest.fn()` returning a fixture cannot fail on any of them.
 *
 * `withTransaction` here really rolls back — it snapshots the store and restores it when the body
 * throws — so "activation is atomic" is a property the store demonstrates rather than a call a spy
 * happened to see. It also models the two things a real replica set does that a naive fake does
 * not: another writer committing in the window between an outside read and the transaction, and
 * `session.withTransaction` RE-RUNNING its callback after a TransientTransactionError.
 *
 * WHAT THIS IS NOT: a live Mongo transaction. Nothing here proves that `veyviz-staging`'s
 * single-pod `rs0` can commit a multi-document transaction at all. That proof is rider R9's and it
 * is owed BEFORE Phase C merges, not here.
 */

/**
 * THE MUTATION REGISTER — the named, drivable set. Round 4 added it because "the 18" could not be
 * re-run by a reviewer: the mutations existed as prose scattered through this file, so nobody but
 * their author could reproduce the set or tell which of them were subsets of which.
 *
 * Each row is ONE edit to ONE file, applied to a clean tree, and the test named is the only test
 * that should fall. Where two ids share an in-source `MUTATION TARGET` comment they are still two
 * separate edits reddening different tests — that is why they are numbered apart.
 *
 * `S` = services/topology/src/services/drawing-revisions.service.ts.
 * `B` = both rendered runtime bundles under deploy/helm/veyviz-hub/templates/.
 * Suite `T` = this file (`--runTestsByPath … --runInBand`); `H` = tools/deploy/helm-runtime-chart.test.mjs.
 *
 *  M01-SEQ-HARDCODE       S  readProjection: `projectionSeq: await this.newestProjectionSeq(…)` -> `1`
 *  M02-SEQ-SORT-ASC       S  `.sort({ projectionSeq: -1 })` -> `{ projectionSeq: 1 }`
 *  M03-SEQ-TENANT         S  newestProjectionSeq findOne: drop `tenantId: camera.tenantId`
 *  M04-SEQ-VERSION        S  newestProjectionSeq findOne: drop `calibrationVersion`
 *  M05-SWEEP-CATCH        S  per-camera catch body -> `throw error;`
 *  M06-SEED-IDEMPOTENT    S  seedProjectionIfMissing: `if (existing)` -> `if (existing && false)`
 *  M07-HASH-GEOMETRY      S  contentHash: delete the `geometryRevisionId,` line from the hashed object
 *  M08-CAP-DOOR-OFF       S  activateBinding: `assertProjectionHasRoom(…)` -> `Promise.resolve(…)`
 *  M09-CAP-DOOR-FLAGGED   S  wrap that same call in `isMeasurementV2EnabledForTenant(…)`
 *  M10-READ-WRITES        S  readProjection: call `seedProjectionIfMissing` before `collectActiveSet`
 *  M11-CONFIGMAP-KEYS     B  delete the two MEASUREMENT_V2 lines from `topology-service-config`
 *  M12-BOOT-BLOCKS        S  `onApplicationBootstrap()` -> `async` + `await this.seeding;`
 *  M13-SEED-RETRY         S  seedAll: `attempt <= 2` -> `attempt <= 1`
 *  M14-SEED-SUMMARY       S  seedAll: `this.logger.log(` -> `Boolean(`
 *  M15-SEED-SELECT        S  `SEED_TARGET_FIELDS` -> `'calibrationVersion'` (drops registryId)
 *  M16-GEOMETRY-WRITE     S  let a rule edit write to the geometry it references
 *  M17-SORT-NOOP          T  the fake store's `sort` returns `self` without sorting
 *  M18-BASE-REVISION      S  drop the `baseRevisionId` comparison from `supersedeActive`
 *  M19-SUPERSEDE-BLIND    S  supersede unconditionally on `{active: true}`
 *  M20-NON-ATOMIC         S  `inTransaction` runs the body directly, with no session
 *  M21-EMPTY-SET-NULL     S  `projectConfiguration` returns `null` when nothing is active
 *  M22-SEED-CALL-GONE     S  delete the `seedAdmittedTenant` call from the sweep
 *  M23-PROJECTION-VERSION S  drop `calibrationVersion` from `collectActiveSet`'s scope
 *  M24-DELETE-ACTIVE      S  put `active: true` back in the delete filter
 *  M25-WITHDRAW-FILTER    S  drop `withdrawn: false` from the withdraw filter
 *  M26-COUNTER-ORDER      S  move the counter `findOneAndUpdate` above `collectActiveSet`
 *  M27-BOOT-UNHANDLED     S  drop the `.catch` from `onApplicationBootstrap`
 *  M28-SWEEP-TENANT-SCOPE S  seedAdmittedTenant: `const scope = { tenantId, active: true, withdrawn: false }` -> drop `tenantId`
 *  M29-SWEEP-WITHDRAWN    S  seedAdmittedTenant: same line, drop `withdrawn: false`
 *
 * DRIVEN AND OBSERVED RED IN ROUND 4, each on a clean tree, each restored with the tree re-checked
 * clean afterwards: M01-M15 and M27. M16-M26 were driven in rounds 1-3 and are listed so the set is
 * complete and reproducible — not because this round re-ran them. Stated that way round on purpose.
 *
 * M28 and M29 were driven in the review-response round that added the filter-scope test below, each
 * on a clean tree, each restored by named file with `git status --porcelain` re-checked empty.
 *
 * Which test each one reddens is written above that test, next to its `MUTATION TARGET (Mxx-…)`
 * tag, rather than duplicated here where the two copies could disagree.
 */

type Row = Record<string, unknown>;

type Store = {
  geometry: Row[];
  bindings: Row[];
  rules: Row[];
  criteria: Row[];
  projections: Row[];
  syncEvents: Row[];
  counters: Row[];
  cameras: Row[];
  calibrations: Row[];
};

function emptyStore(): Store {
  return {
    geometry: [],
    bindings: [],
    rules: [],
    criteria: [],
    projections: [],
    syncEvents: [],
    counters: [],
    cameras: [],
    calibrations: [],
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = row[key];
    if (expected && typeof expected === 'object' && '$in' in (expected as Row)) {
      return ((expected as { $in: unknown[] }).$in ?? []).includes(actual);
    }
    if (expected && typeof expected === 'object' && '$exists' in (expected as Row)) {
      return (actual !== undefined) === (expected as { $exists: boolean }).$exists;
    }
    return actual === expected;
  });
}

function compareValues(left: unknown, right: unknown): number {
  if (left === right) return 0;
  if (left === undefined || left === null) return -1;
  if (right === undefined || right === null) return 1;
  return (left as number | string) < (right as number | string) ? -1 : 1;
}

/**
 * A REAL sort, because `sort` is load-bearing rather than decorative: `requireGeometryRevision`
 * uses `sort({createdAt: -1})` to decide which geometry snapshot a new rule binds to, and a fake
 * that returned `this` made that decision untestable — and made a probe of it pass for the wrong
 * reason.
 */
function sortRows(rows: Row[], spec: Record<string, number>): Row[] {
  return [...rows].sort((left, right) => {
    for (const [field, direction] of Object.entries(spec)) {
      const ordering = compareValues(left[field], right[field]);
      if (ordering !== 0) return direction < 0 ? -ordering : ordering;
    }
    return 0;
  });
}

/** Only the query surface this service uses. Anything else should fail loudly, not silently. */
function collectionModel(store: Store, key: keyof Store, nextId: () => number) {
  const rows = () => store[key];
  const chain = (matched: Row[], single: boolean) => {
    let ordered = matched;
    const self: Record<string, unknown> = {};
    self.sort = (spec: Record<string, number>) => {
      ordered = sortRows(ordered, spec);
      return self;
    };
    // A REAL projection rather than a passthrough: the boot sweep selects two fields off rows that
    // embed whole revision payloads, and a fake that ignored `select` could not tell the right
    // field list from a wrong one.
    self.select = (fields: string) => {
      const keep = new Set(fields.split(' ').filter(Boolean));
      ordered = ordered.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([field]) => keep.has(field))),
      );
      return self;
    };
    self.limit = (count: number) => { ordered = ordered.slice(0, count); return self; };
    for (const method of ['lean', 'session']) {
      self[method] = () => self;
    }
    // Resolved at `exec`, not at `find`: a `findOne(...).sort(...)` has to pick the first row of
    // the SORTED set, which is the whole point of the sort the service writes.
    self.exec = async () => (single ? (ordered[0] ? clone(ordered[0]) : null) : clone(ordered));
    return self as { exec: () => Promise<unknown> };
  };
  const matching = (filter: Row) => rows().filter((row) => matches(row, filter));
  return {
    find: (filter: Row = {}) => chain(matching(filter), false),
    findOne: (filter: Row = {}) => chain(matching(filter), true),
    create: async (docs: Row[]) => {
      // `_id` stands in for the ObjectId Mongo assigns: monotonic, so it is the tiebreak that
      // makes `sort({createdAt: -1})` deterministic when two revisions land in the same
      // millisecond — which in a test is every time.
      const created = clone(docs).map((doc) => ({ _id: nextId(), ...doc }));
      rows().push(...created);
      return created;
    },
    updateMany: (filter: Row, update: { $set?: Row }) => ({
      exec: async () => {
        const targets = matching(filter);
        for (const row of targets) {
          Object.assign(row, update.$set ?? {});
        }
        return { matchedCount: targets.length, modifiedCount: targets.length };
      },
    }),
    findOneAndUpdate: (filter: Row, update: { $inc?: Row; $set?: Row; $setOnInsert?: Row }) => {
      let row = rows().find((candidate) => matches(candidate, filter));
      if (!row) {
        row = { ...(update.$setOnInsert ?? {}), nextSeq: 0 };
        rows().push(row);
      }
      for (const [field, delta] of Object.entries(update.$inc ?? {})) {
        row[field] = ((row[field] as number) ?? 0) + (delta as number);
      }
      Object.assign(row, update.$set ?? {});
      return chain([row], true);
    },
  };
}

const TENANT = 'tenant-a';
const REGISTRY = 'agent-1-cam-01';

const POLYGON_POINTS = [
  { x: 0.1, y: 0.1 },
  { x: 0.4, y: 0.1 },
  { x: 0.4, y: 0.4 },
];

const MOVED_POINTS = [
  { x: 0.6, y: 0.6 },
  { x: 0.9, y: 0.6 },
  { x: 0.9, y: 0.9 },
];

function seedCalibration(
  store: Store,
  tenantId: string,
  calibrationVersion: number,
  points = POLYGON_POINTS,
) {
  store.calibrations.push({
    id: `${REGISTRY}:calibration:v${calibrationVersion}`,
    tenantId,
    registryId: REGISTRY,
    cameraId: 'cam-01',
    siteId: `site-of-${tenantId}`,
    status: 'published',
    calibrationVersion,
    entranceLines: [],
    perimeterPolygons: [{ id: 'cal_poly_1', areaType: 'queue', points }],
    ignoreRegions: [],
  });
}

/** The operator drags the polygon and republishes the SAME calibration version. */
function movePublishedPolygon(store: Store, calibrationVersion: number, points: Row[]) {
  const calibration = store.calibrations.find(
    (row) => row.calibrationVersion === calibrationVersion,
  );
  (calibration?.perimeterPolygons as Row[])[0].points = points;
}

function seedCamera(store: Store, tenantId: string) {
  store.cameras.push({
    id: REGISTRY,
    tenantId,
    agentId: 'agent-1',
    cameraId: 'cam-01',
    siteId: `site-of-${tenantId}`,
    name: 'Entrance Camera',
    enabledAiRuleIntents: ['queue_zone', 'count_zone', 'dwell_zone'],
  });
  seedCalibration(store, tenantId, 12);
}

type Harness = {
  taxonomy: TaxonomyFenceService & { resolve: jest.Mock };
  service: DrawingRevisionsService;
  store: Store;
  /** Makes the NEXT insert into that collection throw, so a fault lands mid-transaction. */
  failNextCreate: (collection: keyof Store) => void;
  /** Makes the NEXT `updateMany` on that collection throw — the supersede half of an activation. */
  failNextUpdate: (collection: keyof Store) => void;
  /** Another writer wins the unique index: the row lands and our insert is refused with 11000. */
  duplicateNextCreate: (collection: keyof Store, winner: Row) => void;
  /** Runs once at the start of the NEXT transaction — the window after an outside read. */
  commitBeforeNextTransaction: (mutate: () => void) => void;
  /**
   * Models `session.withTransaction` retrying its callback: the body runs, is rolled back as if a
   * TransientTransactionError had aborted it, `mutate` commits, and the body runs again.
   */
  retryNextTransaction: (mutate: () => void) => void;
  /** Makes the NEXT `find` on that collection throw, so a read fails part-way through a write. */
  failNextFind: (collection: keyof Store) => void;
  /**
   * The filter object the LAST `find(...)` on that collection was called with — a wide filter and a
   * narrow one can return the same rows in a single-tenant fixture, so pinning the scan's SCOPE needs
   * the filter itself, not just what it matched.
   */
  lastFindFilter: (collection: keyof Store) => Row | undefined;
};

/**
 * `nonTransactional` models `TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK=true`: the service is
 * handed a `null` session and NOTHING IS ROLLED BACK. It is the only configuration in which the
 * ORDER of the writes inside `projectConfiguration` is observable at all — under a session an abort
 * undoes the counter too — which is why the invariant that comment states needs this to be pinned.
 */
function build({ nonTransactional = false, readCapabilities }: {
  nonTransactional?: boolean;
  readCapabilities?: jest.Mock;
} = {}): Harness {
  const store = emptyStore();
  const failingCreate = new Set<keyof Store>();
  const failingUpdate = new Set<keyof Store>();
  const failingFind = new Set<keyof Store>();
  const duplicates = new Map<keyof Store, Row>();
  const independentlyCommitted: Array<{ key: keyof Store; row: Row }> = [];
  const lastFindFilters = new Map<keyof Store, Row>();
  let sequence = 0;
  const nextId = () => {
    sequence += 1;
    return sequence;
  };
  const model = (key: keyof Store) => {
    const base = collectionModel(store, key, nextId);
    return {
      ...base,
      find: (filter: Row = {}) => {
        lastFindFilters.set(key, filter);
        if (failingFind.has(key)) {
          failingFind.delete(key);
          const thrower = {
            exec: async () => {
              throw new Error(`injected ${String(key)} read fault`);
            },
          };
          return Object.assign(thrower, {
            sort: () => thrower,
            select: () => thrower,
            lean: () => thrower,
            session: () => thrower,
          });
        }
        return base.find(filter);
      },
      create: async (docs: Row[]) => {
        if (failingCreate.has(key)) {
          failingCreate.delete(key);
          throw new Error(`injected ${String(key)} write fault`);
        }
        const winner = duplicates.get(key);
        if (winner) {
          duplicates.delete(key);
          // The winner wrote the SAME content — that is what makes the unique index refuse ours —
          // under its own revision id and author.
          const committed = { _id: nextId(), ...clone(docs[0]), ...clone(winner) };
          store[key].push(committed);
          independentlyCommitted.push({ key, row: clone(committed) });
          throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
        }
        return base.create(docs);
      },
      updateMany: (filter: Row, update: { $set?: Row }) => ({
        exec: async () => {
          if (failingUpdate.has(key)) {
            failingUpdate.delete(key);
            throw new Error(`injected ${String(key)} update fault`);
          }
          return base.updateMany(filter, update).exec();
        },
      }),
    };
  };

  let commitBefore: (() => void) | undefined;
  let retryWith: (() => void) | undefined;

  const outbox = {
    appendCameraCalibrationUpsert: async (session: unknown, tenantId: string, calibration: Row) => {
      if (!nonTransactional && !session) throw new Error('missing journal transaction');
      await model('syncEvents').create([{ tenantId, calibration: clone(calibration) }]);
      return store.syncEvents.length;
    },
    withTransaction: async (
      _label: string,
      operation: (session: unknown) => Promise<unknown>,
    ): Promise<unknown> => {
      // The fallback path: no session, no snapshot, no restore. A partial write STAYS.
      if (nonTransactional) {
        return operation(null);
      }
      const before = commitBefore;
      commitBefore = undefined;
      before?.();
      const retry = retryWith;
      retryWith = undefined;

      let snapshot = clone(store);
      const restore = () => {
        for (const key of Object.keys(snapshot) as Array<keyof Store>) {
          store[key] = snapshot[key];
        }
        for (const { key, row } of independentlyCommitted) {
          if (!store[key].some((stored) => stored._id === row._id)) store[key].push(clone(row));
        }
      };
      try {
        if (retry) {
          await operation({ id: 'session' });
          restore();
          retry();
          // The competing write is COMMITTED, so a later abort of our own attempt must not undo it.
          snapshot = clone(store);
        }
        return await operation({ id: 'session' });
      } catch (error) {
        restore();
        throw error;
      }
    },
  };

  const taxonomy = new TaxonomyFenceService({} as never, model('calibrations') as never,
    model('rules') as never, model('criteria') as never, outbox as never) as TaxonomyFenceService & { resolve: jest.Mock };
  taxonomy.resolve = jest.fn().mockResolvedValue({ crowd_threshold: { key: 'crowd_threshold', enabled: true } });
  const service = new DrawingRevisionsService(
    model('geometry') as never,
    model('bindings') as never,
    model('rules') as never,
    model('criteria') as never,
    model('projections') as never,
    model('cameras') as never,
    model('calibrations') as never,
    model('counters') as never,
    outbox as never,
    readCapabilities ? { readCapabilities } as never : undefined,
    taxonomy,
   { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

  seedCamera(store, TENANT);
  return {
    service,
    taxonomy,
    store,
    failNextCreate: (collection) => failingCreate.add(collection),
    failNextUpdate: (collection) => failingUpdate.add(collection),
    duplicateNextCreate: (collection, winner) => duplicates.set(collection, winner),
    commitBeforeNextTransaction: (mutate) => {
      commitBefore = mutate;
    },
    retryNextTransaction: (mutate) => {
      retryWith = mutate;
    },
    failNextFind: (collection) => failingFind.add(collection),
    lastFindFilter: (collection) => lastFindFilters.get(collection),
  };
}

function bindingBody(overrides: Row = {}): Row {
  return {
    calibrationVersion: 12,
    geometryId: 'cal_poly_1',
    measurementKind: 'occupancy',
    intent: 'count_zone',
    freshnessThresholdSeconds: 120,
    ...overrides,
  };
}

function ruleBody(overrides: Row = {}): Row {
  return {
    name: 'Lobby over 20 people',
    calibrationVersion: 12,
    geometryId: 'cal_poly_1',
    measurementBindingIds: ['mb-1'],
    condition: {
      operator: 'all',
      predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 20 }],
    },
    schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
    episodePolicy: { clearDurationSeconds: 60, cooldownSeconds: 300, evidenceLossGraceSeconds: 30 },
    ...overrides,
  };
}

async function seedGeometryAndBinding(harness: Harness, bindingId: string) {
  await harness.service.activateGeometryRevision(
    TENANT,
    REGISTRY,
    { calibrationVersion: 12, geometryId: 'cal_poly_1' },
    { actorId: 'user-1' },
  );
  const binding = await harness.service.activateBinding(
    TENANT,
    REGISTRY,
    bindingBody({ measurementBindingId: bindingId }),
    { actorId: 'user-1' },
  );
  return binding.data;
}

describe('supervision active drawing read', () => {
  it('requires a transaction and follows only active geometry references', async () => {
    const harness = build(); await seedGeometryAndBinding(harness, 'mb-supervision');
    const camera = harness.store.cameras.find(item => item.tenantId === TENANT)!;
    await expect(harness.service.activeGeometriesForSupervision(camera as never, 12, { inTransaction: () => false } as never)).rejects.toThrow('Current drawing scope unavailable');
    const session = { inTransaction: () => true } as never;
    const current = await harness.service.activeGeometriesForSupervision(camera as never, 12, session);
    expect(current).toHaveLength(1);
    harness.store.bindings.forEach(item => { item.withdrawn = true; });
    expect(await harness.service.activeGeometriesForSupervision(camera as never, 12, session)).toEqual([]);
  });
});

describe('DrawingRevisionsService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function admitTenant(allowlist = TENANT) {
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = allowlist;
  }

  it('publishes the exact durable binding and withdrawal projections to AI sync without changing calibration history', async () => {
    admitTenant();
    const harness = build();
    const calibrationHistory = clone(harness.store.calibrations);
    await seedGeometryAndBinding(harness, 'mb-sync');

    const bindingIssue = harness.store.projections[harness.store.projections.length - 1];
    const bindingNotice = harness.store.syncEvents[harness.store.syncEvents.length - 1];
    expect((bindingNotice.calibration as Row).measurementConfigProjection).toEqual(bindingIssue.projection);
    expect(bindingNotice.tenantId).toBe(TENANT);
    expect(harness.store.calibrations).toEqual(calibrationHistory);

    const previousSequence = bindingIssue.projectionSeq as number;
    await harness.service.deactivateBinding(TENANT, REGISTRY, 'mb-sync');
    const withdrawal = harness.store.projections[harness.store.projections.length - 1];
    const notice = harness.store.syncEvents[harness.store.syncEvents.length - 1];
    expect(withdrawal.projectionSeq).toBeGreaterThan(previousSequence);
    expect((notice.calibration as Row).measurementConfigProjection).toEqual(withdrawal.projection);
    expect((withdrawal.projection as Row).bindings).toEqual([]);
    expect(harness.store.calibrations).toEqual(calibrationHistory);
    expect(harness.store.syncEvents).toHaveLength(harness.store.projections.length);
  });

  it('rolls back the binding, issued projection and sequence if the AI sync journal write fails', async () => {
    admitTenant();
    const harness = build();
    await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12, geometryId: 'cal_poly_1',
    });
    const before = clone(harness.store);
    harness.failNextCreate('syncEvents');

    await expect(harness.service.activateBinding(TENANT, REGISTRY,
      bindingBody({ measurementBindingId: 'mb-rollback' }))).rejects.toThrow('injected syncEvents write fault');
    expect(harness.store).toEqual(before);
  });

  it('does not advertise historical configuration as the current calibration after a newer revision exists', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-historical');
    seedCalibration(harness.store, TENANT, 13);
    const noticesBefore = harness.store.syncEvents.length;
    await harness.service.deactivateBinding(TENANT, REGISTRY, 'mb-historical');
    expect(harness.store.syncEvents).toHaveLength(noticesBefore);
    expect((harness.store.projections[harness.store.projections.length - 1].projection as Row).bindings).toEqual([]);
  });

  it('issues an existing published entrance line through normal geometry and binding activation', async () => {
    admitTenant();
    const harness = build();
    harness.store.calibrations[0].entranceLines = [{ id: 'floor-entrance', enabled: true,
      lineType: 'entrance', enterFrom: 'left', points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }] }];
    await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12, geometryId: 'floor-entrance',
    });
    const binding = await harness.service.activateBinding(TENANT, REGISTRY, bindingBody({
      measurementBindingId: 'floor-entrance-count', geometryId: 'floor-entrance',
      measurementKind: 'line_crossing', intent: 'entry_line',
    }));
    const issued = harness.store.projections[harness.store.projections.length - 1].projection as Row;
    expect(issued.bindings).toEqual([binding.data]);
    expect((issued.geometries as Row[])[0]).toMatchObject({ geometryId: 'floor-entrance', geometryType: 'line' });
    expect((harness.store.syncEvents[harness.store.syncEvents.length - 1].calibration as Row)
      .measurementConfigProjection).toEqual(issued);
  });

  it('commissions only the assigned camera and line, writes its projection, and keeps incident rules disabled', async () => {
    admitTenant('other-active-site');
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'false';
    const scope = { registryId: REGISTRY, boundaryIds: ['assigned-door'] };
    const capabilities = {
      tenantId: TENANT, available: false, acquisitionAvailable: true, ruleEvaluationAvailable: false,
      supportedMeasurementKinds: ['line_crossing'], supportedPredicates: [], exactCrossingScope: scope,
    };
    const readCapabilities = jest.fn().mockResolvedValue(capabilities);
    const h = build({ readCapabilities });
    const camera = h.store.cameras[0];
    const set = {
      schemaVersion: '2',
      bindings: [{
        measurementBindingId: 'door-count', geometryId: 'assigned-door', measurementKind: 'line_crossing',
        intent: 'entry_line', objectClass: 'person', requiredCapabilities: [],
        currentAnalyticsEnabled: true, historyAnalyticsEnabled: true, siteOccupancyContribution: false,
        freshnessThresholdSeconds: 30, enabled: true,
      }],
      rules: [],
    };
    const record = {
      ...clone(h.store.calibrations[0]), calibrationVersion: 13, drawingRuleSet: set,
      entranceLines: [{ id: 'assigned-door', enabled: true, lineType: 'entrance', enterFrom: 'left',
        points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }] }],
    };
    await expect(h.service.assertRuntimeCapabilities(TENANT, set as never, 'other-camera')).rejects.toMatchObject({ status: 503 });
    await expect(h.service.assertRuntimeCapabilities(TENANT, {
      ...set, bindings: [{ ...set.bindings[0], geometryId: 'other-boundary' }],
    } as never, REGISTRY)).rejects.toMatchObject({ status: 503 });
    await expect(h.service.assertRuntimeCapabilities(TENANT, {
      ...set, rules: [{ enabled: true }],
    } as never, REGISTRY)).rejects.toMatchObject({ status: 503 });
    expect(h.store.projections).toEqual([]);
    expect(await h.service.readRuntimeCapabilities(TENANT, REGISTRY)).not.toHaveProperty('exactCrossingScope');
    const projection = await h.service.publishCalibrationRuleSet({} as never, camera as never, record as never, null);
    expect(readCapabilities).toHaveBeenLastCalledWith(TENANT, REGISTRY);
    expect(projection).toMatchObject({
      registryId: REGISTRY, calibrationVersion: 13,
      bindings: [{ measurementBindingId: 'door-count', geometryId: 'assigned-door' }], rules: [],
    });
    expect(h.store.projections[0].projection).toEqual(projection);
  });

  function migrationFixture() {
    const h = build();
    const camera = h.store.cameras[0];
    const previous = h.store.calibrations[0];
    (previous.perimeterPolygons as Row[])[0].enabled = true;
    (previous.perimeterPolygons as Row[])[0].rule = { ruleId: 'legacy-count', intent: 'count_zone', objectClass: 'person', countBehavior: 'count_latest' };
    const published = { ...clone(previous), id: 'reviewed-v13', calibrationVersion: 13,
      drawingRuleSet: { schemaVersion: '2', bindings: [{ measurementBindingId: 'count-binding', geometryId: 'cal_poly_1', measurementKind: 'occupancy', intent: 'count_zone', objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true, historyAnalyticsEnabled: true, siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true }], rules: [] } };
    const read = () => h.service.readLegacyMigrationPreflight(camera as never, published as never, previous as never);
    const publish = () => (h.service as unknown as { outbox: { withTransaction: (label: string, operation: (session: unknown) => unknown) => Promise<unknown> } }).outbox.withTransaction('migration test', session => h.service.publishCalibrationRuleSet(session as never, camera as never, published as never, previous as never, { actorId: 'reviewer' }));
    admitTenant(); process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    return { ...h, camera, previous, published: published as Row, read, publish };
  }

  it('preserves default migration conflict and writes nothing before exact compatibility approval', async () => {
    const f = migrationFixture(), before = clone(f.store);
    const preflight = await f.read();
    expect(preflight).toMatchObject({ compatible: true, expectedCalibrationVersion: 12, issues: [] });
    await expect(f.publish()).rejects.toMatchObject({ status: 409, response: { reason: 'legacy_migration_review_required' } });
    expect(f.store).toEqual(before);
  });

  it('compiles a reviewed compatible count-only migration and rolls back on handoff failure', async () => {
    const f = migrationFixture();
    const { compatibilityHash, expectedCalibrationVersion } = await f.read();
    f.published.reviewedPublication = { publishRequestId: 'migration-1', expectedDraftUpdatedAt: '2026-01-01T00:00:00Z', legacyMigration: { compatibilityHash, expectedCalibrationVersion } };
    const before = clone(f.store);
    f.failNextCreate('projections');
    await expect(f.publish()).rejects.toThrow('injected projections write fault');
    expect(f.store).toEqual(before);
    const projection = await f.publish() as { calibrationVersion: number; bindings: Row[]; rules: Row[] };
    expect(projection).toMatchObject({ calibrationVersion: 13, bindings: [{ measurementBindingId: 'count-binding' }], rules: [] });
    expect(f.store.calibrations[0]).toEqual(before.calibrations[0]);
    expect(f.store.bindings.filter(row => row.active)).toHaveLength(1);
  });

  it('rejects stale approval after binding or legacy criteria changes', async () => {
    const f = migrationFixture(), approved = await f.read();
    f.published.reviewedPublication = { legacyMigration: { compatibilityHash: approved.compatibilityHash, expectedCalibrationVersion: approved.expectedCalibrationVersion } };
    ((f.published.drawingRuleSet as Row).bindings as Row[])[0].freshnessThresholdSeconds = 60;
    await expect(f.publish()).rejects.toMatchObject({ status: 409 });
    expect(f.store.bindings).toEqual([]);
    expect((await f.read()).compatibilityHash).not.toBe(approved.compatibilityHash);
    f.store.criteria.push({ tenantId: TENANT, registryId: REGISTRY, siteId: f.camera.siteId, cameraId: f.camera.cameraId,
      calibrationVersion: 12, active: true, enabled: true, intent: 'count_zone', geometryId: 'cal_poly_1', ruleId: 'legacy-count', criteriaRevisionId: 'new-criteria', criteriaHash: 'changed',
      criteria: { intent: 'count_zone', enabled: true, objectClass: 'person', countBehavior: 'count_latest', contributesToAnalytics: true, contributesToOccupancy: false, schedule: { mode: 'always_active' } } });
    expect(await f.read()).toMatchObject({ compatible: false, issues: [{ code: 'legacy_criteria_require_review' }] });
  });

  it.each(['line', 'geometry', 'site', 'mask'])('preserves legacy evaluation when %s needs explicit migration work', async change => {
    const f = migrationFixture();
    if (change === 'line') { const line = { id: 'door', enabled: true, points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }], rule: { ruleId: 'crossing', intent: 'entry_line', objectClass: 'person' } }; f.previous.entranceLines = [line]; f.published.entranceLines = [line]; }
    if (change === 'geometry') ((f.published.perimeterPolygons as Row[])[0].points as Row[])[0].x = 0.2;
    if (change === 'site') f.published.siteId = 'other';
    if (change === 'mask') f.published.ignoreRegions = [{ id: 'new-mask' }];
    const preflight = await f.read();
    expect(preflight.compatible).toBe(false);
    f.published.reviewedPublication = { legacyMigration: { compatibilityHash: preflight.compatibilityHash, expectedCalibrationVersion: preflight.expectedCalibrationVersion } };
    const before = clone(f.store);
    await expect(f.publish()).rejects.toMatchObject({ status: 409 });
    expect(f.store).toEqual(before);
  });

  it.each(['off', 'shadow'])('publishes count-only acquisition with incident evaluator %s only behind its explicit gate', async mode => {
    const f = migrationFixture(), approval = await f.read();
    f.published.reviewedPublication = { legacyMigration: { compatibilityHash: approval.compatibilityHash, expectedCalibrationVersion: approval.expectedCalibrationVersion } };
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = mode;
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'false';
    const before = clone(f.store);
    await expect(f.publish()).rejects.toMatchObject({ status: 503 });
    expect(f.store).toEqual(before);
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'true';
    try {
      const result = await f.publish() as { bindings: Row[]; rules: Row[] };
      expect(result.bindings).toEqual([expect.objectContaining({ measurementBindingId: 'count-binding', currentAnalyticsEnabled: true, historyAnalyticsEnabled: true })]);
      expect(result.rules).toEqual([]);
    } finally { delete process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED; }
  });

  it('distinguishes acquisition availability from incident eligibility without a legacy fallback false zero', async () => {
    admitTenant(); process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'off'; process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'true';
    const h = build(), set = { bindings: [{ enabled: true, measurementKind: 'occupancy' }], rules: [] };
    const caps = { tenantId: TENANT, available: false, acquisitionAvailable: true, ruleEvaluationAvailable: false, supportedMeasurementKinds: ['occupancy'], supportedPredicates: [] };
    jest.spyOn(h.service, 'readRuntimeCapabilities').mockResolvedValue(caps as never);
    try {
      expect(await h.service.assertRuntimeCapabilities(TENANT, set as never)).toEqual(caps);
      const unsupported = { ...set, rules: [{ enabled: true, condition: { predicates: [{ predicate: 'unsupported' }] } }] };
      await expect(h.service.assertRuntimeCapabilities(TENANT, unsupported as never)).rejects.toMatchObject({ status: 400 });
      caps.acquisitionAvailable = false;
      await expect(h.service.assertRuntimeCapabilities(TENANT, set as never)).rejects.toMatchObject({ status: 503 });
      delete (caps as { acquisitionAvailable?: boolean }).acquisitionAvailable;
      caps.available = true;
      await expect(h.service.assertRuntimeCapabilities(TENANT, set as never)).rejects.toMatchObject({ status: 503 });
    } finally { delete process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED; }
  });

  // --- geometry is shared, and a rule edit cannot reach it -------------------

  it('gives two rules on one polygon the same geometry revision', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-2', intent: 'dwell_zone', measurementKind: 'dwell' }),
      { actorId: 'user-1' },
    );

    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-b', name: 'Loitering', measurementBindingIds: ['mb-2'] }),
    );

    expect(harness.store.geometry).toHaveLength(1);
    expect(new Set(harness.store.rules.map((row) => row.geometryRevisionId)).size).toBe(1);
  });

  /**
   * MUTATION TARGET (M16-GEOMETRY-WRITE): let a rule edit write to the geometry it references.
   *
   * This is the failure the three-model split exists to prevent, and it is invisible from the
   * edited rule's own screen — an operator moves a threshold on the queue rule and the dwell rule
   * over the same polygon quietly starts measuring a different area.
   *
   * THE SNAPSHOT IS TAKEN BEFORE ANY RULE ACTIVATION. Taken afterwards it already contained
   * whatever damage a rule activation did, so the assertion compared a post-damage snapshot to
   * itself and a mutation that rewrote every shared geometry passed 14/14.
   */
  it('editing one rule leaves the shared geometry and the other rule byte-identical', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const geometryBefore = clone(harness.store.geometry);
    await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-2', intent: 'dwell_zone', measurementKind: 'dwell' }),
      { actorId: 'user-1' },
    );
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-b', name: 'Loitering', measurementBindingIds: ['mb-2'] }),
    );

    const otherBefore = clone(harness.store.rules.find((row) => row.ruleId === 'rule-b'));

    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({
        ruleId: 'rule-a',
        baseRevisionId: first.data.ruleRevisionId,
        condition: {
          operator: 'all',
          predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 35 }],
        },
      }),
    );

    expect(harness.store.geometry).toEqual(geometryBefore);
    expect(harness.store.rules.find((row) => row.ruleId === 'rule-b' && row.active)).toEqual(
      otherBefore,
    );
  });

  /**
   * The case that actually bites, and the one the assertion above cannot reach on its own: the
   * calibration MOVES, so a rule edit that reached back into a shared geometry would be writing
   * genuinely different points rather than re-writing the same ones.
   */
  it('activating a later rule cannot repoint an earlier rule geometry at the moved polygon', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const original = clone(harness.store.geometry[0]);
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-original' }));

    movePublishedPolygon(harness.store, 12, MOVED_POINTS);
    await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });
    await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-2', intent: 'dwell_zone', measurementKind: 'dwell' }),
    );
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-moved', measurementBindingIds: ['mb-2'] }),
    );

    expect(harness.store.geometry).toHaveLength(2);
    expect(
      harness.store.geometry.find((row) => row.geometryRevisionId === original.geometryRevisionId),
    ).toEqual(original);
  });

  /**
   * MUTATION TARGET (M17-SORT-NOOP): make the store's `sort` a no-op again.
   *
   * `requireGeometryRevision` sorts newest-first and takes the first row, so this is what decides
   * which snapshot a new rule is drawn against. With the polygon moved and republished, binding to
   * the older snapshot means measuring the place the zone used to be.
   */
  it('a rule drawn after the polygon moved binds to the newest snapshot', async () => {
    const harness = build();
    const first = await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });

    movePublishedPolygon(harness.store, 12, MOVED_POINTS);
    const second = await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });
    expect(second.data.geometryRevisionId).not.toBe(first.data.geometryRevisionId);

    await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-1' }),
    );
    const bound = harness.store.bindings.find((row) => row.measurementBindingId === 'mb-1');
    expect(bound?.geometryRevisionId).toBe(second.data.geometryRevisionId);
  });

  // --- optimistic concurrency -----------------------------------------------

  /**
   * MUTATION TARGET (M18-BASE-REVISION): drop the `baseRevisionId` comparison.
   *
   * Without it the second operator's save silently wins and the first is never told their work is
   * gone — which is what `ai_rule_criteria.activateRevision` does today.
   */
  it('refuses a save built on a revision that is no longer active', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a', baseRevisionId: first.data.ruleRevisionId, name: 'Renamed' }),
    );

    // The second operator is still holding the FIRST revision id.
    await expect(
      harness.service.activateRule(
        TENANT,
        REGISTRY,
        ruleBody({ ruleId: 'rule-a', baseRevisionId: first.data.ruleRevisionId, name: 'Stale' }),
      ),
      // The refusal NAMES the revision that won, which is the one thing the pre-transaction check
      // adds over the one inside it — the in-transaction refusal would have to spend another round
      // trip to say it, and the screen needs it to offer "reload and re-apply your change".
    ).rejects.toMatchObject({
      response: {
        code: 'stale_revision',
        baseRevisionId: first.data.ruleRevisionId,
        activeRevisionId: expect.any(String),
      },
    });

    const active = harness.store.rules.filter((row) => row.ruleId === 'rule-a' && row.active);
    expect(active).toHaveLength(1);
    expect((active[0].rule as Row).name).toBe('Renamed');
  });

  it('a missing baseRevisionId against an existing rule conflicts, it does not create', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    await expect(
      harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' })),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  /**
   * MUTATION TARGET (M19-SUPERSEDE-BLIND): revert the supersede to an unconditional `{active: true}` update.
   *
   * The check outside the transaction has already passed here — it read the active revision before
   * the other operator committed. On a real replica set that window is exactly what
   * `session.withTransaction` re-runs a callback into, and an unconditional supersede would
   * deactivate the freshly-committed revision and install the stale editor's over it.
   */
  it('a revision committed after the outside read cannot be silently superseded', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );

    harness.commitBeforeNextTransaction(() => commitCompetingRule(harness));

    await expect(
      harness.service.activateRule(
        TENANT,
        REGISTRY,
        ruleBody({ ruleId: 'rule-a', baseRevisionId: first.data.ruleRevisionId, name: 'Stale' }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const active = harness.store.rules.filter((row) => row.ruleId === 'rule-a' && row.active);
    expect(active).toHaveLength(1);
    expect((active[0].rule as Row).name).toBe('Someone else');
  });

  it('a re-run transaction re-checks the base revision instead of trusting the first pass', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );

    harness.retryNextTransaction(() => commitCompetingRule(harness));

    await expect(
      harness.service.activateRule(
        TENANT,
        REGISTRY,
        ruleBody({ ruleId: 'rule-a', baseRevisionId: first.data.ruleRevisionId, name: 'Stale' }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const active = harness.store.rules.filter((row) => row.ruleId === 'rule-a' && row.active);
    expect(active).toHaveLength(1);
    expect((active[0].rule as Row).name).toBe('Someone else');
  });

  function commitCompetingRule(harness: Harness) {
    const current = harness.store.rules.find((row) => row.ruleId === 'rule-a' && row.active);
    if (!current) throw new Error('no active rule to compete with');
    const replacement = clone(current);
    current.active = false;
    replacement._id = 9_000;
    replacement.ruleRevisionId = 'rr_someone_else';
    replacement.rule = {
      ...(replacement.rule as Row),
      ruleRevisionId: 'rr_someone_else',
      name: 'Someone else',
    };
    harness.store.rules.push(replacement);
  }

  // --- atomic activation ----------------------------------------------------

  /**
   * MUTATION TARGET (M20-NON-ATOMIC): make activation non-atomic (`inTransaction` runs the body directly).
   *
   * The supersede and the insert have both already run when the fault lands, so a non-atomic
   * activation leaves the camera with its old rule deactivated and a projection describing a state
   * that was never committed.
   */
  it('a fault after the supersede leaves the previous revision active', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    const rulesBefore = clone(harness.store.rules);
    const projectionsBefore = clone(harness.store.projections);

    harness.failNextCreate('projections');
    await expect(
      harness.service.activateRule(
        TENANT,
        REGISTRY,
        ruleBody({
          ruleId: 'rule-a',
          baseRevisionId: first.data.ruleRevisionId,
          name: 'Never lands',
        }),
      ),
    ).rejects.toThrow(/injected projections write fault/);

    expect(harness.store.rules).toEqual(rulesBefore);
    expect(harness.store.projections).toEqual(projectionsBefore);
    const active = harness.store.rules.filter((row) => row.ruleId === 'rule-a' && row.active);
    expect(active).toHaveLength(1);
    expect(active[0].ruleRevisionId).toBe(first.data.ruleRevisionId);
  });

  it.each([
    ['the supersede update', (harness: Harness) => harness.failNextUpdate('rules')],
    ['the revision insert', (harness: Harness) => harness.failNextCreate('rules')],
  ])('a fault at %s rolls the whole activation back', async (_label, inject) => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    const rulesBefore = clone(harness.store.rules);
    const projectionsBefore = clone(harness.store.projections);

    inject(harness);
    await expect(
      harness.service.activateRule(
        TENANT,
        REGISTRY,
        ruleBody({
          ruleId: 'rule-a',
          baseRevisionId: first.data.ruleRevisionId,
          name: 'Never lands',
        }),
      ),
    ).rejects.toThrow(/injected rules (update|write) fault/);

    expect(harness.store.rules).toEqual(rulesBefore);
    expect(harness.store.projections).toEqual(projectionsBefore);
  });

  // --- tenant isolation on the projection read ------------------------------

  /**
   * MUTATION TARGET (M03-SEQ-TENANT and M-READ-TENANT): drop `tenantId` from a projection read.
   *
   * `registryId` is assigned per agent, not per cell, so two customers running the same agent
   * naming scheme collide on it. An untenanted read hands one customer the other's cameras,
   * thresholds and site name.
   */
  it('a projection read returns only the reading tenant rows', async () => {
    admitTenant(`${TENANT},tenant-b`);
    const harness = build();
    seedCamera(harness.store, 'tenant-b');

    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    await harness.service.activateGeometryRevision('tenant-b', REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });
    await harness.service.activateBinding(
      'tenant-b',
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-other' }),
    );
    // tenant-b is driven PAST tenant-a's counter deliberately. Both tenants share `REGISTRY` and
    // calibration version 12, so an untenanted `newestProjectionSeq` sorts across both and answers
    // tenant-b's number — which is only a DIFFERENT number if tenant-b is ahead. Left level, the
    // mutation returns the right answer by luck and the assertion below proves nothing.
    for (const ruleId of ['rule-b', 'rule-c']) {
      await harness.service.activateRule(
        'tenant-b',
        REGISTRY,
        ruleBody({ ruleId, measurementBindingIds: ['mb-other'] }),
      );
    }

    const projection = await harness.service.readProjection(TENANT, REGISTRY);

    expect(projection.data).not.toBeNull();
    expect(projection.data?.tenantId).toBe(TENANT);
    expect(projection.data?.siteId).toBe(`site-of-${TENANT}`);
    expect(projection.data?.bindings.map((binding) => binding.measurementBindingId)).toEqual([
      'mb-1',
    ]);
    expect(projection.data?.geometries.every((geometry) => geometry.tenantId === TENANT)).toBe(
      true,
    );

    // The sequence is tenant-scoped too, and nothing pinned it: an untenanted read answered the
    // OTHER customer's number, and Phase C's `applyProjection` keeps the newest sequence per
    // camera and refuses anything at or below it — so one customer's counter could mute the other.
    const newestFor = (tenantId: string) =>
      Math.max(
        ...harness.store.projections
          .filter((row) => row.tenantId === tenantId)
          .map((row) => row.projectionSeq as number),
      );
    expect(newestFor('tenant-b')).toBeGreaterThan(newestFor(TENANT));
    expect(projection.data?.projectionSeq).toBe(newestFor(TENANT));
  });

  /**
   * MUTATION TARGET (M04-SEQ-VERSION): drop `calibrationVersion` from `newestProjectionSeq`.
   *
   * The other half of the same one-line query, and it survives everything else in this file: a
   * camera whose v12 rows sit at sequence 2 answers a read of v13 with 2 instead of the contract
   * floor 1. Phase C then takes a v13 handover numbered as if it had already happened.
   */
  it('a calibration version with no handover yet answers the floor, not the previous version', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    const newestAtV12 = Math.max(
      ...harness.store.projections.map((row) => row.projectionSeq as number),
    );
    expect(newestAtV12).toBeGreaterThan(1);

    // A newer calibration is published and nothing has been drawn against it yet.
    seedCalibration(harness.store, TENANT, 13);
    const projection = await harness.service.readProjection(TENANT, REGISTRY, 13);

    expect(projection.data?.calibrationVersion).toBe(13);
    expect(projection.data?.projectionSeq).toBe(1);
  });

  // --- the empty active set, and the sequence it does not burn ---------------

  /**
   * MUTATION TARGET (M21-EMPTY-SET-NULL): return `null` from the projection build when nothing is active, and skip the
   * write.
   *
   * Switching off the last rule then the last binding used to write NOTHING while the counter went
   * on advancing, so the newest durable row went on advertising a deactivated binding forever and
   * the reader's gap detection saw a hole that meant nothing.
   */
  it('switching off the last binding writes an empty active set and burns no sequence', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    await harness.service.deactivateRule(TENANT, REGISTRY, 'rule-a');
    await harness.service.deactivateBinding(TENANT, REGISTRY, 'mb-1');

    const latest = harness.store.projections.at(-1)?.projection as {
      bindings: unknown[];
      rules: unknown[];
      geometries: unknown[];
      calibrationVersion: number;
    };
    expect(latest.bindings).toEqual([]);
    expect(latest.rules).toEqual([]);
    expect(latest.geometries).toEqual([]);
    expect(latest.calibrationVersion).toBe(12);

    // Every consumed sequence number is a row that exists: no phantom gap.
    const sequences = harness.store.projections.map((row) => row.projectionSeq as number);
    expect(harness.store.counters[0].nextSeq).toBe(harness.store.projections.length);
    expect(sequences).toEqual(sequences.map((_value, index) => index + 1));
  });

  /**
   * MUTATION TARGET (M22-SEED-CALL-GONE, and M06-SEED-IDEMPOTENT against the second half): delete the `seedAdmittedTenant` call from `onApplicationBootstrap`.
   *
   * A tenant admitted AFTER its rules were drawn has revisions and no outbox row, and nothing else
   * sweeps them — so without this its first durable handover waits for its next edit, which may be
   * never. The earlier shape seeded on the projection READ, which nothing in the product calls:
   * Phase C drains the outbox on a timer. (It IS reachable from a browser through the BFF's
   * allow-by-default catch-all — see the correction in the service — which is why the write had to
   * come off it.) This test drives the sweep; the test below drives the hook Nest itself calls.
   */
  it('a tenant admitted after its rules were drawn is seeded at boot', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    // Drawn while unadmitted: revisions exist, the outbox is empty.
    expect(harness.store.projections).toHaveLength(0);

    admitTenant();
    await harness.service.seedAll();

    expect(harness.store.projections).toHaveLength(1);
    expect(harness.store.projections[0].projectionSeq).toBe(1);
    expect(harness.store.projections[0].calibrationVersion).toBe(12);
    const seeded = harness.store.projections[0].projection as { rules: Array<{ ruleId: string }> };
    expect(seeded.rules.map((rule) => rule.ruleId)).toEqual(['rule-a']);

    // Idempotent: a replica restarting cannot fill the outbox with equivalent rows.
    await harness.service.seedAll();
    expect(harness.store.projections).toHaveLength(1);
  });

  /**
   * MUTATION TARGET (M28-SWEEP-TENANT-SCOPE, M29-SWEEP-WITHDRAWN): drop `tenantId` or
   * `withdrawn: false` from the scan filter `seedAdmittedTenant` builds.
   *
   * Asserts on the FILTER the sweep issues, not on the rows it gets back — a wide filter and a
   * narrow one return identical rows in this single-tenant, all-active fixture, so a rows-based
   * assertion cannot tell a correctly-scoped scan from one that reads every tenant's withdrawn
   * revisions too. Left unpinned, a regressed filter would make every admitted tenant's boot scan
   * read every OTHER tenant's (and every withdrawn) revision row, then call `resolveCamera` against
   * foreign `registryId`s — mostly a swallowed per-camera `NotFound`, but where a `registryId`
   * collides across tenants, an empty-set projection row gets written for a calibration version that
   * tenant never drew, consuming a sequence number and telling Analytics "nothing active" about a
   * version that does not exist.
   */
  it('scopes the boot sweep scan to the admitted tenant and to active, non-withdrawn revisions', async () => {
    const harness = build();
    admitTenant();

    await harness.service.seedAll();

    const bindingsFilter = harness.lastFindFilter('bindings');
    const rulesFilter = harness.lastFindFilter('rules');
    // Two separate assertions per filter, in order, so MX1 (drops tenantId) and MX2 (drops
    // withdrawn) redden a DIFFERENT one each — proof they are two controls, not one wearing two
    // names.
    expect(bindingsFilter?.tenantId).toBe(TENANT);
    expect(bindingsFilter?.withdrawn).toBe(false);
    expect(rulesFilter?.tenantId).toBe(TENANT);
    expect(rulesFilter?.withdrawn).toBe(false);
  });

  /**
   * MUTATION TARGET (M12-BOOT-BLOCKS): make the hook await the sweep again —
   * `async onApplicationBootstrap() { await this.seedAll(); }`.
   *
   * THIS IS THE ONE THAT TAKES THE SERVICE DOWN. `@nestjs/microservices` runs
   * `listen()` -> `registerModules()` -> `await callInitHook()` -> `await callBootstrapHook()` ->
   * and only THEN `server.listen(...)`, so anything this hook awaits holds the TCP port CLOSED.
   * Topology's rendered liveness probe is `tcpSocket: http` at `initialDelaySeconds: 15`,
   * `periodSeconds: 20`, default `failureThreshold: 3` — kubelet kills the pod ~75s after start if
   * the port is still shut. An unbounded scan, or a slow Mongo, then CrashLoopBackOffs the whole
   * topology service rather than merely delaying one handover.
   *
   * The assertion is `toBeUndefined()` rather than a timing race: an awaited hook returns a
   * Promise, and a Promise is exactly what Nest waits on.
   */
  it('boot starts the sweep without holding the listener open', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    admitTenant();

    const returned = harness.service.onApplicationBootstrap();

    // Nothing for Nest to await, so `server.listen` runs on the same tick the hook returns.
    expect(returned).toBeUndefined();

    // And it really ran: `seeding` is the handle to the run BOOT started, not a second one.
    await harness.service.seeding;
    expect(harness.store.projections).toHaveLength(1);
  });

  /**
   * MUTATION TARGET (M27-BOOT-UNHANDLED): drop the `.catch` from `onApplicationBootstrap`.
   *
   * A rejected promise nobody awaits is an unhandled rejection, and Node 20 exits the process on
   * one by default — so a fault `seedAll` does not name would kill topology at boot, which is the
   * failure `void`-ing the sweep exists to prevent, arriving through a different door.
   */
  it('a sweep that fails outright cannot take the process down with it', async () => {
    const harness = build();
    admitTenant();
    captureSeedLogs(harness);
    jest
      .spyOn(harness.service, 'seedAll')
      .mockRejectedValue(new Error('something nobody wrote a catch for'));

    harness.service.onApplicationBootstrap();

    await expect(harness.service.seeding).resolves.toBeUndefined();
    jest.restoreAllMocks();
  });

  /**
   * Captures the sweep's own log lines. Split from the retry test on purpose: one test asserting
   * both the retry and the summary is reddened by EITHER mutation, and this repository's precedent
   * is that two controls which always fall together are one control wearing two names. As written,
   * M-SEED-RETRY reddens only the first test and M-SEED-SUMMARY only the second.
   */
  function captureSeedLogs(harness: Harness) {
    const service = harness.service as unknown as {
      logger: { log: (message: string) => void; error: (...args: unknown[]) => void };
    };
    const summaries: string[] = [];
    jest.spyOn(service.logger, 'log').mockImplementation((message: string) => {
      summaries.push(message);
    });
    jest.spyOn(service.logger, 'error').mockImplementation(() => undefined);
    return summaries;
  }

  /**
   * MUTATION TARGET (M13-SEED-RETRY): drop the retry — sweep `flags.tenantAllowlist` once.
   *
   * A failed sweep used to be invisible: a cell whose Mongo blipped at pod start came up healthy,
   * handed nothing over, and stayed that way until somebody restarted the pod. `failNextFind`
   * consumes exactly one read, so the first attempt's scan throws and the second succeeds.
   */
  it('a scan that fails once is retried rather than lost until the next restart', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    admitTenant();
    captureSeedLogs(harness);

    harness.failNextFind('bindings');
    await harness.service.seedAll();

    expect(harness.store.projections).toHaveLength(1);
    jest.restoreAllMocks();
  });

  /**
   * MUTATION TARGET (M14-SEED-SUMMARY): delete the `logger.log` summary line.
   *
   * Without it the only readable outcome of a sweep is an error line, so "ran and found nothing"
   * and "never ran at all" look identical in the pod log — which is how a silently empty handover
   * survives to the next restart.
   */
  it('the sweep says what it swept, so silence and emptiness are different facts', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    admitTenant();
    const summaries = captureSeedLogs(harness);

    await harness.service.seedAll();

    expect(summaries).toEqual([
      'measurement configuration seed swept 1/1 admitted tenant(s), 1 target(s) considered',
    ]);
    jest.restoreAllMocks();
  });

  /**
   * MUTATION TARGET (M05-SWEEP-CATCH, and M15-SEED-SELECT): drop the per-camera `try`/`catch` in `seedAdmittedTenant`.
   *
   * One camera whose registry row is gone must not cost every other camera on the tenant its first
   * handover — which is precisely the failure the sweep exists to end, reintroduced by the sweep.
   */
  it('one unresolvable camera does not cost the rest of the tenant its handover', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    // A BINDING whose camera row no longer exists, and it MUST be reached before the healthy
    // camera or this proves nothing. The sweep walks bindings and then rules, so an orphan added to
    // the rules array is reached after the healthy camera has already been seeded and the
    // assertion below passes with the `catch` deleted — measured, and that is exactly what the
    // first version of this test did.
    harness.store.bindings.unshift({
      ...clone(harness.store.bindings[0]),
      registryId: 'agent-9-cam-99',
      measurementBindingId: 'mb-orphan',
      bindingRevisionId: 'mbr_orphan',
    });

    admitTenant();
    await harness.service.seedAll();

    expect(harness.store.projections).toHaveLength(1);
    expect(harness.store.projections[0].registryId).toBe(REGISTRY);
  });

  it('an unadmitted tenant, and a camera that never had a rule, are not seeded', async () => {
    const unadmitted = build();
    await seedGeometryAndBinding(unadmitted, 'mb-1');
    await unadmitted.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    await unadmitted.service.seedAll();
    expect(unadmitted.store.projections).toHaveLength(0);

    // Admitted, but only a GEOMETRY was ever activated. What this proves is precise, and the
    // earlier wording claimed more than it earned: geometry is not a binding or a rule, so the
    // sweep's scan produces no target at all and the seeder is never called. It does NOT exercise
    // an empty-active-set guard inside the seeder — that guard was unreachable from here and has
    // been deleted, because every target the scan yields derives from an active row that
    // `collectActiveSet` reads back under the same filter.
    admitTenant();
    const empty = build();
    await empty.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });
    await empty.service.seedAll();
    expect(empty.store.projections).toHaveLength(0);
  });

  /**
   * MUTATION TARGET (M10-READ-WRITES): seed from `readProjection` again — restore the write-on-read.
   *
   * The read is `@Roles('admin','viewer')` behind `topology.ai_rule_criteria.read`, and §2.1 gives
   * a viewer read-only controls. A read that writes a durable row is a labelling defect at best and
   * a viewer-triggered write at worst, and the boot sweep removes the reason it existed.
   */
  it('a projection read never writes, even where the boot sweep would', async () => {
    // Drawn unadmitted, THEN admitted: the one state in which a row is missing and a restored
    // write-on-read would really write one. Asserting against an already-seeded camera proves
    // nothing — the old seeder found the existing row and returned, so the mutation stayed green.
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    admitTenant();
    expect(harness.store.projections).toHaveLength(0);

    await harness.service.readProjection(TENANT, REGISTRY);
    await harness.service.readProjection(TENANT, REGISTRY, 12);
    expect(harness.store.projections).toHaveLength(0);

    // Guard the guard: the row IS owed, and boot is what owes it. Without this the assertion above
    // would also pass on a build where nothing seeds at all.
    await harness.service.seedAll();
    expect(harness.store.projections).toHaveLength(1);
  });

  /**
   * MUTATION TARGET (M01-SEQ-HARDCODE, and M02-SEQ-SORT-ASC): hardcode `projectionSeq: 1` on the read.
   *
   * The read used to answer the counter's value on its first call — when it still seeded — and `1`
   * on every later one. A consumer that keeps the newest sequence per (tenant, camera, calibration
   * version) and refuses anything older, which is what Phase C's `applyProjection` does, then took
   * `1` and refused every camera that had ever had a real handover.
   */
  it('a read answers the durable handover its content belongs to, on every call', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    const durable = harness.store.projections.at(-1)?.projectionSeq as number;
    expect(durable).toBeGreaterThan(1);

    const first = await harness.service.readProjection(TENANT, REGISTRY);
    const second = await harness.service.readProjection(TENANT, REGISTRY);

    expect(first.data?.projectionSeq).toBe(durable);
    expect(second.data?.projectionSeq).toBe(durable);
  });

  it('a camera with no durable handover reads at the contract floor', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    expect(harness.store.projections).toHaveLength(0);

    const projection = await harness.service.readProjection(TENANT, REGISTRY);
    expect(projection.data?.projectionSeq).toBe(1);
  });

  it('a read of a camera with nothing active answers the empty set, not null', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.deactivateBinding(TENANT, REGISTRY, 'mb-1');

    const projection = await harness.service.readProjection(TENANT, REGISTRY);
    expect(projection.data).not.toBeNull();
    expect(projection.data?.calibrationVersion).toBe(12);
    expect(projection.data?.bindings).toEqual([]);
  });

  // --- one camera, ONE calibration version ----------------------------------

  /**
   * MUTATION TARGET (M23-PROJECTION-VERSION): drop `calibrationVersion` from the projection's binding and rule queries.
   *
   * Without it a single row is emitted carrying both versions' rules under one version number, and
   * the rules on the other version read as belonging to a calibration they were never drawn
   * against.
   */
  it('rules on two calibration versions get one projection each, never a blend', async () => {
    admitTenant();
    const harness = build();
    seedCalibration(harness.store, TENANT, 13, MOVED_POINTS);

    await seedGeometryAndBinding(harness, 'mb-12');
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-12', measurementBindingIds: ['mb-12'] }),
    );

    await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 13,
      geometryId: 'cal_poly_1',
    });
    await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-13', calibrationVersion: 13 }),
    );
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({
        ruleId: 'rule-13',
        calibrationVersion: 13,
        measurementBindingIds: ['mb-13'],
      }),
    );

    const twelve = (await harness.service.readProjection(TENANT, REGISTRY, 12)).data;
    const thirteen = (await harness.service.readProjection(TENANT, REGISTRY, 13)).data;

    expect(twelve?.calibrationVersion).toBe(12);
    expect(twelve?.rules.map((rule) => rule.ruleId)).toEqual(['rule-12']);
    expect(thirteen?.calibrationVersion).toBe(13);
    expect(thirteen?.rules.map((rule) => rule.ruleId)).toEqual(['rule-13']);

    // And each rule resolves to ITS OWN points rather than the other version's.
    const twelveRevision = twelve?.geometryRevisionIdByRuleId['rule-12'];
    const thirteenRevision = thirteen?.geometryRevisionIdByRuleId['rule-13'];
    expect(twelveRevision).not.toBe(thirteenRevision);
    expect(
      twelve?.geometries.find((row) => row.geometryRevisionId === twelveRevision)?.points,
    ).toEqual(POLYGON_POINTS);
    expect(
      thirteen?.geometries.find((row) => row.geometryRevisionId === thirteenRevision)?.points,
    ).toEqual(MOVED_POINTS);
  });

  it('two rules on one geometryId at different revisions each keep their own points', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-original' }));

    movePublishedPolygon(harness.store, 12, MOVED_POINTS);
    await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });
    await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-2', intent: 'dwell_zone', measurementKind: 'dwell' }),
    );
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-moved', measurementBindingIds: ['mb-2'] }),
    );

    const projection = (await harness.service.readProjection(TENANT, REGISTRY, 12)).data;
    const pointsFor = (ruleId: string) =>
      projection?.geometries.find(
        (row) => row.geometryRevisionId === projection?.geometryRevisionIdByRuleId[ruleId],
      )?.points;

    expect(pointsFor('rule-original')).toEqual(POLYGON_POINTS);
    expect(pointsFor('rule-moved')).toEqual(MOVED_POINTS);
  });

  // --- the switch-off, and the deletion -------------------------------------

  it('deactivating a rule stops it and keeps its revisions', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    await harness.service.deactivateRule(TENANT, REGISTRY, 'rule-a', { actorId: 'user-1' });

    expect(harness.store.rules.filter((row) => row.active)).toHaveLength(0);
    expect((await harness.service.listRuleRevisions(TENANT, REGISTRY, 'rule-a')).data).toHaveLength(
      1,
    );
    // Still LISTED, and off. A rule that disappears when it is switched off is a worse defect than
    // the one this route closes — the operator would have no way to switch it back on.
    const listed = (await harness.service.listRules(TENANT, REGISTRY)).data;
    expect(listed).toHaveLength(1);
    expect(listed[0].active).toBe(false);
  });

  it('deleting a rule tombstones it and refuses to resurrect the id', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    await harness.service.deleteRule(TENANT, REGISTRY, 'rule-a', { actorId: 'user-1' });

    expect(harness.store.rules.every((row) => row.withdrawn === true)).toBe(true);
    // Gone from the product, still answerable in the audit view.
    expect((await harness.service.listRules(TENANT, REGISTRY)).data).toHaveLength(0);
    expect((await harness.service.listRuleRevisions(TENANT, REGISTRY, 'rule-a')).data).toHaveLength(
      1,
    );
    await expect(
      harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' })),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  /**
   * MUTATION TARGET (M24-DELETE-ACTIVE): put `active: true` back in the delete filter.
   *
   * A REVISED rule has more than one revision, and tombstoning only the live one left the previous
   * revision untouched — so the rule reappeared in the list, switched off, under a revision the
   * operator had already replaced. The branch's own delete test could not see it because its rule
   * had exactly one revision.
   */
  it('deleting a revised rule tombstones every revision, so it leaves the list', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a', baseRevisionId: first.data.ruleRevisionId, name: 'Renamed' }),
    );
    expect(harness.store.rules.filter((row) => row.ruleId === 'rule-a')).toHaveLength(2);

    await harness.service.deleteRule(TENANT, REGISTRY, 'rule-a');

    expect(harness.store.rules.every((row) => row.withdrawn === true)).toBe(true);
    expect((await harness.service.listRules(TENANT, REGISTRY)).data).toHaveLength(0);
    expect((await harness.service.listRuleRevisions(TENANT, REGISTRY, 'rule-a')).data).toHaveLength(
      2,
    );
  });

  it('a rule that was switched off can still be deleted', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    await harness.service.deactivateRule(TENANT, REGISTRY, 'rule-a');

    await harness.service.deleteRule(TENANT, REGISTRY, 'rule-a');

    expect((await harness.service.listRules(TENANT, REGISTRY)).data).toHaveLength(0);
    expect(harness.store.rules.every((row) => row.withdrawn === true)).toBe(true);
  });

  it('the rules list shows one row per rule, not one per revision', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a', baseRevisionId: first.data.ruleRevisionId, name: 'Renamed' }),
    );

    const listed = (await harness.service.listRules(TENANT, REGISTRY)).data;
    expect(listed).toHaveLength(1);
    expect(listed[0].name).toBe('Renamed');
    expect(listed[0].active).toBe(true);
  });

  it('deactivating something that is not active is a 404, not a silent success', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');

    await expect(
      harness.service.deactivateRule(TENANT, REGISTRY, 'rule-missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  // --- a binding an active rule is standing on ------------------------------

  it('refuses to switch off a binding an active rule names, and says which rules', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    await expect(harness.service.deactivateBinding(TENANT, REGISTRY, 'mb-1')).rejects.toMatchObject(
      {
        response: { code: 'measurement_binding_referenced', rules: [{ ruleId: 'rule-a' }] },
      },
    );
    expect(harness.store.bindings.filter((row) => row.active)).toHaveLength(1);

    // Switching the rule off is the way out, and then the binding goes.
    await harness.service.deactivateRule(TENANT, REGISTRY, 'rule-a');
    await harness.service.deactivateBinding(TENANT, REGISTRY, 'mb-1');
    expect(harness.store.bindings.filter((row) => row.active)).toHaveLength(0);
  });

  // --- the alert type a rule maps to ----------------------------------------

  const ENABLED_ALERT_TYPE = { key: 'crowd_threshold', enabled: true };

  it('a mapped rule needs an alert type that was really resolved', async () => {
    const harness = build();
    harness.taxonomy.resolve.mockResolvedValueOnce({}).mockResolvedValueOnce({ crowd_threshold: null })
      .mockResolvedValueOnce({ crowd_threshold: { key: 'crowd_threshold', enabled: false } });
    await seedGeometryAndBinding(harness, 'mb-1');
    const mapped = ruleBody({ ruleId: 'rule-a', alertTypeKey: 'crowd_threshold' });

    // Nobody looked: refused rather than waved through.
    await expect(harness.service.activateRule(TENANT, REGISTRY, mapped)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // Looked, and the tenant has no such type.
    await expect(
      harness.service.activateRule(TENANT, REGISTRY, mapped, {}, null),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Exists, switched off.
    await expect(
      harness.service.activateRule(
        TENANT,
        REGISTRY,
        mapped,
        {},
        {
          key: 'crowd_threshold',
          enabled: false,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(harness.store.rules).toHaveLength(0);

    const created = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      mapped,
      {},
      ENABLED_ALERT_TYPE,
    );
    expect(created.data.alertTypeKey).toBe('crowd_threshold');
  });

  it('an unmapped rule needs no alert type at all', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const created = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    expect(created.data.ruleId).toBe('rule-a');
  });

  it('an alert type scoped away from this camera cannot be mapped to its rule', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const mapped = ruleBody({ ruleId: 'rule-a', alertTypeKey: 'crowd_threshold' });

    for (const scope of [
      { siteIds: ['site-of-somebody-else'] },
      { agentIds: ['agent-9'] },
      { cameraIds: ['cam-99'] },
      { floorIds: ['floor-1'] },
    ]) {
      harness.taxonomy.resolve.mockResolvedValueOnce({ crowd_threshold: { ...ENABLED_ALERT_TYPE, scope } });
      await expect(
        harness.service.activateRule(
          TENANT,
          REGISTRY,
          mapped,
          {},
          {
            ...ENABLED_ALERT_TYPE,
            scope,
          },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    const created = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      mapped,
      {},
      {
        ...ENABLED_ALERT_TYPE,
        scope: { siteIds: [`site-of-${TENANT}`], cameraIds: ['cam-01'] },
      },
    );
    expect(created.data.ruleId).toBe('rule-a');
  });

  it('names the active rules that stand on an alert type, and forgets the deactivated ones', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a', alertTypeKey: 'crowd_threshold' }),
      {},
      ENABLED_ALERT_TYPE,
    );

    expect(
      (await harness.service.listRulesReferencingAlertType(TENANT, 'crowd_threshold')).data,
    ).toEqual([expect.objectContaining({ ruleId: 'rule-a', registryId: REGISTRY })]);
    expect(
      (await harness.service.listRulesReferencingAlertType(TENANT, 'something_else')).data,
    ).toEqual([]);
    expect(
      (await harness.service.listRulesReferencingAlertType('tenant-b', 'crowd_threshold')).data,
    ).toEqual([]);

    await harness.service.deactivateRule(TENANT, REGISTRY, 'rule-a');
    expect(
      (await harness.service.listRulesReferencingAlertType(TENANT, 'crowd_threshold')).data,
    ).toEqual([]);
  });

  it('prevents deleting an alert type referenced by active AI criteria', async () => {
    const harness = build();
    harness.store.criteria.push(
      {
        tenantId: TENANT,
        registryId: REGISTRY,
        ruleId: 'ai-rule-a',
        criteriaRevisionId: 'criteria-r1',
        active: true,
        criteria: { ruleName: 'Queue threshold', alertTypeKey: 'queue_threshold' },
      },
      {
        tenantId: TENANT,
        registryId: REGISTRY,
        ruleId: 'ai-rule-off',
        criteriaRevisionId: 'criteria-r2',
        active: false,
        criteria: { alertTypeKey: 'queue_threshold' },
      },
      {
        tenantId: 'tenant-b',
        registryId: REGISTRY,
        ruleId: 'other-tenant-rule',
        criteriaRevisionId: 'criteria-r3',
        active: true,
        criteria: { alertTypeKey: 'queue_threshold' },
      },
    );

    expect(
      (await harness.service.listRulesReferencingAlertType(TENANT, 'queue_threshold')).data,
    ).toEqual([
      {
        ruleId: 'ai-rule-a',
        ruleRevisionId: 'criteria-r1',
        registryId: REGISTRY,
        name: 'Queue threshold',
      },
    ]);
  });

  it('reports Alert Types saved with the current published Drawing rules', async () => {
    const harness = build();
    const active = harness.store.calibrations.find(
      (row) => row.tenantId === TENANT && row.status === 'published',
    )!;
    (active.perimeterPolygons as Row[])[0].name = 'Queue at east lobby';
    (active.perimeterPolygons as Row[])[0].rule = {
      ruleId: 'queue-east',
      alertTypeKey: 'queue_alert',
    };
    seedCalibration(harness.store, TENANT, 11);
    const older = harness.store.calibrations.find((row) => row.calibrationVersion === 11)!;
    (older.perimeterPolygons as Row[])[0].rule = {
      ruleId: 'retired-queue-rule',
      alertTypeKey: 'retired_type',
    };
    seedCalibration(harness.store, 'tenant-b', 12);
    const otherTenant = harness.store.calibrations.find((row) => row.tenantId === 'tenant-b')!;
    (otherTenant.perimeterPolygons as Row[])[0].rule = {
      ruleId: 'other-tenant-queue',
      alertTypeKey: 'queue_alert',
    };

    await expect(
      harness.service.listRulesReferencingAlertType(TENANT, 'queue_alert'),
    ).resolves.toMatchObject({
      data: [
        {
          ruleId: 'queue-east',
          registryId: REGISTRY,
          name: 'Queue at east lobby',
          status: 'published',
        },
      ],
    });
    await expect(
      harness.service.listRulesReferencingAlertType(TENANT, 'retired_type'),
    ).resolves.toMatchObject({ data: [] });
  });

  // --- count_zone, the owner ruling -----------------------------------------

  it('a count_zone threshold rule is persistable and reaches the projection', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');

    const rule = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-count', alertTypeKey: 'crowd_threshold' }),
      {},
      ENABLED_ALERT_TYPE,
    );

    expect(rule.data.alertTypeKey).toBe('crowd_threshold');
    const latest = harness.store.projections.at(-1);
    const projected = (latest?.projection as { rules: Array<{ ruleId: string }> }).rules;
    expect(projected.map((entry) => entry.ruleId)).toContain('rule-count');
  });

  // --- flags ----------------------------------------------------------------

  it('an unadmitted tenant still saves its revisions and hands nothing over', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    expect(harness.store.rules.filter((row) => row.active)).toHaveLength(1);
    expect(harness.store.projections).toHaveLength(0);
    expect(harness.store.counters).toHaveLength(0);
  });

  it('the projection sequence is per tenant and strictly increases', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-b' }));

    const sequences = harness.store.projections.map((row) => row.projectionSeq as number);
    expect(sequences.length).toBeGreaterThan(1);
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(harness.store.counters[0]._id).toBe(`tenant:${TENANT}:measurement-config`);
  });

  it('every outbox row carries the calibration version it describes', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));

    for (const row of harness.store.projections) {
      expect(row.calibrationVersion).toBe(12);
      expect((row.projection as { calibrationVersion: number }).calibrationVersion).toBe(12);
    }
  });

  // --- geometry identity is content -----------------------------------------

  it('re-activating unchanged geometry reuses the revision instead of growing one', async () => {
    const harness = build();
    const first = await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });
    const second = await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.data.geometryRevisionId).toBe(first.data.geometryRevisionId);
    expect(harness.store.geometry).toHaveLength(1);
  });

  it('losing the check-then-create race answers with the winner, not a 500', async () => {
    const harness = build();
    harness.duplicateNextCreate('geometry', {
      geometryRevisionId: 'geo_the_winner',
      createdBy: 'user-2',
    });

    const result = await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });

    expect(result.created).toBe(false);
    expect(result.data.geometryRevisionId).toBe('geo_the_winner');
    expect(harness.store.geometry).toHaveLength(1);
  });

  it('a binding cannot claim an intent the geometry shape cannot carry', async () => {
    const harness = build();
    await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });

    await expect(
      harness.service.activateBinding(
        TENANT,
        REGISTRY,
        bindingBody({ intent: 'entry_line', measurementKind: 'line_crossing' }),
      ),
    ).rejects.toThrow(/cannot be drawn as a polygon/);
  });

  it('an identical re-save produces the same content hash, and a real edit does not', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );
    const resaved = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a', baseRevisionId: first.data.ruleRevisionId }),
    );
    const edited = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({
        ruleId: 'rule-a',
        baseRevisionId: resaved.data.ruleRevisionId,
        name: 'Lobby over 35 people',
      }),
    );

    expect(resaved.data.ruleHash).toBe(first.data.ruleHash);
    expect(edited.data.ruleHash).not.toBe(first.data.ruleHash);
    expect(resaved.data.ruleRevisionId).not.toBe(first.data.ruleRevisionId);
  });

  it('preserves predicate purpose in the approved rule revision and binds it into the content hash', async () => {
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    const first = await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-purpose' }));
    const condition = { operator: 'all', predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 20, purpose: 'security' }] };
    const classified = await harness.service.activateRule(TENANT, REGISTRY,
      ruleBody({ ruleId: 'rule-purpose', baseRevisionId: first.data.ruleRevisionId, condition }));
    expect(classified.data.condition).toEqual(condition);
    expect(classified.data.ruleHash).not.toBe(first.data.ruleHash);
    const projection = await harness.service.readProjection(TENANT, REGISTRY);
    expect(projection.data?.rules.find(rule => rule.ruleRevisionId === classified.data.ruleRevisionId)?.condition).toEqual(condition);
  });

  /**
   * MUTATION TARGET (M07-HASH-GEOMETRY): drop `geometryRevisionId` from `contentHash`'s input.
   *
   * The draft carries `geometryId` and never the revision, so moving the polygon, republishing the
   * same calibration version and re-saving the rule unchanged produced two revisions bound to
   * DIFFERENT points under a byte-identical `ruleHash`. Rebinding a rule to a different shape is
   * the edit that most changes what it measures, and §2.7 has the Operations Ledger auditing this
   * chain — anything deduping on the hash would have recorded no change at all.
   */
  it('a rule and a binding rebound to moved points get different content hashes', async () => {
    const harness = build();
    const firstBinding = await seedGeometryAndBinding(harness, 'mb-1');
    const firstRule = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a' }),
    );

    movePublishedPolygon(harness.store, 12, MOVED_POINTS);
    const moved = await harness.service.activateGeometryRevision(TENANT, REGISTRY, {
      calibrationVersion: 12,
      geometryId: 'cal_poly_1',
    });
    const reboundBinding = await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({
        measurementBindingId: 'mb-1',
        baseRevisionId: firstBinding.bindingRevisionId,
      }),
    );
    const reboundRule = await harness.service.activateRule(
      TENANT,
      REGISTRY,
      ruleBody({ ruleId: 'rule-a', baseRevisionId: firstRule.data.ruleRevisionId }),
    );

    // Guard the guard: without a genuinely new geometry revision this proves nothing.
    expect(moved.created).toBe(true);
    expect(harness.store.rules.at(-1)?.geometryRevisionId).not.toBe(
      harness.store.rules[0].geometryRevisionId,
    );
    // Every field of both drafts is identical to the first save. Only the shape moved.
    expect(reboundRule.data.geometryId).toBe(firstRule.data.geometryId);
    expect(reboundRule.data.ruleHash).not.toBe(firstRule.data.ruleHash);
    expect(reboundBinding.data.bindingHash).not.toBe(firstBinding.bindingHash);
  });

  /**
   * MUTATION TARGET (M25-WITHDRAW-FILTER): drop `withdrawn: false` from the `withdraw` filter.
   *
   * Delete tombstones every revision of the key rather than the live one, so without this a second
   * DELETE matched the tombstones, reported success and rebuilt the projection — measured before
   * the fix: one delete wrote 3 rows, three deletes wrote 5. `deactivateRule` already 404s on an
   * already-deactivated rule; a double-click on delete must not be the exception.
   */
  it('deleting an already-deleted rule 404s and burns no sequence', async () => {
    admitTenant();
    const harness = build();
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    await harness.service.deleteRule(TENANT, REGISTRY, 'rule-a');
    const afterFirstDelete = harness.store.projections.length;

    await expect(harness.service.deleteRule(TENANT, REGISTRY, 'rule-a')).rejects.toThrow(
      NotFoundException,
    );

    expect(harness.store.projections).toHaveLength(afterFirstDelete);
    const sequences = harness.store.projections.map((row) => row.projectionSeq as number);
    expect(harness.store.counters[0].nextSeq).toBe(afterFirstDelete);
    expect(sequences).toEqual(sequences.map((_value, index) => index + 1));
  });

  /**
   * MUTATION TARGET (M26-COUNTER-ORDER): move the counter `findOneAndUpdate` above `collectActiveSet` in
   * `projectConfiguration`.
   *
   * Under a session the order is unobservable — an abort rolls the counter back with everything
   * else — which is why moving it left the whole suite green. It is load-bearing only on the
   * `TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK` path, where nothing is rolled back, and this
   * is the harness that reaches it. The comment on `projectConfiguration` states this invariant;
   * this is what holds it.
   */
  it('with no session, a failed read leaves the sequence counter where it was', async () => {
    admitTenant();
    const harness = build({ nonTransactional: true });
    await seedGeometryAndBinding(harness, 'mb-1');
    await harness.service.activateRule(TENANT, REGISTRY, ruleBody({ ruleId: 'rule-a' }));
    const before = harness.store.counters[0].nextSeq as number;
    const rowsBefore = harness.store.projections.length;

    // The first `bindings` find of a deactivation is the one inside `collectActiveSet`.
    harness.failNextFind('bindings');
    await expect(harness.service.deactivateRule(TENANT, REGISTRY, 'rule-a')).rejects.toThrow(
      /injected bindings read fault/,
    );

    expect(harness.store.counters[0].nextSeq).toBe(before);
    expect(harness.store.projections).toHaveLength(rowsBefore);
  });

  /**
   * MUTATION TARGET (M08-CAP-DOOR-OFF, and M09-CAP-DOOR-FLAGGED): delete the `assertProjectionHasRoom` call from `activateBinding`.
   *
   * The cap is on the PROJECTION, and while a tenant is unadmitted no projection is built — so a
   * camera could accumulate past it unnoticed. Admit that tenant afterwards and every edit fails
   * inside the transaction that rebuilds the projection, deactivation included: switching one off
   * still rebuilds a set that is over the cap, so the camera cannot be brought back under it. The
   * refusal is therefore at the activation door and is deliberately NOT flag-gated.
   */
  it('refuses the binding past the cap rather than leaving the camera unprojectable', async () => {
    // Deliberately not admitted: this is the state in which accumulation was possible.
    const harness = build();
    const seed = await seedGeometryAndBinding(harness, 'mb-1');
    const cap = MEASUREMENT_V2_LIMITS.maxProjectionSetSize;
    const template = harness.store.bindings[0];
    for (let index = 0; index < cap - 1; index += 1) {
      harness.store.bindings.push({
        ...clone(template),
        measurementBindingId: `filler-${index}`,
        bindingRevisionId: `mbr_filler_${index}`,
      });
    }

    await expect(
      harness.service.activateBinding(
        TENANT,
        REGISTRY,
        bindingBody({ measurementBindingId: 'mb-over' }),
      ),
    ).rejects.toThrow(new RegExp(`already has ${cap} active bindings`));

    // A REVISION of an existing binding is still allowed at the cap — the set does not grow.
    const revised = await harness.service.activateBinding(
      TENANT,
      REGISTRY,
      bindingBody({ measurementBindingId: 'mb-1', baseRevisionId: seed.bindingRevisionId }),
    );
    expect(revised.data.measurementBindingId).toBe('mb-1');
    expect(harness.store.bindings.filter((row) => row.active === true)).toHaveLength(cap);
  });
});
