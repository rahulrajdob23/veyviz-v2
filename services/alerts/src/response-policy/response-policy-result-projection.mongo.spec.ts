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
import type {ActionableFact,CaseState,PolicyTransaction} from './response-policy.contract';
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
 it('enqueues one real native staff opening and rolls it back with the decision',async()=>{
  const e=example();e.p.followUp={workflow:'operations_ledger',workflowId:'workflow',taskPolicyRevision:'1',ownerId:'staff',verificationRequired:true};
  e.fact.kind='rule';e.state.facts=[e.fact];await seed(e);
  await connection.model(AlertIncidentEntity.name).updateOne({id:'incident-b'},{$set:{lifecycle:'rule_episode',ruleId:e.fact.sourceId,episodeId:e.fact.episodeId}});
  await connection.model(AlertEntity.name).updateOne({id:'event-b'},{$set:{ruleEpisodeOperation:'open','payload.aiRule':{ruleId:e.fact.sourceId,episodeId:e.fact.episodeId}}});
  await expect(store.transaction(e.p.tenantId,e.p.policyId,async tx=>{await committed(e,tx);throw new Error('abort-staff');})).rejects.toThrow('abort-staff');
  expect(await connection.model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(0);
  await connection.model(AlertIncidentEntity.name).updateOne({id:'incident-b'},{$unset:{lifecycle:1}});
  await expect(store.transaction(e.p.tenantId,e.p.policyId,tx=>committed(e,tx))).rejects.toThrow('response_policy_follow_up_source_unavailable');
  expect(await connection.model(ALERTS_OUTBOX_MODEL).countDocuments()).toBe(0);
  await connection.model(AlertIncidentEntity.name).updateOne({id:'incident-b'},{$set:{lifecycle:'rule_episode'}});
  await store.transaction(e.p.tenantId,e.p.policyId,tx=>committed(e,tx));
  const outbox=connection.model(ALERTS_OUTBOX_MODEL);expect(await outbox.findOne({eventType:RESPONSE_POLICY_STAFF_EVENT}).lean()).toMatchObject({aggregateId:e.action.id,
    payload:{decisionId:e.action.id,sourceEventId:'source-coordinate-b',openingAlertId:'event-b',registryId:'camera-b'}});
  await store.transaction(e.p.tenantId,e.p.policyId,tx=>projection.record(tx,e.p,e.state,[e.action]));
  expect(await outbox.countDocuments({eventType:RESPONSE_POLICY_STAFF_EVENT})).toBe(1);
 });
 it('records explicit case resolution while retaining the original explanation history',async()=>{const e=example();await seed(e);await store.transaction(e.p.tenantId,e.p.policyId,tx=>committed(e,tx));
  e.state={...e.state,status:'closed',version:2,closedAt:T0+100};await store.transaction(e.p.tenantId,e.p.policyId,async tx=>{await tx.put('case',e.state.id,e.state);await projection.record(tx,e.p,e.state,[]);});
  expect(await connection.model(RESPONSE_POLICY_MODEL).findOne({kind:'incident-response'}).lean()).toMatchObject({data:{view:{state:'resolved'}}});
  expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'response-result-history'})).toBe(2);
  expect(await connection.model(ALERTS_OUTBOX_MODEL).countDocuments({eventType:RESPONSE_POLICY_CHANGED_EVENT})).toBe(2);
 });
});
