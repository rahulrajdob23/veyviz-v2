import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {RuleMilestoneReceiptV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {ConfiguredPolicyRecovery} from './configured-policy-recovery';
import type {ConfiguredPolicyDecision} from './configured-policy-decision';
import type {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {ConfiguredPolicyProgress,type PolicyProgressIdentity} from './configured-policy-progress';
import {snapshotPolicyCandidatesInSession,type PolicyCandidateSnapshot} from './source-owner/notification-policy-manifest';
import {sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {locationKey,policyHash,type PolicyStore,type ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {fixture,milestone,policy,T0} from '../response-policy/response-policy.test-fixtures';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('configured policy progress — actual Mongo evaluator transaction',()=>{
  let connection:Connection,store:MongoResponsePolicyStore,progress:ConfiguredPolicyProgress,original:PolicyCandidateSnapshot,activeReceiptHash='f'.repeat(64);
  const input=milestone(),identity=(policyId='east-policy'):PolicyProgressIdentity=>({tenantId:'tenant',registryId:'camera-a',
    causalActionId:'source-causal',policyId,actionId:'configured-action',receiptHash:activeReceiptHash,decisionId:input.checkpoint.checkpointId,
    decisionHash:input.checkpoint.payloadHash,milestoneId:input.milestoneId,milestoneHash:input.payloadHash});
  const scope={tenantId:'tenant',policyId:sourceControlPolicyId('tenant')};
  const rows=()=>connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  const scoped=(policyId='east-policy',abort=false):PolicyStore=>({transaction:(tenant,selected,work)=>{
    if(tenant!=='tenant'||selected!==policyId)throw new Error('fixture_scope_conflict');
    return store.transaction(tenant,selected,async tx=>{const result=await progress.run(tx,identity(policyId),original,work);
      if(abort)throw new Error('injected_after_atomic_result');return result;});
  }});
  const service=(policyId='east-policy',abort=false)=>new ResponsePolicyService(scoped(policyId,abort),fixture().authority,undefined,undefined,()=>T0);
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName:`i3_policy_${randomUUID().replace(/-/g,'')}`}).asPromise();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    store=new MongoResponsePolicyStore(connection);progress=new ConfiguredPolicyProgress(connection);
  });
  afterAll(async()=>{if(connection){try{if(!/^i3_policy_[a-f0-9]{32}$/.test(connection.name))throw new Error('fixture_cleanup_scope');
    await connection.dropDatabase();}finally{await connection.close();}}});
  async function initialize(duration=false,secondHeld=false){
    activeReceiptHash='f'.repeat(64);
    await rows().deleteMany({}).exec();
    const p=policy();if(!duration)p.stages[0].condition={kind:'occurrence',selectorId:'crowd'};
    const owner=new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0);
    await owner.savePolicy(p,0,'admin','publish-east');
    const second={...p,policyId:'second-policy',...(secondHeld?{stages:policy().stages}:{})} satisfies ResponsePolicyV1;
    await owner.savePolicy(second,0,'admin','publish-second');
    original=await store.transaction('tenant','snapshot-reader',tx=>snapshotPolicyCandidatesInSession(rows(),tx.session!,'tenant','camera-a','source-causal'));
    await rows().create({...scope,kind:'i4.policy-candidates',key:'source-causal',data:original});
  }
  beforeEach(async()=>initialize());
  it('requires a versioned V2 trace at the existing atomic progress receipt boundary',async()=>{
    const {windowMs:unused,...base}=policy();void unused;
    const p=ResponsePolicyV2Schema.parse({...base,policyId:'v2-policy',schemaVersion:'responsePolicyV2',clear:'manual',location:{kind:'drawing',id:'drawing',siteId:'site',revision:'rev'},stages:[{
      ...base.stages[0],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'crowd'}}}]});
    await rows().create([{tenantId:'tenant',policyId:p.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId:'tenant',policyId:p.policyId,kind:'revision',key:'1',data:p}]);
    original=await store.transaction('tenant','snapshot-reader',tx=>snapshotPolicyCandidatesInSession(rows(),tx.session!,'tenant','camera-a','source-causal'));
    await rows().updateOne({...scope,kind:'i4.policy-candidates',key:'source-causal'},{$set:{data:original}});
    const state={id:'v2-case',tenantId:'tenant',policyId:p.policyId,revision:1,locationKey:locationKey(p.location),openedAt:T0,updatedAt:T0,
      status:'active',version:1,facts:[],stages:{},registryIds:['camera-a'],acknowledged:false,timerGeneration:1};
    const receipt={data:{contractVersion:input.contractVersion,status:'accepted',tenantId:input.tenantId,registryId:input.registryId,ruleId:input.ruleId,
      episodeId:input.episodeId,streamGeneration:input.streamGeneration,operationSequence:input.operationSequence,milestoneId:input.milestoneId,
      payloadHash:input.payloadHash,receivedThrough:input.operationSequence,appliedThrough:input.operationSequence}};
    const attempt=(versioned:boolean)=>store.transaction('tenant',p.policyId,tx=>progress.run(tx,identity(p.policyId),original,async wrapped=>{
      await wrapped.put('case',state.id,state);await wrapped.append('trace',`${state.id}:1`,{...(versioned?{schemaVersion:'responsePolicyV2'}:{}),at:T0,
        reasons:[{stageId:p.stages[0].id,state:'qualified',code:'matched',factIds:[]}]});return receipt;}));
    await expect(attempt(false)).rejects.toThrow('prepared_policy_progress_unavailable');
    expect(await rows().countDocuments({tenantId:'tenant',policyId:p.policyId,kind:'case'})).toBe(0);
    await expect(attempt(true)).resolves.toMatchObject({data:{status:'accepted'}});
    expect((await rows().findOne({...scope,kind:'i4.policy-progress-result','data.identity.policyId':p.policyId}).lean())?.data.disposition).toBe('evaluated');
  });
  it('does not classify a matching V2 rule as an unrelated SOURCE',async()=>{
    const {windowMs:unused,...base}=policy();void unused;
    const p=ResponsePolicyV2Schema.parse({...base,policyId:'v2-policy',schemaVersion:'responsePolicyV2',clear:'manual',location:{kind:'drawing',id:'drawing',siteId:'site',revision:'rev'},stages:[{
      ...base.stages[0],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'crowd'}}}],
      selectors:[{...base.selectors[0],ruleRevisions:[input.checkpoint.ruleRevisionId]}]});
    await rows().create([{tenantId:'tenant',policyId:p.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId:'tenant',policyId:p.policyId,kind:'revision',key:'1',data:p}]);
    original=await store.transaction('tenant','snapshot-reader',tx=>snapshotPolicyCandidatesInSession(rows(),tx.session!,'tenant','camera-a','source-causal'));
    await rows().updateOne({...scope,kind:'i4.policy-candidates',key:'source-causal'},{$set:{data:original}});
    const trace={schemaVersion:'responsePolicyV2',kind:'unrelated_source',tenantId:'tenant',policyId:p.policyId,policyRevision:1,policyHash:policyHash(p),
      registryId:'camera-a',sourceRuleId:input.ruleId,selectorRuleId:p.selectors[0].sourceId,milestoneId:input.milestoneId,milestoneHash:input.payloadHash};
    const receipt={data:{contractVersion:input.contractVersion,status:'accepted',tenantId:input.tenantId,registryId:input.registryId,ruleId:input.ruleId,
      episodeId:input.episodeId,streamGeneration:input.streamGeneration,operationSequence:input.operationSequence,milestoneId:input.milestoneId,
      payloadHash:input.payloadHash,receivedThrough:input.operationSequence,appliedThrough:input.operationSequence}};
    await store.transaction('tenant',p.policyId,tx=>progress.run(tx,identity(p.policyId),original,async wrapped=>{
      await wrapped.append('trace',`v2-unrelated:${policyHash([input.milestoneId,1])}`,trace);return receipt;}));
    expect((await rows().findOne({...scope,kind:'i4.policy-progress-result','data.identity.policyId':p.policyId}).lean())?.data.disposition).toBe('held');
  });
  it('commits actual case, trace, actionable and attributable result together; restart recovers one result',async()=>{
    expect((await service().acceptMilestone('east-policy',input,T0)).data.status).toBe('accepted');
    const result=await rows().findOne({...scope,kind:'i4.policy-progress-result'}).lean().exec();
    expect(result?.data.disposition).toBe('evaluated');
    expect(result?.data.policyRevision).toBe(1);
    expect(result?.data.writes.map((write:{kind:string})=>write.kind).sort()).toEqual(['actionable','case','trace']);
    progress=new ConfiguredPolicyProgress(connection);
    expect((await service().acceptMilestone('east-policy',input,T0)).data.status).toBe('duplicate');
    expect(await rows().countDocuments({tenantId:'tenant',kind:'case'})).toBe(1);
    expect(await rows().countDocuments({tenantId:'tenant',kind:'actionable'})).toBe(1);
    expect(await rows().countDocuments({...scope,kind:'i4.policy-progress-result'})).toBe(1);
    expect(await rows().countDocuments({...scope,kind:'i4.policy-progress-entry'})).toBe(1);
    expect((await rows().findOne({...scope,kind:'i4.policy-candidates',key:'source-causal'}).lean().exec())?.data).toEqual(original);
  });
  it('recognizes the first policy owned case mutation when evaluating the second original obligation',async()=>{
    await service().acceptMilestone('east-policy',input,T0);
    expect((await service('second-policy').acceptMilestone('second-policy',input,T0)).data.status).toBe('accepted');
    expect(await rows().countDocuments({...scope,kind:'i4.policy-progress-result','data.disposition':'evaluated'})).toBe(2);
    await expect(store.transaction('tenant','east-policy',tx=>progress.assertManifest(tx,identity(),original))).resolves.toBeTruthy();
    expect((await rows().findOne({...scope,kind:'i4.policy-candidates',key:'source-causal'}).lean().exec())?.data).toEqual(original);
  });
  it('rolls evaluator and journal writes back on an injected commit-path failure',async()=>{
    await expect(service('east-policy',true).acceptMilestone('east-policy',input,T0)).rejects.toThrow('injected_after_atomic_result');
    expect(await rows().countDocuments({tenantId:'tenant',kind:{$in:['case','trace','actionable','receipt','i4.policy-progress-result','i4.policy-progress-entry','i4.policy-progress-head']}})).toBe(0);
  });
  it('does not turn an accepted duration input with unknown coverage into a determinate evaluation',async()=>{
    await initialize(true);
    expect((await service().acceptMilestone('east-policy',input,T0)).data.status).toBe('accepted');
    expect((await rows().findOne({...scope,kind:'i4.policy-progress-result'}).lean().exec())?.data.disposition).toBe('held');
    expect(await rows().countDocuments({tenantId:'tenant',kind:'actionable'})).toBe(0);
  });
  it('rejects a result-only disposition change against the immutable accepted-but-held chain',async()=>{
    await initialize(true);await service().acceptMilestone('east-policy',input,T0);
    expect((await store.transaction('tenant','east-policy',tx=>progress.resultInSession(tx,identity(),original)))?.disposition).toBe('held');
    await rows().updateOne({...scope,kind:'i4.policy-progress-result'},{$set:{'data.disposition':'evaluated'}}).exec();
    await expect(store.transaction('tenant','east-policy',tx=>progress.resultInSession(tx,identity(),original))).rejects.toThrow('prepared_policy_progress_unavailable');
    await expect(service().acceptMilestone('east-policy',input,T0)).rejects.toThrow('prepared_policy_progress_unavailable');
  });
  it('does not reuse an otherwise valid result for another configured action or checkpoint',async()=>{
    await service().acceptMilestone('east-policy',input,T0);
    expect((await store.transaction('tenant','east-policy',tx=>progress.resultInSession(tx,identity(),original)))?.disposition).toBe('evaluated');
    await expect(store.transaction('tenant','east-policy',tx=>progress.resultInSession(tx,{...identity(),actionId:'other-action'},original)))
      .rejects.toThrow('prepared_policy_progress_unavailable');
    expect(await store.transaction('tenant','east-policy',tx=>progress.resultInSession(tx,{...identity(),decisionId:'other-checkpoint'},original))).toBeNull();
  });
  it('rejects unattributed case changes after a demonstrably valid original result',async()=>{
    await service().acceptMilestone('east-policy',input,T0);
    await expect(store.transaction('tenant','east-policy',tx=>progress.assertManifest(tx,identity(),original))).resolves.toBeTruthy();
    await store.transaction('tenant','east-policy',async tx=>{const current=await tx.latestCase(locationKey(policy().location));
      if(!current)throw new Error('fixture_case_missing');await tx.put('case',current.id,{...current,version:current.version+1});});
    await expect(store.transaction('tenant','second-policy',tx=>progress.assertManifest(tx,identity('second-policy'),original))).rejects.toThrow('prepared_policy_progress_unavailable');
  });
  // This authorizer is a structural test boundary, not proof of a Native predicate lease.
  it('accepts a structurally valid pending frame with the matching tracked trace',async()=>{
    await service().acceptMilestone('east-policy',input,T0);
    const beforeActionable=await rows().countDocuments({tenantId:'tenant',kind:'actionable'});
    const authorize=jest.fn(async()=>true);
    await expect(store.transaction('tenant','east-policy',tx=>progress.continueTimer(tx,identity(),original,async wrapped=>{
      const current=await wrapped.latestCase(locationKey(policy().location));
      if(!current)throw new Error('fixture_case_missing');
      const trace=await wrapped.get('trace',`${current.id}:${current.version}`);
      if(!trace)throw new Error('fixture_trace_missing');
      await wrapped.put('case',current.id,{...current,version:current.version+1});
      await wrapped.append('trace',`${current.id}:${current.version+1}`,trace);
      await expect(progress.assertManifest(wrapped,identity(),original)).resolves.toBeTruthy();
      expect(authorize).toHaveBeenCalledTimes(1);
      throw new Error('fixture_rollback_after_valid_frame');
    },authorize))).rejects.toThrow('fixture_rollback_after_valid_frame');
    expect(await rows().countDocuments({tenantId:'tenant',kind:'actionable'})).toBe(beforeActionable);
  });
  it.each(['untracked-other-case','tracked-row-bypass','foreign-chain','missing-trace','wrong-trace'] as const)(
    'refuses %s during a pending continuation without leaking a new action',async mode=>{
      await service().acceptMilestone('east-policy',input,T0);
      await expect(store.transaction('tenant','east-policy',tx=>progress.assertManifest(tx,identity(),original))).resolves.toBeTruthy();
      const beforeActionable=await rows().countDocuments({tenantId:'tenant',kind:'actionable'});
      const beforeEntries=await rows().countDocuments({...scope,kind:'i4.policy-progress-entry'});
      const structuralAuthorizer=jest.fn(async()=>true);
      await expect(store.transaction('tenant','east-policy',tx=>progress.continueTimer(tx,identity(),original,async wrapped=>{
        const current=await wrapped.latestCase(locationKey(policy().location));
        if(!current)throw new Error('fixture_case_missing');
        const trace=await wrapped.get('trace',`${current.id}:${current.version}`);
        if(!trace)throw new Error('fixture_trace_missing');
        await wrapped.put('case',current.id,{...current,version:current.version+1});
        if(mode!=='missing-trace')await wrapped.append('trace',`${current.id}:${current.version+(mode==='wrong-trace'?2:1)}`,trace);
        if(mode==='untracked-other-case')await tx.put('case','foreign-case',{...current,id:'foreign-case',version:1});
        if(mode==='tracked-row-bypass')await tx.put('case',current.id,{...current,version:current.version+2});
        await progress.assertManifest(wrapped,mode==='foreign-chain'?{...identity(),causalActionId:'foreign-causal'}:identity(),original);
      },structuralAuthorizer))).rejects.toThrow('prepared_policy_progress_unavailable');
      expect(await rows().countDocuments({tenantId:'tenant',kind:'actionable'})).toBe(beforeActionable);
      expect(await rows().countDocuments({...scope,kind:'i4.policy-progress-entry'})).toBe(beforeEntries);
    });
  it('revokes the pending frame after rollback even when the same session starts a new transaction',async()=>{
    await service().acceptMilestone('east-policy',input,T0);
    const beforeActionable=await rows().countDocuments({tenantId:'tenant',kind:'actionable'});
    const authorize=jest.fn(async()=>true),session=await connection.startSession();
    try{
      await expect(session.withTransaction(()=>store.inSession('tenant','east-policy',session,tx=>
        progress.continueTimer(tx,identity(),original,async wrapped=>{
          const current=await wrapped.latestCase(locationKey(policy().location));if(!current)throw new Error('fixture_case_missing');
          const trace=await wrapped.get('trace',`${current.id}:${current.version}`);if(!trace)throw new Error('fixture_trace_missing');
          await wrapped.put('case',current.id,{...current,version:current.version+1});
          await wrapped.append('trace',`${current.id}:${current.version+1}`,trace);
          await expect(progress.assertManifest(wrapped,identity(),original)).resolves.toBeTruthy();
          throw new Error('fixture_rollback_after_valid_frame');
        },authorize)))).rejects.toThrow('fixture_rollback_after_valid_frame');
      expect(authorize).toHaveBeenCalledTimes(1);
      await expect(session.withTransaction(()=>store.inSession('tenant','east-policy',session,async tx=>{
        const current=await tx.latestCase(locationKey(policy().location));if(!current)throw new Error('fixture_case_missing');
        const trace=await tx.get('trace',`${current.id}:${current.version}`);if(!trace)throw new Error('fixture_trace_missing');
        await tx.put('case',current.id,{...current,version:current.version+1});
        await tx.append('trace',`${current.id}:${current.version+1}`,trace);
        await progress.assertManifest(tx,identity(),original);
      }))).rejects.toThrow('prepared_policy_progress_unavailable');
      expect(authorize).toHaveBeenCalledTimes(1);
    }finally{await session.endSession();}
    expect(await rows().countDocuments({tenantId:'tenant',kind:'actionable'})).toBe(beforeActionable);
  });
  it('rejects actual withdrawal or a changed atomic entry after a valid baseline',async()=>{
    await service().acceptMilestone('east-policy',input,T0);
    await expect(store.transaction('tenant','east-policy',tx=>progress.assertManifest(tx,identity(),original))).resolves.toBeTruthy();
    await rows().updateOne({...scope,kind:'i4.policy-progress-entry'},{$set:{'data.receipt.data.milestoneId':'changed'}}).exec();
    await expect(store.transaction('tenant','east-policy',tx=>progress.assertManifest(tx,identity(),original))).rejects.toThrow('prepared_policy_progress_unavailable');
    await initialize();await service().acceptMilestone('east-policy',input,T0);
    const owner=new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0);
    await owner.withdraw('tenant','east-policy','admin',1);
    await expect(store.transaction('tenant','second-policy',tx=>progress.assertManifest(tx,identity('second-policy'),original))).rejects.toThrow('prepared_policy_progress_unavailable');
  });
  async function recoveryFixture(){
    const rule={ruleId:input.ruleId,ruleRevisionId:input.checkpoint.ruleRevisionId,ruleHash:`sha256:${'c'.repeat(64)}`};
    const body={version:1,actionId:'configured-action',tenantId:'tenant',registryId:'camera-a',sourceInstanceId:'source',frameEventId:'event-1',framePayloadHash:'a'.repeat(64),
      projectionSeq:1,projectionHash:'b'.repeat(64),calibrationVersion:1,
      assignment:{tenantId:'tenant',registryId:'camera-a',assignmentId:'assignment',measurementBindingIds:['binding'],publisherId:'publisher',installationRef:'installation',sessionEpoch:1,sourceInstanceId:'source',workGeneration:1,state:'active',expiresAt:'2030-01-01T00:00:00.000Z'},
      configuredAuthority:{contractVersion:'analytics.configured-rule-evaluation.v1',capabilityVersion:1,authorityRef:'configured',expiresAt:'2030-01-01T00:00:00.000Z'},
      bindings:[{measurementBindingId:'binding',authorityEventId:'authority',admitted:true,status:'current_applied',workGeneration:1}],obligations:[rule],
      completions:[{...rule,decisionId:input.checkpoint.checkpointId,decisionHash:input.checkpoint.payloadHash,result:'true',effectsHash:'d'.repeat(64)}],boundaryCompletions:[],effects:[],policyEvaluation:'not_performed'};
    const receipt=ConfiguredActionReceiptSchema.parse({...body,receiptHash:policyHash(body)});activeReceiptHash=receipt.receiptHash;
    const item={tenantId:'tenant',policyId:'i4-configured-detection:fixture',key:'original'};
    const join={actionId:receipt.actionId,receiptHash:receipt.receiptHash,sourceCausalActionId:'source-causal'};
    await rows().create([
      {...item,kind:'i4.configured-policy-pending',data:{status:'pending',join,nextIndex:1,policyIndex:0,retryCount:0,sawUnknown:false}},
      {...item,kind:'i4.configured-effect-pending',data:{status:'joined',join,candidate:{registryId:'camera-a',decisionId:input.checkpoint.checkpointId}}},
      {tenantId:'tenant',policyId:`i4-configured-intake:${policyHash(['tenant','camera-a',receipt.actionId])}`,kind:'i4.configured-action-intake',key:'receipt',data:{receipt}},
    ]);
    const run=jest.fn(async(_receipt:unknown,_decision:string,_source:unknown,policyId:string)=>service(policyId).acceptMilestone(policyId,input,T0));
    const policies={policyIds:async()=>['east-policy','second-policy'],run};
    const recovery=new ConfiguredPolicyRecovery(connection,{} as ConfiguredPolicyDecision,policies as unknown as PreparedPolicyMilestone);
    return {item,run,recovery,pending:()=>rows().findOne({...item,kind:'i4.configured-policy-pending'}).lean().exec()};
  }
  it('recovery checkpoints both actual evaluator results without claiming a configured reason cut',async()=>{
    const f=await recoveryFixture();
    expect(await f.recovery.reconcile(f.item)).toBe('advanced');expect(await f.recovery.reconcile(f.item)).toBe('advanced');
    const pending=await f.pending();expect(pending?.data.status).toBe('held');
    expect(pending?.data.reason).toBe('configured_policy_reason_cut_unavailable');expect(pending?.data.policyResults).toHaveLength(2);
    expect(f.run).toHaveBeenCalledTimes(2);expect(await rows().countDocuments({...scope,kind:'i4.source-only-cut'})).toBe(0);
  });
  it('recovery retains a strict unrelated V2 result alongside an evaluated sibling',async()=>{
    const {windowMs:unused,...base}=policy();void unused;
    const p=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',clear:'manual',location:{kind:'drawing',id:'drawing',siteId:'site',revision:'rev'},
      selectors:[{...base.selectors[0],sourceId:'other-rule',ruleRevisions:[input.checkpoint.ruleRevisionId],predicateIndex:0}],stages:[{...base.stages[0],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'crowd'}}}]});
    await rows().updateOne({tenantId:'tenant',policyId:p.policyId,kind:'revision',key:'1'},{$set:{data:p}});
    original=await store.transaction('tenant','snapshot-reader',tx=>snapshotPolicyCandidatesInSession(rows(),tx.session!,'tenant','camera-a','source-causal'));
    await rows().updateOne({...scope,kind:'i4.policy-candidates',key:'source-causal'},{$set:{data:original}});
    const f=await recoveryFixture();
    f.run.mockImplementation(async(_receipt:unknown,_decision:string,_source:unknown,policyId:string)=>{
      if(policyId!=='east-policy')return service(policyId).acceptMilestone(policyId,input,T0);
      const trace={schemaVersion:'responsePolicyV2',kind:'unrelated_source',tenantId:'tenant',policyId:p.policyId,policyRevision:1,policyHash:policyHash(p),
        registryId:'camera-a',sourceRuleId:input.ruleId,selectorRuleId:p.selectors[0].sourceId,milestoneId:input.milestoneId,milestoneHash:input.payloadHash};
      const receipt=RuleMilestoneReceiptV1Schema.parse({data:{contractVersion:input.contractVersion,status:'accepted',tenantId:input.tenantId,registryId:input.registryId,ruleId:input.ruleId,
        episodeId:input.episodeId,streamGeneration:input.streamGeneration,operationSequence:input.operationSequence,milestoneId:input.milestoneId,
        payloadHash:input.payloadHash,receivedThrough:input.operationSequence,appliedThrough:input.operationSequence}});
      return store.transaction('tenant',p.policyId,tx=>progress.run(tx,identity(p.policyId),original,async wrapped=>{
        await wrapped.append('trace',`v2-unrelated:${policyHash([input.milestoneId,1])}`,trace);return receipt;}));
    });
    expect(await f.recovery.reconcile(f.item)).toBe('advanced');expect(await f.recovery.reconcile(f.item)).toBe('advanced');
    expect((await f.pending())?.data.policyResults).toHaveLength(2);
    expect((await rows().findOne({...scope,kind:'i4.policy-progress-result','data.identity.policyId':p.policyId}).lean())?.data.disposition).toBe('not_applicable');
  });
  it('recovery retains a held sibling and skips only its already evaluated sibling on the next pass',async()=>{
    await initialize(false,true);const f=await recoveryFixture();
    await f.recovery.reconcile(f.item);await f.recovery.reconcile(f.item);
    expect((await f.pending())?.data.status).toBe('pending');expect((await f.pending())?.data.policyResults).toHaveLength(1);
    await f.recovery.reconcile(f.item);expect(f.run).toHaveBeenCalledTimes(2);
    await f.recovery.reconcile(f.item);expect(f.run).toHaveBeenCalledTimes(3);
    expect((await f.pending())?.data.status).toBe('pending');
  });
  it('recovery refuses a saved result whose action differs from the current pending join',async()=>{
    const f=await recoveryFixture();await f.recovery.reconcile(f.item);
    const pending=await f.pending();expect(pending?.data.policyResults).toHaveLength(1);
    const altered={...pending!.data.policyResults[0],identity:{...pending!.data.policyResults[0].identity,actionId:'other-action'}};
    await rows().updateOne({...f.item,kind:'i4.configured-policy-pending'},{$set:{'data.policyResults':[altered]}}).exec();
    expect(await f.recovery.reconcile(f.item)).toBe('held');expect(f.run).toHaveBeenCalledTimes(1);
  });
});
