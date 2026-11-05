import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {of,Subject,throwError} from 'rxjs';
import {RuleActionableOperationV1Schema,ruleActionableOperationHash,ruleActionablePinHash,RULE_ACTIONABLE_PIN_COMMANDS} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {DeliveryJobEntity,DeliveryJobSchema} from '../models/delivery-job.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {decisionKey,occurrenceId,occurrencePolicyId,TriggerSchema} from './notification-decisions.contract';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
import {policy,milestone,milestoneFacts,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('prepared actionable operation — Mongo transaction and synthetic pin owner',()=>{
  let connection:Connection,owner:PreparedPolicyOperation;const dbName=`i4_pin_${randomUUID().replaceAll('-','')}`;
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldTokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const trigger=TriggerSchema.parse({version:1,tenantId:'tenant-a',causalActionId:'source-action',kind:'source_event',triggerEventId:'alert-a',registryIds:['camera-a']});
  const occurrence=occurrenceId(trigger),key=decisionKey('tenant-a',occurrence,'recipient-a','email');
  const records=()=>connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  const jobs=()=>connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);
  const operation=()=>{const partial={version:1 as const,tenantId:'tenant-a',operationId:'operation-a',inputHash:'0'.repeat(64),sourceCausalActionId:trigger.causalActionId,
    policyId:'policy-a',caseId:'case-a',notificationAttemptHash:ruleEpisodeHash(['i4-current-actionable','tenant-a',trigger.causalActionId,key]),
    heads:[{tenantId:'tenant-a',registryId:'camera-a',ruleId:'rule-a',episodeId:'episode-a',streamGeneration:1,decisionThrough:1,checkpointId:'checkpoint-a',checkpointHash:'a'.repeat(64)}]};
    return RuleActionableOperationV1Schema.parse({...partial,inputHash:ruleActionableOperationHash(partial)});};
  const pin=()=>{const op=operation(),issuedAt=Date.now(),value={version:1 as const,tenantId:op.tenantId,operationId:op.operationId,inputHash:op.inputHash,heads:op.heads,issuedAt,validUntil:issuedAt+60000,pinHash:'0'.repeat(64)};return {...value,pinHash:ruleActionablePinHash(value)};};
  const seed=async()=>{const scope={tenantId:'tenant-a',policyId:occurrencePolicyId(occurrence)};
    await records().create([{...scope,kind:'i4.intent',key:'head',data:{trigger,decisionKeys:[key]}},
      {...scope,kind:'i4.decision',key,data:{version:1,tenantId:'tenant-a',occurrenceId:occurrence,key,recipientKey:'recipient-a',channel:'email',payloadHash:'b'.repeat(64),status:'pending'}}]);};
  const installOwner=(send:unknown)=>Reflect.set(owner,'client',{send,close:()=>undefined});
  beforeAll(async()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();await connection.model(DeliveryJobEntity.name,DeliveryJobSchema).init();
    await records().collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});});
  beforeEach(async()=>{await records().deleteMany({});await jobs().deleteMany({});owner=new PreparedPolicyOperation(connection);await seed();});
  afterAll(async()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;
    if(oldTokenFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldTokenFile;
    if(connection){try{if(connection.name!==dbName||!/^i4_pin_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
  it('commits the actual decision and owner job with the operation terminal in one session',async()=>{
    const op=operation();installOwner(jest.fn(({cmd}:{cmd:string})=>cmd===RULE_ACTIONABLE_PIN_COMMANDS.acquire?of({data:pin()}):of({data:{version:1,tenantId:op.tenantId,operationId:op.operationId,inputHash:op.inputHash,terminal:'committed'}})));
    await owner.enroll(op,key);const proof=await owner.acquire(op),session=await connection.startSession();
    try{await session.withTransaction(async()=>owner.consumeInSession(session,op,proof,key,async()=>{
      await records().updateOne({tenantId:'tenant-a',policyId:occurrencePolicyId(occurrence),kind:'i4.decision',key},{$set:{'data.status':'admitting'}},{session});
      await jobs().create([{tenantId:'tenant-a',sourceDomain:'alerts',sourceId:key,idempotencyKey:key,recipientHash:'r',recipientMasked:'masked',recipientResolvedAt:new Date(),recipientLabel:'fixture',channel:'email',provider:'smtp',status:'queued',expiresAt:new Date(Date.now()+60000),i4Reference:{decisionKey:key},payload:{notificationDecision:{occurrenceId:occurrence,recipientKey:'recipient-a',payloadHash:'b'.repeat(64)}}}],{session});
    }));}finally{await session.endSession();}
    expect((await owner.status(op)).data?.status).toBe('committed');expect(await jobs().countDocuments({tenantId:'tenant-a',sourceId:key})).toBe(1);
    await owner.release(op);expect((await owner.status(op)).data?.status).toBe('committed');
  });
  it('reuses the exact issued proof after an actual Mongo write conflict and driver retry',async()=>{
    const op=operation();installOwner(jest.fn(()=>of({data:pin()})));await owner.enroll(op,key);const proof=await owner.acquire(op);
    const holder=await connection.startSession(),consumer=await connection.startSession();
    const generations=connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    const original=generations.findOneAndUpdate.bind(generations);let conflict=false,attempts=0;
    const spy=jest.spyOn(generations,'findOneAndUpdate').mockImplementation(((...args:unknown[])=>{
      const query=Reflect.apply(original,generations,args),execute=query.exec.bind(query);
      query.exec=async(...execArgs:unknown[])=>{try{return await Reflect.apply(execute,query,execArgs);}catch(error){
        const failure=error as {code?:number;hasErrorLabel?:(label:string)=>boolean};
        if(!conflict&&failure.code===112&&failure.hasErrorLabel?.('TransientTransactionError')){
          conflict=true;await holder.commitTransaction();
        }
        throw error;
      }};return query;
    }) as never);
    try{
      holder.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await generations.updateOne({tenantId:'tenant-a'},{$inc:{concurrencyVersion:1}},{session:holder});
      await consumer.withTransaction(async()=>{attempts++;return owner.consumeInSession(consumer,op,proof,key,async()=>{
        await records().updateOne({tenantId:'tenant-a',policyId:occurrencePolicyId(occurrence),kind:'i4.decision',key},{$set:{'data.status':'admitting'}},{session:consumer});
        await jobs().create([{tenantId:'tenant-a',sourceDomain:'alerts',sourceId:key,idempotencyKey:key,recipientHash:'r',recipientMasked:'masked',recipientResolvedAt:new Date(),recipientLabel:'fixture',channel:'email',provider:'smtp',status:'queued',expiresAt:new Date(Date.now()+60000),i4Reference:{decisionKey:key},payload:{notificationDecision:{occurrenceId:occurrence,recipientKey:'recipient-a',payloadHash:'b'.repeat(64)}}}],{session:consumer});
      });});
      expect(conflict).toBe(true);expect(attempts).toBeGreaterThanOrEqual(2);
      expect((await owner.status(op)).data?.status).toBe('committed');expect(await jobs().countDocuments({tenantId:'tenant-a',sourceId:key})).toBe(1);
    }finally{
      spy.mockRestore();if(holder.inTransaction())await holder.abortTransaction();await holder.endSession();await consumer.endSession();
    }
  },30000);
  it('aborts before a late acquire and cannot consume or resurrect the terminal operation',async()=>{
    const op=operation(),late=new Subject<unknown>();let markSent!:()=>void;const sent=new Promise<void>(resolve=>{markSent=resolve;});
    installOwner(jest.fn(({cmd}:{cmd:string})=>{if(cmd===RULE_ACTIONABLE_PIN_COMMANDS.acquire){markSent();return late;}return of({data:{version:1,tenantId:op.tenantId,operationId:op.operationId,inputHash:op.inputHash,terminal:'aborted'}});}));
    await owner.enroll(op,key);const pending=owner.acquire(op);await sent;await owner.abort(op);late.next({data:pin()});late.complete();const proof=await pending;
    const session=await connection.startSession();try{await expect(session.withTransaction(()=>owner.consumeInSession(session,op,proof,key,async()=>undefined))).rejects.toThrow('prepared_policy_operation_unavailable');}finally{await session.endSession();}
    expect((await owner.status(op)).data?.status).toBe('aborted');expect(await jobs().countDocuments({})).toBe(0);await owner.release(op);
  });
  it('rolls back a failed enqueue and rejects a different tenant or forged pin',async()=>{
    const op=operation();installOwner(jest.fn(()=>of({data:pin()})));await owner.enroll(op,key);const proof=await owner.acquire(op);
    const session=await connection.startSession();try{await expect(session.withTransaction(()=>owner.consumeInSession(session,op,proof,key,async()=>{
      await jobs().create([{tenantId:'tenant-a',sourceDomain:'alerts',sourceId:key,idempotencyKey:key,recipientHash:'r',recipientMasked:'masked',recipientResolvedAt:new Date(),recipientLabel:'fixture',channel:'email',provider:'smtp',status:'queued',expiresAt:new Date(Date.now()+60000),i4Reference:{decisionKey:key},payload:{notificationDecision:{occurrenceId:occurrence,recipientKey:'recipient-a',payloadHash:'b'.repeat(64)}}}],{session});
      throw new Error('fixture-write-failed');}))).rejects.toThrow('fixture-write-failed');}finally{await session.endSession();}
    expect((await owner.status(op)).data?.status).toBe('open');await expect(owner.status({...op,tenantId:'other'})).resolves.toEqual({data:null});
    const foreign=await connection.startSession();try{await expect(foreign.withTransaction(()=>owner.consumeInSession(foreign,op,pin(),key,async()=>undefined))).rejects.toThrow('prepared_policy_operation_unavailable');}finally{await foreign.endSession();}
    expect(await jobs().countDocuments({})).toBe(0);
  });
  it('denies a real trigger whose requested pin names a foreign camera',async()=>{
    const original=operation(),changed={...original,heads:[{...original.heads[0],registryId:'foreign-camera'}]};
    const foreign={...changed,inputHash:ruleActionableOperationHash(changed)};
    await expect(owner.enroll(foreign,key)).rejects.toThrow('prepared_policy_operation_unavailable');
    expect((await owner.status(foreign)).data).toBeNull();expect(await jobs().countDocuments({})).toBe(0);
  });
  it('persists abort before release and recovers the release obligation after an owner error',async()=>{
    const op=operation();let attempts=0;
    installOwner(jest.fn(()=>++attempts===1?throwError(()=>new Error('fixture-release-unavailable')):
      of({data:{version:1,tenantId:op.tenantId,operationId:op.operationId,inputHash:op.inputHash,terminal:'aborted'}})));
    await owner.enroll(op,key);await expect(owner.recover(op)).rejects.toThrow('fixture-release-unavailable');
    expect((await owner.status(op)).data?.status).toBe('aborted');
    const retained=await records().findOne({tenantId:op.tenantId,kind:'i4.actionable-operation',key:op.operationId}).lean().exec();
    expect(retained?.data?.releasePending).toBe(true);
    await owner.recover(op);
    expect((await records().findOne({tenantId:op.tenantId,kind:'i4.actionable-operation',key:op.operationId}).lean().exec())?.data?.releasePending).toBe(false);
    expect(await jobs().countDocuments({})).toBe(0);
  });
  it('uses the admitted due index to advance a bounded 32-row recovery page',async()=>{
    installOwner(jest.fn((_pattern:{cmd:string},request:{tenantId:string;operationId:string;inputHash:string;terminal:string})=>
      of({data:{version:1,tenantId:request.tenantId,operationId:request.operationId,inputHash:request.inputHash,terminal:request.terminal}})));
    for(let index=0;index<33;index++){
      const initial={...operation(),operationId:`operation-${index}`},next={...initial,inputHash:ruleActionableOperationHash(initial)};
      await owner.enroll(next,key);
    }
    await records().updateMany({tenantId:'tenant-a',kind:'i4.actionable-operation'},{$set:{'data.nextAttemptAt':0}});
    expect(await owner.recoverPage()).toBe(true);
    expect(await records().countDocuments({tenantId:'tenant-a',kind:'i4.actionable-operation','data.status':'complete'})).toBe(32);
    expect(await owner.recoverPage()).toBe(false);
    expect(await records().countDocuments({tenantId:'tenant-a',kind:'i4.actionable-operation','data.status':'complete'})).toBe(33);
  },30000);
  it('fails closed rather than creating a missing recovery index',async()=>{
    const op=operation();await owner.enroll(op,key);
    await records().collection.dropIndex(I4_PENDING_INDEX);
    try{
      await expect(owner.recoverPage()).rejects.toThrow('prepared_policy_operation_unavailable');
      expect((await owner.status(op)).data?.status).toBe('open');
      expect((await records().collection.indexes()).some(index=>index.name===I4_PENDING_INDEX)).toBe(false);
    }finally{await records().collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});}
  });
  it('enrolls only the exact active due timer case and never accepts a changed snapshot',async()=>{
    const selected=policy(),fact=milestoneFacts(milestone(),selected)[0].fact,dueAt=Date.now()-1000;
    const state={id:'case-timer',tenantId:'tenant',policyId:selected.policyId,revision:1,version:2,timerGeneration:3,
      status:'active',dueAt,facts:[fact]};
    await records().create([{tenantId:'tenant',policyId:selected.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId:'tenant',policyId:selected.policyId,kind:'revision',key:'1',data:selected},
      {tenantId:'tenant',policyId:selected.policyId,kind:'case',key:state.id,data:state},
      {tenantId:'tenant',policyId:selected.policyId,kind:'i3.timer-due',key:state.id,data:{version:1,tenantId:'tenant',policyId:selected.policyId,
        caseId:state.id,caseVersion:2,timerGeneration:3,dueAt,attemptGeneration:0,status:'pending',nextAttemptAt:dueAt}}]);
    const cut=fact.checkpoint!,heads=[{tenantId:fact.tenantId,registryId:fact.registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,
      streamGeneration:cut.streamGeneration,decisionThrough:cut.decisionThrough,checkpointId:cut.id,checkpointHash:cut.hash}];
    const partial={version:1 as const,purpose:'policy_timer' as const,tenantId:'tenant',operationId:'timer-1',inputHash:'0'.repeat(64),
      policyId:selected.policyId,policyRevision:1,policyHash:policyHash(selected),caseId:state.id,caseVersion:2,timerGeneration:3,dueAt,attemptGeneration:0,
      factSnapshotHash:policyHash(state.facts),heads};
    const operation={...partial,inputHash:ruleActionableOperationHash(partial)};
    const dueScope={tenantId:'tenant',policyId:selected.policyId,kind:'i3.timer-due',key:state.id};
    await records().updateOne(dueScope,{$unset:{'data.attemptGeneration':1}});
    await expect(owner.enrollTimer(operation)).rejects.toThrow('prepared_policy_operation_unavailable');
    await records().updateOne(dueScope,{$set:{'data.attemptGeneration':0}});
    expect(await owner.enrollTimer(operation)).toBe('open');
    expect((await owner.status(operation)).data?.operation).toEqual(operation);
    const foreign={...partial,tenantId:'foreign',operationId:'timer-foreign',heads:heads.map(value=>({...value,tenantId:'foreign'}))};
    await expect(owner.enrollTimer({...foreign,inputHash:ruleActionableOperationHash(foreign)})).rejects.toThrow('prepared_policy_operation_unavailable');
    await records().updateOne({tenantId:'tenant',policyId:selected.policyId,kind:'case',key:state.id},{$inc:{'data.timerGeneration':1}});
    const changed={...partial,operationId:'timer-2'};const invalid={...changed,inputHash:ruleActionableOperationHash(changed)};
    await expect(owner.enrollTimer(invalid)).rejects.toThrow('prepared_policy_operation_unavailable');
    expect((await owner.status(invalid)).data).toBeNull();
    await owner.abort(operation);
    installOwner(jest.fn(()=>of({data:{version:1,tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash,terminal:'aborted'}})));
    await owner.release(operation);
    await expect(owner.advanceTimerSlot(operation)).rejects.toThrow('prepared_policy_operation_unavailable');
    expect((await owner.status(operation)).data?.status).toBe('aborted');
    expect(await records().countDocuments({tenantId:'tenant',kind:'i4.actionable-operation','data.releasePending':true})).toBe(0);
  });

});
