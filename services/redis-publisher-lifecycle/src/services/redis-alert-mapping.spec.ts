import {RedisPublisherAccessService} from './redis-publisher-access.service';
import {createHash} from 'node:crypto';
import {RedisAlertPublisherCreateBodyV1Schema} from '@veyviz/shared/dist/domain/redis-publisher-input';
import {RedisAlertPublisherMappingResultV1Schema} from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';

describe('Redis alert publisher mapping (model doubles)',()=>{
  const generation='gen_1234567890',tenant='tenant-a',publisher='broker-a',username='redis_tenant_a_broker_writer';
  const base=()=>({_id:'row-one',tenantId:tenant,publisherId:publisher,username,producerGeneration:generation,keySchema:'v2',
    displayName:'Broker',status:'active',allowedStreams:['analytics:stream'],allowedCommands:['+xadd'],passwordSha256Hex:'a'.repeat(64),redisDb:0});
  const h=()=>{
    let row:Record<string,any>|null=base();
    const snapshot=()=>row?structuredClone(row):null;
    const model={findOne:jest.fn((filter:Record<string,any>)=>({lean:()=>({exec:async()=>row&&filter.tenantId===row.tenantId&&filter.publisherId===row.publisherId?snapshot():null})})),
      findOneAndUpdate:jest.fn((_filter:Record<string,any>,update:Record<string,any>)=>({lean:()=>({exec:async()=>{if(!row)return null;Object.assign(row,update.$set);for(const k of Object.keys(update.$unset??{}))delete row[k];return snapshot();}})})),
      create:jest.fn(async (value:Record<string,any>)=>{row={_id:'created',...value};return snapshot();}),
      collection:{updateOne:jest.fn(async(filter:Record<string,any>,update:Record<string,any>,options:Record<string,any>)=>{const eligible=!!row&&row._id===filter._id&&row.tenantId===filter.tenantId&&row.publisherId===filter.publisherId&&
        row.producerGeneration===filter.producerGeneration&&row.keySchema==='v2'&&row.status==='active'&&row.allowedStreams.includes('analytics:stream')&&
        row.alertAssociation===undefined&&(!row.expiresAt||new Date(row.expiresAt).getTime()>Date.now());
        if(eligible)Object.assign(row!,structuredClone(update.$set));return {matchedCount:eligible?1:0,modifiedCount:eligible?1:0,options};})}};
    const registry={requireTenantClient:jest.fn(async ():Promise<void>=>{})},audit={record:jest.fn(async()=>undefined)};
    const authority={authorize:jest.fn(async(_intent:unknown,_bearer:unknown,_actor:unknown)=>()=>{})};
    const service=new RedisPublisherAccessService(model as never,audit as never,registry as never,authority as never);
    return {service,model,registry,audit,authority,get:()=>snapshot(),set:(next:Record<string,any>|null)=>{row=next;}};
  };
  const body=(serviceClientId='client-a')=>({serviceClientId,expectedGeneration:generation});
  const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const attach=(service:RedisPublisherAccessService,input=body())=>service.attachAlertAssociation(tenant,publisher,input,'admin','bearer',hash(input));
  const resolve=(service:RedisPublisherAccessService)=>service.resolveAlertMapping({tenantId:tenant,brokerPublisherId:publisher,producerGeneration:generation,
    sourceStreamKey:`tenant:${tenant}:publisher:${username}:analytics:stream`});
  it('attaches once with exact immutable identity and exposes only mapping-only observation',async()=>{
    const f=h(),first=await attach(f.service);
    const second=await attach(f.service);
    expect(first.data.alertAssociationId).toBe(second.data.alertAssociationId);expect(f.model.collection.updateOne).toHaveBeenCalledTimes(1);
    expect(f.model.collection.updateOne.mock.calls[0][0]).toEqual(expect.objectContaining({_id:'row-one',tenantId:tenant,publisherId:publisher,
      producerGeneration:generation,keySchema:'v2',status:'active',allowedStreams:'analytics:stream',alertAssociation:{$exists:false},$or:expect.any(Array)}));
    expect(f.model.collection.updateOne.mock.calls[0][2]).toEqual({upsert:false});
    const value=await resolve(f.service);expect(RedisAlertPublisherMappingResultV1Schema.parse(value).data).toMatchObject({tenantId:tenant,brokerPublisherId:publisher,
      username,serviceClientId:'client-a',associationId:first.data.alertAssociationId,disposition:'mapping_only',runtimeAvailable:false});
    expect(value.data.username).not.toBe(value.data.brokerPublisherId);
    expect(RedisAlertPublisherMappingResultV1Schema.safeParse({data:{...value.data,runtimeAvailable:true}}).success).toBe(false);
  });
  it('returns one original association for parallel identical attach and rejects conflicting clients',async()=>{
    const f=h(),[a,b]=await Promise.all([attach(f.service),attach(f.service)]);
    expect(a.data.alertAssociationId).toBe(b.data.alertAssociationId);
    const g=h(),out=await Promise.allSettled([attach(g.service,body('a')),attach(g.service,body('b'))]);
    expect(out.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(out.filter(x=>x.status==='rejected')).toHaveLength(1);
  });
  it('refuses revoke or delete/recreate between client check and guarded CAS',async()=>{
    for(const change of ['revoke','recreate'] as const){const f=h();f.registry.requireTenantClient.mockImplementationOnce(async()=>{const current=f.get()!;f.set(change==='revoke'?{...current,status:'revoked'}:{...current,_id:'replacement'});});
      await expect(attach(f.service)).rejects.toThrow();expect(f.get()?.alertAssociation).toBeUndefined();}
  });
  it('fails closed for absent, foreign, revoked, expired, v1, stale generation, wrong stream or client',async()=>{
    for(const patch of [null,{tenantId:'foreign'},{status:'revoked'},{expiresAt:new Date(0)},{keySchema:'v1'},{producerGeneration:undefined},{allowedStreams:['img:stream']}] as const){const f=h();f.set(patch===null?null:{...f.get(),...patch});await expect(attach(f.service)).rejects.toThrow();expect(f.model.collection.updateOne).not.toHaveBeenCalled();}
    const f=h();f.registry.requireTenantClient.mockRejectedValueOnce(new Error('missing or deleted'));await expect(attach(f.service)).rejects.toThrow();
    await expect(f.service.attachAlertAssociation(tenant,publisher,body(),'system')).rejects.toThrow();
    await expect(f.service.attachAlertAssociation(tenant,publisher,{...body(),actorId:'admin'},'admin')).rejects.toThrow();
  });
  it('keeps mapping identity through rotation and revocation but resolves only while active',async()=>{
    const f=h(),original=(await attach(f.service)).data.alertAssociationId;
    await f.service.rotatePassword(tenant,publisher,'admin');expect((await resolve(f.service)).data.associationId).toBe(original);
    await f.service.revoke(tenant,publisher,'admin');await expect(resolve(f.service)).rejects.toThrow('redis_alert_mapping_unavailable');
    await f.service.reactivate(tenant,publisher,'admin');expect((await resolve(f.service)).data.associationId).toBe(original);
    await expect(f.service.resolveAlertMapping({tenantId:tenant,brokerPublisherId:publisher,producerGeneration:generation,
      sourceStreamKey:`tenant:${tenant}:publisher:${publisher}:analytics:stream`})).rejects.toThrow();
  });
  it('creates only an owner-issued association for an existing tenant client and named actor',async()=>{
    const f=h();f.set(null);const createBody={publisherId:publisher,displayName:'Broker',allowedStreams:['analytics:stream'],alertServiceClientId:'client-a'};
    const value=await f.service.create(tenant,createBody,'admin','bearer',hash(RedisAlertPublisherCreateBodyV1Schema.parse(createBody)));
    expect(value.data.publisher.alertServiceClientId).toBe('client-a');expect(value.data.publisher.alertAssociationId).toMatch(/^redis-alert:/);
    expect(f.registry.requireTenantClient).toHaveBeenCalledWith(tenant,'client-a');
    expect(f.authority.authorize.mock.calls[0][0]).toMatchObject({operation:'create',producerGeneration:f.get()?.producerGeneration,publisherId:publisher});
    const g=h();g.set(null);await expect(g.service.create(tenant,{publisherId:publisher,displayName:'Broker',allowedStreams:['analytics:stream'],alertAssociation:{},alertServiceClientId:'client-a'},'admin')).rejects.toThrow();
    await expect(g.service.create(tenant,{publisherId:publisher,displayName:'Broker',allowedStreams:['analytics:stream'],alertServiceClientId:'client-a'})).rejects.toThrow();
  });
  it('does not write when the fresh human authorization rejects and issues a nonce for every repeat',async()=>{
    const f=h();f.authority.authorize.mockRejectedValueOnce(new Error('unavailable'));
    await expect(attach(f.service)).rejects.toThrow();
    expect(f.model.collection.updateOne).not.toHaveBeenCalled();
    await attach(f.service);
    await attach(f.service);
    const first=f.authority.authorize.mock.calls[1][0] as any,second=f.authority.authorize.mock.calls[2][0] as any;
    expect(first.nonce).not.toBe(second.nonce);expect(first).toMatchObject({tenantId:tenant,publisherId:publisher,producerGeneration:generation,operation:'attach'});
  });
  it('refuses a changed canonical body hash before authorization or mutation',async()=>{
    const f=h();await expect(f.service.attachAlertAssociation(tenant,publisher,body(),'admin','bearer','0'.repeat(64))).rejects.toThrow();
    expect(f.authority.authorize).not.toHaveBeenCalled();expect(f.model.collection.updateOne).not.toHaveBeenCalled();
  });
  it('does not attach when revocation or replacement happens during human authorization',async()=>{
    for(const kind of ['revoked','replacement']){const f=h();f.authority.authorize.mockImplementationOnce(async()=>{
      const old=f.get()!;f.set(kind==='revoked'?{...old,status:'revoked'}:{...old,_id:'replacement'});return ()=>{};
    });await expect(attach(f.service)).rejects.toThrow();expect(f.get()?.alertAssociation).toBeUndefined();}
  });
  it('denies an expired authorization after the final awaited client recheck without a write',async()=>{
    const f=h();let now=0;f.authority.authorize.mockImplementationOnce(async()=>()=>{if(now>5000)throw new Error('stale');});
    f.registry.requireTenantClient.mockImplementationOnce(async()=>{}).mockImplementationOnce(async()=>{now=5001;});
    await expect(attach(f.service)).rejects.toThrow('stale');expect(f.model.collection.updateOne).not.toHaveBeenCalled();
    const g=h();g.set(null);let elapsed=0;g.authority.authorize.mockImplementationOnce(async()=>()=>{if(elapsed>5000)throw new Error('stale');});
    g.registry.requireTenantClient.mockImplementationOnce(async()=>{}).mockImplementationOnce(async()=>{elapsed=5001;});
    const createBody={publisherId:publisher,displayName:'Broker',allowedStreams:['analytics:stream'],alertServiceClientId:'client-a'};
    await expect(g.service.create(tenant,createBody,'admin','bearer',hash(RedisAlertPublisherCreateBodyV1Schema.parse(createBody)))).rejects.toThrow('stale');
    expect(g.model.create).not.toHaveBeenCalled();
  });
});
