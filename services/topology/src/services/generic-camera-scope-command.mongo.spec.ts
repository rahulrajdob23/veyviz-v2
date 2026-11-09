import {randomUUID} from 'node:crypto';
import {createConnection,type Connection,type ClientSession} from 'mongoose';
import {CameraEntity,CameraSchema} from '../models/camera.model';
import {SiteEntity,SiteSchema} from '../models/site.model';
import {AgentEntity,AgentSchema} from '../models/agent.model';
import {ZoneEntity,ZoneSchema} from '../models/zone.model';
import {SyncCounterEntity,SyncCounterSchema} from '../models/sync-counter.model';
import {TopologySyncEventEntity,TopologySyncEventSchema} from '../models/topology-sync-event.model';
import {TopologySyncOutboxService} from './topology-sync-outbox.service';
import {AgentsService} from './agents.service';
import {GenericCameraScopeRecovery} from './generic-camera-scope-recovery.service';
import {GenericCameraScopeCommandService} from './generic-camera-scope-command.service';
import {GenericCameraScopeTenantGuardEntity,GenericCameraScopeTenantGuardSchema,GenericCameraScopeHeadEntity,GenericCameraScopeHeadSchema,GenericCameraScopeCommandEntity,GenericCameraScopeCommandSchema} from '../models/generic-camera-scope.model';
const uri=process.env.TOPOLOGY_INTEGRATION_MONGO_URI,dbName=`veyviz_generic_scope_${randomUUID().replaceAll('-','')}`;
(uri?describe:describe.skip)('generic camera scope command owner',()=>{
  let connection:Connection,owner:GenericCameraScopeCommandService;
  const before={registryId:'camera-a',canonicalScope:{tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a',cameraId:'camera-a',agentId:'agent-a'},enabled:true};
  const input={tenantId:'tenant-a',requestHash:'a'.repeat(64),operation:'camera.delete',targetId:'camera-a',actor:{principalType:'user',principalId:'user-a',requiredPermission:'camera.registry.delete'}};
  const ack=(command:any,state:'blocked'|'confirmed')=>({...command,members:command.members.map((member:any)=>({registryId:member.registryId,requestedGeneration:member.generation,generation:member.generation,state,result:'accepted'}))});
  beforeAll(async()=>{
    if(!/^veyviz_generic_scope_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture database refused');
    connection=await createConnection(uri!,{dbName}).asPromise();
    const guard=connection.model(GenericCameraScopeTenantGuardEntity.name,GenericCameraScopeTenantGuardSchema),head=connection.model(GenericCameraScopeHeadEntity.name,GenericCameraScopeHeadSchema),command=connection.model(GenericCameraScopeCommandEntity.name,GenericCameraScopeCommandSchema);
    const cameras=connection.model(CameraEntity.name,CameraSchema),sites=connection.model(SiteEntity.name,SiteSchema),agents=connection.model(AgentEntity.name,AgentSchema),zones=connection.model(ZoneEntity.name,ZoneSchema),counters=connection.model(SyncCounterEntity.name,SyncCounterSchema);
    const events=connection.model(TopologySyncEventEntity.name,TopologySyncEventSchema),outbox=new TopologySyncOutboxService(events,counters,agents);
    await Promise.all([guard.init(),head.init(),command.init()]);owner=new GenericCameraScopeCommandService(guard,head,command,cameras,sites,agents,zones,counters,outbox);
  });
  afterAll(async()=>{if(connection)try{if(connection.name!==dbName||!/^veyviz_generic_scope_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture cleanup refused');await connection.dropDatabase();}finally{await connection.close();}});
  beforeEach(async()=>{for(const model of Object.values(connection.models))await model.deleteMany({});
    await connection.model<SiteEntity>(SiteEntity.name).collection.insertOne({tenantId:'tenant-a',id:'site-a'});
    await connection.model<AgentEntity>(AgentEntity.name).collection.insertOne({tenantId:'tenant-a',id:'agent-a',siteId:'site-a'});
    await connection.model<CameraEntity>(CameraEntity.name).collection.insertOne({tenantId:'tenant-a',id:'camera-a',cameraId:'camera-a',siteId:'site-a',agentId:'agent-a',permitted:true});});
  it('holds the guard across partial block and cancels without replaying a user mutation',async()=>{
    const block=await owner.reserve(input,async()=>[before]);
    expect(await owner.readCommand(input.tenantId,block.commandId)).toEqual({block,confirmation:null});
    await expect(owner.reserve(input,async()=>[before])).rejects.toThrow();
    const failed={block:async()=>{throw new Error('offline');},confirm:async()=>({})};
    await expect(owner.block(block,failed)).rejects.toThrow();
    const cancelled=await owner.cancel(block);
    expect(cancelled.outcome).toBe('cancelled');
    expect(await owner.readCommand(input.tenantId,block.commandId)).toEqual({block,confirmation:cancelled});
    const remote={block:jest.fn(async (value:any)=>ack(value,'blocked')),confirm:jest.fn(async(value:any)=>{const {outcome,...identity}=value;void outcome;return ack(identity,'confirmed');})};
    await owner.deliver(input.tenantId,block.commandId,remote);
    expect(remote.block).toHaveBeenCalledTimes(1);expect(remote.confirm).toHaveBeenCalledTimes(1);
    await expect(owner.reserve(input,async()=>[before])).resolves.toMatchObject({tenantId:input.tenantId});
  },60000);
  it('requires fresh authorization and exactly one apply/cancel winner',async()=>{
    const block=await owner.reserve(input,async()=>[before]),remote={block:async(value:any)=>ack(value,'blocked'),confirm:async()=>({})};
    await owner.block(block,remote);
    const mutation=jest.fn(async(session:ClientSession)=>{await connection.model<CameraEntity>(CameraEntity.name).deleteOne({tenantId:'tenant-a',id:'camera-a'}).session(session).exec();});
    await expect(owner.apply(block,async()=>false,async()=>['camera-a'],mutation)).rejects.toThrow();expect(mutation).not.toHaveBeenCalled();
    const applied=await owner.apply(block,async()=>true,async()=>['camera-a'],mutation);expect(applied.members[0].enabled).toBe(false);
    await expect(owner.cancel(block)).rejects.toThrow();
    expect(mutation).toHaveBeenCalledTimes(1);
  },60000);
  it('refuses the standalone outbox fallback before reserving anything',async()=>{
    const previous=process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK='true';
    try{await expect(owner.reserve(input,async()=>[before])).rejects.toThrow();
      expect(await connection.model<GenericCameraScopeTenantGuardEntity>(GenericCameraScopeTenantGuardEntity.name).countDocuments({})).toBe(0);
    }finally{if(previous===undefined)delete process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;else process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK=previous;}
  });

  it('allows one concurrent tenant reservation and recovers an unresolved pass without replaying mutation',async()=>{
    const attempts=await Promise.allSettled([owner.reserve(input,async()=>[before]),owner.reserve({...input,targetId:'other'},async()=>[before])]);
    const winners=attempts.filter((item):item is PromiseFulfilledResult<Awaited<ReturnType<typeof owner.reserve>>>=>item.status==='fulfilled');
    expect(winners).toHaveLength(1);expect(attempts.filter(item=>item.status==='rejected')).toHaveLength(1);
    const block=winners[0].value,remote={block:jest.fn(async(value:any)=>ack(value,'blocked')),confirm:jest.fn(async(value:any)=>{const {outcome,...identity}=value;void outcome;return ack(identity,'confirmed');})};
    const agents=connection.model<AgentEntity>(AgentEntity.name),counters=connection.model<SyncCounterEntity>(SyncCounterEntity.name);
    const restarted=new GenericCameraScopeCommandService(connection.model<GenericCameraScopeTenantGuardEntity>(GenericCameraScopeTenantGuardEntity.name),connection.model<GenericCameraScopeHeadEntity>(GenericCameraScopeHeadEntity.name),connection.model<GenericCameraScopeCommandEntity>(GenericCameraScopeCommandEntity.name),
      connection.model<CameraEntity>(CameraEntity.name),connection.model<SiteEntity>(SiteEntity.name),agents,connection.model<ZoneEntity>(ZoneEntity.name),counters,new TopologySyncOutboxService(connection.model<TopologySyncEventEntity>(TopologySyncEventEntity.name),counters,agents));
    await expect(restarted.recoverUnresolvedAtPassStart(input.tenantId,remote)).resolves.toMatchObject({selected:true,commandId:block.commandId});
    const stored=await connection.model<GenericCameraScopeCommandEntity>(GenericCameraScopeCommandEntity.name).findOne({tenantId:input.tenantId,commandId:block.commandId}).lean<GenericCameraScopeCommandEntity>().exec();
    expect(stored).toMatchObject({phase:'cancelled',recoveryReason:'recovery_abort_unresolved',confirmationStatus:'delivered'});
    expect(await connection.model<CameraEntity>(CameraEntity.name).countDocuments({tenantId:input.tenantId,id:'camera-a'})).toBe(1);
  },60000);

  it('captures a fixed startup selection and does not cancel commands created afterward',async()=>{
    const selected=await owner.reserve(input,async()=>[before]);
    const remote={block:jest.fn(async(value:any)=>ack(value,'blocked')),confirm:jest.fn(async(value:any)=>{const {outcome,...identity}=value;void outcome;return ack(identity,'confirmed');})};
    const recovery=new GenericCameraScopeRecovery(owner,remote as never,connection.model<GenericCameraScopeTenantGuardEntity>(GenericCameraScopeTenantGuardEntity.name),connection.model<GenericCameraScopeCommandEntity>(GenericCameraScopeCommandEntity.name));
    const capture=Reflect.get(recovery,'captureStartup') as ()=>Promise<Array<{tenantId:string;commandId:string}>>;
    const snapshot=await capture.call(recovery);expect(snapshot).toEqual([{tenantId:input.tenantId,commandId:selected.commandId}]);
    const later=await owner.reserve({...input,tenantId:'tenant-b'},async()=>[]);
    for(const row of snapshot)await owner.recoverSelectedAtPassStart(row.tenantId,row.commandId,remote);
    const untouched=await connection.model<GenericCameraScopeCommandEntity>(GenericCameraScopeCommandEntity.name).findOne({tenantId:'tenant-b',commandId:later.commandId}).lean<GenericCameraScopeCommandEntity>().exec();
    expect(untouched?.phase).toBe('reserved');
  },60000);

  it('refuses an unaccounted parent cohort change before mutation',async()=>{
    const block=await owner.reserve(input,async()=>[before]);
    const remote={block:async(value:any)=>ack(value,'blocked'),confirm:async()=>({})};await owner.block(block,remote);
    await connection.model<CameraEntity>(CameraEntity.name).collection.insertOne({tenantId:'tenant-a',id:'camera-b',cameraId:'camera-b',siteId:'site-a',agentId:'agent-a',permitted:true});
    const mutation=jest.fn(async(_session:ClientSession)=>undefined);
    const ids=async(session:ClientSession)=>{const rows=await connection.model<CameraEntity>(CameraEntity.name).find({tenantId:'tenant-a',siteId:'site-a'}).session(session).lean<Array<{id:string}>>().exec();return rows.map(row=>row.id);};
    await expect(owner.apply(block,async()=>true,ids,mutation)).rejects.toThrow();expect(mutation).not.toHaveBeenCalled();
    expect(await connection.model<CameraEntity>(CameraEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(2);
  },60000);

  it('retains a purge fence and refuses a previously blocked apply and future reservations',async()=>{
    const block=await owner.reserve(input,async()=>[before]),remote={block:async(value:any)=>ack(value,'blocked'),confirm:async()=>({})};
    await owner.block(block,remote);await owner.markTenantPurged(input.tenantId);await owner.markTenantPurged(input.tenantId);
    const mutation=jest.fn(async(_session:ClientSession)=>undefined);
    await expect(owner.apply(block,async()=>true,async()=>['camera-a'],mutation)).rejects.toThrow();
    await expect(owner.cancel(block)).rejects.toThrow();await expect(owner.reserve(input,async()=>[before])).rejects.toThrow();
    expect(mutation).not.toHaveBeenCalled();
    const guard=await connection.model<GenericCameraScopeTenantGuardEntity>(GenericCameraScopeTenantGuardEntity.name).findOne({tenantId:input.tenantId}).lean<GenericCameraScopeTenantGuardEntity>().exec();
    expect(guard?.purgedAt).toBeInstanceOf(Date);expect(guard?.activeCommandId).toBeUndefined();
  },60000);

  it('runs the registered startup recovery lifecycle against its captured command',async()=>{
    const block=await owner.reserve(input,async()=>[before]);
    const remote={block:jest.fn(async(value:any)=>ack(value,'blocked')),confirm:jest.fn(async(value:any)=>{const {outcome,...identity}=value;void outcome;return ack(identity,'confirmed');})};
    const recovery=new GenericCameraScopeRecovery(owner,remote as never,connection.model<GenericCameraScopeTenantGuardEntity>(GenericCameraScopeTenantGuardEntity.name),connection.model<GenericCameraScopeCommandEntity>(GenericCameraScopeCommandEntity.name));
    const original=owner.recoverSelectedAtPassStart.bind(owner);let signal!:()=>void;
    const completed=new Promise<void>(resolve=>{signal=resolve;});
    const spy=jest.spyOn(owner,'recoverSelectedAtPassStart').mockImplementation(async(...args)=>{const result=await original(...args);signal();return result;});
    let deadline:ReturnType<typeof setTimeout>|undefined;
    try{
      await recovery.onModuleInit();
      await Promise.race([completed,new Promise<never>((_,reject)=>{deadline=setTimeout(()=>reject(new Error('startup recovery timed out')),15000);})]);
      const row=await connection.model<GenericCameraScopeCommandEntity>(GenericCameraScopeCommandEntity.name).findOne({tenantId:input.tenantId,commandId:block.commandId}).lean<GenericCameraScopeCommandEntity>().exec();
      expect(row).toMatchObject({phase:'cancelled',confirmationStatus:'delivered',recoveryReason:'recovery_abort_unresolved'});
    }finally{if(deadline)clearTimeout(deadline);recovery.onModuleDestroy();spy.mockRestore();}
  },60000);

  it('rejects an agent move with dependent cameras before creating a reservation',async()=>{
    const agents=connection.model<AgentEntity>(AgentEntity.name),cameras=connection.model<CameraEntity>(CameraEntity.name),zones=connection.model<ZoneEntity>(ZoneEntity.name),counters=connection.model<SyncCounterEntity>(SyncCounterEntity.name);
    const remote={block:jest.fn(),confirm:jest.fn()},outbox=new TopologySyncOutboxService(connection.model<TopologySyncEventEntity>(TopologySyncEventEntity.name),counters,agents);
    const service=new AgentsService(agents,cameras,zones,{} as never,outbox,owner,remote as never);
    await expect(service.create({id:'agent-a',name:'Agent',siteId:'site-b'},'tenant-a',
      {principalType:'user',actorId:'user-a',authorize:async()=>true,expectedAgentSite:'site-a'})).rejects.toThrow('Move cameras before moving their agent');
    expect(await connection.model<GenericCameraScopeTenantGuardEntity>(GenericCameraScopeTenantGuardEntity.name).countDocuments({})).toBe(0);
    expect(remote.block).not.toHaveBeenCalled();
    const agent=await agents.findOne({tenantId:'tenant-a',id:'agent-a'}).lean<AgentEntity>().exec();expect(agent?.siteId).toBe('site-a');
  },60000);

});