import {errorMonitor} from 'node:events';
import {RuleMilestoneV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {mapPredicateTransition} from './predicate-transition-mapping';
// Cloud-only real D4 writer/readback, capture receipt persistence, policy store and evaluator.
// Configured issuer, kernel samples, human authorisation and Alerts incident/SOURCE binding are fixture boundaries.
import {createHash,randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {verifyImmutableOccurrenceCut} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import {MeasurementConfigProjectionV2Schema,type MeasurementConfigProjectionV2} from '@veyviz/shared/dist/domain/measurement-v2';
import {MeasurementV2Service} from '../../../analytics/src/services/measurement-v2.service';
import {MeasurementConfigProjectionService} from '../../../analytics/src/services/measurement-config-projection.service';
import {MeasurementRuleReadback} from '../../../analytics/src/services/measurement-v2-rule-readback';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../../../analytics/src/models/measurement-v2.model';
import {configuredHandoffOwnerFixture} from '../../../analytics/src/services/__fixtures__/configured-handoff-owner.fixture';
import {projectionFixture} from '../../../analytics/src/services/__fixtures__/measurement-config.fixture';
import {CONFIGURED_EVALUATION_CONTRACT,type ConfiguredEvaluationAuthorityPort} from '../../../analytics/src/services/measurement-v2-configured-authority';
import {readKernelClockSample} from '../../../analytics/src/services/capture-clock-sample';
import {RuleEpisodeOpenSchema,ruleEpisodeHash} from '../dto/rule-episode.dto';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema} from '../workflow/alerts-outbox.store';
import {evaluateResponsePolicy} from '../response-policy/response-policy-evaluator';
import {policy} from '../response-policy/response-policy.test-fixtures';
import {locationKey,policyHash,type CaseState,type PolicyAuthority,type PolicyTransaction,type VerifiedInput} from '../response-policy/response-policy.contract';
import {NativePolicyEvidenceAdapter,type NativePolicyEvidencePorts,type NativePolicyOpening} from './native-policy-evidence';
import {PreparedPolicyTimer} from './prepared-policy-timer';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import type {NotificationRuntime} from './notification-runtime';

jest.mock('../../../analytics/src/services/capture-clock-sample',()=>({...jest.requireActual('../../../analytics/src/services/capture-clock-sample'),readKernelClockSample:jest.fn()}));
const sampleClock=jest.mocked(readKernelClockSample),uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('native temporal policy evidence â€” coupled Cloud Mongo, synthetic issuer/kernel/SOURCE binding',()=>{
  const analyticsName=`i3_native_analytics_${randomUUID().replaceAll('-','')}`,alertsName=`i3_native_alerts_${randomUUID().replaceAll('-','')}`;
  const previousEnv={...process.env};let analytics:Connection,alerts:Connection,writer:MeasurementV2Service,projector:MeasurementConfigProjectionService;
  let handoff:Awaited<ReturnType<typeof configuredHandoffOwnerFixture>>,projection:MeasurementConfigProjectionV2,readback:MeasurementRuleReadback;
  let start:number,wall:number,dateClock:jest.SpyInstance;
  let analyticsState='unknown',analyticsReason='none';
  const driverSessionSpies=new Map<Connection,jest.SpyInstance>();
  async function useOwnedDriverSessions(connection:Connection,name:string,pattern:RegExp){
    if(connection.name!==name||!pattern.test(name))throw new Error('fixture_session_scope');
    const client=connection.getClient();const ping=await client.db(name).command({ping:1,maxTimeMS:2000});
    if(ping.ok!==1)throw new Error('fixture_native_ping_failed');
    driverSessionSpies.set(connection,jest.spyOn(connection,'startSession').mockImplementation(async options=>client.startSession(options)));
  }

  const fences=new Map<string,MeasurementWorkFence>(),sequences=new Map<string,number>();
  const model=(name:string)=>analytics.model<Record<string,any>>(name);
  const proof=(id:string)=>({contractVersion:CONFIGURED_EVALUATION_CONTRACT,capabilityVersion:1 as const,authorityRef:`fixture-${id}`,
    fence:fences.get(id)!,calibrationVersion:1,projectionSeq:1,expiresAt:fences.get(id)!.expiresAt});
  const issuer:ConfiguredEvaluationAuthorityPort={issueForAssignment:async request=>proof(request.publisherId.replace('publisher-','')),
    resolveCurrent:async request=>proof(request.publisherId.replace('publisher-',''))};
  const sample=(offset:number)=>({version:1 as const,state:'synchronized' as const,bootId:'11111111-2222-4333-8444-555555555555',
    realtimeNs:String(BigInt(start+offset)*1000000n),monotonicBeforeNs:String(BigInt(1000+offset)*1000000n),
    monotonicAfterNs:String(BigInt(1000+offset)*1000000n+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000 as const});
  const ports=():NativePolicyEvidencePorts=>({
    readCheckpoint:input=>readback.readCheckpoint(input),readEvidencePage:input=>readback.readEvidencePage(input),
    readCountCut:input=>readback.readCountCut(input),readMilestones:input=>readback.readMilestones(input),readSources:input=>readback.readSources(input),
    readCaptureClockReceipt:input=>writer.readCaptureClockReceipt(input),
  });
  function selected(){const value=policy();value.tenantId='tenant-a';value.effectiveFrom=start-1000;
    value.location={kind:'drawing',id:'geometry-a',siteId:'site-a',revision:'geometry-rev1'};
    value.selectors=[{id:'crowd',kind:'rule',sourceId:'native-rule',domainClass:'operational',registryIds:['resource-a'],ruleRevisions:['native-rule-revision'],predicateIndex:0}];
    value.stages[0].routeRefs=[];return value;
  }
  async function configure(combined=false,corroboration=false,operator:'all'|'any'='all'){
    const raw=projectionFixture(),rule=raw.rules[0];
    projection=MeasurementConfigProjectionV2Schema.parse({...raw,bindings:raw.bindings.map(binding=>({...binding,currentAnalyticsEnabled:false,historyAnalyticsEnabled:false})),
      rules:[{...rule,ruleId:'native-rule',ruleRevisionId:'native-rule-revision',measurementBindingIds:combined?['crowd','queue']:['crowd'],
        condition:{operator,predicates:[{predicate:'occupancy_count',purpose:'operational',comparison:'gte',value:10},
          ...(combined?[{predicate:'queue_depth',purpose:'operational',comparison:'gte',value:5}]:[])]},
        evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000}},
        ...(corroboration?[{...rule,ruleId:'obstruction-rule',ruleRevisionId:'obstruction-revision',measurementBindingIds:['queue'],
          condition:{operator:'all',predicates:[{predicate:'queue_depth',purpose:'operational',comparison:'gte',value:5}]},
          evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000}}]:[])],
      geometryRevisionIdByRuleId:{'native-rule':'geometry-rev1',...(corroboration?{'obstruction-rule':'geometry-rev1'}:{})}});
    await projector.project('tenant-a',projection);
    for(const id of ['crowd','queue']){
      const fence:MeasurementWorkFence={tenantId:'tenant-a',registryId:'resource-a',assignmentId:`assignment-${id}`,measurementBindingIds:[id],publisherId:`publisher-${id}`,
        installationRef:`installation-${id}`,sessionEpoch:1,sourceInstanceId:`source-${id}`,workGeneration:1,state:'active',expiresAt:new Date(start+1800000).toISOString()};
      fences.set(id,fence);const grant={authorityEventId:`grant-${id}`,expectedGeneration:0,fence};
      await writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
      // Only the configured issuer boundary is synthetic; installed work and every captured native frame are real owner writes.
      await model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',registryId:'resource-a',measurementBindingId:id},
        {$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:`fixture-${id}`}});
    }
  }
  async function fresh(id:string,offset:number,value:number,sampleIndex?:number){
    wall=start+offset+50;const fence=fences.get(id)!,binding=projection.bindings.find(row=>row.measurementBindingId===id)!;
    const eventId=`${id}-${randomUUID()}`,sequence=(sequences.get(id)??0)+1;sequences.set(id,sequence);
    sampleClock.mockResolvedValueOnce(sample(offset-10)).mockResolvedValueOnce(sample(offset+10));
    const challenge=await writer.issueCaptureChallenge('tenant-a',fence.publisherId,{version:1,eventId,registryId:'resource-a',measurementBindingIds:[id]},fence).catch(async error=>{
      if(sampleIndex!==undefined)try{
        const get=(value:unknown,key:string):unknown=>value!==null&&(typeof value==='object'||typeof value==='function')?Reflect.get(value,key):undefined;
        const client=analytics.getClient(),description=get(get(get(client,'topology'),'s'),'description');
        const privateState=get(analytics,'_readyState'),lastHeartbeat=get(analytics,'_lastHeartbeatAt'),frequency=get(description,'heartbeatFrequencyMS');
        const heartbeatInspectable=typeof lastHeartbeat==='number'&&typeof frequency==='number'&&frequency>0;
        const heartbeatStaleAtLogicalNow=typeof lastHeartbeat==='number'&&typeof frequency==='number'&&frequency>0&&get(description,'type')!=='LoadBalanced'&&Date.now()-lastHeartbeat>=frequency*2;
        const ownedDatabase=analytics.name===analyticsName&&/^i3_native_analytics_[a-f0-9]{32}$/.test(analyticsName);
        let nativePingOk=false;
        if(ownedDatabase){let timer:ReturnType<typeof setTimeout>|undefined;try{
          nativePingOk=await Promise.race([client.db(analyticsName).command({ping:1,maxTimeMS:2000}).then(result=>result.ok===1).catch(()=>false),
            new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),3000);})]);
        }finally{if(timer)clearTimeout(timer);}}
        console.error(JSON.stringify({diagnostic:'native_fixture_connection',sampleIndex,readyState:analytics.readyState,
          underlyingPrivateState:typeof privateState==='number'?privateState:null,heartbeatInspectable,heartbeatStaleAtLogicalNow,ownedDatabase,nativePingOk,state:analyticsState,reasonCode:analyticsReason}));
      }catch{console.error(JSON.stringify({diagnostic:'native_fixture_connection',sampleIndex,diagnosticUnavailable:true}));}
      throw error;
    });
    const at=new Date(start+offset).toISOString(),frame={schemaVersion:2,eventId,sourceInstanceId:fence.sourceInstanceId,sequence,occurredAt:at,emittedAt:at,
      registryId:'resource-a',calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],observations:[{geometryId:binding.geometryId,
        measurementBindingId:id,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',
        ...(id==='crowd'?{measurementKind:'occupancy',occupancy:value}:{measurementKind:'queue_depth',queueDepth:value})}]};
    expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:challenge!.data.nonce,frame},fence)).data.receipt.result).toBe('accepted');
    return eventId;
  }
  async function original(episodeId?:string,ruleId='native-rule'):Promise<NativePolicyOpening>{
    const row=await model('AnalyticsBusinessOutbox').findOne({protocol:'rule_milestone_v1',ruleId,'payload.kind':'opened',...(episodeId?{episodeId}:{})}).sort({_id:-1}).lean();
    if(!row)throw new Error('native_opening_missing');
    const decision=await model('MeasurementRuleDecision').findOne({decisionId:row.payload.checkpoint.checkpointId}).lean();
    const effect=decision?.originalEffects?.effects.find((value:any)=>value.operation==='open');
    const payload=RuleEpisodeOpenSchema.parse(effect?.legacyPayload);
    // The separate actual SOURCE fixture proves this Alerts join; this fixture does not impersonate that boundary.
    return {milestone:row.payload,payload,payloadHash:ruleEpisodeHash(payload),incidentId:`fixture-incident:${payload.episodeId}`,severity:'low',sourceRevision:1};
  }
  function state(facts:VerifiedInput['fact'][]):CaseState{const p=selected();return {id:'native-case',tenantId:p.tenantId,policyId:p.policyId,revision:1,
    locationKey:locationKey(p.location),openedAt:start,updatedAt:wall,status:'active',version:1,facts,registryIds:['resource-a'],stages:{},acknowledged:false,timerGeneration:1,dueAt:wall};}
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
    analytics=await createConnection(uri,{dbName:analyticsName}).asPromise();await useOwnedDriverSessions(analytics,analyticsName,/^i3_native_analytics_[a-f0-9]{32}$/);
    analytics.on('connected',()=>{analyticsState='connected';});analytics.on('disconnected',()=>{analyticsState='disconnected';});
    analytics.on(errorMonitor,(error:unknown)=>{analyticsState='error';const code=error&&typeof error==='object'?Reflect.get(error,'code'):undefined;
      analyticsReason=typeof code==='string'&&['ECONNRESET','ECONNREFUSED','ETIMEDOUT','ENOTFOUND'].includes(code)?code:typeof code==='number'?'MONGO_NUMERIC':'OTHER';});
    alerts=await createConnection(process.env.ALERTS_INTEGRATION_MONGO_URI??uri,{dbName:alertsName}).asPromise();await useOwnedDriverSessions(alerts,alertsName,/^i3_native_alerts_[a-f0-9]{32}$/);
    const config=analytics.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    await analytics.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)await analytics.model(name,schema).createIndexes();
    await alerts.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    alerts.model(AlertIncidentEntity.name,AlertIncidentSchema);alerts.model(AlertEntity.name,AlertSchema);
    alerts.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema);alerts.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema);
    projector=new MeasurementConfigProjectionService(config);await projector.onModuleInit();handoff=await configuredHandoffOwnerFixture(uri,projector);
  });
  beforeEach(async()=>{
    for(const connection of [analytics,alerts])for(const collection of Object.values(connection.collections))await collection.deleteMany({});
    await handoff.reset();analyticsState=analytics.readyState===1?'connected':'unavailable';analyticsReason='none';start=Date.now()-1000;wall=start+50;dateClock=jest.spyOn(Date,'now').mockImplementation(()=>wall);sampleClock.mockReset();fences.clear();sequences.clear();
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED='true';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    writer=new MeasurementV2Service(analytics,issuer);readback=new MeasurementRuleReadback(analytics);
  });
  afterEach(async()=>{dateClock.mockRestore();await writer?.onModuleDestroy();});
  afterAll(async()=>{
    process.env=previousEnv;sampleClock.mockReset();
    const results=await Promise.allSettled([handoff?.close(),...([[analytics,analyticsName,/^i3_native_analytics_[a-f0-9]{32}$/],
      [alerts,alertsName,/^i3_native_alerts_[a-f0-9]{32}$/]] as const).map(async([connection,name,pattern])=>{
      if(connection){try{if(connection.name!==name||!pattern.test(name))throw new Error('fixture_cleanup_scope');await connection.getClient().db(name).dropDatabase();}finally{driverSessionSpies.get(connection)?.mockRestore();driverSessionSpies.delete(connection);await connection.close();}}
    })]);const failed=results.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
  });

  it('joins independently captured compatible AI readings into one native configured occurrence and holds missing/stale support',async()=>{
    await configure(true);await fresh('crowd',20,12);
    let head=await model('MeasurementRuleCheckpoint').findOne({ruleId:'native-rule'}).lean();expect(head?.checkpoint.condition.result).toBe('unknown');
    expect(await model('RuleEpisode').countDocuments({active:true})).toBe(0);
    await fresh('queue',1000,6);const opening=await original(),p=selected();p.stages[0].condition={kind:'occurrence',selectorId:'crowd'};
    const evidence=await new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,opening);
    expect(evidence.checkpoint.sources.map(source=>source.publisherId).sort()).toEqual(['publisher-crowd','publisher-queue']);
    expect(evaluateResponsePolicy(p,state(evidence.inputs.map(input=>input.fact)),wall).decisions).toHaveLength(1);
    await expect(new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare({...p,tenantId:'foreign'},projection,opening)).rejects.toThrow();
    const missing={...ports(),readCaptureClockReceipt:async()=>({data:null})};
    await expect(new NativePolicyEvidenceAdapter(missing,()=>wall).prepare(p,projection,opening)).rejects.toThrow();
    await fresh('queue',20000,6);head=await model('MeasurementRuleCheckpoint').findOne({ruleId:'native-rule'}).lean();
    expect(head?.checkpoint.condition.result).toBe('unknown');
    const stale=await new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,opening);
    expect(stale.inputs[0].fact.status).toBe('unknown');expect(stale.coverage.size).toBe(0);
    expect(evaluateResponsePolicy(p,state(stale.inputs.map(input=>input.fact)),wall).decisions).toEqual([]);
  },180000);

  it('reads a V2 rule policy through the genuine native clock and rejects foreign or missing clock evidence',async()=>{
    await configure(true);await fresh('crowd',20,12);await fresh('queue',1000,6);
    const opening=await original(),legacy=selected(),{windowMs:unused,...base}=legacy;void unused;
    const v2=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',clear:'manual',stages:[{
      ...base.stages[0],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'crowd'}}
    }]});
    const adapter=new NativePolicyEvidenceAdapter(ports(),()=>wall),evidence=await adapter.prepare(v2,projection,opening);
    expect(evidence.inputs).toHaveLength(1);
    expect(evidence.inputs[0].fact.sourceId).toBe('native-rule');
    expect(evidence.inputs[0].fact.registryId).toBe('resource-a');
    expect(evidence.inputs[0].fact.status).toBe('active');
    expect(evidence.inputs[0].fact.clockVerified).toBe(true);
    await expect(adapter.prepare({...v2,tenantId:'foreign'},projection,opening)).rejects.toThrow();
    await expect(new NativePolicyEvidenceAdapter({...ports(),readCaptureClockReceipt:async()=>({data:null})},()=>wall)
      .prepare(v2,projection,opening)).rejects.toThrow();
  },180000);

  it('derives a bounded later ANY predicate point from real captured cuts without creating another episode',async()=>{
    // Analytics owner/capture is real. SOURCE/incident identifiers remain this fixture's explicit synthetic boundary.
    await configure(true,false,'any');await fresh('crowd',20,0);await fresh('queue',1020,6);const opening=await original();
    await fresh('crowd',1500,0);await fresh('crowd',2020,12);
    const p=selected();p.selectors.push({...p.selectors[0],id:'queue',predicateIndex:1});
    p.stages[0].condition={kind:'expression',version:1,root:{kind:'sequence',withinMs:300000,children:[{kind:'occurrence',selectorId:'queue'},{kind:'occurrence',selectorId:'crowd'}]}};
    const adapter=new NativePolicyEvidenceAdapter(ports(),()=>wall),native=await adapter.prepare(p,projection,opening),candidates=await adapter.preparePredicateTransitions(p,projection,opening);
    const candidate=candidates.find(value=>value.predicateIndex===0),parent=native.inputs.find(value=>value.fact.predicateIndex===0);
    if(!candidate||!parent)throw new Error('fixture_predicate_candidate_missing');
    const mapped=mapPredicateTransition(p.policyId,parent.fact,candidate),facts=[...native.inputs.map(value=>value.fact),mapped.fact];
    expect(new Set(facts.map(value=>value.episodeId)).size).toBe(1);expect(mapped.fact.openingSourceId).toBe(parent.fact.openingSourceId);
    expect(evaluateResponsePolicy(p,state(facts),wall).decisions).toEqual([]);
    const proofs=new Map([[mapped.fact.id,mapped.proof]]),result=evaluateResponsePolicy(p,state(facts),wall,new Map(),new Map(),proofs);
    expect(result.decisions).toHaveLength(1);expect(result.decisions[0].factIds).toContain(mapped.fact.id);
    const damaged=new Map([[mapped.fact.id,{...mapped.proof,factHash:'0'.repeat(64)}]]);
    expect(evaluateResponsePolicy(p,state(facts),wall,new Map(),new Map(),damaged).decisions).toEqual([]);
    p.stages[0].condition={kind:'recurrences',selectorId:'crowd',minimum:2};
    expect(evaluateResponsePolicy(p,state(facts),wall,new Map(),new Map(),proofs).decisions).toEqual([]);
  },180000);
  it('does not let an unselected predicate unknown-to-true transition poison a later selected false-to-true point',async()=>{
    // Actual Analytics writer, checkpoints and capture receipts; SOURCE remains this fixture's explicit boundary.
    await configure(true,false,'any');await fresh('crowd',20,12);const opening=await original();
    await fresh('queue',1020,6);await fresh('crowd',1500,0);await fresh('crowd',2020,12);
    const row=await model('AnalyticsBusinessOutbox').findOne({protocol:'rule_milestone_v1',ruleId:'native-rule',
      'payload.episodeId':opening.milestone.episodeId,'payload.kind':'evidence','payload.boundary':'predicate_transition'}).sort({'payload.operationSequence':-1}).lean();
    const target=RuleMilestoneV1Schema.parse(row?.payload),p=selected(),adapter=new NativePolicyEvidenceAdapter(ports(),()=>wall);
    const result=await adapter.discoverPredicateTransition(p,projection,opening,target.milestoneId,[0]);
    expect(result.dispositions).toHaveLength(1);expect(result.dispositions[0]).toMatchObject({predicateIndex:0,status:'proved',reason:'verified_false_to_true'});
    expect(result.candidates.filter(value=>value.predicateIndex===0)).toHaveLength(1);
    expect(result.dispositions.some(value=>value.predicateIndex===1)).toBe(false);
  },180000);
  it('keeps incompatible native capture times unknown',async()=>{
    await configure(true);await fresh('crowd',20,12);await fresh('queue',4020,6);
    const row=await model('MeasurementRuleCheckpoint').findOne({ruleId:'native-rule'}).lean();
    expect(row?.checkpoint.condition.result).toBe('unknown');expect(await model('RuleEpisode').countDocuments({active:true})).toBe(0);
  });

  it('maps genuine native source geometry only through the exact named-location composition port and retains floor holds',async()=>{
    await configure();await fresh('crowd',20,12);const opening=await original(),p=selected();
    p.location={kind:'named_location',id:'east-exit',siteId:'site-a',revision:'owner-location-revision'};
    // The owner RPC/membership proof is tested in Topology; only this trusted composition boundary is synthetic here.
    const resolveNamedLocation=jest.fn(async(input:Parameters<NonNullable<NativePolicyEvidencePorts['resolveNamedLocation']>>[0])=>{
      expect(input.checkpoint).toMatchObject({tenantId:'tenant-a',registryId:'resource-a',siteId:'site-a',
        geometry:{id:'geometry-a',revisionId:'geometry-rev1',calibrationVersion:1}});return input.policy.location;
    });
    const evidence=await new NativePolicyEvidenceAdapter({...ports(),resolveNamedLocation},()=>wall).prepare(p,projection,opening);
    expect(evidence.inputs[0].fact.location).toEqual(p.location);expect(resolveNamedLocation).toHaveBeenCalledTimes(1);
    await expect(new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,opening)).rejects.toThrow('native_policy_evidence_unavailable');
    for(const result of [null,{...p.location,id:'wrong-location'},{...p.location,revision:'stale-revision'},{...p.location,siteId:'foreign-site'}])
      await expect(new NativePolicyEvidenceAdapter({...ports(),resolveNamedLocation:async()=>result},()=>wall).prepare(p,projection,opening)).rejects.toThrow('native_policy_evidence_unavailable');
    resolveNamedLocation.mockClear();
    await expect(new NativePolicyEvidenceAdapter({...ports(),resolveNamedLocation},()=>wall).prepare({...p,location:{...p.location,kind:'floor'}},projection,opening)).rejects.toThrow('native_policy_evidence_unavailable');
    expect(resolveNamedLocation).not.toHaveBeenCalled();
  });

  it('persists one low incident across 300 real native samples and owner restart, then reaches configured timed Medium without counting samples as recurrences',async()=>{
    await configure();await fresh('crowd',20,12);const opening=await original(),p=selected();
    const store=new MongoResponsePolicyStore(alerts),adapter=()=>new NativePolicyEvidenceAdapter(ports(),()=>wall);
    let prepared=await adapter().prepare(p,projection,opening);
    // This suite declares the Alerts incident/opening association as a synthetic boundary;
    // SOURCE completion and its real transaction are exercised in the separate owner suite.
    const openingFact=prepared.inputs[0]?.fact;if(!openingFact)throw new Error('fixture_opening_fact_missing');
    await alerts.collection('alert_incidents').insertOne({id:openingFact.incidentId,tenantId:p.tenantId,cameraId:openingFact.registryId,type:'person_down',ruleName:'Fixture rule'});
    await alerts.collection('alerts').insertOne({id:openingFact.openingSourceId,tenantId:p.tenantId,cameraId:openingFact.registryId,incidentId:openingFact.incidentId,severity:openingFact.originalSeverity,type:'person_down'});
    const authority:PolicyAuthority={verifyMilestone:async()=>prepared.inputs,verifyExternal:async()=>null,authorizePolicy:async()=>true,
      validatePublication:async()=>true,verifyRetainedFact:async fact=>prepared.inputs.find(input=>input.fact.id===fact.id)??null,
      assertCurrent:async(_tx,input)=>prepared.inputs.includes(input)&&input.validUntil>wall};
    await new ResponsePolicyService(store,authority,undefined,undefined,()=>wall).savePolicy(p,0,'fixture-actor','publish');
    await new ResponsePolicyService(store,authority,undefined,undefined,()=>wall).acceptMilestone(p.policyId,opening.milestone,wall);
    const captured=jest.fn(async()=>undefined),wrappedTransactions:PolicyTransaction[]=[],run=async()=>{
      const current=await alerts.model<ResponsePolicyRecord<CaseState>>(RESPONSE_POLICY_MODEL).findOne({tenantId:p.tenantId,policyId:p.policyId,kind:'case'}).lean().exec();
      if(!current)throw new Error('native_policy_case_missing');
      const value=current.data;
      // Operation pin transport/SOURCE capture remain fixture ports; native evidence and the actual timer transaction are real.
      const operations={enrollTimer:async()=> 'open',acquire:async()=>({}),abort:async()=>undefined,release:async()=>undefined,advanceTimerSlot:async()=>undefined,
        consumeTimerInSession:async(session:import('mongoose').ClientSession,_operation:unknown,_pin:unknown,work:(tx:import('../response-policy/response-policy.contract').PolicyTransaction)=>Promise<unknown>)=>
          store.inSession(p.tenantId,p.policyId,session,async tx=>{await work(tx);return {evaluated:true};})};
      const owner={prepare:async()=>({policyHash:policyHash(p),factSnapshotHash:policyHash(value.facts),...prepared}),
        bindOperation:()=>undefined, // Private native enrollment authorization is the runtime owner's separate fixture boundary.
        withEvidence:async<T>(_evidence:unknown,_operation:unknown,work:(check:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>Promise<T>)=>work(async()=>true),
        runInSession:async<T>(tx:PolicyTransaction,_evidence:unknown,work:(wrapped:PolicyTransaction)=>Promise<T>)=>{wrappedTransactions.push(tx);return work(tx);},
        captureInSession:captured};
      const unavailableSource=jest.fn(async()=>{throw new Error('fixture_source_unavailable');});
      const runtime={timerOwners:()=>({source:{readCurrentInSession:unavailableSource}})} as unknown as NotificationRuntime;
      await new PreparedPolicyTimer(alerts,runtime,operations as unknown as PreparedPolicyOperation,owner).process(p.tenantId,p.policyId,value.id,
        {caseVersion:value.version,timerGeneration:value.timerGeneration,dueAt:value.dueAt!,attemptGeneration:0});
      expect(unavailableSource).not.toHaveBeenCalled();
    };
    for(let index=1;index<150;index++)await fresh('crowd',20+Math.round(index*480000/299),12,index);
    writer=new MeasurementV2Service(analytics,issuer);readback=new MeasurementRuleReadback(analytics);prepared=await adapter().prepare(p,projection,opening);
    await run();expect(await alerts.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'actionable'})).toBe(0);
    for(let index=150;index<300;index++)await fresh('crowd',20+Math.round(index*480000/299),12,index);
    prepared=await adapter().prepare(p,projection,opening);await run();
    const cases=await alerts.model(RESPONSE_POLICY_MODEL).find({kind:'case'}).lean(),actions=await alerts.model(RESPONSE_POLICY_MODEL).find({kind:'actionable'}).lean();
    expect(cases).toHaveLength(1);expect((cases[0] as any).data.facts).toHaveLength(1);expect(actions).toHaveLength(1);expect((actions[0] as any).data.severity).toBe('medium');
    expect(captured).toHaveBeenCalledTimes(1);expect(wrappedTransactions).toHaveLength(2);
    expect((cases[0] as any).data.facts[0].originalSeverity).toBe('low');expect(prepared.checkpoint.counts.qualifyingDecisionThrough).toBe(300);
    const recurrence={...p,stages:[{...p.stages[0],condition:{kind:'recurrences' as const,selectorId:'crowd',minimum:4}}]};
    expect(evaluateResponsePolicy(recurrence,state(prepared.inputs.map(input=>input.fact)),wall).decisions).toEqual([]);
    wall+=p.freshnessMs+1;const silent=evaluateResponsePolicy(p,state(prepared.inputs.map(input=>input.fact)),wall,prepared.coverage);
    expect(silent.decisions).toEqual([]);expect(silent.reasons[0].state).toBe('unknown');
  },180000);

  it('uses four actual closed-and-reopened native occurrences, preserves immutable closed cuts, and refuses a missing retained decision',async()=>{
    await configure();const originals:NativePolicyOpening[]=[];
    for(let index=0;index<4;index++){
      await fresh('crowd',20+index*4000,12);originals.push(await original());
      if(index<3)await fresh('crowd',2020+index*4000,0);
    }
    const p=selected();p.stages[0].condition={kind:'recurrences',selectorId:'crowd',minimum:4};
    const evidence=await Promise.all(originals.map(value=>new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,value)));
    expect(new Set(evidence.map(value=>value.inputs[0].fact.episodeId)).size).toBe(4);
    expect(evidence.slice(0,3).every(value=>value.closedCuts.length===1&&value.currentHeads.length===0&&value.inputs[0].fact.status==='closed')).toBe(true);
    await expect(new NativePolicyEvidenceAdapter({...ports(),readCaptureClockReceipt:async()=>({data:null})},()=>wall).prepare(p,projection,originals[0])).rejects.toThrow();
    const closing=await model('AnalyticsBusinessOutbox').findOne({episodeId:originals[0].milestone.episodeId,'payload.kind':'closed',protocol:'rule_milestone_v1'}).lean();
    expect(()=>verifyImmutableOccurrenceCut({...evidence[0].closedCuts[0],closingMilestoneHash:'0'.repeat(64)},originals[0].milestone,closing?.payload)).toThrow('immutable_occurrence_cut_unavailable');
    const result=evaluateResponsePolicy(p,state(evidence.flatMap(value=>value.inputs.map(input=>input.fact))),wall);
    expect(result.decisions).toHaveLength(1);expect(result.decisions[0].factIds).toHaveLength(4);
    expect(evidence.flatMap(value=>value.inputs).every(input=>input.fact.originalSeverity==='low')).toBe(true);
    await model('MeasurementRuleDecision').deleteOne({decisionId:originals[0].milestone.checkpoint.checkpointId});
    await expect(new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,originals[0])).rejects.toThrow();
  },180000);

  it('does not join duration over a genuine native evidence gap',async()=>{
    await configure();await fresh('crowd',20,12);const opening=await original();await fresh('crowd',15020,12);
    const p=selected(),evidence=await new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,opening);
    expect(evidence.checkpoint.predicates[0].run.generation).toBeGreaterThan(opening.milestone.checkpoint.predicates[0].run.generation);
    expect(evidence.coverage.size).toBe(0);
    const result=evaluateResponsePolicy(p,state(evidence.inputs.map(input=>input.fact)),wall,evidence.coverage);
    expect(result.decisions).toEqual([]);expect(result.reasons[0].state).toBe('unknown');
  });

  it('restarts the combined rule duration when another required AI reading was unavailable even while this predicate remained positive',async()=>{
    await configure(true);await fresh('crowd',20,12);await fresh('queue',1020,6);const opening=await original();
    await fresh('crowd',9020,12);await fresh('crowd',12020,12);
    const lost=await model('MeasurementRuleCheckpoint').findOne({ruleId:'native-rule'}).lean();expect(lost?.checkpoint.condition.result).toBe('unknown');
    await fresh('queue',13020,6);const p=selected();
    const evidence=await new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,opening);
    expect(evidence.checkpoint.condition.result).toBe('true');expect(evidence.coverage.size).toBe(0);
    expect(evaluateResponsePolicy(p,state(evidence.inputs.map(input=>input.fact)),wall,evidence.coverage).decisions).toEqual([]);
  });

  it('strengthens the saved same-drawing case from later permitted native corroboration, retaining both original severities',async()=>{
    await configure(false,true);await fresh('crowd',20,12);const crowd=await original(),p=selected();
    p.selectors.push({id:'obstruction',kind:'rule',sourceId:'obstruction-rule',domainClass:'operational',registryIds:['resource-a'],ruleRevisions:['obstruction-revision'],predicateIndex:0});
    p.stages=[{id:'medium',severity:'medium',requires:[],condition:{kind:'occurrence',selectorId:'crowd'},routeRefs:[]},
      {id:'high',severity:'high',requires:['medium'],condition:{kind:'corroboration',selectorIds:['crowd','obstruction'],ordered:true,independent:false,withinMs:120000},routeRefs:[]}];
    const first=await new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,crowd);
    const initial=evaluateResponsePolicy(p,state(first.inputs.map(input=>input.fact)),wall);
    expect(initial.decisions.map(value=>value.stageId)).toEqual(['medium']);
    await fresh('queue',6020,6);const obstruction=await original(undefined,'obstruction-rule');
    const second=await new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,obstruction);
    const combined={...initial.state,facts:[...initial.state.facts,...second.inputs.map(input=>input.fact)]};
    const result=evaluateResponsePolicy(p,combined,wall);
    expect(result.decisions.map(value=>value.stageId)).toEqual(['high']);
    expect(result.state.facts.every(fact=>fact.originalSeverity==='low')).toBe(true);
    expect(evaluateResponsePolicy(p,result.state,wall).decisions).toEqual([]);
    const opposite={...second.inputs[0].fact,location:{...p.location,id:'opposite-drawing'}};
    expect(evaluateResponsePolicy(p,{...initial.state,facts:[...initial.state.facts,opposite]},wall).decisions).toEqual([]);
  });
});
