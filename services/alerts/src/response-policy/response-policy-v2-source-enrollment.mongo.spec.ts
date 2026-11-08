import {randomUUID} from 'node:crypto';
import {createConnection,type ClientSession,type Connection} from 'mongoose';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../models/notification-routing.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../models/alerts-incident-journal.model';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {AlertTypesService} from '../services/alert-types.service';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {MongoNotificationDecisionStore} from '../notification-decisions/notification-decisions.store';
import {NotificationDecisionsService} from '../notification-decisions/notification-decisions.service';
import {NotificationActionableAuthority} from '../notification-decisions/notification-actionable-authority';
import {actionableReference} from '../notification-decisions/notification-decisions.contract';
import {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {snapshotPolicyCandidatesInSession} from '../notification-decisions/source-owner/notification-policy-manifest';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from './response-policy.store';
import {policy as legacyPolicy} from './response-policy.test-fixtures';
import {ResponsePolicyV2SourceEnrollment} from './response-policy-v2-source-enrollment';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI,dbName=`veyviz_v2_enrollment_${randomUUID().replaceAll('-','')}`;
// Controlled Mongo owner fixture; it does not represent an actual producer clock or an installed runtime.
(uri?describe:describe.skip)('V2 enrollment from committed SOURCE — real Alerts owners',()=>{
  let connection:Connection,owner:MongoNotificationSourceOwner,subject:ResponsePolicyV2SourceEnrollment;
  let pendingKey='',callbackFailure=false,callbackObservations=0;
  const tenantId='tenant',cameraId='camera-a',incidentId='incident',eventId='event',base=Date.now()-5000;
  const records=()=>connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),alerts=()=>connection.model(AlertEntity.name);
  const transact=async<T>(work:(session:ClientSession)=>Promise<T>)=>{const session=await connection.startSession();try{
    const value=await session.withTransaction(async()=>({result:await work(session)}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    if(!value)throw new Error('fixture transaction unavailable');return value.result;
  }finally{await session.endSession();}};
  beforeAll(async()=>{
    if(!/^veyviz_v2_enrollment_[a-f0-9]{32}$/.test(dbName))throw new Error('invalid fixture database');
    connection=await createConnection(uri!,{dbName}).asPromise();
    connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema);connection.model(AlertEntity.name,AlertSchema);
    connection.model(AlertIncidentEntity.name,AlertIncidentSchema);connection.model(AlertTypeEntity.name,AlertTypeSchema);
    connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema);connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema);
    connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema);connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);
    for(const model of Object.values(connection.models))await model.init();
    const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    const authority=new NotificationActionableAuthority(undefined,undefined,{assertTriggerInSession:(tx,fact,trigger)=>owner.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    const decisions=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    owner=new MongoNotificationSourceOwner(connection,routing,decisions,undefined,async(session,reference,snapshot)=>{
      const keys=await subject.enqueueSnapshotInSession(session,reference,snapshot);callbackObservations++;
      if(keys.length!==1)throw new Error('expected one V2 enrollment');pendingKey=keys[0];
      if(callbackFailure)throw new Error('fixture rollback after enrollment');
    });subject=new ResponsePolicyV2SourceEnrollment(connection,owner);
  },60000);
  beforeEach(async()=>{pendingKey='';callbackFailure=false;callbackObservations=0;for(const model of Object.values(connection.models))await model.deleteMany({});});
  afterAll(async()=>{try{if(connection){if(connection.name!==dbName||!/^veyviz_v2_enrollment_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture cleanup refused');
    const allowed=new Set(Object.values(connection.models).map(model=>model.collection.name));
    const actual=await connection.db!.listCollections({},{nameOnly:true}).toArray();if(actual.some(row=>!allowed.has(row.name)))throw new Error('foreign fixture collection');
    for(const row of actual)await connection.db!.dropCollection(row.name);}}finally{await connection?.close();}},60000);
  it('installs the bounded pending recovery index in the existing owner collection',async()=>{
    const indexes=await records().collection.indexes(),index=indexes.find(value=>value.name==='response_policy_v2_source_pending');
    expect(index?.key).toEqual({kind:1,'data.status':1,'data.nextAttemptAt':1,_id:1});
    expect(index?.partialFilterExpression).toEqual({kind:'i3.v2-source-pending','data.status':'pending'});
  });
  it('enrolls the committed SOURCE once, holds unknown clock, and rejects a foreign reference',async()=>{
    const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    await routing.setSettings(tenantId,{recipients:[]});
    const drain={version:1,tenantId,prepareId:'prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:base-1000};
    await transact(async session=>{await touchActiveAlertsTenant(connection,session,tenantId);
      await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      await records().create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:7,throughJournalRevision:0,prepareId:'prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},
        {tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.cutover-drain',key:'prepare',data:drain}],{session,ordered:true});});
    const types=connection.model(AlertTypeEntity.name);await types.create({tenantId,id:'custom',key:'custom',label:'Custom',category:'operational',enabled:true,scope:{cameraIds:[cameraId]}});
    const selection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'custom',{cameraId,siteId:'site'});if(!selection)throw new Error('selection unavailable');
    await types.create({tenantId,id:'other',key:'other',label:'Other',category:'operational',enabled:true,scope:{cameraIds:[cameraId]}});
    const otherSelection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'other',{cameraId,siteId:'site'});if(!otherSelection)throw new Error('selection unavailable');
    const {windowMs:unused,...legacy}=legacyPolicy();void unused;
    const policy={...legacy,schemaVersion:'responsePolicyV2',selectors:[{id:'a',kind:'alert_type',sourceId:'custom',sourceRevision:selection.revision,domainClass:'operational',registryIds:[cameraId]},
      {id:'b',kind:'alert_type',sourceId:'other',sourceRevision:otherSelection.revision,domainClass:'operational',registryIds:[cameraId]}],
      stages:[{id:'medium',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'a'}},routeRefs:[]}],clear:'manual'};
    const v1={...legacyPolicy(),policyId:'legacy-policy'};
    await records().create([{tenantId,policyId:policy.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId,policyId:policy.policyId,kind:'revision',key:'1',data:policy},
      {tenantId,policyId:v1.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId,policyId:v1.policyId,kind:'revision',key:'1',data:v1}]);
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    const captured=await transact(async session=>{
      await connection.model(AlertIncidentEntity.name).create([{id:incidentId,tenantId,cameraId,activeMatchKey:'group',status:'active',ruleId:'group',type:'custom',severity:'high',severityRank:3,firstSeenAt:base,lastSeenAt:base,detectionCount:1,alertTags:[],sourceEventIds:[eventId],latestEventId:eventId}],{session});
      const [alert]=await alerts().create([{id:eventId,dedupeKey:eventId,tenantId,cameraId,siteId:'site',incidentId,ts:base,type:'custom',category:'operational',severity:'high',payload:{},notifications:{},status:'active'}],{session});
      const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:eventId,incidentId,occurredAt:base,type:'custom',severity:'high'},session);
      await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
      return owner.captureInSession(session,{tenantId,eventId,incidentId,groupOpened:true},{eligible:true,selection});
    });
    if(captured.status!=='captured')throw new Error('SOURCE unavailable');
    expect(callbackObservations).toBe(1);expect(pendingKey).not.toBe('');
    expect(await records().countDocuments({tenantId,kind:'i3.v2-source-pending','data.immutable.policyId':v1.policyId})).toBe(0);
    const reference=actionableReference(captured.facts.find(fact=>fact.edge==='exact_type')!);
    const poison='a'.repeat(64);await records().create({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i3.v2-source-pending',key:poison,
      data:{immutable:{version:1,policyId:policy.policyId,reference:{...reference,id:'missing'}},status:'pending',attempt:0,nextAttemptAt:1}});
    await records().create({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i3.v2-source-pending',key:'malformed',
      data:{immutable:{version:1,policyId:policy.policyId,reference},status:'pending',attempt:'invalid',nextAttemptAt:0}});
    const restarted=new ResponsePolicyV2SourceEnrollment(connection,owner),first=await restarted.recoverPage(3),second=await restarted.recoverPending(tenantId,pendingKey);
    expect(first).toEqual({processed:3,completed:1,deferred:2});expect(second.status).toBe('complete');
    expect(await records().findOne({tenantId,kind:'i3.v2-source-pending',key:poison}).lean()).toMatchObject({data:{status:'pending',attempt:1}});
    expect(await records().findOne({tenantId,kind:'i3.v2-source-pending',key:'malformed'}).lean()).toMatchObject({data:{status:'pending',recoveryReason:'malformed_pending_record'}});
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'v2.source-enrollment'})).toBe(1);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'actionable'})).toBe(0);
    expect(await records().findOne({tenantId,policyId:policy.policyId,kind:'v2.source-enrollment'}).lean()).toMatchObject({data:{clockState:'unknown',incidentId}});
    const firstCase=await records().findOne({tenantId,policyId:policy.policyId,kind:'case'}).lean();
    const otherIncident='incident-other',otherEvent='event-other';
    await transact(async session=>{
      await connection.model(AlertIncidentEntity.name).create([{id:otherIncident,tenantId,cameraId,activeMatchKey:'other-group',status:'active',ruleId:'other',type:'other',severity:'high',severityRank:3,firstSeenAt:base+50,lastSeenAt:base+50,detectionCount:1,alertTags:[],sourceEventIds:[otherEvent],latestEventId:otherEvent}],{session});
      const [alert]=await alerts().create([{id:otherEvent,dedupeKey:otherEvent,tenantId,cameraId,siteId:'site',incidentId:otherIncident,ts:base+50,type:'other',category:'operational',severity:'high',payload:{},notifications:{},status:'active'}],{session});
      const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:otherEvent,incidentId:otherIncident,occurredAt:base+50,type:'other',severity:'high'},session);
      await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
      return owner.captureInSession(session,{tenantId,eventId:otherEvent,incidentId:otherIncident,groupOpened:true},{eligible:true,selection:otherSelection});
    });
    await restarted.recoverPending(tenantId,pendingKey);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
    expect(await records().findOne({tenantId,policyId:policy.policyId,kind:'v2.source-enrollment','data.incidentId':otherIncident}).lean())
      .toMatchObject({data:{caseId:firstCase?.key,clockState:'unknown',incidentId:otherIncident}});
    callbackFailure=true;
    await expect(transact(async session=>{
      const later='event-rollback';await connection.model(AlertIncidentEntity.name).updateOne({tenantId,id:incidentId},{$inc:{detectionCount:1},$addToSet:{sourceEventIds:later},$set:{lastSeenAt:base+100}},{session});
      const [alert]=await alerts().create([{id:later,dedupeKey:later,tenantId,cameraId,siteId:'site',incidentId,ts:base+100,type:'custom',category:'operational',severity:'high',payload:{},notifications:{},status:'active'}],{session});
      const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:later,incidentId,occurredAt:base+100,type:'custom',severity:'high'},session);
      await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
      return owner.captureInSession(session,{tenantId,eventId:later,incidentId,groupOpened:false},{eligible:true,selection});
    })).rejects.toThrow('fixture rollback after enrollment');
    expect(await alerts().countDocuments({tenantId,id:'event-rollback'})).toBe(0);
    expect(await records().countDocuments({tenantId,kind:'i3.v2-source-pending'})).toBe(4);
    callbackFailure=false;
    await expect(subject.enrollCommitted({...reference,tenantId:'foreign'},policy.policyId)).rejects.toThrow();
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
    await records().updateOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.catalog-event-binding',key:reference.id},{$set:{'data.digest':'f'.repeat(64)}});
    await expect(subject.enrollCommitted(reference,policy.policyId)).rejects.toThrow();
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
  },60000);
  it('snapshots current and pinned V2 policy revisions and refuses malformed stored revisions',async()=>{
    const {windowMs:unused,...legacy}=legacyPolicy();void unused;
    const v2={...legacy,schemaVersion:'responsePolicyV2',selectors:[{id:'a',kind:'alert_type',sourceId:'custom',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:[cameraId]}],
      stages:[{id:'medium',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'a'}},routeRefs:[]}],clear:'manual'};
    await records().create([{tenantId,policyId:v2.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId,policyId:v2.policyId,kind:'revision',key:'1',data:v2}]);
    const first=await transact(session=>snapshotPolicyCandidatesInSession(records() as never,session,tenantId,cameraId,'first'));
    expect(first.candidates).toEqual([expect.objectContaining({policyId:v2.policyId,revision:1})]);
    await records().create({tenantId,policyId:v2.policyId,kind:'case',key:'case-1',data:{id:'case-1',tenantId,policyId:v2.policyId,revision:1,status:'active',registryIds:[cameraId]}});
    await records().create({tenantId,policyId:v2.policyId,kind:'revision',key:'2',data:{...v2,revision:2}});
    await records().updateOne({tenantId,policyId:v2.policyId,kind:'head',key:'head'},{$set:{data:{revision:2,publishedRevision:2,enabled:true}}});
    const next=await transact(session=>snapshotPolicyCandidatesInSession(records() as never,session,tenantId,cameraId,'next'));
    expect(next.candidates).toEqual([expect.objectContaining({policyId:v2.policyId,revision:2})]);
    expect(next.pinnedCases).toEqual([expect.objectContaining({policyId:v2.policyId,caseId:'case-1',revision:1})]);
    await records().updateOne({tenantId,policyId:v2.policyId,kind:'revision',key:'2'},{$set:{'data.selectors':[]}});
    await expect(transact(session=>snapshotPolicyCandidatesInSession(records() as never,session,tenantId,cameraId,'bad'))).rejects.toThrow();
  },60000);
});
