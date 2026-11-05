// Cloud-only actual policy owner/store, with synthetic Topology RPC transport.
import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {of} from 'rxjs';
import {POLICY_LOCATION_COMMANDS} from '@veyviz/contracts/dist/policy-location-v1';
import {ResponsePolicyOwner} from './response-policy.owner';
import {ResponsePolicyTopologyScope} from './response-policy.topology-scope';
import {MongoResponsePolicyStore,MongoResponsePolicyCatalog,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from './response-policy.store';
import {policyHash,type PolicyStore} from './response-policy.contract';
import {namedLocationFixture} from './response-policy-named-location.test-fixtures';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('named-location policy publication — actual Alerts owner transaction',()=>{
  const dbName=`i3_named_config_${randomUUID().replaceAll('-','')}`,oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  let connection:Connection,scope:ResponsePolicyTopologyScope,owner:ResponsePolicyOwner,fixture:ReturnType<typeof namedLocationFixture>;
  const rows=()=>connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  const request=(configure=false)=>({tenantId:'tenant',internalToken:'fixture-token',actorId:'operator',actorType:'user',permissionId:configure?'alerts.response_policies.configure':'alerts.response_policies.read',allowedCameraIds:['camera-a','camera-b']});
  beforeAll(async()=>{if(!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();});
  beforeEach(async()=>{
    await rows().deleteMany({});fixture=namedLocationFixture();scope=new ResponsePolicyTopologyScope();
    Reflect.set(scope,'client',{send:({cmd}:{cmd:string},payload:{registryId?:string})=>of(cmd===POLICY_LOCATION_COMMANDS.current?{data:{location:fixture.location,quality:'current_at_owner_snapshot'}}:{data:fixture.projections.get(payload.registryId!)}),close:()=>undefined});
    owner=new ResponsePolicyOwner(new MongoResponsePolicyStore(connection),new MongoResponsePolicyCatalog(connection),scope);
  });
  afterEach(async()=>scope.onModuleDestroy());
  afterAll(async()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;
    if(connection){try{if(connection.name!==dbName||!/^i3_named_config_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
  it('saves, reads and replays the exact published named policy with its complete private membership snapshot',async()=>{
    const payload={...request(true),policy:fixture.selected,expectedRevision:0,commandId:'publish'};
    const result=await owner.save(payload);expect(result.data.revision).toBe(1);
    expect((await owner.read({...request(),policyId:fixture.selected.policyId})).data).toEqual(fixture.selected);
    const retained=await rows().findOne({tenantId:'tenant',policyId:fixture.selected.policyId,kind:'i3.location-membership',key:'1'}).lean().exec();
    expect(retained?.data).toEqual({version:1,tenantId:'tenant',policyId:fixture.selected.policyId,policyRevision:1,policyHash:policyHash(fixture.selected),location:fixture.location});
    await expect(owner.save(payload)).resolves.toEqual(result);expect(await rows().countDocuments({kind:'i3.location-membership'})).toBe(1);
    expect(result).not.toHaveProperty('location');
  });
  it('pins unselected members too and denies a later read with scope limited to selected cameras',async()=>{
    fixture.selected.selectors=[fixture.selected.selectors[0]];fixture.selected.stages[0].condition={kind:'occurrence',selectorId:fixture.selected.selectors[0].id};
    await owner.save({...request(true),policy:fixture.selected,expectedRevision:0,commandId:'publish-subset'});
    const retained=await rows().findOne({kind:'i3.location-membership'}).lean().exec();expect(retained?.data.location.members).toHaveLength(2);
    await expect(owner.read({...request(),allowedCameraIds:['camera-a'],policyId:fixture.selected.policyId})).rejects.toThrow('response_policy_denied');
  });
  it('rolls publication and membership back together after the native revision append fails, then retries cleanly',async()=>{
    const underlying=new MongoResponsePolicyStore(connection);
    const failing:PolicyStore={transaction:(tenant,policyId,work)=>underlying.transaction(tenant,policyId,tx=>work({...tx,append:async(kind,key,data)=>{
      await tx.append(kind,key,data);if(kind==='revision')throw new Error('fixture_after_native_revision');
    }}))};
    const failedOwner=new ResponsePolicyOwner(failing,new MongoResponsePolicyCatalog(connection),scope);
    const payload={...request(true),policy:fixture.selected,expectedRevision:0,commandId:'rollback-publication'};
    await expect(failedOwner.save(payload)).rejects.toThrow('fixture_after_native_revision');
    expect(await rows().countDocuments({kind:{$in:['head','revision','command','i3.location-membership']}})).toBe(0);
    await expect(owner.save(payload)).resolves.toMatchObject({data:{revision:1}});expect(await rows().countDocuments({kind:'i3.location-membership'})).toBe(1);
  });
});
