import {randomUUID} from 'node:crypto';
import {createConnection,type ClientSession,type Connection} from 'mongoose';
import {policyHash} from './response-policy.contract';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import {genericProviderOperationHash} from '../notification-decisions/generic-provider-operation';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
const dbName=`veyviz_generic_camera_${randomUUID().replaceAll('-','')}`;
(uri?describe:describe.skip)('generic camera projection local transaction fence',()=>{
  let connection:Connection,projection:GenericCameraScopeProjection;
  const camera={tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a',cameraId:'camera-a',agentId:'agent-a'};
  const block={version:1 as const,tenantId:camera.tenantId,commandId:'command-1',requestHash:'c'.repeat(64),cohortDigest:'a'.repeat(64),members:[{registryId:camera.registryId,generation:1}]};
  const confirmation={...block,outcome:'applied' as const,members:[{...block.members[0],canonicalScope:camera,enabled:true,semanticHash:policyHash({...camera,enabled:true})}]};
  const use=(session:ClientSession)=>projection.usePolicyInSession(session,camera.tenantId,camera.registryId,camera.siteId,`camera-scope:${policyHash(camera)}`);
  const transact=async<T>(body:(session:ClientSession)=>Promise<T>)=>{
    const session=await connection.startSession();try{
      let value!:T;await session.withTransaction(async()=>{value=await body(session);});return value;
    }finally{await session.endSession();}
  };
  beforeAll(async()=>{
    if(!/^veyviz_generic_camera_[a-f0-9]{32}$/.test(dbName))throw new Error('invalid fixture database');
    connection=await createConnection(uri!,{dbName}).asPromise();
    connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);
    connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema);
    await connection.model(RESPONSE_POLICY_MODEL).init();projection=new GenericCameraScopeProjection(connection);
  });
  afterAll(async()=>{if(connection)try{
    if(connection.name!==dbName||!/^veyviz_generic_camera_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture cleanup refused');
    await connection.dropDatabase();
  }finally{await connection.close();}});
  beforeEach(async()=>{await connection.model(RESPONSE_POLICY_MODEL).deleteMany({});});
  it('creates a tombstone and prevents reordered messages from re-enabling a blocked camera',async()=>{
    await expect(transact(use)).rejects.toThrow();
    await expect(transact(s=>projection.confirmInSession(s,confirmation))).rejects.toThrow();
    expect((await transact(s=>projection.blockInSession(s,block))).members[0].state).toBe('blocked');
    await expect(transact(use)).rejects.toThrow();
    await transact(s=>projection.confirmInSession(s,confirmation));
    await expect(transact(s=>projection.confirmInSession(s,{...confirmation,outcome:'cancelled'}))).rejects.toThrow();
    expect((await transact(s=>projection.blockInSession(s,block))).members[0].state).toBe('confirmed');
    await transact(use);
    const newer={...block,commandId:'command-2',cohortDigest:'d'.repeat(64),members:[{registryId:camera.registryId,generation:2}]};
    await transact(s=>projection.blockInSession(s,newer));
    expect((await transact(s=>projection.confirmInSession(s,confirmation))).members[0].result).toBe('stale');
    await expect(transact(use)).rejects.toThrow();
    await transact(s=>projection.confirmInSession(s,{...newer,outcome:'applied',members:[{...newer.members[0],canonicalScope:null,enabled:false,semanticHash:policyHash({tenantId:camera.tenantId,registryId:camera.registryId,enabled:false})}]}));
    await expect(transact(use)).rejects.toThrow();
  });
  it('reads only the confirmed native camera snapshot without moving owner fences',async()=>{
    await transact(s=>projection.blockInSession(s,block));
    await transact(s=>projection.confirmInSession(s,confirmation));
    const identity={tenantId:camera.tenantId,kind:'i3.generic-camera-scope'};
    const rows=connection.model(RESPONSE_POLICY_MODEL);
    const generations=connection.model(AlertTriageGenerationEntity.name);
    const before=await rows.findOne(identity).lean().exec();
    const beforeWorkspace=await generations.findOne({tenantId:camera.tenantId}).lean().exec();
    await expect(transact(s=>projection.readCurrentScopeInSession(s,camera.tenantId,camera.registryId))).resolves.toEqual(camera);
    await expect(transact(s=>projection.readCurrentScopeInSession(s,'other-tenant',camera.registryId))).rejects.toThrow('generic_camera_scope_unavailable');
    expect(await rows.findOne(identity).lean().exec()).toEqual(before);
    expect(await generations.findOne({tenantId:camera.tenantId}).lean().exec()).toEqual(beforeWorkspace);
    await transact(s=>projection.blockInSession(s,{...block,commandId:'new-block',members:[{...block.members[0],generation:2}]}));
    await expect(transact(s=>projection.readCurrentScopeInSession(s,camera.tenantId,camera.registryId))).rejects.toThrow('generic_camera_scope_unavailable');
  });
  it('rolls back an aborted block and rejects a stale transaction snapshot',async()=>{
    await expect(transact(async s=>{await projection.blockInSession(s,block);throw new Error('abort');})).rejects.toThrow('abort');
    expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({})).toBe(0);
    await transact(s=>projection.blockInSession(s,block));await transact(s=>projection.confirmInSession(s,confirmation));
    const old=await connection.startSession();try{
      old.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await connection.model(RESPONSE_POLICY_MODEL).findOne({tenantId:camera.tenantId,kind:'i3.generic-camera-scope'}).session(old).lean().exec();
      await transact(s=>projection.blockInSession(s,{...block,commandId:'command-2',members:[{registryId:camera.registryId,generation:2}]}));
      await expect(use(old)).rejects.toThrow();await old.abortTransaction();
    }finally{if(old.inTransaction())await old.abortTransaction();await old.endSession();}
  },60000);
  it('withholds a newer block for admitted or indeterminate provider work until it is settled',async()=>{
    await transact(s=>projection.blockInSession(s,block));await transact(s=>projection.confirmInSession(s,confirmation));
    const rows=connection.model(RESPONSE_POLICY_MODEL),next={...block,commandId:'command-2',members:[{registryId:camera.registryId,generation:2}]};
    const binding={tenantId:camera.tenantId},base={version:2 as const,kind:'generic_provider' as const,tenantId:camera.tenantId,operationId:'attempt',cutHash:'b'.repeat(64),registryIds:[camera.registryId]};
    const operation={...base,inputHash:genericProviderOperationHash(base,binding)};
    await rows.create({tenantId:camera.tenantId,policyId:'source-control',kind:'i4.generic-provider-operation',key:'attempt',
      data:{state:'open',status:'executing',operation,providerExecution:{binding,bindingHash:policyHash(binding),cutHash:base.cutHash}}});
    await expect(transact(s=>projection.blockInSession(s,next))).rejects.toThrow('generic_camera_scope_unavailable');
    await rows.updateOne({tenantId:camera.tenantId,kind:'i4.generic-provider-operation',key:'attempt'},{$set:{'data.operation.registryIds':['foreign-camera']}});
    await expect(transact(s=>projection.blockInSession(s,next))).rejects.toThrow('generic_camera_scope_unavailable');
    await rows.updateOne({tenantId:camera.tenantId,kind:'i4.generic-provider-operation',key:'attempt'},{$set:{'data.operation.registryIds':[camera.registryId]}});
    await rows.updateOne({tenantId:camera.tenantId,kind:'i4.generic-provider-operation',key:'attempt'},{$set:{'data.state':'committed','data.status':'reconciliation'}});
    await expect(transact(s=>projection.blockInSession(s,next))).rejects.toThrow('generic_camera_scope_unavailable');
    await rows.updateOne({tenantId:camera.tenantId,kind:'i4.generic-provider-operation',key:'attempt'},{$set:{'data.status':'complete'}});
    expect((await transact(s=>projection.blockInSession(s,next))).members[0].state).toBe('blocked');
  });
});
