import {createConnection,type Connection} from 'mongoose';
import {createHash,randomUUID} from 'node:crypto';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementV2Service} from './measurement-v2.service';
import {MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../models/measurement-v2.model';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {CanonicalCameraMeasurementFrameV2Schema,MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {measurementPayloadHash} from './measurement-v2-episode';

const uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo D1 immutable assignment writer fences',()=>{
  let connection:Connection,writer:MeasurementV2Service,projection:MeasurementConfigProjectionService,registryId:string;
  const oldEnv={...process.env};
  const configuration=()=>{
    const p=projectionFixture(),g=p.geometries[0],b=p.bindings[0];
    return MeasurementConfigProjectionV2Schema.parse({...p,
      geometries:[...p.geometries,{...g,geometryId:'entrance-line',geometryRevisionId:'entrance-geometry-1',geometryType:'line',points:g.points.slice(0,2)}],
      bindings:[...p.bindings,{...b,geometryId:'entrance-line',measurementBindingId:'entrance',bindingRevisionId:'entrance-revision-1',measurementKind:'line_crossing',intent:'entry_line'}],
      geometryRevisionIdByMeasurementBindingId:{...p.geometryRevisionIdByMeasurementBindingId,entrance:'entrance-geometry-1'}});
  };
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  const fence=(assignmentId:string,binding:string,publisherId='worker-a',workGeneration=1):MeasurementWorkFence=>({
    tenantId:'tenant-a',registryId,assignmentId,measurementBindingIds:[binding],publisherId,installationRef:`install-${publisherId}`,
    sessionEpoch:1,sourceInstanceId:`source-${publisherId}`,expiresAt:new Date(Date.now()+60_000).toISOString(),workGeneration,state:'active'});
  const install=async(value:MeasurementWorkFence,expectedGeneration=0,eventId=randomUUID())=>{
    const payload={authorityEventId:eventId,expectedGeneration,fence:value};
    return writer.installMeasurementWork({...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')});
  };
  const frame=(binding:string,id:string,sequence:number,value:number,sourceInstanceId='source-worker-a')=>{
    const p=configuration(),b=p.bindings.find(item=>item.measurementBindingId===binding)!;
    const now=new Date().toISOString();
    return {schemaVersion:2,eventId:id,sourceInstanceId,sequence,occurredAt:now,emittedAt:now,registryId,calibrationVersion:1,projectionSeq:1,
      deliveryMode:'live',ruleTargets:[],observations:[{geometryId:b.geometryId,measurementBindingId:binding,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,
        measurementKind:b.measurementKind,objectClass:b.objectClass,...(binding==='queue'?{queueDepth:value}:binding==='entrance'?{counter:{counterEpoch:'epoch-1',totalIn:value,totalOut:0}}:{occupancy:value})}]};
  };
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName:`d1_assignments_${randomUUID().replaceAll('-','')}`}).asPromise();
    const config=connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema);
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS){const m=connection.model(name,schema);await m.createIndexes();}
    // Root registration is a required integration assertion, never a locally invented test model.
    model('MeasurementWorkFence');
    writer=new MeasurementV2Service(connection);projection=new MeasurementConfigProjectionService(config);await projection.onModuleInit();
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a,tenant-b';
  });
  beforeEach(async()=>{
    for(const m of Object.values(connection.models)) await m.deleteMany({});registryId=`registry-${randomUUID()}`;
    const p=configuration();await projection.project('tenant-a',{...p,registryId,geometries:p.geometries.map(g=>({...g,registryId})),bindings:p.bindings.map(b=>({...b,registryId})),rules:p.rules.map(r=>({...r,registryId}))});
  });
  afterAll(async()=>{process.env=oldEnv;await connection?.close();});

  it('isolates same-camera bundles, takes over without a Drawing edit, and rejects queued old/replayed credentials',async()=>{
    const queue=fence('queue-assignment','queue'),other=fence('entrance-assignment','entrance','worker-b');
    await install(queue);await install(other);
    const first=frame('queue','first',10,12);
    expect((await writer.submitAssigned('tenant-a','worker-a',first,queue)).data.bindings).toEqual([{measurementBindingId:'queue',status:'current_applied',workGeneration:1}]);
    expect((await writer.submit('tenant-a','worker-b',frame('entrance','other',20,30,other.sourceInstanceId),other)).data.result).toBe('accepted');
    const taken={...queue,publisherId:'worker-c',installationRef:'install-worker-c',sourceInstanceId:'source-worker-c',workGeneration:2};
    await install(taken,1);
    const restarted=new MeasurementV2Service(connection);
    expect((await restarted.submit('tenant-a','worker-a',first,queue)).data.reason).toBe('source_handover_required');
    expect((await restarted.submit('tenant-a','worker-a',frame('queue','queued',11,99),queue)).data.reason).toBe('source_handover_required');
    expect((await restarted.submit('tenant-a','worker-c',frame('queue','new-holder',1,4,taken.sourceInstanceId),taken)).data.result).toBe('accepted');
    expect(await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId,measurementBindingId:'queue'}).lean()).toMatchObject({workGeneration:2,sequence:1,observation:{queueDepth:4},discontinuous:true});
    expect(await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId,measurementBindingId:'entrance'}).lean()).toMatchObject({workGeneration:1,sequence:20,publisherId:'worker-b',counter:{totalIn:30}});
    expect((await model(MeasurementConfigProjectionEntity.name).findOne({tenantId:'tenant-a',registryId}).lean())?.projectionSeq).toBe(1);
  });

  it('requires exact complete ACK payload, keeps duplicate install immutable, and fails tenant/camera/expiry/legacy bypass',async()=>{
    const active=fence('bundle','queue'),event=randomUUID();
    const ack=await install(active,0,event);
    expect(await install(active,0,event)).toEqual(ack);
    await expect(install({...active,sourceInstanceId:'forged'},0,event)).rejects.toThrow(/conflict/);
    const input=frame('queue','scope',1,5);
    for(const context of [{...active,tenantId:'tenant-b'},{...active,registryId:'other'},{...active,expiresAt:new Date(Date.now()-1).toISOString()}])
      expect((await writer.submit('tenant-a','worker-a',input,context)).data.reason).toBe('source_handover_required');
    expect((await writer.submit('tenant-a','worker-a',input)).data.reason).toBe('source_handover_required');
    expect(await model('MeasurementCurrentState').countDocuments({tenantId:'tenant-a',registryId})).toBe(0);
    expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a',eventId:'scope'})).toBe(0);
  });

  it('serializes concurrent takeover with old writes and makes lost install ACK redrive idempotent',async()=>{
    const active=fence('bundle','queue');await install(active);
    await writer.submit('tenant-a','worker-a',frame('queue','initial',1,1),active);
    const next={...active,publisherId:'worker-b',installationRef:'install-worker-b',sourceInstanceId:'source-worker-b',workGeneration:2};
    const event=randomUUID(),otherReplica=new MeasurementV2Service(connection);
    const [old]=await Promise.all([otherReplica.submit('tenant-a','worker-a',frame('queue','racing-old',2,2),active),install(next,1,event)]);
    expect(['accepted','rejected']).toContain(old.data.result);
    const after=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId,measurementBindingId:'queue'}).lean();
    expect(after?.sequence).toBe(old.data.result==='accepted'?2:1);
    const ack=await install(next,1,event);expect(ack.data.fence.workGeneration).toBe(2);
    expect((await otherReplica.submit('tenant-a','worker-a',frame('queue','after-fence',3,3),active)).data.reason).toBe('source_handover_required');
    expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:'install_receipt',authorityEventId:event})).toBe(1);
  });

  it('prevents partial bundle installation and fences the initial legacy/bootstrap race',async()=>{
    const occupied=fence('occupied','queue');await install(occupied);
    const grouped={...fence('new-bundle','crowd'),measurementBindingIds:['crowd','queue']};
    await expect(install(grouped)).rejects.toThrow(/CAS/);
    expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',registryId,kind:'binding',measurementBindingId:'crowd'})).toBe(0);
    const legacy=frame('crowd','legacy',1,4);
    expect((await writer.submit('tenant-a','legacy-bound',legacy)).data.result).toBe('accepted');
    const assigned=fence('crowd-assignment','crowd');await install(assigned);
    expect((await writer.submit('tenant-a','legacy-bound',{...legacy,eventId:'legacy-after',sequence:2})).data.reason).toBe('source_handover_required');
  });

  it('retains mixed per-binding dispositions while the legacy receipt/hash shape stays unchanged',async()=>{
    const bundle={...fence('mixed','queue'),measurementBindingIds:['crowd','queue']};await install(bundle);
    await writer.submit('tenant-a','worker-a',frame('queue','q-high',10,8),bundle);
    await writer.submit('tenant-a','worker-a',frame('crowd','c-low',2,8),bundle);
    const both={...frame('queue','mixed-frame',5,99),observations:[...frame('queue','unused-q',5,99).observations,...frame('crowd','unused-c',5,0).observations]};
    const result=await writer.submitAssigned('tenant-a','worker-a',both,bundle);
    expect(result.data.receipt).toEqual({eventId:'mixed-frame',result:'accepted',reason:'stale_replay'});
    expect(result.data.bindings).toEqual([{measurementBindingId:'queue',status:'not_applied',reason:'stale_replay',workGeneration:1},{measurementBindingId:'crowd',status:'history_only',workGeneration:1}]);
    expect((await writer.submit('tenant-a','worker-a',both,bundle)).data).toEqual({eventId:'mixed-frame',result:'duplicate',reason:'stale_replay'});
    const receipt=await model('MeasurementInbox').findOne({tenantId:'tenant-a',eventId:'mixed-frame'}).lean();
    expect(receipt?.payloadHash).toBe(measurementPayloadHash({tenantId:'tenant-a',publisherId:'worker-a',body:CanonicalCameraMeasurementFrameV2Schema.parse(both)}));
    expect(receipt?.frame).not.toHaveProperty('assignmentId');
    expect((await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId,measurementBindingId:'queue'}).lean())?.sequence).toBe(10);
    expect((await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId,measurementBindingId:'crowd'}).lean())?.sequence).toBe(5);
    expect(await model('MeasurementHistory').findOne({tenantId:'tenant-a',registryId,measurementBindingId:'crowd',eventId:'mixed-frame'}).lean())
      .toMatchObject({ observation: { occupancy: 0 } });
  });

  it('isolates retained generations for identical camera/binding IDs in another tenant',async()=>{
    const a=fence('same-id','queue'),b={...a,tenantId:'tenant-b',publisherId:'other-tenant-worker'};
    await install(a);await install(b);
    const rows=await model('MeasurementWorkFence').find({kind:'binding',registryId,measurementBindingId:'queue'}).lean();
    expect(rows).toHaveLength(2);
    expect(rows.find(row=>row.tenantId==='tenant-a')?.publisherId).toBe('worker-a');
    expect(rows.find(row=>row.tenantId==='tenant-b')?.publisherId).toBe('other-tenant-worker');
  });
});
