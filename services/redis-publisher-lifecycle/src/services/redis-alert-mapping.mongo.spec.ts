import {createHash,randomUUID} from 'node:crypto';
import {createConnection,type Connection,type Model} from 'mongoose';
import {RedisPublisherAccessEntity,RedisPublisherAccessSchema} from '../models/redis-publisher-access.model';
import {RedisPublisherAccessService} from './redis-publisher-access.service';
import {RedisAlertPublisherCreateBodyV1Schema} from '@veyviz/shared/dist/domain/redis-publisher-input';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
const dbName=`veyviz_i4_mapping_${randomUUID().replace(/-/g,'')}`;
const owned=/^veyviz_i4_mapping_[a-f0-9]{32}$/;
const tenant='tenant-a',publisher='broker-a',generation='gen_a';
const body=(serviceClientId='client-a',expectedGeneration=generation)=>({serviceClientId,expectedGeneration});
const hash=(input:unknown)=>createHash('sha256').update(JSON.stringify(input)).digest('hex');
const source=()=>({tenantId:tenant,publisherId:publisher,displayName:'Broker',status:'active',username:'redis_tenant_broker_writer',
  producerGeneration:generation,keySchema:'v2',passwordSha256Hex:'a'.repeat(64),allowedStreams:['analytics:stream'],allowedCommands:['+xadd'],redisDb:0});

