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
import {sourceControlPolicyId,SOURCE_CONTROL_KIND} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
import {policy as legacyPolicy} from './response-policy.test-fixtures';
import {ResponsePolicyV2SourceEnrollment} from './response-policy-v2-source-enrollment';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI,dbName=`veyviz_v2_enrollment_${randomUUID().replaceAll('-','')}`;
// Controlled Mongo owner fixture; it does not represent an actual producer clock or an installed runtime.
(uri?describe:describe.skip)('V2 enrollment from committed SOURCE — real Alerts owners',()=>{
  let connection:Connection,owner:MongoNotificationSourceOwner,subject:ResponsePolicyV2SourceEnrollment;
  const tenantId='tenant',cameraId='camera-a',incidentId='incident',eventId='event',base=Date.now()-5000;
  const records=()=>connection.model(RESPONSE_POLICY_MODEL),alerts=()=>connection.model(AlertEntity.name);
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
    owner=new MongoNotificationSourceOwner(connection,routing,decisions);subject=new ResponsePolicyV2SourceEnrollment(connection,owner);
  },60000);
  afterAll(async()=>{try{if(connection){if(connection.name!==dbName||!/^veyviz_v2_enrollment_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture cleanup refused');
    const allowed=new Set(Object.values(connection.models).map(model=>model.collection.name));
    const actual=await connection.db!.listCollections({},{nameOnly:true}).toArray();if(actual.some(row=>!allowed.has(row.name)))throw new Error('foreign fixture collection');
    for(const row of actual)await connection.db!.dropCollection(row.name);}}finally{await connection?.close();}},60000);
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
    const {windowMs:unused,...legacy}=legacyPolicy();void unused;
    const policy={...legacy,schemaVersion:'responsePolicyV2',selectors:[{id:'a',kind:'alert_type',sourceId:'custom',sourceRevision:selection.revision,domainClass:'operational',registryIds:[cameraId]}],
      stages:[{id:'medium',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'a'}},routeRefs:[]}],clear:'manual'};
    await records().create([{tenantId,policyId:policy.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId,policyId:policy.policyId,kind:'revision',key:'1',data:policy}]);
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    let pendingKey='';const captured=await transact(async session=>{
      await connection.model(AlertIncidentEntity.name).create([{id:incidentId,tenantId,cameraId,activeMatchKey:'group',status:'active',ruleId:'group',type:'custom',severity:'high',severityRank:3,firstSeenAt:base,lastSeenAt:base,detectionCount:1,alertTags:[],sourceEventIds:[eventId],latestEventId:eventId}],{session});
      const [alert]=await alerts().create([{id:eventId,dedupeKey:eventId,tenantId,cameraId,siteId:'site',incidentId,ts:base,type:'custom',category:'operational',severity:'high',payload:{},notifications:{},status:'active'}],{session});
      const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:eventId,incidentId,occurredAt:base,type:'custom',severity:'high'},session);
      await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
      const result=await owner.captureInSession(session,{tenantId,eventId,incidentId,groupOpened:true},{eligible:true,selection});
      if(result.status!=='captured')throw new Error('SOURCE unavailable');
      pendingKey=await subject.enqueueInSession(session,actionableReference(result.facts.find(fact=>fact.edge==='exact_type')!),policy.policyId);
      return result;
    });
    if(captured.status!=='captured')throw new Error('SOURCE unavailable');
    const reference=actionableReference(captured.facts.find(fact=>fact.edge==='exact_type')!);
    const restarted=new ResponsePolicyV2SourceEnrollment(connection,owner),first=await restarted.recoverPending(tenantId,pendingKey),second=await restarted.recoverPending(tenantId,pendingKey);
    expect(second.status).toBe('complete');expect(first.status).toBe('awaiting_owner_clock');
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'v2.source-enrollment'})).toBe(1);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'actionable'})).toBe(0);
    expect(await records().findOne({tenantId,policyId:policy.policyId,kind:'v2.source-enrollment'}).lean()).toMatchObject({data:{clockState:'unknown',incidentId}});
    await expect(subject.enrollCommitted({...reference,tenantId:'foreign'},policy.policyId)).rejects.toThrow();
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
    await records().updateOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.catalog-event-binding',key:reference.id},{$set:{'data.digest':'f'.repeat(64)}});
    await expect(subject.enrollCommitted(reference,policy.policyId)).rejects.toThrow();
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
  },60000);
});
