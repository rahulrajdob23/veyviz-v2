import { createHash, randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { SiteEntity, SiteSchema } from '../models/site.model';
import { SiteOperatorFactConfigurationEntity, SiteOperatorFactConfigurationSchema } from '../models/site-operator-fact-configuration.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import { CameraCalibrationEntity, CameraCalibrationSchema } from '../models/camera-calibration.model';
import { CameraCalibrationFrameEntity, CameraCalibrationFrameSchema } from '../models/camera-calibration-frame.model';
import { AiRuleCriteriaEntity, AiRuleCriteriaSchema } from '../models/ai-rule-criteria.model';
import { AiSyncReportEntity, AiSyncReportSchema } from '../models/ai-sync-report.model';
import { TopologySyncEventEntity, TopologySyncEventSchema } from '../models/topology-sync-event.model';
import { SyncCounterEntity, SyncCounterSchema } from '../models/sync-counter.model';
import { DrawingGeometryRevisionEntity, DrawingGeometryRevisionSchema, MeasurementBindingRevisionEntity, MeasurementBindingRevisionSchema,
  DrawingRuleRevisionEntity, DrawingRuleRevisionSchema, MeasurementConfigProjectionOutboxEntity, MeasurementConfigProjectionOutboxSchema } from '../models/drawing-revisions.model';
import { TaxonomyFenceEntity, TaxonomyFenceSchema } from '../models/taxonomy-fence.model';
import { CameraCalibrationAssignmentReadinessEntity, CameraCalibrationAssignmentReadinessSchema } from '../models/camera-calibration-readiness.model';
import { SupervisionConfigurationHead, SupervisionConfigurationHeadSchema, SupervisionConfigurationRevision, SupervisionConfigurationRevisionSchema } from '../models/supervision-configuration.model';
import { TenantPurgeService } from './tenant-purge.service';
import { POLICY_LOCATION_HEAD, POLICY_LOCATION_REVISION, PolicyLocationHeadSchema, PolicyLocationRevisionSchema } from '../models/policy-location.model';
import { PolicyLocationService } from './policy-location.service';

// Job-owned loopback Mongo only; this never targets an existing tenant or staging database.
describe('topology tenant calibration-frame purge with real Mongo', () => {
  const databaseName = `topology_frame_purge_${randomUUID().replaceAll('-', '')}`;
  const owned = /^topology_frame_purge_[a-f0-9]{32}$/;
  let connection: Connection;
  let owner: TenantPurgeService;
  let delegate: { purgeTenant: jest.Mock };
  beforeAll(async () => {
    const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
    if (!uri) throw new Error('OPERATOR_FIRST_TEST_MONGO_URI is required');
    const target = new URL(uri);
    if (target.protocol !== 'mongodb:' || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || target.username || target.password ||
      [...target.searchParams.keys()].some(key => !['replicaSet', 'directConnection'].includes(key)))
      throw new Error('Only an explicit job-owned loopback Mongo URI is allowed');
    connection = await createConnection(uri, { dbName: databaseName, serverSelectionTimeoutMS: 5000 }).asPromise();
    if (!owned.test(databaseName) || connection.db?.databaseName !== databaseName) throw new Error('Fixture database ownership mismatch');
    const agents=connection.model(AgentEntity.name,AgentSchema), cameras=connection.model(CameraEntity.name,CameraSchema), sites=connection.model(SiteEntity.name,SiteSchema);
    const siteFacts=connection.model(SiteOperatorFactConfigurationEntity.name,SiteOperatorFactConfigurationSchema), zones=connection.model(ZoneEntity.name,ZoneSchema);
    const calibrations=connection.model(CameraCalibrationEntity.name,CameraCalibrationSchema), frames=connection.model(CameraCalibrationFrameEntity.name,CameraCalibrationFrameSchema);
    const criteria=connection.model(AiRuleCriteriaEntity.name,AiRuleCriteriaSchema), reports=connection.model(AiSyncReportEntity.name,AiSyncReportSchema);
    const events=connection.model(TopologySyncEventEntity.name,TopologySyncEventSchema), counters=connection.model(SyncCounterEntity.name,SyncCounterSchema);
    const geometries=connection.model(DrawingGeometryRevisionEntity.name,DrawingGeometryRevisionSchema), bindings=connection.model(MeasurementBindingRevisionEntity.name,MeasurementBindingRevisionSchema);
    const rules=connection.model(DrawingRuleRevisionEntity.name,DrawingRuleRevisionSchema), outbox=connection.model(MeasurementConfigProjectionOutboxEntity.name,MeasurementConfigProjectionOutboxSchema);
    const fences=connection.model(TaxonomyFenceEntity.name,TaxonomyFenceSchema), readiness=connection.model(CameraCalibrationAssignmentReadinessEntity.name,CameraCalibrationAssignmentReadinessSchema);
    const heads=connection.model(SupervisionConfigurationHead.name,SupervisionConfigurationHeadSchema), revisions=connection.model(SupervisionConfigurationRevision.name,SupervisionConfigurationRevisionSchema);
    const policyLocationHeads=connection.model(POLICY_LOCATION_HEAD,PolicyLocationHeadSchema),policyLocationRevisions=connection.model(POLICY_LOCATION_REVISION,PolicyLocationRevisionSchema);
    await policyLocationHeads.createIndexes();await policyLocationRevisions.createIndexes();
    await Promise.all(Object.values(connection.models).map(model => model.init()));
    delegate={purgeTenant:jest.fn().mockResolvedValue({ok:true,deleted:{}})}; // External runtime-config owner boundary only.
    owner=new TenantPurgeService(agents,cameras,sites,siteFacts,zones,calibrations,criteria,reports,events,geometries,bindings,rules,outbox,counters,
      delegate as never,fences,readiness,heads,revisions,frames,policyLocationHeads,policyLocationRevisions);
  }, 30000);
  beforeEach(()=>{delegate.purgeTenant.mockClear();});
  it('purges both named-location ownership collections through the actual coordinator and retains the foreign tenant',async()=>{
    const heads=connection.model(POLICY_LOCATION_HEAD),revisions=connection.model(POLICY_LOCATION_REVISION);
    const locationOwner=new PolicyLocationService(connection),previousToken=process.env.INTERNAL_SERVICE_TOKEN,previousFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='owned-purge-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const context=(tenantId:string,configure=false)=>({tenantId,actorId:'fixture-actor',actorType:'user',permissionId:configure?'alerts.response_policies.configure':'alerts.response_policies.read',
      allowedCameraIds:['camera-a'],internalToken:'owned-purge-fixture'});
    try{
      for(const tenantId of ['tenant-a','tenant-b']){
        const at=new Date(),hash=`sha256:${'a'.repeat(64)}`,scope={tenantId,registryId:'camera-a',siteId:'site-a',cameraId:'local-a',calibrationVersion:1};
        await connection.model(SiteEntity.name).create({tenantId,id:'site-a',name:'Owned fixture site',status:'active'});
        await connection.model(CameraEntity.name).create({tenantId,id:'camera-a',siteId:'site-a',cameraId:'local-a',agentId:'connector-a',name:'Owned fixture camera',permitted:true,rtspUrl:'rtsp://fixture.invalid/owned-placeholder'});
        await connection.model(CameraCalibrationEntity.name).create({tenantId,id:'calibration-a',registryId:'camera-a',siteId:'site-a',cameraId:'local-a',agentId:'connector-a',status:'published',calibrationVersion:1,
          frame:{width:1280,height:720},createdAt:at,updatedAt:at});
        await connection.model(DrawingGeometryRevisionEntity.name).create({...scope,geometryId:'geometry-a',geometryRevisionId:'geometry-a-r1',geometryHash:hash,geometryType:'polygon',
          points:[{x:0,y:0},{x:1,y:0},{x:1,y:1}],createdAt:at,createdBy:'fixture-actor'});
        await connection.model(MeasurementBindingRevisionEntity.name).create({tenantId,registryId:'camera-a',calibrationVersion:1,measurementBindingId:'binding-a',bindingRevisionId:'binding-a-r1',geometryRevisionId:'geometry-a-r1',
          active:true,withdrawn:false,binding:{...scope,geometryId:'geometry-a',measurementBindingId:'binding-a',bindingRevisionId:'binding-a-r1',bindingHash:hash,measurementKind:'occupancy',enabled:true},createdAt:at,createdBy:'fixture-actor'});
        await locationOwner.save({...context(tenantId,true),body:{definition:{locationId:'location-a',siteId:'site-a',name:'Owned location',enabled:true,
          members:[{registryId:'camera-a',geometryId:'geometry-a',geometryRevisionId:'geometry-a-r1',geometryHash:hash,calibrationVersion:1}]},expectedRevision:0,commandId:'command-a'}});
      }
      const foreign=await locationOwner.read({...context('tenant-b'),locationId:'location-a'});
      const result=await owner.purgeTenant('tenant-a');expect(result.ok).toBe(true);if(!result.ok)throw new Error('owned_location_purge_failed');
      expect(result.deleted.policyLocationHeads).toBe(1);expect(result.deleted.policyLocationRevisions).toBe(1);
      expect(await heads.countDocuments({tenantId:'tenant-a'})).toBe(0);expect(await revisions.countDocuments({tenantId:'tenant-a'})).toBe(0);
      expect(await locationOwner.read({...context('tenant-b'),locationId:'location-a'})).toEqual(foreign);
      const retry=await owner.purgeTenant('tenant-a');expect(retry.ok).toBe(true);if(!retry.ok)throw new Error('owned_location_purge_retry_failed');
      expect(retry.deleted.policyLocationHeads).toBe(0);expect(retry.deleted.policyLocationRevisions).toBe(0);
    }finally{if(previousToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previousToken;
      if(previousFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=previousFile;}
  },30000);
  afterAll(async () => {
    if (!connection) return;
    try {
      const db = connection.db;
      if (!db || !owned.test(databaseName) || db.databaseName !== databaseName) throw new Error('Fixture database ownership mismatch');
      await connection.dropDatabase();
      const databases = await db.admin().listDatabases();
      expect(databases.databases.some(item => item.name === databaseName)).toBe(false);
    } finally { await connection.close(); }
  });
  it('purges only one tenant’s persisted private frame bytes and is idempotent', async () => {
    const frames=connection.model(CameraCalibrationFrameEntity.name), now=new Date();
    const make=(tenantId: string) => { const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8ioAAAAASUVORK5CYII=', 'base64'); return { frameId:'frame-a',tenantId,siteId:'site-a',agentId:'agent-a',cameraId:'camera-a',registryId:'registry-a',
      streamVariant:'sd',width:1,height:1,rotationDegrees:0,mirrored:false,capturedAt:now,frameHash:`sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      mimeType:'image/png',sizeBytes:bytes.length,imageBase64:bytes.toString('base64'),createdAt:now,source:'hub-ui',status:'active' }; };
    const a=make('tenant-a'), b=make('tenant-b');
    await frames.create([a,b]);
    expect(await frames.countDocuments({})).toBe(2);
    const invalid=await owner.purgeTenant(' ');expect(invalid.ok).toBe(false);expect(await frames.countDocuments({})).toBe(2);expect(delegate.purgeTenant).not.toHaveBeenCalled();
    const result=await owner.purgeTenant('tenant-a');expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Fixture purge failed');
    expect(result.deleted.cameraCalibrationFrames).toBe(1);
    expect(await frames.countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect((await frames.findOne({tenantId:'tenant-b'}).lean().exec())?.imageBase64).toBe(b.imageBase64);
    const replay=await owner.purgeTenant('tenant-a');expect(replay.ok).toBe(true);
    if (!replay.ok) throw new Error('Fixture replay failed');
    expect(replay.deleted.cameraCalibrationFrames).toBe(0);
    expect((await frames.findOne({tenantId:'tenant-b'}).lean().exec())?.imageBase64).toBe(b.imageBase64);
  }, 30000);
});
