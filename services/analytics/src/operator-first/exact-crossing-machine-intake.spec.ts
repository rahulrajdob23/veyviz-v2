import { createHash, randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { ExactCrossingBridgeAdapter, type ExactCrossingAdapterConfig } from './exact-crossing-bridge-adapter';
import { ExactCrossingLedger, EXACT_CROSSING_COLLECTION } from './exact-crossing-ledger';
import { MongoCrossingProgressStore, CROSSING_PROGRESS_COLLECTION, CROSSING_PROGRESS_VERSION } from '../operator-facts/crossing-progress.store';
import { MeasurementConfigProjectionEntity, MeasurementConfigProjectionSchema, MeasurementConfigHandoffReceiptEntity, MeasurementConfigHandoffReceiptSchema, MeasurementWorkFenceSchema } from '../models/measurement-v2.model';
import { MeasurementConfigProjectionService } from '../services/measurement-config-projection.service';
import { projectionFixture } from '../services/__fixtures__/measurement-config.fixture';

const limits = { maxIdentityBytes: 256, maxAssignments: 10, maxRangeMs: 60_000,
  maxPageSize: 10, maxAggregateEvents: 100, queryTimeoutMs: 3000 };
const authority = { tenantId: 'tenant-a', publisherId: 'publisher-a' };
const assignment = { ...authority, publisherGeneration: 'generation-a', sourceStream: 'tenant:tenant-a:publisher:publisher-a:analytics:footfall',
  canonicalCameraId: 'resource-a', itemKey: '0', boundaryId: 'door', allowedContractVersions: [2] };
const config = () => ({ ownerDatabaseName: 'fixture', contractVersion: 2,
  maxItemsPerMessage: 10, limits, assignments: [{ ...assignment }] } as ExactCrossingAdapterConfig);
function projection() {
  const p = projectionFixture(), geometry = p.geometries[0], binding = p.bindings[0];
  return { ...p,
    geometries: [{ ...geometry, geometryId: 'door', geometryType: 'line', points: geometry.points.slice(0, 2) }],
    bindings: [{ ...binding, geometryId: 'door', measurementBindingId: 'door-count',
      measurementKind: 'line_crossing', intent: 'entry_line', currentAnalyticsEnabled: true,
      historyAnalyticsEnabled: true, siteOccupancyContribution: true }],
    rules: [], geometryRevisionIdByMeasurementBindingId: { 'door-count': geometry.geometryRevisionId },
    geometryRevisionIdByRuleId: {},
  };
}
function observation(base = Date.parse('2026-10-02T10:00:00.000Z')) {
  const p = projection(), binding = p.bindings[0];
  return { contractVersion: 'analytics.crossing-observation.v1', sourceEventId: 'event-one',
    registryId: p.registryId, boundaryId: 'door', geometryId: 'door', calibrationVersion: 1, projectionSeq: 1,
    measurementBindingId: binding.measurementBindingId, bindingRevisionId: binding.bindingRevisionId,
    bindingHash: binding.bindingHash, geometryRevisionId: p.geometries[0].geometryRevisionId,
    observedAt: new Date(base + 1000).toISOString(), entryDelta: 3, exitDelta: 1, observationSequence: 1,
    progress: { processedFrom: new Date(base).toISOString(), completeThrough: new Date(base + 2000).toISOString(),
      unknownIntervals: [] as { fromInclusive: string; toExclusive: string }[] } };
}
const stamps = ['publisher_id', assignment.publisherId, 'publisher_generation', assignment.publisherGeneration,
  'source_stream', assignment.sourceStream, 'source_message_id', '1000-1'];
const redisScope = { tenantId: assignment.tenantId, canonicalCameraId: assignment.canonicalCameraId, siteId: 'site-a' };
const footfall = (body: ReturnType<typeof observation>, itemKey = assignment.itemKey) => ({
  line_entrance_id: itemKey, sourceEventId: body.sourceEventId, in: body.entryDelta, out: body.exitDelta,
  observationSequence: body.observationSequence, progress: body.progress, exactObservation: body,
});

function unitSetup() {
  const p = projection();
  const row: any = { _id: 'projection-row', tenantId: 'tenant-a', registryId: 'resource-a',
    calibrationVersion: 1, projectionSeq: 1, projection: p };
  const model = {
    findOne: jest.fn(() => ({ lean: jest.fn(() => ({ exec: async () => row })) })),
    updateOne: jest.fn(async () => ({ matchedCount: 1 })),
  };
  const ledger = { acceptBatch: jest.fn(async (_rows, commit: (session: any) => Promise<void>) => commit({ marker: 'session' })) };
  const progress = {
    validate: (event: any, input: any) => MongoCrossingProgressStore.prototype.validate.call({ limits } as never, event, input),
    acceptedReplay: jest.fn(async () => false),
    accept: jest.fn(async () => {}),
  };
  const cfg = config();
  const adapter = Reflect.construct(ExactCrossingBridgeAdapter, [ledger, cfg, progress,
    { models: { [MeasurementConfigProjectionEntity.name]: model } }]) as ExactCrossingBridgeAdapter;
  return { adapter, cfg, model, row, ledger, progress };
}

describe('authenticated machine crossing intake', () => {
  it('derives source generation, fences the issued line, commits progress and then acknowledges', async () => {
    const s = unitSetup(), body = observation();
    const receipt = await s.adapter.acceptMachineObservation(authority, body);
    expect(receipt).toEqual({ contractVersion: 'analytics.crossing-observation.receipt.v1', status: 'accepted',
      sourceEventId: body.sourceEventId, registryId: body.registryId, boundaryId: body.boundaryId,
      observationSequence: 1, observedAt: body.observedAt, completeThrough: body.progress.completeThrough });
    expect(s.ledger.acceptBatch).toHaveBeenCalledWith([expect.objectContaining({
      access: expect.objectContaining({ activeProducerGeneration: 'generation-a', publisherId: 'publisher-a' }),
      event: expect.objectContaining({ producerGeneration: 'generation-a', entryDelta: 3, exitDelta: 1 }),
    })], expect.any(Function));
    expect(s.model.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', registryId: 'resource-a' }, null,
      { session: { marker: 'session' }, maxTimeMS: 3000 });
    expect(s.model.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', projectionSeq: 1 }),
      { $inc: { executionFence: 1 } }, { session: { marker: 'session' }, maxTimeMS: 3000 });
    expect(s.progress.accept).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ observationSequence: 1 }), { marker: 'session' }, 'site-a');
    expect(s.model.updateOne.mock.invocationCallOrder[0]).toBeLessThan(s.progress.accept.mock.invocationCallOrder[0]);
  });

  it.each(['tenant', 'publisher', 'camera', 'boundary', 'ambiguous'])('rejects an unassigned %s before ledger writes', async kind => {
    const s = unitSetup(), body = observation(), actor = { ...authority };
    if (kind === 'tenant') actor.tenantId = 'other';
    if (kind === 'publisher') actor.publisherId = 'other';
    if (kind === 'camera') body.registryId = 'other';
    if (kind === 'boundary') body.boundaryId = 'other';
    if (kind === 'ambiguous') s.cfg.assignments.push({ ...s.cfg.assignments[0] });
    await expect(s.adapter.acceptMachineObservation(actor, body)).rejects.toMatchObject({ code: 'unresolved_scope' });
    expect(s.ledger.acceptBatch).not.toHaveBeenCalled();
  });

  it.each(['tenantId', 'publisherId', 'publisherGeneration', 'sourceStream', 'source_message_id'])('rejects body-forged %s authority', async key => {
    const s = unitSetup();
    await expect(s.adapter.acceptMachineObservation(authority, { ...observation(), [key]: 'forged' }))
      .rejects.toMatchObject({ code: 'invalid_item' });
    expect(s.ledger.acceptBatch).not.toHaveBeenCalled();
  });

  it.each(['projectionSeq', 'calibrationVersion', 'bindingRevisionId', 'bindingHash', 'geometryRevisionId',
    'disabled', 'hidden', 'withdrawn', 'polygon', 'foreign-owner', 'fence-lost'])('rejects stale/inapplicable configuration (%s) before progress acceptance', async kind => {
    const s = unitSetup(), body = observation();
    if (kind === 'projectionSeq') body.projectionSeq = 2;
    if (kind === 'calibrationVersion') body.calibrationVersion = 2;
    if (kind === 'bindingRevisionId') body.bindingRevisionId = 'other';
    if (kind === 'bindingHash') body.bindingHash = `sha256:${'b'.repeat(64)}`;
    if (kind === 'geometryRevisionId') body.geometryRevisionId = 'other';
    if (kind === 'disabled') s.row.projection.bindings[0].enabled = false;
    if (kind === 'hidden') s.row.projection.bindings[0].currentAnalyticsEnabled = false;
    if (kind === 'withdrawn') { s.row.projection.bindings = []; s.row.projection.geometries = []; s.row.projection.geometryRevisionIdByMeasurementBindingId = {}; }
    if (kind === 'polygon') { s.row.projection.geometries[0].geometryType = 'polygon'; s.row.projection.geometries[0].points.push({ x: 1, y: 1 }); }
    if (kind === 'foreign-owner') s.row.projection.bindings[0].siteId = 'foreign';
    if (kind === 'fence-lost') s.model.updateOne.mockResolvedValue({ matchedCount: 0 });
    await expect(s.adapter.acceptMachineObservation(authority, body)).rejects.toMatchObject({
      code: ['polygon', 'foreign-owner'].includes(kind) ? 'configuration_invalid' : 'configuration_stale',
    });
    expect(s.progress.accept).not.toHaveBeenCalled();
  });

  it.each(['model', 'row', 'inactive row'])('refuses unavailable configuration %s rather than accepting an unfenced event', async kind => {
    const s = unitSetup();
    if (kind === 'model') Reflect.set(s.adapter, 'connection', { models: {} });
    else if (kind === 'row') s.model.findOne.mockReturnValueOnce({ lean: jest.fn(() => ({ exec: async () => null })) });
    else s.row.activeAvailable = false;
    await expect(s.adapter.acceptMachineObservation(authority, observation()))
      .rejects.toMatchObject({ code: 'configuration_unavailable' });
    expect(s.progress.accept).not.toHaveBeenCalled();
  });

  it.each(['negative', 'overflow', 'future', 'sequence', 'gap', 'too-many-gaps'])('rejects unsafe input (%s)', async kind => {
    const s = unitSetup(), body = observation();
    if (kind === 'negative') body.entryDelta = -1;
    if (kind === 'overflow') body.exitDelta = Number.MAX_SAFE_INTEGER + 1;
    if (kind === 'future') { body.observedAt = new Date(Date.now() + 121_000).toISOString(); body.progress.completeThrough = new Date(Date.now() + 122_000).toISOString(); }
    if (kind === 'sequence') body.observationSequence = 0;
    if (kind === 'gap') body.progress.unknownIntervals = [{ fromInclusive: body.progress.completeThrough, toExclusive: body.observedAt }];
    if (kind === 'too-many-gaps') body.progress.unknownIntervals = Array.from({ length: 11 }, () => ({ fromInclusive: body.progress.processedFrom, toExclusive: body.observedAt }));
    await expect(s.adapter.acceptMachineObservation(authority, body)).rejects.toMatchObject({ code: 'invalid_item' });
    expect(s.ledger.acceptBatch).not.toHaveBeenCalled();
  });

  it('refuses mismatched or mixed Redis issued observations before attempting a batch write', async () => {
    const s = unitSetup(), body = observation(), item = footfall(body), timestamp = Date.parse(body.observedAt);
    s.cfg.assignments.push({ ...assignment, itemKey: '1', boundaryId: 'other-door' });
    const mixed = { line_entrance_id: '1', sourceEventId: 'legacy-event', in: 1, out: 0,
      observationSequence: 1, progress: body.progress };
    for (const items of [[item, mixed], [{ ...item, in: item.in + 1 }], [{ ...item, sourceEventId: 'different' }],
      [{ ...item, observationSequence: 2 }], [{ ...item, progress: { ...item.progress, completeThrough: body.observedAt } }]]) {
      await expect(s.adapter.acceptFootfallItems(stamps, redisScope, items, timestamp)).rejects.toMatchObject({ code: 'invalid_item' });
    }
    await expect(s.adapter.acceptFootfallItems(stamps, redisScope, [item], timestamp + 1)).rejects.toMatchObject({ code: 'invalid_item' });
    await expect(s.adapter.acceptFootfallItems(stamps, redisScope, [footfall({ ...body, registryId: 'foreign-camera' })], timestamp))
      .rejects.toMatchObject({ code: 'unresolved_scope' });
    await expect(s.adapter.acceptFootfallItems(stamps, redisScope, [footfall({ ...body, boundaryId: 'foreign-door' })], timestamp))
      .rejects.toMatchObject({ code: 'unresolved_scope' });
    await expect(s.adapter.acceptFootfallItems(stamps, redisScope, [{ ...item, line_entrance_id: 'unknown' }], timestamp))
      .rejects.toMatchObject({ code: 'unresolved_scope' });
    for (const name of ['publisher_id', 'publisher_generation', 'source_stream']) {
      const forged = [...stamps]; forged[forged.indexOf(name) + 1] = 'foreign';
      await expect(s.adapter.acceptFootfallItems(forged, redisScope, [item], timestamp)).rejects.toMatchObject({ code: 'unresolved_scope' });
    }
    s.cfg.contractVersion = 1;
    await expect(s.adapter.acceptFootfallItems(stamps, redisScope, [item], timestamp)).rejects.toMatchObject({ code: 'invalid_item' });
    expect(s.ledger.acceptBatch).not.toHaveBeenCalled();
  });

  it('requires the issued body only for a configured Redis assignment', async () => {
    const s = unitSetup(), body = observation();
    const { exactObservation: _issued, ...untagged } = footfall(body);
    const accept = (item: unknown) => s.adapter.acceptFootfallItems(stamps, redisScope, [item], Date.parse(body.observedAt));
    await accept(untagged);
    expect(s.progress.accept).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      { observationSequence: 1, progress: body.progress }, { marker: 'session' }, redisScope.siteId);
    s.ledger.acceptBatch.mockClear();
    s.cfg.assignments[0].requireIssuedConfiguration = true;
    await expect(accept({ ...untagged, requireIssuedConfiguration: false })).rejects.toMatchObject({ code: 'invalid_item' });
    expect(s.ledger.acceptBatch).not.toHaveBeenCalled();
    await accept(footfall(body));
    expect(s.ledger.acceptBatch).toHaveBeenCalledTimes(1);
  });

  it('refuses new Redis progress when Topology scope and the fenced projection disagree on site', async () => {
    const s = unitSetup(), body = observation();
    await expect(s.adapter.acceptFootfallItems(stamps, { ...redisScope, siteId: 'foreign-site' },
      [footfall(body)], Date.parse(body.observedAt))).rejects.toMatchObject({ code: 'unresolved_scope' });
    expect(s.progress.accept).not.toHaveBeenCalled();
  });
});

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('REAL Mongo machine crossing intake and publication fence', () => {
  const databaseName = `operator_first_machine_${randomUUID().replace(/-/g, '')}`;
  let connection: Connection, ledger: ExactCrossingLedger, progress: MongoCrossingProgressStore;
  let owner: MeasurementConfigProjectionService, adapter: ExactCrossingBridgeAdapter, base: number;
  beforeAll(async () => {
    const target = new URL(uri!);
    if (target.protocol !== 'mongodb:' || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Machine intake tests require the Cloud-owned loopback Mongo fixture');
    connection = await createConnection(uri!, { dbName: databaseName, serverSelectionTimeoutMS: 3000 }).asPromise();
    const model = connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name, MeasurementConfigProjectionSchema);
    await connection.model('MeasurementWorkFence', MeasurementWorkFenceSchema).createIndexes();
    connection.model(MeasurementConfigHandoffReceiptEntity.name, MeasurementConfigHandoffReceiptSchema);
    owner = new MeasurementConfigProjectionService(model); await owner.onModuleInit();
    ledger = ExactCrossingLedger.fromConnection(connection, databaseName, limits); await ledger.ensureQueryIndex();
    await connection.db!.createCollection(CROSSING_PROGRESS_COLLECTION);
    progress = MongoCrossingProgressStore.fromConnection(connection, databaseName, ledger, limits);
    adapter = Reflect.construct(ExactCrossingBridgeAdapter, [ledger, { ...config(), ownerDatabaseName: databaseName }, progress, connection]);
  }, 15000);
  beforeEach(async () => {
    await connection.db!.collection(EXACT_CROSSING_COLLECTION).deleteMany({});
    await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).deleteMany({});
    for (const m of Object.values(connection.models)) await m.deleteMany({}); base = Date.now() - 10_000;
    await owner.project('tenant-a', projection(), [assignment.boundaryId]);
  });
  afterAll(async () => {
    if (!connection) return;
    try {
      if (connection.db?.databaseName === databaseName && /^operator_first_machine_[a-f0-9]{32}$/.test(databaseName))
        await connection.dropDatabase();
    } finally { await connection.close(); }
  });

  it('commits one immutable event and progress together; exact replay stays accepted and conflict changes neither', async () => {
    const body = observation(base);
    const first = await adapter.acceptMachineObservation(authority, body);
    expect(await adapter.acceptMachineObservation(authority, body)).toEqual(first);
    await expect(adapter.acceptMachineObservation(authority, { ...body, entryDelta: 4 }))
      .rejects.toMatchObject({ code: 'content_conflict' });
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(1);
    expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({ format: CROSSING_PROGRESS_VERSION })).toBe(1);
    const saved = await connection.db!.collection(EXACT_CROSSING_COLLECTION).findOne({});
    expect(typeof saved!.entryDelta === 'number' ? saved!.entryDelta : saved!.entryDelta.toNumber()).toBe(3);
    const configRow = await connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    expect(configRow!.executionFence).toBe(1);
    const savedProgress = await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).findOne({ format: CROSSING_PROGRESS_VERSION });
    expect(savedProgress!.issuedConfiguration).toMatchObject({ projectionSeq: 1, calibrationVersion: 1,
      measurementBindingId: body.measurementBindingId, bindingRevisionId: body.bindingRevisionId, bindingHash: body.bindingHash });
    expect(await progress.read({ tenantId: authority.tenantId, publisherId: authority.publisherId,
      activeProducerGeneration: assignment.publisherGeneration, cameraId: body.registryId, boundaryId: body.boundaryId,
      allowedContractVersions: [2] }, { fromInclusive: body.progress.processedFrom, toExclusive: body.progress.completeThrough }, 'site-a'))
      .toMatchObject({ observationSequence: 1 });
    const recorded = await progress.forRead().recorded({ tenantId: authority.tenantId, publisherId: authority.publisherId,
      activeProducerGeneration: assignment.publisherGeneration, cameraId: body.registryId, boundaryId: body.boundaryId,
      allowedContractVersions: [2] }, { fromInclusive: body.progress.processedFrom, toExclusive: body.progress.completeThrough }, 'site-a');
    expect(recorded).toMatchObject({ complete: true, observationSequence: 1,
      records: [{ observedAt: body.observedAt, entryDelta: 3, exitDelta: 1 }] });
    await owner.project('tenant-a', { ...projection(), projectionSeq: 2 });
    await expect(adapter.acceptMachineObservation(authority, { ...body, projectionSeq: 2 }))
      .rejects.toMatchObject({ code: 'content_conflict' });
    expect((await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).findOne({ format: CROSSING_PROGRESS_VERSION }))!.issuedConfiguration.projectionSeq).toBe(1);
  });

  it('records a directional zero heartbeat without inventing a crossing or allowing a conflicting replacement', async () => {
    const body = { ...observation(base), entryDelta: 0, exitDelta: 0 };
    await adapter.acceptMachineObservation(authority, body);
    await adapter.acceptMachineObservation(authority, body);
    await expect(adapter.acceptMachineObservation(authority, { ...body, exitDelta: 1 })).rejects.toThrow();
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(0);
    expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({ format: CROSSING_PROGRESS_VERSION })).toBe(1);
  });

  it.each(['redis', 'https'])('commits one crossing across both transports when %s arrives first', async first => {
    const body = observation(base);
    const redis = () => adapter.acceptFootfallItems(stamps, redisScope, [footfall(body)], Date.parse(body.observedAt));
    const https = () => adapter.acceptMachineObservation(authority, body);
    await (first === 'redis' ? redis() : https());
    await owner.project('tenant-a', { ...projection(), projectionSeq: 2 });
    const model = connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name);
    const before = await model.findOne({ tenantId: authority.tenantId }).lean();
    await (first === 'redis' ? https() : redis());
    const staleNew = { ...body, sourceEventId: 'stale-next', observationSequence: 2 };
    await expect(adapter.acceptFootfallItems(stamps, redisScope, [footfall(staleNew)], Date.parse(staleNew.observedAt)))
      .rejects.toMatchObject({ code: 'configuration_stale' });
    const conflict = { ...body, entryDelta: body.entryDelta + 1 };
    await expect(adapter.acceptFootfallItems(stamps, redisScope, [footfall(conflict)], Date.parse(conflict.observedAt)))
      .rejects.toMatchObject({ code: 'content_conflict' });
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(1);
    const rows = await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).find({ format: CROSSING_PROGRESS_VERSION }).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sourceEventId: body.sourceEventId, observationSequence: body.observationSequence,
      issuedConfiguration: { projectionSeq: body.projectionSeq, bindingRevisionId: body.bindingRevisionId, geometryRevisionId: body.geometryRevisionId } });
    expect((await model.findOne({ tenantId: authority.tenantId }).lean())!.executionFence).toBe(before!.executionFence);
  });

  it('rolls back a whole issued Redis batch when its second configuration fence fails', async () => {
    const body = observation(base);
    const other = { ...body, sourceEventId: 'other-event', boundaryId: 'other-door', geometryId: 'other-door' };
    const scopedConfig = config();
    scopedConfig.assignments.push({ ...assignment, itemKey: '1', boundaryId: 'other-door' });
    const scopedAdapter = Reflect.construct(ExactCrossingBridgeAdapter, [ledger, scopedConfig, progress, connection]) as ExactCrossingBridgeAdapter;
    await expect(scopedAdapter.acceptFootfallItems(stamps, redisScope, [footfall(body), footfall(other, '1')], Date.parse(body.observedAt)))
      .rejects.toMatchObject({ code: 'configuration_stale' });
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(0);
    expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({})).toBe(0);
    const model = connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name);
    expect((await model.findOne({ tenantId: authority.tenantId }).lean())!.executionFence).toBe(0);
  });

  it('refuses malformed stored issued provenance even if its content digest was recomputed', async () => {
    const body = observation(base); await adapter.acceptMachineObservation(authority, body);
    const collection = connection.db!.collection(CROSSING_PROGRESS_COLLECTION);
    const row = (await collection.findOne({ format: CROSSING_PROGRESS_VERSION }))!;
    row.issuedConfiguration.calibrationVersion = 0;
    const { _id, digest: _digest, acceptedAt: _acceptedAt, ...content } = row;
    const digest = createHash('sha256').update(JSON.stringify(content)).digest('hex');
    await collection.updateOne({ _id }, { $set: { issuedConfiguration: row.issuedConfiguration, digest } });
    expect(await progress.read({ tenantId: authority.tenantId, publisherId: authority.publisherId,
      activeProducerGeneration: assignment.publisherGeneration, cameraId: body.registryId, boundaryId: body.boundaryId,
      allowedContractVersions: [2] }, { fromInclusive: body.progress.processedFrom, toExclusive: body.progress.completeThrough }, 'site-a'))
      .toBeNull();
    expect(await progress.forRead().recorded({ tenantId: authority.tenantId, publisherId: authority.publisherId,
      activeProducerGeneration: assignment.publisherGeneration, cameraId: body.registryId, boundaryId: body.boundaryId,
      allowedContractVersions: [2] }, { fromInclusive: body.progress.processedFrom, toExclusive: body.progress.completeThrough }, 'site-a'))
      .toBeNull();
    await expect(adapter.acceptMachineObservation(authority, body))
      .rejects.toMatchObject({ code: 'persistence_unavailable', retryable: true });
  });

  it('aborts preceding crossing and fence writes when progress persistence fails', async () => {
    const failing = { validate: progress.validate.bind(progress), acceptedReplay: progress.acceptedReplay.bind(progress),
      accept: async () => { throw new Error('private injected persistence failure'); } };
    const faulted = Reflect.construct(ExactCrossingBridgeAdapter, [ledger, config(), failing, connection]) as ExactCrossingBridgeAdapter;
    await expect(faulted.acceptMachineObservation(authority, observation(base))).rejects.toMatchObject({ code: 'persistence_unavailable' });
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(0);
    expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({})).toBe(0);
    const row = await connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    expect(row!.executionFence).toBe(0);
  });

  it('refuses a published withdrawal before either durable count or progress commits', async () => {
    const p = projection();
    await owner.project('tenant-a', { ...p, projectionSeq: 2, bindings: [], geometries: [], geometryRevisionIdByMeasurementBindingId: {} });
    await expect(adapter.acceptMachineObservation(authority, observation(base))).rejects.toMatchObject({ code: 'configuration_stale' });
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(0);
    expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({})).toBe(0);
  });

  it('acknowledges an exact committed retry after withdrawal without another fence or count write', async () => {
    const body = observation(base), receipt = await adapter.acceptMachineObservation(authority, body);
    const p = projection();
    await owner.project('tenant-a', { ...p, projectionSeq: 2, bindings: [], geometries: [], geometryRevisionIdByMeasurementBindingId: {} });
    const before = await connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    const restarted = Reflect.construct(ExactCrossingBridgeAdapter,
      [ledger, { ...config(), ownerDatabaseName: databaseName }, progress, connection]) as ExactCrossingBridgeAdapter;
    expect(await restarted.acceptMachineObservation(authority, body)).toEqual(receipt);
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(1);
    expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({ format: CROSSING_PROGRESS_VERSION })).toBe(1);
    const after = await connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    expect(after!.executionFence).toBe(before!.executionFence);
    await expect(restarted.acceptMachineObservation(authority, { ...body, sourceEventId: 'new-old-config', observationSequence: 2 }))
      .rejects.toMatchObject({ code: 'configuration_stale' });
  });

  it('refuses an orphaned progress replay instead of rebuilding a missing committed ledger receipt', async () => {
    const body = observation(base); await adapter.acceptMachineObservation(authority, body);
    await connection.db!.collection(EXACT_CROSSING_COLLECTION).deleteMany({});
    await expect(adapter.acceptMachineObservation(authority, body))
      .rejects.toMatchObject({ code: 'persistence_unavailable', retryable: true });
    expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(0);
    expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({ format: CROSSING_PROGRESS_VERSION })).toBe(1);
  });

  it('a concurrent publication wins after the snapshot read and aborts the stale crossing transaction', async () => {
    const model = connection.model<MeasurementConfigProjectionEntity>(MeasurementConfigProjectionEntity.name);
    const originalUpdate = model.updateOne.bind(model);
    let reached!: () => void, release!: () => void;
    const atFence = new Promise<void>(resolve => { reached = resolve; });
    const continueFence = new Promise<void>(resolve => { release = resolve; });
    const spy = jest.spyOn(model, 'updateOne').mockImplementationOnce(((...args: any[]) => {
      reached();
      return continueFence.then(() => originalUpdate(args[0], args[1], args[2]));
    }) as never);
    const intake = adapter.acceptMachineObservation(authority, observation(base))
      .then(value => ({ value, error: null }), error => ({ value: null, error }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([atFence, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Machine intake did not reach its publication fence')), 5000);
      })]);
      await owner.project('tenant-a', { ...projection(), projectionSeq: 2 });
      release();
      const result = await intake;
      expect(result.value).toBeNull();
      expect(result.error).toMatchObject({ code: 'persistence_unavailable', retryable: true });
      expect(await connection.db!.collection(EXACT_CROSSING_COLLECTION).countDocuments({})).toBe(0);
      expect(await connection.db!.collection(CROSSING_PROGRESS_COLLECTION).countDocuments({})).toBe(0);
      await expect(adapter.acceptMachineObservation(authority, observation(base)))
        .rejects.toMatchObject({ code: 'configuration_stale' });
    } finally { if (timer) clearTimeout(timer); release(); await intake; spy.mockRestore(); }
  });
});