// Mongo is a disposable Cloud replica set. Human, client and audit calls are test stubs:
// these cases prove only persistence, CAS and current-record fences, not authorization.
(uri?describe:describe.skip)('Redis alert publisher mapping — real Mongo',()=>{
  let connection:Connection,model:Model<RedisPublisherAccessEntity>,service:RedisPublisherAccessService;
  let duringAuthorization:(()=>Promise<void>)|undefined;
  const client={requireTenantClient:jest.fn(async(_tenant:string,id:string)=>{if(!['client-a','client-b'].includes(id))throw new Error('missing client');})};
  const human={authorize:jest.fn(async()=>{if(duringAuthorization)await duringAuthorization();return ()=>{};})};
  const audit={record:jest.fn(async()=>undefined)};
  const attach=(id='client-a',gen=generation,scope=tenant)=>{const input=body(id,gen);return service.attachAlertAssociation(scope,publisher,input,'admin','fixture',hash(input));};
  const businessRows=()=>model.find({}).select({_id:1,tenantId:1,publisherId:1,status:1,producerGeneration:1,keySchema:1,expiresAt:1,allowedStreams:1,alertAssociation:1}).sort({_id:1}).lean();
  beforeAll(async()=>{
    if(!owned.test(dbName))throw new Error('Refusing non-fixture database');
    connection=await createConnection(uri!,{dbName,autoIndex:false,autoCreate:false}).asPromise();
    model=connection.model(RedisPublisherAccessEntity.name,RedisPublisherAccessSchema);
    if(model.collection.name!=='redis_publisher_access')throw new Error('Unowned fixture collection');
    await model.createCollection();await model.createIndexes();
    service=new RedisPublisherAccessService(model,audit as never,client as never,human as never);
  },60000);
  beforeEach(async()=>{duringAuthorization=undefined;jest.clearAllMocks();await model.deleteMany({});await model.create(source());});
  afterAll(async()=>{try{if(connection?.db&&owned.test(connection.name)){
    const actual=(await connection.db.listCollections({},{nameOnly:true}).toArray()).map(x=>x.name);
    if(actual.some(x=>x!=='redis_publisher_access'))throw new Error('Unexpected fixture collection');
    for(const name of actual)await connection.db.dropCollection(name);
    expect(await connection.db.listCollections({},{nameOnly:true}).toArray()).toEqual([]);
  }}finally{await connection?.close();}},60000);

  it('persists an immutable association through native CAS and exact repeat',async()=>{
    const first=await attach(),second=await attach();const row=await model.findOne({tenantId:tenant,publisherId:publisher}).lean();
    expect(first.data.alertAssociationId).toBe(second.data.alertAssociationId);
    expect(row?.alertAssociation).toMatchObject({version:1,associationId:first.data.alertAssociationId,serviceClientId:'client-a',producerGeneration:generation,sourceStream:'analytics:stream'});
    expect(human.authorize).toHaveBeenCalledTimes(2);
  });
  it('coalesces simultaneous identical attaches into the same stored identity',async()=>{
    let waiting=0;let release!:()=>void;const both=new Promise<void>(r=>{release=r;});
    duringAuthorization=async()=>{if(++waiting===2)release();await both;};
    const [a,b]=await Promise.all([attach(),attach()]);expect(a.data.alertAssociationId).toBe(b.data.alertAssociationId);
    expect((await model.findOne({tenantId:tenant,publisherId:publisher}).lean())?.alertAssociation?.associationId).toBe(a.data.alertAssociationId);
  });
  it('allows only one of two simultaneous conflicting client attaches',async()=>{
    let waiting=0;let release!:()=>void;const both=new Promise<void>(r=>{release=r;});
    duringAuthorization=async()=>{if(++waiting===2)release();await both;};
    const result=await Promise.allSettled([attach('client-a'),attach('client-b')]);
    expect(result.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(result.filter(x=>x.status==='rejected')).toHaveLength(1);
    expect(['client-a','client-b']).toContain((await model.findOne({tenantId:tenant,publisherId:publisher}).lean())?.alertAssociation?.serviceClientId);
    expect(await model.countDocuments({})).toBe(1);
  });
  it('does not attach after revocation, expiry or generation change during the authorization cut',async()=>{
    for(const update of [{status:'revoked'},{expiresAt:new Date(0)},{producerGeneration:'gen_other'}]){
      await model.deleteMany({});await model.create(source());
      let expected:unknown;duringAuthorization=async()=>{await model.collection.updateOne({tenantId:tenant,publisherId:publisher},{$set:update});expected=await businessRows();};
      await expect(attach()).rejects.toThrow();expect((await model.findOne({tenantId:tenant,publisherId:publisher}).lean())?.alertAssociation).toBeUndefined();
      expect(await businessRows()).toEqual(expected);expect(await model.countDocuments({})).toBe(1);
    }
  });
  it('does not upsert deleted rows or attach to replacement rows with the same natural key',async()=>{
    duringAuthorization=async()=>{await model.deleteMany({tenantId:tenant,publisherId:publisher});};
    await expect(attach()).rejects.toThrow();expect(await model.countDocuments({})).toBe(0);
    await model.create(source());let expected:unknown;duringAuthorization=async()=>{await model.deleteMany({tenantId:tenant,publisherId:publisher});await model.create(source());expected=await businessRows();};
    await expect(attach()).rejects.toThrow();expect(await model.countDocuments({})).toBe(1);
    expect((await model.findOne({tenantId:tenant,publisherId:publisher}).lean())?.alertAssociation).toBeUndefined();
    expect(await businessRows()).toEqual(expected);
  });
  it('rejects foreign tenant, stale generation, missing client and malformed existing association',async()=>{
    const before=await businessRows();
    await expect(attach('client-a',generation,'tenant-b')).rejects.toThrow();expect(await businessRows()).toEqual(before);
    await expect(attach('client-a','gen_other')).rejects.toThrow();expect(await businessRows()).toEqual(before);
    await expect(attach('missing')).rejects.toThrow();expect(await businessRows()).toEqual(before);expect(await model.countDocuments({})).toBe(1);
    await model.collection.updateOne({tenantId:tenant,publisherId:publisher},{$set:{alertAssociation:{version:1,associationId:'bad'}}});
    const malformed=await businessRows();await expect(attach()).rejects.toThrow();expect(await businessRows()).toEqual(malformed);
    expect(await model.countDocuments({})).toBe(1);
  });
  it('preserves measurement-only create and resolve without invoking alert authorization',async()=>{
    const result=await service.create(tenant,{publisherId:'measurement',displayName:'Measurement',allowedStreams:['analytics:measurements:v2'],measurementServiceClientId:'client-a'},'admin');
    const issued=result.data.publisher,stored=await model.findOne({tenantId:tenant,publisherId:'measurement'}).lean();
    expect(stored?.measurementAssociation).toMatchObject({serviceClientId:'client-a',producerGeneration:issued.producerGeneration});
    expect(stored?.alertAssociation).toBeUndefined();expect(human.authorize).not.toHaveBeenCalled();
    const route=await service.resolveMeasurementRoute({tenantId:tenant,publisherId:'measurement',producerGeneration:issued.producerGeneration,
      sourceStreamKey:`tenant:${tenant}:publisher:${issued.username}:analytics:measurements:v2`,sourceMessageId:'1-0'});
    expect(route.data).toMatchObject({tenantId:tenant,publisherId:'client-a',brokerPublisherId:'measurement'});
    await attach();expect((await model.findOne({tenantId:tenant,publisherId:publisher}).lean())?.measurementAssociation).toBeUndefined();
    const dual={publisherId:'dual',displayName:'Dual',allowedStreams:['analytics:stream','analytics:measurements:v2'],
      measurementServiceClientId:'client-a',alertServiceClientId:'client-b'};
    await service.create(tenant,dual,'admin','fixture',hash(RedisAlertPublisherCreateBodyV1Schema.parse(dual)));
    const both=await model.findOne({tenantId:tenant,publisherId:'dual'}).lean();
    expect(both?.measurementAssociation?.serviceClientId).toBe('client-a');expect(both?.alertAssociation?.serviceClientId).toBe('client-b');
    expect(human.authorize).toHaveBeenCalledTimes(2);
  });
});
