import type { MeasurementWorkReadinessAuthority } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { DerivedMeasurementConfigurationService, deriveMeasurementSources } from './derived-measurement-configuration.service';
import type { CameraEntity } from '../models/camera.model';
import type { CameraCalibrationEntity } from '../models/camera-calibration.model';
import type { CameraCalibrationReadinessEntity } from '../models/camera-calibration-readiness.model';
import { MeasurementConfigProjectionV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {CameraCalibrationReadinessSchema} from '../models/camera-calibration-readiness.model';

function fixture(count: number) {
  const cameras = Array.from({ length: count }, (_, index) => ({ id: `camera-${index}`, cameraId: `source-${index}`, agentId: 'floor', siteId: 'site', tenantId: 'tenant' } as CameraEntity));
  const records = cameras.map(camera => ({ ...camera, id: `${camera.id}:v3`, registryId: camera.id, status: 'published', calibrationVersion: 3, frame: { streamVariant: 'hd_ai' },
    entranceLines: [{ id: 'door', enabled: true, isMallEntry: true, enterFrom: 'left', measurementTarget: { floorId: 'floor' }, rule: { ruleId: 'crossing', intent: 'entry_line', objectClass: 'person' } }],
    perimeterPolygons: Array.from({ length: 3 }, (_, i) => ({ id: `area-${i}`, name: `Area ${i}`, enabled: true, rule: { ruleId: `rule-${i}`, intent: 'count_zone', objectClass: 'person' } })),
  } as unknown as CameraCalibrationEntity));
  const receipts = records.map(record => ({ ...record, topologyCursor: '3', status: 'ready', ruleReadiness: [
    ...record.perimeterPolygons.map(polygon => ({ geometryId: polygon.id, ruleId: polygon.rule!.ruleId, status: 'ready', supportedMetricKinds: ['count'] })),
    { geometryId: 'door', ruleId: 'crossing', status: 'ready', supportedMetricKinds: ['line_crossing'] },
  ] } as unknown as CameraCalibrationReadinessEntity));
  receipts.forEach(receipt => { receipt.streamVariant = 'hd_ai'; receipt.appliedAt = new Date('2026-01-01T00:00:00Z'); receipt.processorGeneration = 'generation-1'; });
  return { cameras, records, receipts };
}

describe('applied measurement source projection', () => {
  it.each([1, 2, 7])('derives %i cameras and multiple drawings without manual site records', count => {
    const f = fixture(count);
    const result = deriveMeasurementSources(f.cameras, f.records, f.receipts);
    expect(result.areas).toHaveLength(count * 3);
    expect(result.areas[0]).toEqual({ cameraId: 'camera-0', areaId: 'area-0', label: 'Area 0', calibrationVersion: 3, calibrationId: 'area-0', objectClass: 'person', effectiveFrom: '2026-01-01T00:00:00.000Z' });
    expect(result.boundarySets[0].assignments).toHaveLength(count);
  });
  it('does not infer readiness from publication or accept wrong version, tenant or camera assignment', () => {
    for (const patch of [{ status: 'blocked' }, { calibrationVersion: 2 }, { tenantId: 'other' }, { siteId: 'other' }, { streamVariant: 'sd' }]) {
      const f = fixture(1);
      Object.assign(f.receipts[0], patch);
      expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
    }
    const f = fixture(1);
    f.cameras[0].siteId = 'new-site';
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
    f.records[0].status = 'draft';
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
  });
  it('does not use an old camera-wide receipt when the complete managed assignment set has no ready worker',()=>{
    const f=canonicalFixture();
    const result=deriveMeasurementSources(f.cameras,f.records,f.receipts,undefined,[f.issued],[],[{registryId:'camera-0',measurementBindingId:'binding-7'}]);
    expect(result.areas).toEqual([]);expect(result.boundarySets[0].assignments).toEqual([{cameraId:'camera-0',boundaryId:'door'}]);
    Object.assign(f.receipts[0],{assignmentId:'unresolved-worker',workGeneration:1});
    expect(deriveMeasurementSources(f.cameras,f.records,f.receipts)).toEqual({areas:[],boundarySets:[]});
  });
  it('keeps direct counts independent of exterior boundaries and excludes queue/disabled/unsupported geometries', () => {
    const f = fixture(1);
    f.records[0].entranceLines = [];
    f.records[0].perimeterPolygons[0].enabled = false;
    f.records[0].perimeterPolygons[1].rule!.intent = 'queue_zone';
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts)).toMatchObject({ areas: [{ areaId: 'area-2' }], boundarySets: [] });
    f.receipts[0].ruleReadiness = [];
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
  });
  it('requires review of ambiguous legacy site flags and never uses doorway names to classify people', () => {
    const f = fixture(1);
    f.records[0].entranceLines[0].name = 'Staff entrance';
    delete f.records[0].entranceLines[0].measurementTarget;
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).boundarySets).toEqual([]);
    f.records[0].entranceLines[0].measurementTarget = { floorId: 'floor' };
    f.records[0].entranceLines[0].isMallEntry = false;
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).boundarySets).toEqual([]);
  });
});

