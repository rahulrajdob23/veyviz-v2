import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {ResponsePolicyResultProjection} from './response-policy-result-projection';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from './response-policy.store';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema} from '../workflow/alerts-outbox.store';
import {RESPONSE_POLICY_CHANGED_EVENT,RESPONSE_POLICY_STAFF_EVENT,ResponsePolicyResultV1Schema} from '@veyviz/contracts/dist/response-policy-result-v1';
import {externalFact,policy,T0} from './response-policy.test-fixtures';
import {policyHash,type ActionableFact,type CaseState,type PolicyTransaction} from './response-policy.contract';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import type {ResponsePolicyV2EvidenceCut} from './response-policy-v2-evidence.owner';
import {genericEventAdmissionReceipt,GENERIC_EVENT_ADMISSION_KIND} from './response-policy-v2-generic-admission';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('same-owner committed result projection - real disposable Mongo',()=>{
 let connection:Connection,store:MongoResponsePolicyStore,projection:ResponsePolicyResultProjection;
 beforeAll(async()=>{connection=await createConnection(uri!,{dbName:`result_projection_${randomUUID().replaceAll('-','')}`}).asPromise();
  await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
  await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
  await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();
  store=new MongoResponsePolicyStore(connection);projection=new ResponsePolicyResultProjection(connection);
 });
 afterAll(async()=>{if(connection){await connection.dropDatabase();await connection.close();}});
 beforeEach(async()=>{for(const model of Object.values(connection.models))await model.deleteMany({}).exec();});
 function example(){const p=policy();p.name='Rear-door response';p.staffInstruction='Inspect the entrance';
  p.selectors=[{id:'entry',kind:'external_alert',sourceId:'entry',domainClass:'operational',registryIds:['camera-b']}];
  p.stages[0].condition={kind:'occurrence',selectorId:'entry'};p.stages[0].severity='critical';
  const fact=externalFact({id:'verified-entry',sourceId:'entry',registryId:'camera-b',incidentId:'incident-b',openingSourceId:'source-coordinate-b',originalSeverity:'medium'});
  const state:CaseState={id:'case',tenantId:p.tenantId,policyId:p.policyId,revision:p.revision,locationKey:'location',openedAt:T0,updatedAt:T0,status:'active',version:1,
    facts:[fact],stages:{[p.stages[0].id]:{at:T0,factIds:[fact.id],lastReminderAt:T0}},registryIds:['camera-b'],acknowledged:false,timerGeneration:1};
  const action:ActionableFact={id:'decision',tenantId:p.tenantId,policyId:p.policyId,policyRevision:p.revision,caseId:state.id,stageId:p.stages[0].id,severity:'critical',
    occurredAt:T0,factIds:[fact.id],incidentIds:['incident-b'],registryIds:['camera-b'],routeRefs:[],reason:'fixture-committed',kind:'stage'};
  return{p,fact,state,action};}
 async function seed(e:ReturnType<typeof example>){
  await connection.collection(connection.model(AlertIncidentEntity.name).collection.name).insertOne({id:'incident-b',tenantId:e.p.tenantId,cameraId:'camera-b',type:'entry',ruleName:'Unauthorized entry',severity:'medium',summary:'Original entry',status:'active'});
  await connection.collection(connection.model(AlertEntity.name).collection.name).insertOne({id:'event-b',ruleEpisodeSourceEventId:'source-coordinate-b',tenantId:e.p.tenantId,cameraId:'camera-b',incidentId:'incident-b',type:'entry',typeLabel:'Unauthorized entry',severity:'medium',ts:T0,receivedAt:T0+20});
 }
 async function committed(e:ReturnType<typeof example>,tx:PolicyTransaction){await tx.put('revision',String(e.p.revision),e.p);await tx.put('case',e.state.id,e.state);await tx.append('verified-fact',e.fact.id,e.fact);await tx.append('actionable',e.action.id,e.action);await projection.record(tx,e.p,e.state,[e.action]);}
 it('projects only a retained clock-verified V2 witness and rolls back a changed owner cut',async()=>{
  const e=example();e.fact.kind='rule';e.p.selectors[0].kind='rule';await seed(e);const {windowMs:unused,...base}=e.p;void unused;
  const p=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',clear:'manual',stages:[{...base.stages[0],
    condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'entry'}}}]});
  const hash=policyHash(e.fact),bounds={lower:T0,upper:T0};
  e.state.v2={version:2,policyRevision:p.revision,policyHash:policyHash(p),acceptedFacts:[{id:e.fact.id,payloadHash:hash}],contestedStages:[],
    committedStages:{[e.action.stageId]:{path:'0',nodePaths:['0'],factIds:[e.fact.id],factHashes:[hash],start:bounds,completion:bounds}},absenceDeadlines:[]};
  const cut:ResponsePolicyV2EvidenceCut={validUntil:T0+10000,facts:[{factId:e.fact.id,payloadHash:hash,incidentId:e.fact.incidentId,registryId:e.fact.registryId}],
    context:{tenantId:p.tenantId,policyId:p.policyId,policyRevision:p.revision,policyHash:policyHash(p),locationHash:e.state.locationKey,
      sourceRevisions:{entry:e.fact.sourceRevision},facts:[{id:e.fact.id,payloadHash:hash,selectorId:'entry',occurrenceId:e.fact.id,tenantId:p.tenantId,
        registryId:e.fact.registryId,locationHash:e.state.locationKey,sourceId:e.fact.sourceId,sourceKind:'rule',sourceRevision:e.fact.sourceRevision,
        domainClass:e.fact.domainClass,onset:bounds,kind:'point'}],completeness:[],orderProofs:[],retainedFactHashes:new Set([hash])}};
  await store.transaction(p.tenantId,p.policyId,async tx=>{await tx.put('revision',String(p.revision),p);await tx.put('case',e.state.id,e.state);
    await tx.append('verified-fact',e.fact.id,e.fact);await tx.append('actionable',e.action.id,e.action);await projection.recordV2(tx,p,e.state,[e.action],cut);});
  expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'response-result-decision'})).toBe(1);
  const changed={...cut,facts:cut.facts.map(value=>({...value,incidentId:'foreign'}))};
  await expect(store.transaction(p.tenantId,p.policyId,async tx=>{const second={...e.action,id:'another-decision'};await tx.append('actionable',second.id,second);
    await projection.recordV2(tx,p,e.state,[second],changed);})).rejects.toThrow('response_result_projection_unavailable');
  expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'response-result-decision'})).toBe(1);
 });
 it('projects reported SOURCE time separately from an owner decision time',async()=>{
  const e=example();await seed(e);const {windowMs:unused,...base}=e.p;void unused;
  const p=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',clear:'manual',selectors:[{id:'entry',kind:'alert_type',sourceId:'entry',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-b']}],
    stages:[{...base.stages[0],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'entry'}}}]});
  const sourceFact={contractVersion:'alerts.source-actionable.v1' as const,id:'source-fact',tenantId:p.tenantId,registryId:'camera-b',eventId:'event-b',incidentId:'incident-b',
    typeKey:'entry',severity:'medium' as const,occurredAt:T0,edge:'exact_type' as const,causalActionId:'cause',sourceRevision:1,routingAuthorityRef:'route',routingRevision:1};
  const hash=policyHash(sourceFact),reference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:p.tenantId,registryId:'camera-b',id:sourceFact.id,hash};
  const receipt=genericEventAdmissionReceipt({tenantId:p.tenantId,registryId:'camera-b',eventId:'event-b',principalType:'client',principalId:'producer',inputHash:'b'.repeat(64),
    cameraIdentityHash:'d'.repeat(64),occurredAtMs:T0,receivedAtMs:T0+20},undefined,reference,'incident-b','catalog-id','c'.repeat(64));if(!receipt)throw new Error('fixture receipt unavailable');
  e.action={...e.action,factIds:[sourceFact.id],occurredAt:T0+30};e.state={...e.state,facts:[],stages:{[e.action.stageId]:{at:T0+30,factIds:[sourceFact.id],lastReminderAt:T0+30}},
    v2:{version:2,policyRevision:p.revision,policyHash:policyHash(p),acceptedFacts:[{id:sourceFact.id,payloadHash:hash}],contestedStages:[],absenceDeadlines:[],
      committedStages:{[e.action.stageId]:{path:'0',nodePaths:['0'],factIds:[sourceFact.id],factHashes:[hash],start:null,completion:null,timeKind:'unknown',decisionAt:T0+30}}}};
  const cut:ResponsePolicyV2EvidenceCut={validUntil:T0+10000,facts:[{factId:sourceFact.id,payloadHash:hash,incidentId:'incident-b',registryId:'camera-b'}],
    context:{tenantId:p.tenantId,policyId:p.policyId,policyRevision:p.revision,policyHash:policyHash(p),locationHash:e.state.locationKey,sourceRevisions:{entry:'a'.repeat(64)},
      facts:[{id:sourceFact.id,payloadHash:hash,selectorId:'entry',occurrenceId:'event-b',tenantId:p.tenantId,registryId:'camera-b',locationHash:e.state.locationKey,
        sourceId:'entry',sourceKind:'alert_type',sourceRevision:'a'.repeat(64),domainClass:'operational',onset:null,kind:'point'}],completeness:[],orderProofs:[],retainedFactHashes:new Set([hash])}};
  // SOURCE owner is a deliberate test double; real current-source authority is qualified separately.
  const subject=new ResponsePolicyResultProjection(connection,{readRetainedGenericInSession:async()=>sourceFact} as never);
  await connection.model(RESPONSE_POLICY_MODEL).create({tenantId:p.tenantId,policyId:sourceControlPolicyId(p.tenantId),kind:GENERIC_EVENT_ADMISSION_KIND,key:sourceFact.id,data:receipt});
  await store.transaction(p.tenantId,p.policyId,async tx=>{await tx.put('revision',String(p.revision),p);await tx.put('case',e.state.id,e.state);
    await tx.append('actionable',e.action.id,e.action);await subject.recordV2(tx,p,e.state,[e.action],cut);});
  const row=await connection.model<ResponsePolicyRecord<{view:unknown}>>(RESPONSE_POLICY_MODEL).findOne({kind:'incident-response'}).lean();
  expect(ResponsePolicyResultV1Schema.parse(row?.data.view)).toMatchObject({occurredAt:T0+30,occurredAtAuthority:'owner_decision',facts:[{sourceAt:T0,confirmedAt:T0+20,sourceTimeAssurance:'producer_reported_unverified'}]});
 });
 it('commits one immutable decision/view and durable notice without rewriting original evidence or resending on replay',async()=>{const e=example();await seed(e);
  await store.transaction(e.p.tenantId,e.p.policyId,tx=>committed(e,tx));const rows=connection.model<ResponsePolicyRecord<{incidentId:string;view:unknown}>>(RESPONSE_POLICY_MODEL),outbox=connection.model(ALERTS_OUTBOX_MODEL);
  const saved=await rows.findOne({kind:'incident-response'}).lean();const view=ResponsePolicyResultV1Schema.parse(saved?.data.view);expect(view).toMatchObject({decisionId:'decision',severity:'critical',policyName:'Rear-door response',staffInstruction:'Inspect the entrance'});
  expect(view.explanation).toContain('Unauthorized entry');expect(view.facts[0]).toMatchObject({originalSeverity:'medium',eventId:'event-b',receivedAt:T0+20});
  expect(await connection.model(AlertIncidentEntity.name).findOne({id:'incident-b'}).lean()).toMatchObject({severity:'medium',summary:'Original entry'});
  await store.transaction(e.p.tenantId,e.p.policyId,tx=>projection.record(tx,e.p,e.state,[e.action]));
  expect(await outbox.countDocuments({eventType:RESPONSE_POLICY_CHANGED_EVENT})).toBe(1);expect(await rows.countDocuments({kind:'response-result-decision'})).toBe(1);
  expect(await connection.model(AlertTriageGenerationEntity.name).findOne({tenantId:e.p.tenantId}).lean()).toMatchObject({generation:1});
 });
 it('rolls back projection, generation and notice with the original evaluator transaction',async()=>{const e=example();await seed(e);
  await expect(store.transaction(e.p.tenantId,e.p.policyId,async tx=>{await committed(e,tx);throw new Error('abort-owner');})).rejects.toThrow('abort-owner');
  expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'incident-response'})).toBe(0);expect(await connection.model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(0);
  expect(await connection.model(AlertTriageGenerationEntity.name).countDocuments()).toBe(0);
 });
 it('requires actual same-tenant incident camera membership and retained immutable actionable coordinates',async()=>{const e=example();await seed(e);e.fact.registryId='foreign-camera';
  await expect(store.transaction(e.p.tenantId,e.p.policyId,tx=>committed(e,tx))).rejects.toThrow('response_result_projection_unavailable');
  expect(await connection.model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(0);
 });
 it('holds a native staff opening when actual SOURCE owner evidence is absent',async()=>{
   const e=example();e.p.followUp={workflow:'operations_ledger',workflowId:'workflow',taskPolicyRevision:'1',ownerId:'staff',verificationRequired:true};
   e.fact.kind='rule';e.state.facts=[e.fact];await seed(e);
   await connection.model(AlertIncidentEntity.name).updateOne({id:'incident-b'},{$set:{lifecycle:'rule_episode',ruleId:e.fact.sourceId,episodeId:e.fact.episodeId}});
   await connection.model(AlertEntity.name).updateOne({id:'event-b'},{$set:{ruleEpisodeOperation:'open','payload.aiRule':{ruleId:e.fact.sourceId,episodeId:e.fact.episodeId}}});
   await expect(store.transaction(e.p.tenantId,e.p.policyId,tx=>committed(e,tx))).rejects.toThrow('response_policy_follow_up_source_unavailable');
   expect(await connection.model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(0);
  });
 it('records explicit case resolution while retaining the original explanation history',async()=>{const e=example();await seed(e);await store.transaction(e.p.tenantId,e.p.policyId,tx=>committed(e,tx));
  e.state={...e.state,status:'closed',version:2,closedAt:T0+100};await store.transaction(e.p.tenantId,e.p.policyId,async tx=>{await tx.put('case',e.state.id,e.state);await projection.record(tx,e.p,e.state,[]);});
  expect(await connection.model(RESPONSE_POLICY_MODEL).findOne({kind:'incident-response'}).lean()).toMatchObject({data:{view:{state:'resolved'}}});
  expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'response-result-history'})).toBe(2);
  expect(await connection.model(ALERTS_OUTBOX_MODEL).countDocuments({eventType:RESPONSE_POLICY_CHANGED_EVENT})).toBe(2);
 });
});
