import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema} from '../models/measurement-v2.model';
import {MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {MeasurementV2Service} from './measurement-v2.service';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {measurementPayloadHash} from './measurement-v2-episode';
import {readKernelClockSample} from './capture-clock-sample';
import {createHash} from 'node:crypto';

jest.mock('./capture-clock-sample',()=>({...jest.requireActual('./capture-clock-sample'),readKernelClockSample:jest.fn()}));
const mockClock=jest.mocked(readKernelClockSample);
const uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo capture challenge and inbox atomicity (synthetic clock samples)',()=>{
  let connection:Connection,writer:MeasurementV2Service,projector:MeasurementConfigProjectionService;
  let start:number,tick:number,failInbox:boolean,fence:MeasurementWorkFence;
  const dbName=`capture_clock_${randomUUID().replaceAll('-','')}`,previous={...process.env};
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  const sample=(offset:number)=>({version:1 as const,state:'synchronized' as const,bootId:'11111111-2222-4333-8444-555555555555',
    realtimeNs:String(BigInt(start+offset)*1000000n),monotonicBeforeNs:String(BigInt(1000+offset)*1000000n),
    monotonicAfterNs:String(BigInt(1000+offset)*1000000n+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000 as const});
  const frame=(eventId:string)=>{
    const p=projectionFixture(),binding=p.bindings[0],at=new Date(start+20).toISOString();
    return {schemaVersion:2,eventId,sourceInstanceId:fence.sourceInstanceId,sequence:1,occurredAt:at,emittedAt:at,
      registryId:fence.registryId,calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],
      observations:[{geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,
        bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,measurementKind:'queue_depth',objectClass:'person',queueDepth:6}]};
  };
  const challenge=(eventId:string)=>writer.issueCaptureChallenge('tenant-a',fence.publisherId,
    {version:1,eventId,registryId:fence.registryId,measurementBindingIds:['queue']},fence);
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID||!/^capture_clock_[a-f0-9]{32}$/.test(dbName))throw new Error('Owned Cloud Mongo fixture required');
    connection=await createConnection(uri,{dbName}).asPromise();
    const config=connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS){
      const owned=schema.clone();
      if(name==='MeasurementInbox')owned.pre('save',function(){if(failInbox)throw new Error('fixture_abort_before_inbox_commit');});
      await connection.model(name,owned).createIndexes();
    }
    writer=new MeasurementV2Service(connection);projector=new MeasurementConfigProjectionService(config);await projector.onModuleInit();
  });
  beforeEach(async()=>{
    for(const collection of Object.values(connection.collections))await collection.deleteMany({});
    start=Date.now();tick=0;failInbox=false;
    mockClock.mockReset().mockImplementation(async()=>sample(tick++*50));
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    await projector.project('tenant-a',projectionFixture());
    fence={tenantId:'tenant-a',registryId:'resource-a',assignmentId:'capture-queue',measurementBindingIds:['queue'],
      publisherId:'capture-publisher',installationRef:'capture-install',sessionEpoch:1,sourceInstanceId:'capture-source',
      expiresAt:new Date(start+120000).toISOString(),workGeneration:1,state:'active'};
    const payload={authorityEventId:'capture-grant',expectedGeneration:0,fence};
    await writer.installMeasurementWork({...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')});
  });
  afterAll(async()=>{
    process.env=previous;
    if(connection){if(connection.name!==dbName||!/^capture_clock_[a-f0-9]{32}$/.test(dbName))throw new Error('Foreign fixture cleanup refused');
      await connection.dropDatabase();await connection.close();}
  });
  it('retains one immutable challenge and returns the same committed receipt after lost ACK and restart without a clock sample',async()=>{
    const issued=await challenge('lost-ack');expect(await challenge('lost-ack')).toEqual(issued);
    expect(mockClock).toHaveBeenCalledTimes(1);
    const original=frame('lost-ack'),payload={version:1,nonce:issued!.data.nonce,frame:original};
    expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,payload,fence)).data.receipt.result).toBe('accepted');
    const saved=await model('MeasurementInbox').findOne({tenantId:'tenant-a',eventId:'lost-ack'}).lean();
    expect(saved?.captureClockReceipt).toMatchObject({capturedAt:start+20,errorMs:31});
    mockClock.mockClear().mockResolvedValue(null);
    const restarted=new MeasurementV2Service(connection);
    expect((await restarted.submitFreshAssigned('tenant-a',fence.publisherId,payload,fence)).data.receipt.result).toBe('duplicate');
    expect(mockClock).not.toHaveBeenCalled();
    expect((await model('MeasurementInbox').findOne({tenantId:'tenant-a',eventId:'lost-ack'}).lean())?.captureClockReceipt).toEqual(saved?.captureClockReceipt);
    expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a',eventId:'lost-ack'})).toBe(1);
  });
  it('rolls nonce consumption and current state back when inbox persistence fails',async()=>{
    const issued=await challenge('rollback');failInbox=true;
    await expect(writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:issued!.data.nonce,frame:frame('rollback')},fence)).rejects.toThrow('fixture_abort_before_inbox_commit');
    expect((await model('MeasurementCaptureClock').findOne({tenantId:'tenant-a',eventId:'rollback'}).lean())?.state).toBe('issued');
    expect(await model('MeasurementInbox').countDocuments()).toBe(0);expect(await model('MeasurementCurrentState').countDocuments()).toBe(0);
  });
  it('refuses a different nonce, a changed frame and promotion of an already accepted legacy frame',async()=>{
    const issued=await challenge('immutable'),original=frame('immutable');
    await writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:issued!.data.nonce,frame:original},fence);
    await expect(writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:'0'.repeat(64),frame:original},fence)).rejects.toThrow('capture_clock_authority_unavailable');
    const changed=await writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:issued!.data.nonce,
      frame:{...original,emittedAt:new Date(start+21).toISOString()}},fence);
    expect(changed.data.receipt.result).toBe('conflict');
    const pending=await challenge('legacy-first'),legacy=frame('legacy-first');
    await writer.submitAssigned('tenant-a',fence.publisherId,legacy,fence);
    await expect(writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:pending!.data.nonce,frame:legacy},fence)).rejects.toThrow('capture_clock_authority_unavailable');
    expect((await model('MeasurementInbox').findOne({tenantId:'tenant-a',eventId:'legacy-first'}).lean())?.captureClockReceipt).toBeUndefined();
    await expect(challenge('legacy-first')).resolves.toEqual(pending);
  });
  it('rechecks current configuration on duplicate receipt read and refuses disabled configuration',async()=>{
    const issued=await challenge('withdraw'),original=frame('withdraw');
    await writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:issued!.data.nonce,frame:original},fence);
    const request={tenantId:'tenant-a',publisherId:fence.publisherId,registryId:fence.registryId,eventId:original.eventId,
      framePayloadHash:measurementPayloadHash({tenantId:'tenant-a',publisherId:fence.publisherId,body:original})};
    expect((await writer.readCaptureClockReceipt(request))?.data.errorMs).toBe(31);
    await model(MeasurementConfigProjectionEntity.name).updateOne({tenantId:'tenant-a',registryId:fence.registryId},{$set:{activeAvailable:false}});
    await expect(writer.readCaptureClockReceipt(request)).rejects.toThrow('capture_clock_configuration_unavailable');
    await expect(writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:issued!.data.nonce,frame:original},fence)).rejects.toThrow('capture_clock_configuration_unavailable');
  });
  it('fails closed without synchronization and removes capture records through the existing tenant purge',async()=>{
    mockClock.mockResolvedValue(null);
    await expect(challenge('unsynchronized')).rejects.toThrow('capture_clock_authority_unavailable');
    expect(await model('MeasurementCaptureClock').countDocuments()).toBe(0);
    mockClock.mockImplementation(async()=>sample(tick++*50));
    const issued=await challenge('purge');await writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:issued!.data.nonce,frame:frame('purge')},fence);
    await writer.purgeTenant('tenant-a');
    expect(await model('MeasurementCaptureClock').countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a'})).toBe(0);
    await expect(challenge('purge')).rejects.toThrow('measurement_tenant_purged');
  });
});