function canonicalFixture() {
  const f = fixture(1), record = f.records[0];
  const points = [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.1 }, { x: 0.8, y: 0.8 }];
  record.perimeterPolygons[0].points = points;
  const scope = { tenantId: 'tenant', siteId: 'site', registryId: 'camera-0', cameraId: 'source-0', calibrationVersion: 3 };
  const audit = { createdBy: 'admin', createdAt: '2026-01-01T00:00:00.000Z' };
  const projection = MeasurementConfigProjectionV2Schema.parse({ ...scope, projectionSeq: 7, projectedAt: audit.createdAt,
    geometries: [{ ...scope, ...audit, geometryId: 'area-0', geometryRevisionId: 'geometry-7', geometryHash: `sha256:${'a'.repeat(64)}`, geometryType: 'polygon', points }],
    bindings: [{ ...scope, ...audit, updatedBy: 'admin', updatedAt: audit.createdAt, geometryId: 'area-0', measurementBindingId: 'binding-7', bindingRevisionId: 'revision-7', bindingHash: `sha256:${'b'.repeat(64)}`, measurementKind: 'occupancy', intent: 'count_zone', objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true, historyAnalyticsEnabled: true, siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true }],
    rules: [], geometryRevisionIdByMeasurementBindingId: { 'binding-7': 'geometry-7' }, geometryRevisionIdByRuleId: {},
  });
  const issued = { ...scope, projectionSeq: projection.projectionSeq, projection };
  const read = () => deriveMeasurementSources(f.cameras, f.records, f.receipts, undefined, [issued]);
  return { ...f, projection, issued, read };
}

describe('canonical count source projection', () => {
  it('reads one latest issued projection per applied calibration through its own bounded tenant-scoped owner query', async () => {
    const f = canonicalFixture();
    const query = (value: unknown) => ({ limit: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), option: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(value) });
    const cameras = { find: jest.fn(() => query(f.cameras)) }, records = { find: jest.fn(() => query(f.records)) }, receipts = { aggregate: jest.fn((_pipeline: unknown[]) => query(f.receipts.map(row => ({row})))) };
    const locations = { find: jest.fn(() => query([])) }, aggregate = query([{ row: f.issued }]);
    const projections = { aggregate: jest.fn((_pipeline: unknown[]) => aggregate) };
    const service = new DerivedMeasurementConfigurationService(cameras as never, records as never, receipts as never, locations as never, locations as never, projections as never);
    const result = await service.read('tenant', 'site');
    expect(result.areas[0].measurementV2?.projectionSeq).toBe(7);
    expect(projections.aggregate).toHaveBeenCalledTimes(1);
    expect(projections.aggregate.mock.calls[0][0]).toEqual([
      { $match: { tenantId: 'tenant', registryId: { $in: ['camera-0'] }, $or: [{ registryId: 'camera-0', calibrationVersion: 3 }] } },
      { $sort: { registryId: 1, calibrationVersion: 1, projectionSeq: -1 } },
      { $group: { _id: { registryId: '$registryId', calibrationVersion: '$calibrationVersion' }, row: { $first: '$$ROOT' } } },
      { $limit: 4097 },
    ]);
    expect(aggregate.option).toHaveBeenCalledWith({ maxTimeMS: 2000 });
    const receiptPipeline = receipts.aggregate.mock.calls[0][0] as any[];
    expect(receiptPipeline.findIndex(stage => stage.$group)).toBeLessThan(receiptPipeline.findIndex(stage => stage.$limit));
    expect(receiptPipeline[0]).toEqual({ $match: { tenantId: 'tenant', siteId: 'site', registryId: { $in: ['camera-0'] } } });
  });

  it('matches the current owner assignment before reducing historic managed receipts',async()=>{
    const f=canonicalFixture(),query=(value:unknown)=>({limit:jest.fn().mockReturnThis(),lean:jest.fn().mockReturnThis(),option:jest.fn().mockReturnThis(),exec:jest.fn().mockResolvedValue(value)});
    const legacy={aggregate:jest.fn(()=>query([]))},managed={aggregate:jest.fn((_pipeline:unknown[])=>query([]))};
    const service=new DerivedMeasurementConfigurationService({find:()=>query(f.cameras)} as never,{} as never,legacy as never,{} as never,{} as never,{} as never,undefined,managed as never);
    const authority:MeasurementWorkReadinessAuthority={fence:{tenantId:'tenant',registryId:'camera-0',assignmentId:'queue',measurementBindingIds:['binding-7'],publisherId:'worker',installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',expiresAt:new Date(Date.now()+60000).toISOString(),workGeneration:9,state:'active'},authorityEventId:'ack',projectionSeq:7,calibrationVersion:3,streamVariant:'hd_ai'};
    expect((await service.read('tenant','site',[authority],[{registryId:'camera-0',measurementBindingId:'binding-7'}])).areas).toEqual([]);
    expect(legacy.aggregate).not.toHaveBeenCalled();
    const pipeline=managed.aggregate.mock.calls[0][0] as any[];
    expect(pipeline[0].$match.$or).toEqual([{registryId:'camera-0',assignmentId:'queue',workGeneration:9,streamVariant:'hd_ai',calibrationVersion:3}]);
    expect(pipeline.findIndex(stage=>stage.$group)).toBeLessThan(pipeline.findIndex(stage=>stage.$limit));
  });

  it('selects exact issued V2 occupancy identity while preserving independent legacy crossings', () => {
    const f = canonicalFixture(), result = f.read();
    expect(result.areas).toHaveLength(1);
    expect(result.areas[0]).toMatchObject({ cameraId: 'camera-0', areaId: 'area-0', calibrationVersion: 3,
      effectiveFrom: '2026-01-01T00:00:00.000Z', measurementV2: { measurementBindingId: 'binding-7', bindingRevisionId: 'revision-7', bindingHash: `sha256:${'b'.repeat(64)}`, projectionSeq: 7 } });
    expect(result.boundarySets[0].assignments).toEqual([{ cameraId: 'camera-0', boundaryId: 'door' }]);
  });

  it.each(['tenant', 'site', 'camera', 'revision', 'geometry', 'disabled', 'withdrawn', 'ambiguous', 'sequence'])('never revives legacy area values when canonical %s is invalid', field => {
    const f = canonicalFixture();
    if (field === 'tenant') f.projection.tenantId = 'other';
    if (field === 'site') f.projection.siteId = 'other';
    if (field === 'camera') f.projection.cameraId = 'other';
    if (field === 'revision') f.projection.geometryRevisionIdByMeasurementBindingId['binding-7'] = 'unknown';
    if (field === 'geometry') f.projection.geometries[0].points[0].x = 0.2;
    if (field === 'disabled') f.projection.bindings[0].enabled = false;
    if (field === 'withdrawn') f.projection.bindings = [];
    if (field === 'ambiguous') f.projection.bindings.push({ ...f.projection.bindings[0], measurementBindingId: 'second' });
    if (field === 'sequence') f.issued.projectionSeq = 8;
    expect(f.read().areas).toEqual([]);
  });

  it('requires an applied matching calibration and rejects duplicate issued authorities', () => {
    const f = canonicalFixture();
    f.receipts[0].appliedAt = undefined;
    expect(f.read().areas).toEqual([]);
    f.receipts[0].appliedAt = new Date('2026-01-01T00:00:00Z');
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts, undefined, [f.issued, f.issued]).areas).toEqual([]);
  });
});

