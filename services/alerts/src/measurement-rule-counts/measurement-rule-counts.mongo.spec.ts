// Cloud-only real owner transactions. Fixture authority/readiness/effect ports are not live issuer proof.
import {createConnection,type Connection,type Schema} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AppService} from '../app.service';
import {CountReaderAdmissionSchema,CountReaderCompatibilityOwner} from '../response-policy/count-reader-compatibility.owner';
import {ConfiguredCountReaderReleaseAuthority} from '../response-policy/count-reader-release.authority';
import {SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../models/alerts-incident-journal.model';
import {AlertsIncidentChangeEntity,AlertsIncidentChangeSchema,AlertsIncidentChangeCursorEntity,AlertsIncidentChangeCursorSchema} from '../models/alerts-incident-change.model';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {AlertsIncidentChangesService} from '../services/alerts-incident-changes.service';
import {AlertTypesService} from '../services/alert-types.service';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema,AlertsOutboxStore} from '../workflow/alerts-outbox.store';
// Root integrates I3 c67e24e9 before running this selector; use its actual same-owner store, not a substitute schema.
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../response-policy/response-policy.store';
import {MeasurementRuleCountsService} from './measurement-rule-counts.service';
import {countScope,scopeKey,verifyDecision,materializerInputs,type CountAuthority,type CountEffectOwner,type CountStore,type CountHead,type CountMaterializer} from './measurement-rule-counts.contract';
import {decision,milestone,page,fixtureScope,effectOf} from './measurement-rule-counts.test-fixtures';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo D4 intake/count crash and replay (fixture trusted ports)',()=>{
  let connection:Connection,store:MongoResponsePolicyStore,owner:AppService,materializer:CountMaterializer;
  const dbName=`d4_count_${randomUUID().replaceAll('-','')}`,model=(name:string)=>connection.model<Record<string,any>>(name);
  const authority:CountAuthority={verify:async leaf=>({version:1,...countScope(leaf),milestoneId:leaf.milestoneId,payloadHash:leaf.payloadHash,
    authorityRef:'fixture-owner-authority',validUntil:Date.now()+60000}),assertInSession:async()=>true};
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName}).asPromise();
    const hello=await connection.db!.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('D4 count requires transactional Mongo');
    const incident=AlertIncidentSchema;
    for(const [name,schema] of [[AlertEntity.name,AlertSchema],[AlertIncidentEntity.name,incident],[AlertTypeEntity.name,AlertTypeSchema],
      [AlertTriageGenerationEntity.name,AlertTriageGenerationSchema],[AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema],
      [AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema],[AlertsIncidentChangeEntity.name,AlertsIncidentChangeSchema],
      [AlertsIncidentChangeCursorEntity.name,AlertsIncidentChangeCursorSchema],[ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema],
      [RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema]] as const)await connection.model<Record<string,any>>(name,schema as Schema).init();
    store=new MongoResponsePolicyStore(connection);
    owner=Object.assign(Object.create(AppService.prototype),{alertModel:model(AlertEntity.name),incidentModel:model(AlertIncidentEntity.name),
      triageGenerationModel:model(AlertTriageGenerationEntity.name),alertTypes:new AlertTypesService(model(AlertTypeEntity.name) as never),
      incidentJournal:new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never,model(AlertsIncidentJournalCursorEntity.name) as never),
      incidentChanges:new AlertsIncidentChangesService(model(AlertsIncidentChangeEntity.name) as never,model(AlertsIncidentChangeCursorEntity.name) as never,model(AlertEntity.name) as never),
      notifier:{notify:jest.fn(()=>{throw new Error('No notifier may run inside count transaction');})},logger:{warn:jest.fn(),log:jest.fn()}}) as AppService;
    materializer=owner.measurementRuleCountMaterializer({assertInSession:async()=>true});
  },30000);
  beforeEach(async()=>{
    for(const registered of Object.values(connection.models))await registered.deleteMany({});
    await connection.collection('alerts_daily').deleteMany({});
    await model(AlertTypeEntity.name).create({tenantId:'tenant-a',key:'open-another-checkout',label:'Open another checkout',category:'operational',defaultSeverity:'high',enabled:true});
  });
  afterAll(async()=>{await connection?.close();});
  const head=()=>store.transaction(fixtureScope.tenantId,scopeKey(fixtureScope),tx=>tx.get<CountHead>('count_progress','head'));

  it('materializes only the controlled camera on normal recovery and holds it after confirmed revoke',async()=>{
    const keys=['INTERNAL_SERVICE_TOKEN','INTERNAL_SERVICE_TOKEN_FILE','D4_COUNT_READER_PERMIT','D4_COUNT_READER_COHORT','D4_COUNT_READER_CAPABILITY_SCOPE'] as const,prior=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
    try{
      process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;const tenant='tenant-a',digest=`sha256:${'a'.repeat(64)}`,proofHash='b'.repeat(64),images=Object.fromEntries(['alerts-service','analytics-service','topology-service','api-gateway','web','redis-publisher-lifecycle-service','device-identity-service','signaling','tenancy-service','iam-service'].map(key=>[key,digest]));
      const cohortBody={sourceRevision:'1'.repeat(40),helmRevision:4,images,chartDigest:digest,valuesHash:proofHash},cohort={...cohortBody,cohortId:ruleEpisodeHash(cohortBody)},drain={version:1,tenantId:tenant,prepareId:'controlled-source',writerGeneration:3,throughJournalRevision:7,quiescedAt:100},partition={tenantId:tenant,policyId:sourceControlPolicyId(tenant)};
      await model(RESPONSE_POLICY_MODEL).create([{...partition,kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:3,throughJournalRevision:7,prepareId:drain.prepareId,drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},{...partition,kind:SOURCE_DRAIN_KIND,key:drain.prepareId,data:drain}]);
      const capabilityQualification={version:1 as const,kind:'installed_reader_capability_qualification' as const,reference:{ref:'fixture-probe',hash:proofHash},tenantId:tenant,registryIds:['camera-a']},body={version:1 as const,tenantId:tenant,admissionId:'controlled-count-admission',generation:1,mode:'controlled_detection_rows_v1' as const,cohort,qualification:{ref:'fixture-qualification',hash:proofHash},capabilityQualification,source:{prepareId:drain.prepareId,writerGeneration:3,throughJournalRevision:7,drainReceiptHash:ruleEpisodeHash(drain)},issuedAt:100},admission=CountReaderAdmissionSchema.parse({...body,bodyHash:ruleEpisodeHash(body)});if(admission.mode!=='controlled_detection_rows_v1')throw new Error('fixture_controlled_mode');
      const permitId=randomUUID(),continuity={version:2,cohortId:cohort.cohortId,predecessor:{helmRevision:4,sourceRevision:cohort.sourceRevision},successor:{helmRevision:5,sourceRevision:cohort.sourceRevision},permitId,tenantId:tenant,admissionId:admission.admissionId,generation:1,qualification:admission.qualification,capabilityQualification:capabilityQualification.reference};process.env.D4_COUNT_READER_COHORT=JSON.stringify(cohort);process.env.D4_COUNT_READER_CAPABILITY_SCOPE=JSON.stringify({tenantId:tenant,registryIds:['camera-a']});process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId,expiresAt:Date.now()+60000,action:'admit',admission,continuity});
      const readiness=new CountReaderCompatibilityOwner(connection,new ConfiguredCountReaderReleaseAuthority(connection)),ctx={internalToken:'fixture-token',request:{version:1,tenantId:tenant,permitId,admissionId:admission.admissionId,generation:1,action:'admit'}};expect(await readiness.admit(admission,ctx)).toEqual({status:'admitted'});
      const scopeB={...fixtureScope,registryId:'camera-b',episodeId:'ep-camera-controlled-b'},a=decision(1,'open','true',1,fixtureScope),b=decision(1,'open','true',1,scopeB),la=milestone(a,1,'opened'),lb=milestone(b,1,'opened'),later=decision(2,'observe','true',2,fixtureScope),laterLeaf=milestone(later,2),effects:CountEffectOwner={page:async request=>request.registryId==='camera-b'?page(lb,[b],0):request.throughDecision===2?page(laterLeaf,[later],1):page(la,[a],0)},real=owner.measurementRuleCountMaterializer(readiness),service=new MeasurementRuleCountsService(store,authority,effects,real);
      await service.accept(la,{});await service.reconcile(fixtureScope);await service.accept(la,{});await service.reconcile(fixtureScope);expect(await model(AlertEntity.name).countDocuments({id:effectOf(a).detectionId})).toBe(1);
      await service.accept(lb,{});await service.reconcile(scopeB);expect(await model(AlertEntity.name).countDocuments({id:effectOf(b).detectionId})).toBe(0);const bProgress=await store.transaction(tenant,scopeKey(scopeB),tx=>tx.get<{status?:string}>('count_progress',lb.milestoneId));expect(bProgress?.status).not.toBe('complete');
      const nextId=randomUUID(),nextBody={...body,admissionId:'forbidden-before-revoke',generation:2},nextAdmission=CountReaderAdmissionSchema.parse({...nextBody,bodyHash:ruleEpisodeHash(nextBody)}),nextContinuity={...continuity,permitId:nextId,admissionId:nextBody.admissionId,generation:2,predecessor:{helmRevision:5,sourceRevision:cohort.sourceRevision},successor:{helmRevision:6,sourceRevision:cohort.sourceRevision}};process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId:nextId,expiresAt:Date.now()+60000,action:'admit',admission:nextAdmission,continuity:nextContinuity});await expect(readiness.admit(nextAdmission,{internalToken:'fixture-token',request:{version:1,tenantId:tenant,permitId:nextId,admissionId:nextBody.admissionId,generation:2,action:'admit'}})).rejects.toThrow();
      const revokeId=randomUUID(),revocation={version:1 as const,tenantId:tenant,commandId:'controlled-revoke',expectedGeneration:1,admissionId:admission.admissionId,admissionHash:admission.bodyHash},revokeContinuity={...continuity,permitId:revokeId,predecessor:{helmRevision:5,sourceRevision:cohort.sourceRevision},successor:{helmRevision:6,sourceRevision:cohort.sourceRevision}};process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId:revokeId,expiresAt:Date.now()+60000,action:'revoke',revocation,continuity:revokeContinuity});expect(await readiness.revoke(revocation,{internalToken:'fixture-token',request:{version:1,tenantId:tenant,permitId:revokeId,admissionId:admission.admissionId,generation:1,action:'revoke',commandId:revocation.commandId}})).toEqual({status:'revoked'});
      await service.accept(laterLeaf,{});await service.reconcile(fixtureScope);expect(await model(AlertEntity.name).countDocuments({id:effectOf(later).detectionId})).toBe(0);
    }finally{for(const key of keys){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}}
  });

  it('commits both primary obligations before held ACK; failed primary transaction leaves neither obligation nor business facts',async()=>{
    const item=decision(1,'open','true',1),leaf=milestone(item,1,'opened');
    const failed:CountStore={transaction:(tenant,scope,work)=>store.transaction(tenant,scope,tx=>work({...tx,append:async(kind,key,data)=>{
      if(kind==='policy_dispatch')throw new Error('crash before second obligation');await tx.append(kind,key,data);}}))};
    await expect(new MeasurementRuleCountsService(failed,authority).accept(leaf,{})).rejects.toMatchObject({status:503});
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:{$in:['milestone_input','count_progress','policy_dispatch']}})).toBe(0);
    expect(await model(AlertEntity.name).countDocuments()).toBe(0);
    let lose=true,lostPrimaryReply=false;const unknown:CountStore={transaction:async(tenant,scope,work)=>{const value=await store.transaction(tenant,scope,work);
      if(lose){lose=false;lostPrimaryReply=true;throw new Error('lost primary reply after actual commit');}return value;}};
    const service=new MeasurementRuleCountsService(unknown,authority);
    expect((await service.accept(leaf,{})).data).toMatchObject({status:'held',receivedThrough:1,appliedThrough:0});
    expect(lostPrimaryReply).toBe(true);
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:'count_progress',key:leaf.milestoneId})).toBe(1);
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:'policy_dispatch',key:leaf.milestoneId})).toBe(1);
    await service.accept(leaf,{});expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:'milestone_input',key:leaf.milestoneId})).toBe(1);
  });

  it('count crash rolls back detection/counter/journal/workflow/progress together; retry and lost ACK preserve one original detection',async()=>{
    const item=decision(1,'open','true',1),leaf=milestone(item,1,'opened'),effects:CountEffectOwner={page:async()=>page(leaf,[item],0)};
    const crash:CountMaterializer={applyInSession:async(input,session)=>{await materializer.applyInSession(input,session);throw new Error('crash after detection before count progress');}};
    const failed=new MeasurementRuleCountsService(store,authority,effects,crash);await failed.accept(leaf,{});await failed.reconcile(fixtureScope);
    for(const name of [AlertEntity.name,AlertIncidentEntity.name,AlertsIncidentJournalEntity.name,AlertsIncidentChangeEntity.name,ALERTS_OUTBOX_MODEL])
      expect(await model(name).countDocuments()).toBe(0);
    expect(await connection.collection('alerts_daily').countDocuments()).toBe(0);expect((await head())?.decisionThrough).toBe(0);
    let loseCountReply=true;
    const lost:CountStore={transaction:async(tenant,scope,work)=>{
      let completed=false;const value=await store.transaction(tenant,scope,tx=>work({...tx,put:async(kind,key,data)=>{
        await tx.put(kind,key,data);if(kind==='count_progress'&&key===leaf.milestoneId&&(data as {status?:string}).status==='complete')completed=true;
      }}));
      if(completed&&loseCountReply){loseCountReply=false;throw new Error('lost count commit reply');}return value;
    }};
    const service=new MeasurementRuleCountsService(lost,authority,effects,materializer);
    await Promise.all([service.reconcile(fixtureScope),service.reconcile(fixtureScope)]);await service.reconcile(fixtureScope);
    const retained=await model(AlertEntity.name).findOne({id:effectOf(item).detectionId}).lean();
    expect(retained).toMatchObject({id:effectOf(item).detectionId,ts:Date.parse(item.checkpoint.occurredAt),ruleEpisodePayloadHash:effectOf(item).legacyPayloadHash,
      queueProvenance:{classification:'verified_queue',value:6}});
    expect(await model(AlertEntity.name).countDocuments()).toBe(1);expect(await model(AlertIncidentEntity.name).findOne({}).lean()).toMatchObject({detectionCount:1,sourceEventIds:[effectOf(item).detectionId]});
    expect(await model(AlertsIncidentJournalEntity.name).countDocuments()).toBe(1);expect(await model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(1);
    expect((await head())?.appliedThrough).toBe(0); // no durable policy child was supplied.
  });

  it('preserves no_effect separately from unavailable and rehydrates an original historical close with no new action/notifier',async()=>{
    const items=[decision(1,'open','true',1),decision(2,'no_effect','unknown',1),decision(3,'close','unknown',1)];
    const leaves=[milestone(items[0],1,'opened'),milestone(items[1],2,'evidence_lost'),milestone(items[2],3,'closed')];
    const service=new MeasurementRuleCountsService(store,authority,{page:async request=>page(leaves[request.throughDecision-1],
      items.filter(item=>item.decisionSequence>request.afterDecision&&item.decisionSequence<=request.throughDecision),request.afterDecision)},materializer,
      {acceptCommitted:async request=>({version:1,...request.scope,intakeId:request.intakeId,intakeHash:request.intakeHash,owned:true,receiptId:`fixture-child-${request.intakeId}`})});
    for(const leaf of leaves)await service.accept(leaf,{});
    for(let attempt=0;attempt<4;attempt++)await service.reconcile(fixtureScope);
    expect(await model(AlertEntity.name).countDocuments()).toBe(1);
    expect(await model(AlertIncidentEntity.name).findOne({}).lean()).toMatchObject({detectionCount:1,status:'closed',closedAt:Date.parse(items[2].checkpoint.occurredAt)});
    expect(await head()).toMatchObject({receivedThrough:3,appliedThrough:3,decisionThrough:3,qualifyingThrough:1});
    expect(await model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(1);
    expect(await model(ALERTS_OUTBOX_MODEL).findOne({}).lean()).toMatchObject({eventType:'alerts.rule-count.materialized.v1',
      payload:{historicalProjection:true,notificationEligible:false}});
    expect(await new AlertsOutboxStore(model(ALERTS_OUTBOX_MODEL) as never).claimDueAlertCreated()).toEqual([]);
    expect((owner as any).notifier.notify).not.toHaveBeenCalled();
    expect(await store.transaction(fixtureScope.tenantId,scopeKey(fixtureScope),tx=>tx.get('count_progress',`decision:${items[1].decisionId}`)))
      .toMatchObject({qualifying:false,detectionId:null});
  });

  it('gaps/wrong camera/unavailable readback have no counts; per-decision unknown/nonqueue/true stays immutable as counts continue with policy held',async()=>{
    const items=[decision(1,'open','unknown',1),decision(2,'observe','false',2),decision(3,'observe','true',3)],leaves=items.map((item,index)=>milestone(item,index+1,index?'evidence':'opened'));
    let wrong=true;
    const effects:CountEffectOwner={page:async request=>({...page(leaves[request.throughDecision-1],items.filter(item=>item.decisionSequence>request.afterDecision&&item.decisionSequence<=request.throughDecision),request.afterDecision),
      ...(wrong?{registryId:'wrong-camera'}:{})})};
    const service=new MeasurementRuleCountsService(store,authority,effects,materializer);
    expect((await service.accept(leaves[2],{})).data.receivedThrough).toBe(0);await service.accept(leaves[0],{});
    await service.reconcile(fixtureScope);expect(await model(AlertEntity.name).countDocuments()).toBe(0);
    wrong=false;await service.accept(leaves[1],{});
    for(let attempt=0;attempt<4;attempt++)await service.reconcile(fixtureScope);
    const detections=await model(AlertEntity.name).find({}).sort({ts:1}).lean();expect(detections).toHaveLength(3);
    expect(detections.map(row=>row.queueProvenance.classification)).toEqual(['unknown','unknown','verified_queue']);
    expect(detections.map(row=>row.payload.measurementRuleCounts.queueDecisionState)).toEqual(['unknown','verified_nonqueue','verified_queue']);
    expect(detections.map(row=>row.id)).toEqual(items.map(item=>effectOf(item).detectionId));
    expect((await head())).toMatchObject({countMilestoneThrough:3,qualifyingThrough:3,appliedThrough:0,policyThrough:0});
    const incident=await model(AlertIncidentEntity.name).findOne({}).lean();expect(incident).toMatchObject({detectionCount:3,sourceEventIds:[effectOf(items[0]).detectionId]});
    expect(await model(AlertEntity.name).countDocuments({incidentId:incident!.id})).toBe(3); // exact association read, header seed is never total membership.
    expect(await model(AlertsIncidentJournalEntity.name).countDocuments()).toBe(3);
  });

  it('bridges only an exact legacy association replay without changing incident history or duplicating notifications',async()=>{
    const item=decision(1,'open','true',1),leaf=milestone(item,1,'opened');
    const verified=materializerInputs(verifyDecision(item,fixtureScope))[0];
    const session=await connection.startSession();
    try{await session.withTransaction(async()=>materializer.applyInSession(verified,session));}finally{await session.endSession();}
    const incident=await model(AlertIncidentEntity.name).findOne({}).lean();if(!incident)throw new Error('fixture_incident_missing');
    // Isolate the retained pre-bridge representation; source rows and original opening remain real owner writes.
    await model(AlertIncidentEntity.name).updateOne({_id:incident._id},{$unset:{sourceAssociationMode:1}});
    const before=await model(AlertIncidentEntity.name).findOne({_id:incident._id}).lean(),journals=await model(AlertsIncidentJournalEntity.name).countDocuments(),outbox=await model(ALERTS_OUTBOX_MODEL).countDocuments();
    const replay=await connection.startSession();try{await replay.withTransaction(async()=>{
      const result=await materializer.applyInSession(verified,replay);expect(result).toMatchObject({created:false,incidentId:incident.id});
    });}finally{await replay.endSession();}
    const after=await model(AlertIncidentEntity.name).findOne({_id:incident._id}).lean();
    expect(after).toMatchObject({sourceAssociationMode:'canonical_detection_rows_v1',id:before!.id,detectionCount:before!.detectionCount,sourceEventIds:before!.sourceEventIds});
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({tenantId:fixtureScope.tenantId,kind:'d4.count-association-bridge'})).toBe(1);
    expect(await model(AlertsIncidentJournalEntity.name).countDocuments()).toBe(journals);expect(await model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(outbox);
    const duplicate=await connection.startSession();try{await duplicate.withTransaction(async()=>materializer.applyInSession(verified,duplicate));}finally{await duplicate.endSession();}
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:'d4.count-association-bridge'})).toBe(1);
    expect((owner as any).notifier.notify).not.toHaveBeenCalled();
  });
  it('holds an existing observe replay until the opening bridge has committed',async()=>{
    const items=[decision(1,'open','true',1),decision(2,'observe','true',2)];
    milestone(items[0],1,'opened');milestone(items[1],2,'evidence');
    const inputs=items.map(item=>materializerInputs(verifyDecision(item,fixtureScope))[0]);
    const session=await connection.startSession();try{await session.withTransaction(async()=>{
      for(const input of inputs)await materializer.applyInSession(input,session);
    });}finally{await session.endSession();}
    await model(AlertIncidentEntity.name).updateOne({},{$unset:{sourceAssociationMode:1}});
    const replay=await connection.startSession();try{await expect(replay.withTransaction(async()=>materializer.applyInSession(inputs[1],replay))).rejects.toThrow('count_legacy_bridge_unavailable');}
    finally{await replay.endSession();}
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:'d4.count-association-bridge'})).toBe(0);
  });
  it('holds an ambiguous legacy association without writing a bridge',async()=>{
    const item=decision(1,'open','true',1);milestone(item,1,'opened');const verified=materializerInputs(verifyDecision(item,fixtureScope))[0];
    const session=await connection.startSession();try{await session.withTransaction(async()=>materializer.applyInSession(verified,session));}finally{await session.endSession();}
    await model(AlertIncidentEntity.name).updateOne({},{$unset:{sourceAssociationMode:1},$set:{detectionCount:2}});
    const replay=await connection.startSession();try{await expect(replay.withTransaction(async()=>materializer.applyInSession(verified,replay))).rejects.toThrow('count_legacy_bridge_unavailable');}
    finally{await replay.endSession();}
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:'d4.count-association-bridge'})).toBe(0);
    expect((await model(AlertIncidentEntity.name).findOne({}).lean())?.sourceAssociationMode).toBeUndefined();
  });
  it('requires the actual same owner session and default-holds missing read-compatibility even with an otherwise valid effect',async()=>{
    const item=decision(1,'open','true',1),leaf=milestone(item,1,'opened');
    const service=new MeasurementRuleCountsService(store,authority,{page:async()=>page(leaf,[item],0)},owner.measurementRuleCountMaterializer());
    await service.accept(leaf,{});await service.reconcile(fixtureScope);expect(await model(AlertEntity.name).countDocuments()).toBe(0);
    const other=await createConnection(uri!,{dbName:`d4_count_foreign_${randomUUID().replaceAll('-','')}`}).asPromise(),session=await other.startSession();
    try{
      for(const input of [item,decision(2,'no_effect','unknown',1)]){
        await session.withTransaction(async()=>{
          const effect=materializerInputs(verifyDecision(input,fixtureScope))[0];
          await expect(materializer.applyInSession(effect,session)).rejects.toThrow('same_owner_transaction');
        });
      }
    }
    finally{await session.endSession();await other.close();}
    expect(await model(AlertEntity.name).countDocuments()).toBe(0);
  });

  (process.env.D4_FULL_COUNT_CONSUMER_FIXTURE==='true'?it:it.skip)('twenty rules preserve600 original point detections each through bounded pages and close (controlled event time; no live capacity/coverage award)',async()=>{
    for(let rule=0;rule<20;rule++){
      const scope={...fixtureScope,ruleId:`full-rule-${rule}`,episodeId:`ep-camera-full-${rule}`};
      const items=Array.from({length:600},(_,index)=>decision(index+1,index?'observe':'open','true',index+1,scope));
      items.push(decision(601,'close','unknown',600,scope));
      const opening=milestone(items[0],1,'opened'),closing=milestone(items[600],2,'closed');
      const service=new MeasurementRuleCountsService(store,authority,{page:async request=>page(request.throughDecision===1?opening:closing,
        items.filter(item=>item.decisionSequence>request.afterDecision&&item.decisionSequence<=request.throughDecision).slice(0,20),request.afterDecision)},materializer);
      await service.accept(opening,{});await service.reconcile(scope);await service.accept(closing,{});
      for(let batch=0;batch<30;batch++)await service.reconcile(scope);
      expect(await model(AlertIncidentEntity.name).findOne({ruleId:scope.ruleId}).lean()).toMatchObject({detectionCount:600,status:'closed',sourceEventIds:[effectOf(items[0]).detectionId]});
      const retained=await model(AlertEntity.name).find({'payload.aiRule.ruleId':scope.ruleId}).sort({ts:1}).lean();
      expect(retained.map(row=>[row.id,row.ts])).toEqual(items.slice(0,600).map(item=>[effectOf(item).detectionId,Date.parse(item.checkpoint.occurredAt)]));
    }
    expect(await model(AlertEntity.name).countDocuments()).toBe(12000);
    expect(await model(AlertsIncidentJournalEntity.name).countDocuments()).toBe(12000);
    expect(await model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(12000);
    expect(await model(AlertIncidentEntity.name).countDocuments({status:'closed'})).toBe(20);
  },1_800_000);
});
