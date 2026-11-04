import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { CameraCalibrationDraftInputSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import type { DrawingRuntimeCapabilitiesV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { CameraCalibrationEntity, CameraCalibrationSchema } from '../models/camera-calibration.model';
import { AiRuleCriteriaEntity, AiRuleCriteriaSchema } from '../models/ai-rule-criteria.model';
import { SyncCounterEntity, SyncCounterSchema } from '../models/sync-counter.model';
import { TopologySyncEventEntity, TopologySyncEventSchema } from '../models/topology-sync-event.model';
import {
  DrawingGeometryRevisionEntity, DrawingGeometryRevisionSchema,
  MeasurementBindingRevisionEntity, MeasurementBindingRevisionSchema,
  DrawingRuleRevisionEntity, DrawingRuleRevisionSchema,
  MeasurementConfigProjectionOutboxEntity, MeasurementConfigProjectionOutboxSchema,
} from '../models/drawing-revisions.model';
import { CameraCalibrationsService } from './camera-calibrations.service';
import { CameraCalibrationFramesService } from './camera-calibration-frames.service';
import { AiRuleCriteriaService } from './ai-rule-criteria.service';
import { DrawingRevisionsService } from './drawing-revisions.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';

const tenantId = 'e3-tenant', registryId = 'e3-camera';
const databaseName = `topology_e3_test_${randomUUID().replaceAll('-', '')}`;
const databasePattern = /^topology_e3_test_[a-f0-9]{32}$/;
const capabilities: DrawingRuntimeCapabilitiesV2 = {
  schemaVersion: 2, tenantId, evaluatorVersion: 'scalar-v2-1', available: true,
  supportedMeasurementKinds: ['queue_depth'], supportedPredicates: ['queue_depth'],
};

function payload(includeUnsupported = true) {
  const binding = { measurementBindingId: 'queue', geometryId: 'area', measurementKind: 'queue_depth', intent: 'queue_zone',
    objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true, historyAnalyticsEnabled: true,
    siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true };
  return CameraCalibrationDraftInputSchema.parse({
    frame: { streamVariant: 'hd_ai', width: 1920, height: 1080, rotationDegrees: 0, mirrored: false },
    perimeterPolygons: [{ id: 'area', areaType: 'queue', points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.1 }, { x: 0.8, y: 0.8 }],
      rule: { ruleId: 'queue-rule', intent: 'queue_zone' } }],
    drawingRuleSet: { schemaVersion: '2', bindings: includeUnsupported
      ? [binding, { ...binding, measurementBindingId: 'occupancy', measurementKind: 'occupancy' }] : [binding], rules: [] },
  });
}