const mongoUri=process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(mongoUri?describe:describe.skip)('REAL Mongo receipt reduction before source limits',()=>{
  let connection:Connection;
  afterAll(async()=>{await connection?.close();});
  it('keeps the latest receipt for a quiet sibling after more than 4096 historical receipts',async()=>{
    connection=await createConnection(mongoUri!,{dbName:`d1_readiness_${randomUUID().replaceAll('-','')}`}).asPromise();
    const readiness=connection.model('CameraCalibrationReadiness',CameraCalibrationReadinessSchema);await readiness.createIndexes();
    const f=fixture(2),now=Date.now();
    const historic=Array.from({length:4100},(_,index)=>({...f.receipts[0],calibrationVersion:index+10,checkedAt:new Date(now-2000-index*1000),
      appliedAt:new Date(now-2000-index*1000),receivedAt:new Date(now-2000-index*1000)}));
    const rows=f.receipts.map((row,index)=>({...row,checkedAt:new Date(now-index*86_400_000),appliedAt:new Date(now-index*86_400_000),receivedAt:new Date(now-index*86_400_000)}));
    await readiness.insertMany([...historic,...rows]);
    const query=(value:unknown)=>({limit:jest.fn().mockReturnThis(),lean:jest.fn().mockReturnThis(),option:jest.fn().mockReturnThis(),exec:async()=>value});
    const service=new DerivedMeasurementConfigurationService({find:()=>query(f.cameras)} as never,{find:()=>query(f.records)} as never,readiness as never,
      {find:()=>query([{id:'floor',tenantId:'tenant',siteId:'site'}])} as never,{find:()=>query([])} as never,{aggregate:()=>query([])} as never);
    const result=await service.read('tenant','site');
    expect(result.areas).toHaveLength(6);
    expect(result.boundarySets[0].assignments).toHaveLength(2);
    const plan=await readiness.find({tenantId:'tenant',siteId:'site',registryId:{$in:['camera-0','camera-1']}})
      .sort({registryId:1,assignmentId:1,streamVariant:1,workGeneration:-1,checkedAt:-1,appliedAt:-1,calibrationVersion:-1,_id:-1})
      .hint('camera_readiness_latest_assignment_v1').explain('executionStats');
    expect(JSON.stringify(plan)).toContain('camera_readiness_latest_assignment_v1');
  });
});
