// Cloud Mongo only. Lifecycle persistence, scoped route controller, Analytics adapter and DID work controller/authority are real.
// DID store/Topology replies, human context, audit and TCP transport are explicit fixtures; no certificate possession or broker delivery claim.
jest.mock('../common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn()}));
import {randomUUID} from 'node:crypto';
import {createConnection,type Connection,type Model} from 'mongoose';
import {Test,type TestingModule} from '@nestjs/testing';
import {ClientProxy,type ReadPacket,type WritePacket} from '@nestjs/microservices';
import {from} from 'rxjs';
import {MeasurementStreamAuthorityRuntimeClient} from './measurement-stream-authority-runtime-client';
import {MeasurementStreamAuthority,type BrokerSource} from './measurement-stream-authority';
import {MeasurementStreamAdapter} from './measurement-stream-adapter';
import {transportFixture} from './measurement-stream.fixture';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {CanonicalCameraMeasurementFrameV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {REDIS_MEASUREMENT_ROUTE_RESOLVE} from '@veyviz/contracts/dist/redis-measurement-route-v1';
import {SERVICE_CLIENT_IDENTITY_COMMANDS} from '@veyviz/contracts/dist/device-identity-commands';
import {RedisPublisherAccessEntity,RedisPublisherAccessSchema} from '../../../redis-publisher-lifecycle/src/models/redis-publisher-access.model';
import {RedisPublisherAccessService} from '../../../redis-publisher-lifecycle/src/services/redis-publisher-access.service';
import {RedisPublisherAccessDomainController} from '../../../redis-publisher-lifecycle/src/domain/redis-publisher-access.controller';
import {MeasurementServiceClient} from '../../../redis-publisher-lifecycle/src/services/measurement-service-client';
import {PolicyAuditClient} from '../../../redis-publisher-lifecycle/src/services/policy-audit.client';
import {AiWorkerController} from '../../../device-identity/src/domain/ai-worker.controller';
import {AiWorkerAuthorityService} from '../../../device-identity/src/domain/ai-worker-authority.service';
import {DeviceIdentityStore,type JsonRecord} from '../../../device-identity/src/persistence/device-identity.store';
import {TopologyIdentityDependenciesClient} from '../../../device-identity/src/domain/topology-identity-dependencies.client';
import {requireDeviceIdentityInternalToken} from '../../../device-identity/src/auth/internal-auth';

class OwnerTransport extends ClientProxy{
  constructor(private readonly dispatch:(command:string,input:Record<string,unknown>)=>Promise<unknown>){super();}
  async connect(){return undefined;}close(){}
  protected publish(packet:ReadPacket,callback:(packet:WritePacket)=>void){
    const subscription=from(this.dispatch(packet.pattern.cmd,packet.data)).subscribe({next:value=>callback({response:value,isDisposed:true}),error:error=>callback({err:error})});
    return ()=>subscription.unsubscribe();
  }
  protected async dispatchEvent<T>(_packet:ReadPacket):Promise<T>{throw new Error('fixture_event_not_supported');}
}
const uri=process.env.ANALYTICS_V2_MONGO_URI??process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri?describe:describe.skip)('issued broker to different DID identity — actual owner/client composition, Cloud Mongo',()=>{
  const dbName=`d1_issued_route_${randomUUID().replaceAll('-','')}`,saved={...process.env};
  let connection:Connection,publishers:Model<RedisPublisherAccessEntity>,module:TestingModule,lifecycle:RedisPublisherAccessService,lifecycleController:RedisPublisherAccessDomainController;
  let did:AiWorkerController,client:MeasurementStreamAuthorityRuntimeClient,rpc:OwnerTransport,source:BrokerSource,fixture:ReturnType<typeof transportFixture>;
  let didClient:JsonRecord,certificate:JsonRecord,connector:JsonRecord;
  const calls:Array<{command:string;input:Record<string,unknown>}>=[];
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
    connection=await createConnection(uri,{dbName}).asPromise();publishers=connection.model(RedisPublisherAccessEntity.name,RedisPublisherAccessSchema);await publishers.createIndexes();
    const readWork=async(tenant:string,registry:string,assignment:string)=>tenant==='tenant-a'&&registry==='camera-a'&&assignment===fixture.fence.assignmentId?
      {desired:fixture.fence,effective:fixture.fence,effectiveAuthorityEventId:'work-event'}:null;
    const store={getServiceClient:async(tenant:string,id:string)=>tenant==='tenant-a'&&id==='worker-a'?didClient:null,
      getActiveCertificate:async(tenant:string,_kind:string,id:string)=>tenant==='tenant-a'&&id==='worker-a'?certificate:null,
      getDevice:async(tenant:string,id:string)=>tenant==='tenant-a'&&id==='connector-a'?connector:null,
      getMeasurementWork:readWork,getAuthorizedMeasurementWork:readWork};
    module=await Test.createTestingModule({controllers:[AiWorkerController],providers:[AiWorkerAuthorityService,{provide:DeviceIdentityStore,useValue:store},
      {provide:TopologyIdentityDependenciesClient,useValue:{validateMappings:async()=>({valid:true}),validateMeasurementWork:async()=>({tenantId:'tenant-a',registryId:'camera-a',
        measurementBindingIds:['queue'],cameraRef:'local-a',connectorAgentId:'agent-a',siteId:'site-a',projectionSeq:1,calibrationVersion:1,enabled:true})}}]}).compile();
    did=module.get(AiWorkerController);
    const audit=new PolicyAuditClient();jest.spyOn(audit,'record').mockResolvedValue(undefined);
    const registry=new MeasurementServiceClient();
    lifecycle=new RedisPublisherAccessService(publishers,audit,registry);lifecycleController=new RedisPublisherAccessDomainController(lifecycle);
    rpc=new OwnerTransport(async(command,input)=>{
      calls.push({command,input});
      if(command===REDIS_MEASUREMENT_ROUTE_RESOLVE)return lifecycleController.measurementRoute(input);
      if(command==='device_identity.ai-work.resolve.v1')return did.resolveMeasurementWork(input);
      if(command===SERVICE_CLIENT_IDENTITY_COMMANDS.registryGet){requireDeviceIdentityInternalToken({internalToken:typeof input.internalToken==='string'?input.internalToken:undefined});
        return {data:await store.getServiceClient(String(input.tenantId),String(input.clientId))};}
      throw new Error('fixture_unknown_owner_command');
    });
    Reflect.set(registry,'client',rpc);jest.mocked(createInternalTcpClient).mockReturnValue(rpc);
  },30000);
  beforeEach(async()=>{
    await publishers.deleteMany({});calls.length=0;jest.mocked(createInternalTcpClient).mockClear();
    process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN='fixture-lifecycle-token';delete process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN_FILE;
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='fixture-did-token';delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='unrelated-shared-token';
    fixture=transportFixture('camera-a');
    const grant={association:{tenantId:'tenant-a',connectorAgentId:'agent-a',serviceClientId:'worker-a',associationVersion:1,enabled:true},
      installationRef:fixture.fence.installationRef,sessionEpoch:fixture.fence.sessionEpoch,capabilities:{picture_review:1},cameraRefs:['local-a'],scopeRefs:['queue'],kinds:['observation_analysis']};
    didClient={tenantId:'tenant-a',clientId:'worker-a',adminStatus:'active',requestedPurposes:['ai_rule_measurements_ingest'],aiWorkerAssignment:{connectorDeviceId:'connector-a',state:'active',
      scopeCameraRelations:[{cameraRef:'local-a',scopeRef:'queue'}],grant}};
    certificate={tenantId:'tenant-a',clientId:'worker-a',validFrom:new Date(Date.now()-60000).toISOString(),validTo:new Date(Date.now()+3600000).toISOString()};
    connector={tenantId:'tenant-a',deviceId:'connector-a',status:'active',agents:['agent-a'],cameras:[{agentId:'agent-a',cameraId:'local-a',siteId:'site-a'}]};
    const created=await lifecycleController.create({tenantId:'tenant-a',actorId:'verified-gateway-admin',internalToken:'fixture-lifecycle-token',body:{publisherId:'different-broker-id',
      displayName:'Fixture broker',allowedStreams:['analytics:measurements:v2'],measurementServiceClientId:'worker-a'}});
    source={tenantId:'tenant-a',publisherId:created.data.publisher.publisherId,producerGeneration:created.data.publisher.producerGeneration!,
      sourceStreamKey:`tenant:tenant-a:publisher:${created.data.publisher.username}:analytics:measurements:v2`,sourceMessageId:'1000-0'};
    client=new MeasurementStreamAuthorityRuntimeClient();
  });
  afterEach(async()=>{await client?.onModuleDestroy();});
  afterAll(async()=>{
    process.env=saved;try{if(connection){if(connection.name!==dbName||!/^d1_issued_route_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}}
    finally{await connection?.close();await module?.close();}
  });
  async function acceptedFrame(payload:unknown={version:1,frame:fixture.frame,workClaim:fixture.workClaim}){
    const submitDurable=jest.fn(async()=>({version:1 as const,disposition:'committed' as const,receipt:{eventId:fixture.frame.eventId,result:'accepted' as const}}));
    const result=await new MeasurementStreamAdapter({submitDurable,recordTransportRejection:jest.fn()},new MeasurementStreamAuthority(client),'0-0').accept([
      'tenant_id',source.tenantId,'publisher_id',source.publisherId,'publisher_generation',source.producerGeneration,'source_stream',source.sourceStreamKey,
      'source_message_id',source.sourceMessageId,'payload',JSON.stringify(payload)],'2000-0');return {result,submitDurable};
  }
  it('resolves an immutable issued association to a different DID client and forwards the unchanged queued claim to the actual DID runtime',async()=>{
    const route=await client.resolveIssuedRoute(source);expect(route.publisherId).toBe('worker-a');expect(route.brokerPublisherId).toBe('different-broker-id');expect(route.publisherId).not.toBe(source.publisherId);
    const frame=CanonicalCameraMeasurementFrameV2Schema.parse(fixture.frame),authority=await new MeasurementStreamAuthority(client).currentWork(route,frame,fixture.workClaim);
    expect(authority.fence).toEqual(fixture.fence);expect(authority).not.toHaveProperty('streamVariant');
    const work=[...calls].reverse().find(call=>call.command==='device_identity.ai-work.resolve.v1')!;
    expect(work.input).toEqual({tenantId:'tenant-a',publisherId:'worker-a',registryId:'camera-a',claim:fixture.workClaim,internalToken:'fixture-did-token'});
    expect(work.input.claim).toEqual(fixture.workClaim);expect(work.input).not.toHaveProperty('measurementBindingIds');
    const accepted=await acceptedFrame();expect(accepted.result.disposition).toBe('committed');expect(accepted.submitDurable).toHaveBeenCalledWith('tenant-a','worker-a',fixture.frame,fixture.fence,expect.objectContaining({cut:'0-0',deliveryId:'2000-0'}));
  });
  it('keeps association identity immutable while rotating the password',async()=>{
    const before=await publishers.findOne({publisherId:source.publisherId}).lean();
    await expect(publishers.updateOne({publisherId:source.publisherId},{$set:{'measurementAssociation.serviceClientId':'borrowed-client'}},{strict:'throw'})).rejects.toThrow(/immutable/i);
    await lifecycle.rotatePassword('tenant-a',source.publisherId,'verified-gateway-admin');
    expect((await publishers.findOne({publisherId:source.publisherId}).lean())?.measurementAssociation).toEqual(before!.measurementAssociation);
    expect((await client.resolveIssuedRoute(source)).publisherId).toBe('worker-a');
  });
  it('preserves ordinary publisher creation without an association and keeps its measurement path unavailable',async()=>{
    const legacy=await lifecycle.create('tenant-a',{publisherId:'ordinary-publisher',displayName:'Ordinary',allowedStreams:['img:stream','analytics:measurements:v2']});
    expect(legacy.data.publisher).not.toHaveProperty('measurementServiceClientId');
    const row=await publishers.findOne({publisherId:'ordinary-publisher'}).lean();expect(row).not.toHaveProperty('measurementAssociation');
    await expect(client.resolveIssuedRoute({...source,publisherId:'ordinary-publisher',producerGeneration:legacy.data.publisher.producerGeneration!,
      sourceStreamKey:`tenant:tenant-a:publisher:${legacy.data.publisher.username}:analytics:measurements:v2`})).rejects.toThrow('issued_broker_mapping_unavailable');
  });
  it.each(['absent','v1','revoked','expired','invalid-expiry','wrong-generation','wrong-stream','foreign-tenant','wrong-username'] as const)('denies %s broker routing before any durable measurement write',async variant=>{
    if(variant==='absent')await publishers.collection.updateOne({publisherId:source.publisherId},{$unset:{measurementAssociation:1}});
    if(variant==='v1')await publishers.updateOne({publisherId:source.publisherId},{$set:{keySchema:'v1'}});
    if(variant==='revoked')await lifecycle.revoke('tenant-a',source.publisherId,'verified-gateway-admin');
    if(variant==='expired')await publishers.updateOne({publisherId:source.publisherId},{$set:{expiresAt:new Date(Date.now()-1)}});
    if(variant==='invalid-expiry')await publishers.collection.updateOne({publisherId:source.publisherId},{$set:{expiresAt:'invalid-fixture-expiry'}});
    if(variant==='wrong-generation')source={...source,producerGeneration:'old-generation'};
    if(variant==='wrong-stream')source={...source,sourceStreamKey:source.sourceStreamKey.replace('analytics:measurements:v2','img:stream')};
    if(variant==='foreign-tenant')source={...source,tenantId:'tenant-b',sourceStreamKey:source.sourceStreamKey.replace('tenant:tenant-a:','tenant:tenant-b:')};
    if(variant==='wrong-username')source={...source,sourceStreamKey:'tenant:tenant-a:publisher:redis_borrowed_writer:analytics:measurements:v2'};
    const result=await acceptedFrame();expect(result.result.disposition).toBe('retry');expect(result.submitDurable).not.toHaveBeenCalled();
    expect(calls.filter(call=>call.command==='device_identity.ai-work.resolve.v1')).toHaveLength(0);
  });
  it.each(['revoked-cert','expired-cert','disabled-association','expired-work','revoked-work','stale-claim','wrong-camera','wrong-binding'] as const)('denies %s through the actual DID or final claim membership guards',async variant=>{
    if(variant==='revoked-cert')certificate.revokedAt=new Date().toISOString();if(variant==='expired-cert')certificate.validTo=new Date(Date.now()-1).toISOString();
    if(variant==='disabled-association'){
      const assignment=didClient.aiWorkerAssignment as {grant:{association:{enabled:boolean}}};assignment.grant.association.enabled=false;
    }
    if(variant==='expired-work')fixture.fence.expiresAt=new Date(Date.now()-1).toISOString();if(variant==='revoked-work')fixture.fence.state='revoked';
    const frame=structuredClone(fixture.frame),claim={...fixture.workClaim};
    if(variant==='stale-claim')claim.workGeneration++;if(variant==='wrong-camera')frame.registryId='foreign-camera';
    if(variant==='wrong-binding')frame.observations[0].measurementBindingId='foreign-binding';
    const result=await acceptedFrame({version:1,frame,workClaim:claim});expect(result.result.disposition).toBe('retry');expect(result.submitDurable).not.toHaveBeenCalled();
  });
  it('requires the dedicated owner tokens and a same-tenant DID reference, without borrowing shared or plan-control credentials',async()=>{
    await expect(lifecycle.create('tenant-a',{publisherId:'foreign-reference',displayName:'Foreign',allowedStreams:['analytics:measurements:v2'],measurementServiceClientId:'foreign-client'},'verified-gateway-admin')).rejects.toThrow();
    didClient.tenantId='tenant-b';
    await expect(lifecycle.create('tenant-a',{publisherId:'foreign-tenant-reference',displayName:'Foreign tenant',allowedStreams:['analytics:measurements:v2'],measurementServiceClientId:'worker-a'},'verified-gateway-admin')).rejects.toThrow();
    didClient.tenantId='tenant-a';
    await expect(lifecycle.create('tenant-a',{publisherId:'no-actor',displayName:'Missing actor',allowedStreams:['analytics:measurements:v2'],measurementServiceClientId:'worker-a'})).rejects.toThrow();
    await expect(lifecycle.create('tenant-a',{publisherId:'forged-association',displayName:'Forged',allowedStreams:['analytics:measurements:v2'],measurementAssociation:{serviceClientId:'worker-a'}},'verified-gateway-admin')).rejects.toThrow();
    const route=await client.resolveIssuedRoute(source);delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
    await expect(client.resolveCurrentWork(route,'camera-a',fixture.workClaim)).rejects.toThrow('measurement_authority_unavailable');
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='fixture-did-token';
    await expect(did.resolveMeasurementWork({tenantId:'tenant-a',registryId:'camera-a',publisherId:'worker-a',claim:fixture.workClaim,internalToken:'fixture-lifecycle-token'})).rejects.toThrow();
    process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN_FILE='/missing-d1-fixture-token';
    await expect(client.resolveIssuedRoute(source)).rejects.toThrow('issued_broker_mapping_unavailable');
  });
});