// No optional describe.skip: selecting this proof without the job-owned DB must fail.
describe('E3 diagnostic custody and publication CAS with real Mongo', () => {
  let connection: Connection | undefined;
  let mongoUri: string;
  let calibrations: Model<CameraCalibrationEntity>;
  let projections: Model<MeasurementConfigProjectionOutboxEntity>;
  let events: Model<TopologySyncEventEntity>;
  let counters: Model<SyncCounterEntity>;
  let owner: CameraCalibrationsService;
  let models: Model<any>[];
  let reviewed: { expectedDraftUpdatedAt: string; publishRequestId: string };
  const readCapabilities = jest.fn<Promise<DrawingRuntimeCapabilitiesV2 | null>, [string]>();
  const flagNames = ['MEASUREMENT_V2_INGEST_ENABLED', 'MEASUREMENT_V2_RULE_ENGINE_MODE', 'MEASUREMENT_V2_TENANT_ALLOWLIST',
    'TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK', 'TOPOLOGY_SYNC_MQTT_ENABLED'];
  const previous = new Map(flagNames.map((key) => [key, process.env[key]]));

  function assertOwnedDatabase() {
    if (!connection || !databasePattern.test(databaseName) || connection.db?.databaseName !== databaseName)
      throw new Error('E3 Mongo fixture database ownership mismatch');
  }

  beforeAll(async () => {
    const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
    if (!uri) throw new Error('OPERATOR_FIRST_TEST_MONGO_URI is required for E3 real Mongo qualification');
    let target: URL;
    try { target = new URL(uri); } catch { throw new Error('E3 Mongo proof requires a valid explicit loopback Mongo URI'); }
    if (target.protocol !== 'mongodb:' || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      target.username || target.password || [...target.searchParams.keys()].some((key) => !['replicaSet', 'directConnection'].includes(key)))
      throw new Error('E3 Mongo proof requires the explicit job-owned loopback Mongo URI without credentials or proxy options');
    mongoUri = uri;
    connection = await createConnection(uri, { dbName: databaseName, serverSelectionTimeoutMS: 5000, maxPoolSize: 5 }).asPromise();
    assertOwnedDatabase();
    // Exercise the actual owner transaction with explicit snapshot/majority defaults.
    const startSession = connection.startSession.bind(connection);
    jest.spyOn(connection, 'startSession').mockImplementation((options) => startSession({ ...options,
      defaultTransactionOptions: { ...options?.defaultTransactionOptions, readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    }));
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true'; process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = tenantId;
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'false'; process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'false';
    const cameras = connection.model(CameraEntity.name, CameraSchema);
    const agents = connection.model(AgentEntity.name, AgentSchema);
    calibrations = connection.model(CameraCalibrationEntity.name, CameraCalibrationSchema);
    const criteria = connection.model(AiRuleCriteriaEntity.name, AiRuleCriteriaSchema);
    events = connection.model(TopologySyncEventEntity.name, TopologySyncEventSchema);
    counters = connection.model(SyncCounterEntity.name, SyncCounterSchema);
    const geometries = connection.model(DrawingGeometryRevisionEntity.name, DrawingGeometryRevisionSchema);
    const bindings = connection.model(MeasurementBindingRevisionEntity.name, MeasurementBindingRevisionSchema);
    const rules = connection.model(DrawingRuleRevisionEntity.name, DrawingRuleRevisionSchema);
    projections = connection.model(MeasurementConfigProjectionOutboxEntity.name, MeasurementConfigProjectionOutboxSchema);
    models = [cameras, agents, calibrations, criteria, events, counters, geometries, bindings, rules, projections];
    await Promise.all(models.map((model) => model.init()));
    const sites = { assertActive: jest.fn(async (siteId: string, tenant: string) => {
      if (siteId !== 'e3-site' || tenant !== tenantId) throw new Error('E3 fixture site scope mismatch');
    }) };
    const outbox = new TopologySyncOutboxService(events, counters, agents);
    const frames = new CameraCalibrationFramesService({} as never, cameras, sites as never, outbox);
    const criteriaOwner = new AiRuleCriteriaService(criteria, cameras, calibrations, outbox, undefined, sites as never);
    const drawing = new DrawingRevisionsService(geometries, bindings, rules, criteria, projections, cameras, calibrations, counters,
      outbox, { readCapabilities } as never, undefined, sites as never);
    owner = new CameraCalibrationsService(calibrations, cameras, frames, outbox, criteriaOwner, undefined, undefined,
      drawing, undefined, sites as never);
  }, 30_000);

  beforeEach(async () => {
    assertOwnedDatabase();
    await Promise.all(models.map((model) => model.deleteMany({}).exec()));
    readCapabilities.mockReset().mockResolvedValue(capabilities);
    await connection!.model(CameraEntity.name).create({ id: registryId, tenantId, cameraId: 'explicit-camera-ref', agentId: 'e3-agent',
      siteId: 'e3-site', name: 'E3 isolated camera', permitted: true, rtspUrl: 'rtsp://example.invalid/e3', enabledAiRuleIntents: ['queue_zone'] });
    const initial = await owner.saveDraft(tenantId, registryId, { ...payload(false), expectedDraftUpdatedAt: null }, { actorId: 'author' });
    await owner.publishDraft(tenantId, registryId, { actorId: 'author' }, undefined,
      { expectedDraftUpdatedAt: initial.data.audit.updatedAt, publishRequestId: 'approved-queue' });
    const changed = await owner.saveDraft(tenantId, registryId,
      { ...payload(), expectedDraftUpdatedAt: initial.data.audit.updatedAt }, { actorId: 'author' });
    // A retained draft from before this diagnostic owner shipped has no owner error yet.
    await calibrations.updateOne({ tenantId, registryId, status: 'draft' }, { $set: { validationErrors: [] } }, { timestamps: false }).exec();
    reviewed = { expectedDraftUpdatedAt: changed.data.audit.updatedAt, publishRequestId: 'unsupported-edit' };
  }, 30_000);

  afterAll(async () => {
    jest.useRealTimers(); jest.restoreAllMocks();
    for (const [key, value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    if (!connection) return;
    try { assertOwnedDatabase(); await connection.dropDatabase(); } finally { await connection.close(); }
  }, 15_000);

  const readDraft = () => calibrations.findOne({ tenantId, registryId, status: 'draft' }).lean().exec();
  async function publishedCustody() {
    const rows = await Promise.all([
      calibrations.find({ tenantId, status: 'published' }).sort({ calibrationVersion: 1 }).lean().exec(),
      projections.find({ tenantId }).sort({ projectionSeq: 1 }).lean().exec(),
      events.find({ tenantId }).sort({ seq: 1 }).lean().exec(),
      counters.find({}).sort({ _id: 1 }).lean().exec(),
    ]);
    return JSON.stringify(rows);
  }

  function pauseDiagnosticCAS() {
    let entered!: () => void, resume!: () => void, cancelWait!: () => void, armed = true;
    const paused = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('E3 diagnostic CAS was not reached')), 5000);
      cancelWait = () => clearTimeout(timer);
      entered = () => { cancelWait(); resolve(); };
    });
    const resumed = new Promise<void>((resolve) => { resume = resolve; });
    const original = calibrations.updateOne.bind(calibrations);
    let modifiedCount: number | undefined;
    const spy = jest.spyOn(calibrations, 'updateOne').mockImplementation((filter: any = {}, update: any = {}, options: any = {}) => {
      const query = original(filter, update, options);
      if (armed && options?.timestamps === false && update.$set?.validationErrors) {
        armed = false;
        expect(options.session).toBeUndefined();
        const execute = query.exec.bind(query);
        jest.spyOn(query, 'exec').mockImplementation(async () => {
          entered(); await resumed;
          const result = await execute(); modifiedCount = result.modifiedCount; return result;
        });
      }
      return query;
    });
    return { paused, resume, restore: () => { cancelWait(); spy.mockRestore(); }, modified: () => modifiedCount };
  }

  it('reads the exact original camera publication after a later revision and refuses missing or foreign scope', async () => {
    const first = await owner.getHistoricalRevision(tenantId, registryId, 1);
    expect(first.data.published?.calibrationVersion).toBe(1);
    readCapabilities.mockResolvedValue({ ...capabilities, supportedMeasurementKinds: ['queue_depth', 'occupancy'] });
    const second = await owner.publishDraft(tenantId, registryId, { actorId: 'author' }, undefined, reviewed);
    expect(second.data.calibrationVersion).toBe(2);
    expect(second.data.drawingRuleSet).not.toEqual(first.data.published?.drawingRuleSet);
    expect(await owner.getHistoricalRevision(tenantId, registryId, 1)).toEqual(first);
    expect((await owner.getHistoricalRevision(tenantId, registryId, 2)).data.published).toEqual(second.data);
    await expect(owner.getHistoricalRevision(tenantId, registryId, 3)).rejects.toMatchObject({ status: 404 });
    await expect(owner.getHistoricalRevision('other-tenant', registryId, 1)).rejects.toMatchObject({ status: 404 });
    await expect(owner.getHistoricalRevision(tenantId, 'explicit-camera-ref', 1)).rejects.toMatchObject({ status: 404 });
    await expect(owner.getHistoricalRevision(tenantId, registryId, 0)).rejects.toMatchObject({ status: 400 });
    const cameras = connection!.model(CameraEntity.name);
    await cameras.updateOne({ tenantId, id: registryId }, { $set: { siteId: 'moved-site' } });
    // The new site is active, but its current grant cannot authorize the old site's snapshot.
    const assertActive = Reflect.get(owner, 'sites').assertActive as jest.Mock;
    assertActive.mockResolvedValueOnce(undefined);
    await expect(owner.getHistoricalRevision(tenantId, registryId, 1)).rejects.toMatchObject({ status: 503 });
    await cameras.updateOne({ tenantId, id: registryId }, { $set: { siteId: 'e3-site' } });
    const firstRow = await calibrations.findOne({ tenantId, registryId, calibrationVersion: 1 }).lean().exec();
    await calibrations.updateOne({ _id: firstRow!._id }, { $unset: { publicationResult: 1 } }).exec();
    await expect(owner.getHistoricalRevision(tenantId, registryId, 1)).rejects.toMatchObject({ status: 503 });
    await calibrations.updateOne({ _id: firstRow!._id }, { $set: { publicationResult: firstRow!.publicationResult } }).exec();
    const { _id: _originalId, ...duplicate } = firstRow!;
    await calibrations.collection.insertOne({ ...duplicate, id: 'ambiguous-history-row' });
    await expect(owner.getHistoricalRevision(tenantId, registryId, 1)).rejects.toMatchObject({ status: 503 });
  }, 30_000);

  it('persists the rejected diagnostic across a cold read while published revision and both outboxes remain unchanged', async () => {
    const before = await publishedCustody(), draftBefore = await readDraft();
    expect(draftBefore!.validationErrors).toEqual([]);
    await expect(owner.publishDraft(tenantId, registryId, { actorId: 'author' }, undefined, reviewed))
      .rejects.toMatchObject({ response: { reason: 'unsupported_evidence' } });
    const cold = await createConnection(mongoUri, { dbName: databaseName, serverSelectionTimeoutMS: 5000 }).asPromise();
    try {
      if (cold.db?.databaseName !== databaseName) throw new Error('E3 cold-read database ownership mismatch');
      const fresh = cold.model(CameraCalibrationEntity.name, CameraCalibrationSchema);
      const draft = await fresh.findOne({ tenantId, registryId, status: 'draft' }).lean().exec();
      expect(draft!.validationErrors).toEqual([expect.objectContaining({ code: 'drawing_measurement_unsupported', severity: 'error',
        path: ['drawingRuleSet', 'bindings', '1', 'measurementKind'] })]);
      expect(draft!.updatedAt).toEqual(draftBefore!.updatedAt); expect(draft!.updatedBy).toBe('author');
      expect(draft!.drawingRuleSet).toEqual(draftBefore!.drawingRuleSet);
      expect((await fresh.findOne({ tenantId, status: 'published' }).lean().exec())!.calibrationVersion).toBe(1);
    } finally { await cold.close(); }
    expect(await publishedCustody()).toBe(before);
  }, 30_000);

  it.each([null, { ...capabilities, available: false }])('persists unavailable current capability proof without advancing issued configuration', async (current) => {
    const before = await publishedCustody(); readCapabilities.mockResolvedValue(current);
    await expect(owner.publishDraft(tenantId, registryId, {}, undefined, reviewed)).rejects.toMatchObject({ status: 503 });
    expect((await readDraft())!.validationErrors).toEqual([expect.objectContaining({ code: 'drawing_runtime_unavailable', severity: 'error' })]);
    expect(await publishedCustody()).toBe(before);
  }, 30_000);

  it('clears the saved owner error inside the real successful publication transaction and replays its immutable receipt', async () => {
    await expect(owner.publishDraft(tenantId, registryId, {}, undefined, reviewed)).rejects.toMatchObject({ response: { reason: 'unsupported_evidence' } });
    expect((await readDraft())!.validationErrors[0].code).toBe('drawing_measurement_unsupported');
    readCapabilities.mockResolvedValue({ ...capabilities, supportedMeasurementKinds: ['queue_depth', 'occupancy'] });
    const published = await owner.publishDraft(tenantId, registryId, { actorId: 'author' }, undefined, reviewed);
    expect(published.data.calibrationVersion).toBe(2); expect((await readDraft())!.validationErrors).toEqual([]);
    expect((await readDraft())!.updatedAt.toISOString()).toBe(reviewed.expectedDraftUpdatedAt);
    const projection = await projections.findOne({ tenantId, registryId, calibrationVersion: 2 }).lean().exec();
    expect(projection!.projection.bindings.map((binding) => binding.measurementBindingId).sort()).toEqual(['occupancy', 'queue']);
    expect(projection!.projectionSeq).toBeGreaterThan(1); expect(projection!.deliveredAt).toBeUndefined();
    const beforeReplay = await publishedCustody(); readCapabilities.mockClear().mockResolvedValue(null);
    expect(await owner.publishDraft(tenantId, registryId, {}, undefined, reviewed)).toEqual(published);
    expect(readCapabilities).not.toHaveBeenCalled(); expect(await publishedCustody()).toBe(beforeReplay);
    expect((await readDraft())!.validationErrors).toEqual([]);
  }, 30_000);

  it('rejects delayed A diagnostic CAS after successful B commits with the identical draft wall-clock stamp', async () => {
    const held = pauseDiagnosticCAS();
    const rejectedA = owner.publishDraft(tenantId, registryId, {}, undefined, reviewed).catch((error) => error);
    try {
      await held.paused;
      readCapabilities.mockResolvedValue({ ...capabilities, supportedMeasurementKinds: ['queue_depth', 'occupancy'] });
      const b = { ...reviewed, publishRequestId: 'successful-B-same-clock' };
      const published = await owner.publishDraft(tenantId, registryId, { actorId: 'author' }, undefined, b);
      expect(published.data.calibrationVersion).toBe(2);
      const afterB = await readDraft();
      expect(afterB!.updatedAt.toISOString()).toBe(reviewed.expectedDraftUpdatedAt);
      expect(afterB!.lastPublishedRequestId).toBe(b.publishRequestId);
      const custodyAfterB = await publishedCustody(); held.resume();
      expect(await rejectedA).toMatchObject({ response: { reason: 'unsupported_evidence' } });
      expect(held.modified()).toBe(0); expect((await readDraft())!.validationErrors).toEqual([]);
      expect(await publishedCustody()).toBe(custodyAfterB);
    } finally { held.resume(); await rejectedA; held.restore(); }
  }, 30_000);

  it('keeps an actual human save at a colliding clock instant and rejects delayed A diagnostic CAS', async () => {
    const before = await publishedCustody(), held = pauseDiagnosticCAS();
    const rejectedA = owner.publishDraft(tenantId, registryId, {}, undefined, reviewed).catch((error) => error);
    try {
      await held.paused;
      // Fake Date only; Mongo socket/heartbeat/timer APIs continue to use real time.
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
        'setInterval', 'clearInterval', 'hrtime', 'performance', 'queueMicrotask'] });
      jest.setSystemTime(new Date(reviewed.expectedDraftUpdatedAt));
      const edit = payload();
      if (!edit.drawingRuleSet) throw new Error('Fixture requires canonical Drawing bindings');
      edit.drawingRuleSet.bindings[1].enabled = false;
      const saved = await owner.saveDraft(tenantId, registryId,
        { ...edit, expectedDraftUpdatedAt: reviewed.expectedDraftUpdatedAt }, { actorId: 'second-human' });
      jest.useRealTimers();
      expect(Date.parse(saved.data.audit.updatedAt)).toBe(Date.parse(reviewed.expectedDraftUpdatedAt) + 1);
      held.resume(); expect(await rejectedA).toMatchObject({ response: { reason: 'unsupported_evidence' } });
      const draft = await readDraft(); expect(held.modified()).toBe(0);
      expect(draft!.updatedBy).toBe('second-human'); expect(draft!.updatedAt.toISOString()).toBe(saved.data.audit.updatedAt);
      expect(draft!.drawingRuleSet!.bindings[1].enabled).toBe(false);
      expect(draft!.validationErrors).toEqual([expect.objectContaining({ code: 'drawing_measurement_unsupported', severity: 'warning' })]);
      expect(await publishedCustody()).toBe(before);
    } finally { jest.useRealTimers(); held.resume(); await rejectedA; held.restore(); }
  }, 30_000);
});
