import {randomUUID} from 'node:crypto';
import {createConnection,type ClientSession,type Connection} from 'mongoose';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
import {GENERIC_HTTP_TIME_CONTRACT} from './response-policy-v2-generic-admission';
import {GenericProducerTimeOwner} from './response-policy-v2-producer-time.owner';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI,dbName=`veyviz_generic_time_${randomUUID().replaceAll('-','')}`;
(uri?describe:describe.skip)('generic producer time profile owner',()=>{
  let connection:Connection,owner:GenericProducerTimeOwner;
  const identity={tenantId:'tenant-a',registryId:'camera-a',principalId:'client-a'};
  const first={version:GENERIC_HTTP_TIME_CONTRACT,configId:'producer-contract',configRevision:'r1',unit:'unix_epoch_milliseconds' as const,precisionMs:10,clockErrorMs:20,maxFutureSkewMs:100,maxAdmissionAgeMs:1000};
  const transact=async<T>(work:(session:ClientSession)=>Promise<T>)=>{const session=await connection.startSession();try{let value!:T;await session.withTransaction(async()=>{value=await work(session);});return value;}finally{await session.endSession();}};
  beforeAll(async()=>{if(!/^veyviz_generic_time_[a-f0-9]{32}$/.test(dbName))throw new Error('invalid fixture database');
    connection=await createConnection(uri!,{dbName}).asPromise();connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema);
    await connection.model(RESPONSE_POLICY_MODEL).init();owner=new GenericProducerTimeOwner(connection);});
  afterAll(async()=>{if(connection)try{if(connection.name!==dbName||!/^veyviz_generic_time_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture cleanup refused');
    await connection.dropDatabase();}finally{await connection.close();}});
  beforeEach(async()=>{await connection.model(RESPONSE_POLICY_MODEL).deleteMany({});});
  it('fences the current profile and retains its immutable revision after a change or disable',async()=>{
    expect(await transact(s=>owner.resolveNewInSession(s,identity))).toBeUndefined();expect(await owner.hasEnabledForCamera(identity.tenantId,identity.registryId)).toBe(false);
    await transact(s=>owner.writeInSession(s,identity,0,first,true));
    expect(await transact(s=>owner.resolveNewInSession(s,identity))).toEqual(first);expect(await transact(s=>owner.hasEnabledForCamera(identity.tenantId,identity.registryId,s))).toBe(true);
    expect(await owner.hasEnabledForCamera(identity.tenantId,'foreign-camera')).toBe(false);
    const next={...first,configRevision:'r2',clockErrorMs:30};await transact(s=>owner.writeInSession(s,identity,1,next,false));
    expect(await transact(s=>owner.resolveNewInSession(s,identity))).toBeUndefined();expect(await owner.hasEnabledForCamera(identity.tenantId,identity.registryId)).toBe(false);
    expect(await transact(s=>owner.matchesRetainedInSession(s,identity,first))).toBe(true);
    expect(await transact(s=>owner.matchesRetainedInSession(s,identity,{...first,clockErrorMs:21}))).toBe(false);
    expect(await transact(s=>owner.matchesRetainedInSession(s,{...identity,principalId:'other'},first))).toBe(false);
    await expect(transact(s=>owner.writeInSession(s,identity,1,{...first,configRevision:'r3'},true))).rejects.toThrow('generic_producer_time_revision_conflict');
  });
  it('rolls back a profile revision and rejects foreign-session use',async()=>{
    await expect(transact(async s=>{await owner.writeInSession(s,identity,0,first,true);throw new Error('rollback');})).rejects.toThrow('rollback');
    expect(await transact(s=>owner.resolveNewInSession(s,identity))).toBeUndefined();
    const session=await connection.startSession();try{await expect(owner.resolveNewInSession(session,identity)).rejects.toThrow('generic_producer_time_unavailable');}finally{await session.endSession();}
  });
  it('refuses a stale reader when the profile head changes',async()=>{
    await transact(s=>owner.writeInSession(s,identity,0,first,true));
    const old=await connection.startSession();try{old.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await connection.model(RESPONSE_POLICY_MODEL).findOne({tenantId:identity.tenantId,kind:'i3.generic-producer-time-head'}).session(old).lean().exec();
      await transact(s=>owner.writeInSession(s,identity,1,{...first,configRevision:'r2'},false));
      await expect(owner.resolveNewInSession(old,identity)).rejects.toThrow();await old.abortTransaction();
    }finally{if(old.inTransaction())await old.abortTransaction();await old.endSession();}
  },60000);
});
