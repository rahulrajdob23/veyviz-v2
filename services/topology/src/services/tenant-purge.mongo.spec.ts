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
    await Promise.all(Object.values(connection.models).map(model => model.init()));
    delegate={purgeTenant:jest.fn().mockResolvedValue({ok:true,deleted:{}})}; // External runtime-config owner boundary only.
    owner=new TenantPurgeService(agents,cameras,sites,siteFacts,zones,calibrations,criteria,reports,events,geometries,bindings,rules,outbox,counters,
      delegate as never,fences,readiness,heads,revisions,frames);
  }, 30000);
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
