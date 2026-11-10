import {DeliveryProviderError} from '@veyviz/shared/dist/domain/delivery-outbox';
import {SourceCutoverCoordinator,LEGACY_CUTOVER_INDEX,LEGACY_CUTOVER_KEYS,LEGACY_INVENTORY_INDEX,LEGACY_INVENTORY_KEYS} from './source-cutover-coordinator';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {touchActiveAlertsTenant} from '../alerts-tenant-fence';
import {createHash} from 'node:crypto';
import {of} from 'rxjs';
import {ruleEpisodeEventId} from '@veyviz/contracts/dist/rule-episode-v1';
import {ConfiguredActionIntake} from '../configured-action-intake';
import {ConfiguredActionJoin} from '../configured-action-join';
import {AlertTypesService} from '../../services/alert-types.service';
import {ConfigService} from '@nestjs/config';
import {DeliveryJobEntity,DeliveryJobSchema} from '../../models/delivery-job.model';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from '../../models/delivery-attempt.model';
import {DeliveryOutboxService} from '../../services/delivery-outbox.service';
import {NotificationRecipientAuthority} from '../notification-recipient-authority';
import {NotificationRuntime} from '../notification-runtime';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../../models/alert-triage.model';
// Cloud-only actual owner Mongo fixture. Installer rows are TEST setup, not live both-writer readiness.
import {createConnection,type ClientSession,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AlertEntity,AlertSchema} from '../../models/alert.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../../models/alert-type.model';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../../models/notification-routing.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../../models/alerts-incident-journal.model';
import {AlertsIncidentJournalService} from '../../services/alerts-incident-journal.service';
import {NotificationRoutingService} from '../../services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,MongoResponsePolicyStore} from '../../response-policy/response-policy.store';
import {fixture as policyAuthorityFixture, policy as policyFixture} from '../../response-policy/response-policy.test-fixtures';
import {ResponsePolicyService} from '../../response-policy/response-policy.service';
import {policyHash} from '../../response-policy/response-policy.contract';
import {MongoNotificationDecisionStore} from '../notification-decisions.store';
import {NotificationDecisionsService} from '../notification-decisions.service';
import {NotificationActionableAuthority} from '../notification-actionable-authority';
import {actionableReference,occurrenceId,occurrencePolicyId,type SourceActionableReference,type Trigger} from '../notification-decisions.contract';
import {MongoNotificationSourceOwner} from './notification-source-owner';
import {CATALOG_EVENT_BINDING_KIND,validCatalogEventBinding} from './catalog-event-binding';
import {GENERIC_EVENT_ADMISSION_KIND,GenericEventAdmissionReceiptSchema,GENERIC_HTTP_TIME_CONTRACT} from '../../response-policy/response-policy-v2-generic-admission';
import {GenericProducerTimeOwner} from '../../response-policy/response-policy-v2-producer-time.owner';
import {NotificationService} from '../../notification.service';
import {MongoSourceOnlyCut} from './notification-source-only-cut';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND,SOURCE_CAPTURE_KIND,SOURCE_FACT_KIND,SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema,SourceFactRecordSchema,SourceDrainReceiptSchema,PendingSourceControlSchema} from './notification-source-owner.contract';

type RecordRow={tenantId:string;policyId:string;kind:string;key:string;data:unknown;fence?:number};
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo I4 source capture/readback (test-installed control; no notification/provider/closed-cut authority)',()=>{
  let connection:Connection,routing:NotificationRoutingService,journal:AlertsIncidentJournalService,owner:MongoNotificationSourceOwner,domain:NotificationDecisionsService;
  const dbName=`i4_source_${randomUUID().replaceAll('-','')}`,tenantId='tenant-a',cameraId='canonical-camera-a',incidentId='native-incident-a',base=Date.now()-60000;
  const records=()=>connection.model<RecordRow>(RESPONSE_POLICY_MODEL);
  const alerts=()=>connection.model<AlertEntity>(AlertEntity.name);
  const incidents=()=>connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);
  const journals=()=>connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name);
  const controlScope=()=>({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'});
  const drain=(changes:Record<string,unknown>={})=>({version:1,tenantId,prepareId:'fixture-prepare',writerGeneration:changes.writerGeneration??7,
    throughJournalRevision:changes.throughJournalRevision??0,quiescedAt:base-1000});
  const control=(changes:Record<string,unknown>={})=>({version:2,writerGeneration:7,throughJournalRevision:0,
    prepareId:'fixture-prepare',drainReceiptHash:ruleEpisodeHash(drain(changes)),status:'active',...changes});
  const install=async(changes:Record<string,unknown>={})=>{const session=await connection.startSession();try{
    await session.withTransaction(async()=>{await touchActiveAlertsTenant(connection,session,tenantId);
      await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      await records().create([{...controlScope(),data:control(changes)},{tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.cutover-drain',key:'fixture-prepare',data:drain(changes)}],{session,ordered:true});});
  }finally{await session.endSession();}};
  const transact=async<T>(work:(session:ClientSession)=>Promise<T>)=>{
    const session=await connection.startSession();
    try{const result=await session.withTransaction(async()=>({value:await work(session)}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      if(!result)throw new Error('fixture transaction unconfirmed');return result.value;
    }finally{await session.endSession();}
  };
  // Actual schema writes, journal allocator and same-session link; root owns the original AppService hook integration.
  const seed=async(session:ClientSession,eventId:string,groupOpened=true,capture=true,source=owner,typeKey='person_down')=>{
    const ts=base+(eventId==='event-later'?1000:0);
    if(groupOpened)await incidents().create([{id:incidentId,tenantId,cameraId,activeMatchKey:'fixture-native-group',status:'active',
      ruleId:'native-group',type:typeKey,severity:'high',severityRank:3,firstSeenAt:ts,lastSeenAt:ts,detectionCount:1,
      alertTags:[],sourceEventIds:[eventId],latestEventId:eventId}],{session,ordered:true});
    else await incidents().updateOne({tenantId,id:incidentId},{$inc:{detectionCount:1},$max:{lastSeenAt:ts},$addToSet:{sourceEventIds:eventId}},{session});
    const [alert]=await alerts().create([{id:eventId,dedupeKey:eventId,tenantId,cameraId,incidentId,ts,type:typeKey,category:'operational',severity:'high',
      payload:{privateEvidence:'fixture-private-notification-source',snapshotToken:'fixture-secret-never-copy'},notifications:{},status:'active'}],{session,ordered:true});
    const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:eventId,incidentId,occurredAt:ts,type:typeKey,severity:'high'},session);
    await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
    return {revision:appended.event.revision,result:capture?await source.captureInSession(session,{tenantId,eventId,incidentId,groupOpened}):null};
  };
  const sourceRows=()=>records().find({kind:{$in:[SOURCE_CAPTURE_KIND,SOURCE_FACT_KIND]}}).lean().exec();
  const facts=async()=> (await records().find({kind:SOURCE_FACT_KIND}).sort({key:1}).lean().exec()).map(row=>SourceFactRecordSchema.parse(row.data));
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName}).asPromise();
    const hello=await connection.db!.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('I4 source requires transactional Mongo');
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(DeliveryJobEntity.name,DeliveryJobSchema).init();await connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema).init();
    routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    journal=new AlertsIncidentJournalService(journals(),connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name));
    const authority=new NotificationActionableAuthority(undefined,undefined,{
      assertTriggerInSession:(tx,fact,trigger)=>owner.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    domain=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    owner=new MongoNotificationSourceOwner(connection,routing,domain);
  },30000);
  beforeEach(async()=>{for(const model of Object.values(connection.models))await model.deleteMany({});});
  afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i4_source_[a-f0-9]{32}$/.test(dbName))throw new Error('Foreign fixture cleanup refused');await connection.dropDatabase();}finally{await connection.close();}}});

  it('pins the raw catalog revision on only the new exact-type fact and preserves it on replay or label rename',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    await types.create({tenantId,id:'custom-id',key:'custom',label:'Old name',category:'operational',enabled:true,scope:{cameraIds:[cameraId]}});
    const selection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'custom',{cameraId,siteId:'site-a'});
    if(!selection)throw new Error('missing fixture catalog selection');
    await types.updateOne({tenantId,key:'custom'},{$set:{label:'New name'}});
    const result=await transact(async session=>{await seed(session,'event-custom',true,false,owner,'custom');
      await alerts().updateOne({tenantId,id:'event-custom'},{$set:{siteId:'site-a','payload.aiRule':{alertTypeKey:'custom'}}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-custom',incidentId,groupOpened:true},{eligible:true,selection});});
    if(result.status!=='captured')throw new Error('fixture capture unavailable');
    const bindings=await records().find({tenantId,kind:CATALOG_EVENT_BINDING_KIND}).lean().exec();expect(bindings).toHaveLength(1);
    const exact=result.facts.find(fact=>fact.edge==='exact_type')!;
    const saved=await records().findOne({tenantId,kind:SOURCE_FACT_KIND,key:exact.id}).lean().exec();
    expect(validCatalogEventBinding(bindings[0].data,saved?.data,{tenantId,registryId:cameraId,siteId:'site-a',eventId:'event-custom',incidentId,typeKey:'custom',category:'operational',sourceRevision:exact.sourceRevision,occurredAt:exact.occurredAt,severity:exact.severity})).toBe(true);
    await transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-custom',incidentId,groupOpened:true},{eligible:true,selection}));
    expect(await records().findOne({tenantId,kind:CATALOG_EVENT_BINDING_KIND,key:exact.id}).lean().exec()).toEqual(bindings[0]);
    const group=result.facts.find(fact=>fact.edge==='group_open')!;
    expect(await records().findOne({tenantId,kind:CATALOG_EVENT_BINDING_KIND,key:group.id}).lean().exec()).toBeNull();
    await records().updateOne({tenantId,kind:CATALOG_EVENT_BINDING_KIND,key:exact.id},{$set:{'data.digest':'f'.repeat(64)}});
    await expect(transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-custom',incidentId,groupOpened:true},{eligible:true,selection}))).rejects.toThrow();
  });

  it('commits one generic receipt with SOURCE and preserves its original admission on replay and rename',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    await types.create({tenantId,id:'generic-type-id',key:'generic',label:'Original',category:'operational',enabled:true});
    const selection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'generic',{cameraId,siteId:'site-a'});
    if(!selection)throw new Error('missing fixture catalog selection');
    const admission={tenantId,registryId:cameraId,eventId:'event-generic',principalType:'client' as const,principalId:'producer-a',
      inputHash:'a'.repeat(64),cameraIdentityHash:'c'.repeat(64),occurredAtMs:base,receivedAtMs:base+500};
    const capture=await transact(async session=>{
      await seed(session,admission.eventId,true,false,owner,'generic');
      await alerts().updateOne({tenantId,id:admission.eventId},{$set:{siteId:'site-a'}},{session});
      return owner.captureInSession(session,{tenantId,eventId:admission.eventId,incidentId,groupOpened:true},{eligible:true,selection},admission);
    });
    if(capture.status!=='captured')throw new Error('fixture capture unavailable');
    const exact=capture.facts.find(fact=>fact.edge==='exact_type')!;
    const key={tenantId,kind:GENERIC_EVENT_ADMISSION_KIND,key:exact.id};
    const row=await records().findOne(key).lean().exec(),receipt=GenericEventAdmissionReceiptSchema.parse(row?.data);
    expect(receipt.admission).toMatchObject({...admission,assurance:'unverified'});
    expect(receipt.catalogId).toBe('generic-type-id');expect(receipt.reference).toEqual(actionableReference(exact));
    expect(receipt.admission).not.toHaveProperty('lowerAt');expect(receipt.admission).not.toHaveProperty('upperAt');
    await types.updateOne({tenantId,key:'generic'},{$set:{label:'Renamed'}});
    const retry={...admission,receivedAtMs:base+86400000,cameraIdentityHash:'d'.repeat(64)};
    await transact(session=>owner.captureInSession(session,{tenantId,eventId:admission.eventId,incidentId,groupOpened:true},{eligible:true,selection},retry));
    expect(await records().findOne(key).lean().exec()).toEqual(row);
    expect(await owner.classifyReplay(tenantId,admission.eventId,cameraId,retry)).toMatchObject({status:'captured'});
    expect(await owner.classifyReplay(tenantId,admission.eventId,cameraId,{...retry,inputHash:'b'.repeat(64)})).toEqual({status:'unavailable'});
    expect(await owner.classifyReplay(tenantId,admission.eventId,cameraId,{...retry,principalId:'another-producer'})).toEqual({status:'unavailable'});
    expect(receipt.admission.cameraIdentityHash).toBe('c'.repeat(64));
    await expect(transact(session=>owner.captureInSession(session,{tenantId,eventId:admission.eventId,incidentId,groupOpened:true},
      {eligible:true,selection},{...retry,inputHash:'b'.repeat(64)}))).rejects.toMatchObject({status:409});
    expect(await records().countDocuments(key)).toBe(1);
    const reference=receipt.reference;if(reference.kind!=='source_actionable')throw new Error('fixture source reference unavailable');
    await routing.setSettings(tenantId,{recipients:[]});
    expect(await transact(session=>owner.readCurrentInSession(session,reference))).toBeNull();
    expect(await transact(session=>owner.readRetainedGenericInSession(session,reference))).toEqual(exact);
    expect(await transact(session=>owner.readRetainedGenericInSession(session,{...reference,registryId:'foreign'}))).toBeNull();
    await alerts().updateOne({tenantId,id:admission.eventId},{$set:{ts:base+1}});
    expect(await transact(session=>owner.readRetainedGenericInSession(session,reference))).toBeNull();
  });

  it('commits owner-profile bounds with a new SOURCE and never refreshes them on replay',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);await types.create({tenantId,id:'generic-type-id',key:'generic',label:'Generic',category:'operational',enabled:true});
    const selection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'generic',{cameraId,siteId:'site-a'});if(!selection)throw new Error('missing fixture catalog selection');
    const profile=new GenericProducerTimeOwner(connection),scope={tenantId,registryId:cameraId,principalId:'producer-a'},bounds={version:GENERIC_HTTP_TIME_CONTRACT,configId:'contract',configRevision:'r1',unit:'unix_epoch_milliseconds' as const,precisionMs:1,clockErrorMs:10,maxFutureSkewMs:20,maxAdmissionAgeMs:1000};
    await transact(session=>profile.writeInSession(session,scope,0,bounds,true));
    const prior=owner;owner=new MongoNotificationSourceOwner(connection,routing,domain,undefined,undefined,profile);
    try{const admission={tenantId,registryId:cameraId,eventId:'event-generic',principalType:'client' as const,principalId:'producer-a',inputHash:'a'.repeat(64),cameraIdentityHash:'c'.repeat(64),occurredAtMs:base,receivedAtMs:base+500};
      const captured=await transact(async session=>{await seed(session,admission.eventId,true,false,owner,'generic');await alerts().updateOne({tenantId,id:admission.eventId},{$set:{siteId:'site-a'}},{session});
        return owner.captureInSession(session,{tenantId,eventId:admission.eventId,incidentId,groupOpened:true},{eligible:true,selection},admission);});
      if(captured.status!=='captured')throw new Error('fixture capture unavailable');const fact=captured.facts.find(value=>value.edge==='exact_type');if(!fact)throw new Error('fixture exact source unavailable');
      const key={tenantId,kind:GENERIC_EVENT_ADMISSION_KIND,key:fact.id},row=await records().findOne(key).lean().exec(),receipt=GenericEventAdmissionReceiptSchema.parse(row?.data);
      expect(receipt.admission).toMatchObject({assurance:'bounded',configId:'contract',configRevision:'r1',lowerAt:base-10,upperAt:base+10,receivedAtMs:base+500});
      await transact(session=>profile.writeInSession(session,scope,1,bounds,false));
      await transact(session=>owner.captureInSession(session,{tenantId,eventId:admission.eventId,incidentId,groupOpened:true},{eligible:true,selection},{...admission,receivedAtMs:base+86400000}));
      expect(await records().findOne(key).lean().exec()).toEqual(row);expect(await transact(session=>profile.matchesRetainedInSession(session,scope,bounds))).toBe(true);
    }finally{owner=prior;}
  });

  it('rolls back Alert, catalog and SOURCE when the same-transaction generic receipt is invalid',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    await types.create({tenantId,id:'generic-type-id',key:'generic',label:'Generic',category:'operational',enabled:true});
    const selection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'generic',{cameraId,siteId:'site-a'});
    if(!selection)throw new Error('missing fixture catalog selection');
    await expect(transact(async session=>{
      await seed(session,'event-generic',true,false,owner,'generic');
      await alerts().updateOne({tenantId,id:'event-generic'},{$set:{siteId:'site-a'}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-generic',incidentId,groupOpened:true},{eligible:true,selection},
        {tenantId,registryId:cameraId,eventId:'event-generic',principalType:'client',principalId:'producer-a',inputHash:'invalid',cameraIdentityHash:'c'.repeat(64),occurredAtMs:base,receivedAtMs:base+500});
    })).rejects.toThrow();
    expect(await alerts().countDocuments({tenantId,id:'event-generic'})).toBe(0);
    expect(await journals().countDocuments({tenantId,sourceEventId:'event-generic'})).toBe(0);
    expect(await records().countDocuments({tenantId,kind:{$in:[SOURCE_CAPTURE_KIND,SOURCE_FACT_KIND,CATALOG_EVENT_BINDING_KIND,GENERIC_EVENT_ADMISSION_KIND]}})).toBe(0);
  });

  it('rolls back a new alert and journal if the selected catalog semantics change before capture',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    await types.create({tenantId,id:'custom-id',key:'custom',label:'Custom',category:'operational',enabled:true});
    const selection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'custom',{cameraId,siteId:'site-a'});
    if(!selection)throw new Error('missing fixture catalog selection');
    await types.updateOne({tenantId,key:'custom'},{$set:{enabled:false}});
    await expect(transact(async session=>{await seed(session,'event-custom',true,false,owner,'custom');
      await alerts().updateOne({tenantId,id:'event-custom'},{$set:{siteId:'site-a'}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-custom',incidentId,groupOpened:true},{eligible:true,selection});})).rejects.toThrow();
    expect(await alerts().countDocuments({tenantId,id:'event-custom'})).toBe(0);
    expect(await journals().countDocuments({tenantId,sourceEventId:'event-custom'})).toBe(0);
    expect(await records().countDocuments({tenantId,kind:CATALOG_EVENT_BINDING_KIND})).toBe(0);
  });

  it('never grafts a new binding onto an already retained source fact',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    await types.create({tenantId,id:'custom-id',key:'custom',label:'Custom',category:'operational',enabled:true});
    const selection=await new AlertTypesService(types as never).resolveCatalogSelection(tenantId,'custom',{cameraId,siteId:'site-a'});
    if(!selection)throw new Error('missing fixture catalog selection');
    await transact(async session=>{await seed(session,'event-custom',true,false,owner,'custom');
      await alerts().updateOne({tenantId,id:'event-custom'},{$set:{siteId:'site-a'}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-custom',incidentId,groupOpened:true});});
    await transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-custom',incidentId,groupOpened:true},{eligible:true,selection}));
    expect(await records().countDocuments({tenantId,kind:CATALOG_EVENT_BINDING_KIND})).toBe(0);
  });

  it.each(['missing','inactive','wrong-ack'])('keeps %s cutover at zero new metadata without seeding control or changing legacy alert persistence',async variant=>{
    if(variant!=='missing')await install(variant==='inactive'?{status:'inactive'}:{newAcknowledgedGeneration:6});
    const before=await records().find({}).lean().exec();
    if(variant==='missing'){
      const result=await transact(session=>seed(session,'event-opening'));expect(result.result).toMatchObject({status:'legacy'});
      expect(await alerts().countDocuments()).toBe(1);expect(await journals().countDocuments()).toBe(1);
    }else{
      await expect(transact(session=>seed(session,'event-opening'))).rejects.toMatchObject({status:503});
      expect(await alerts().countDocuments()).toBe(0);expect(await journals().countDocuments()).toBe(0);
    }
    expect(await sourceRows()).toEqual([]);
    if(variant==='missing')expect(await records().countDocuments({kind:'i4.legacy-admission','data.status':'complete'})).toBe(1);
    else expect(await records().find({}).lean().exec()).toEqual(before);
  });

  it.each(['missing-control','missing-completion'])('holds replay after admitted SOURCE when %s is missing',async variant=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const first=await transact(session=>seed(session,'event-replay'));if(first.result?.status!=='captured')throw new Error('fixture capture unavailable');
    expect(await owner.classifyReplay(tenantId,'event-replay',cameraId)).toMatchObject({status:'captured'});
    if(variant==='missing-control')await records().deleteOne(controlScope());
    else await records().deleteOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_COMPLETION_KIND,key:first.result.trigger.causalActionId});
    expect(await owner.classifyReplay(tenantId,'event-replay',cameraId)).toMatchObject({status:'unavailable'});
    expect(await owner.classifyReplay('other-tenant','event-replay',cameraId)).toMatchObject({status:'unavailable'});
  });
  it('preserves flag-off legacy replay only for a never-admitted tenant',async()=>{
    await transact(session=>seed(session,'event-legacy-replay',true,false));
    expect(await owner.classifyReplay(tenantId,'event-legacy-replay',cameraId)).toMatchObject({status:'legacy'});
    await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}});
    expect(await owner.classifyReplay(tenantId,'event-legacy-replay',cameraId)).toMatchObject({status:'unavailable'});
  });

  it('uses the actual allocated positive journal revision and preserves the old prefix without backfill',async()=>{
    const old=await transact(session=>seed(session,'event-opening',true,false));await install({throughJournalRevision:old.revision});
    expect((await transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true}))).status).toBe('legacy');
    expect(await sourceRows()).toEqual([]);await routing.setSettings(tenantId,{recipients:[]});
    const later=await transact(session=>seed(session,'event-later',false));expect(later.result?.status).toBe('captured');
    const retained=await facts();expect(retained).toHaveLength(1);
    expect(retained[0]).toMatchObject({fact:{eventId:'event-later',sourceRevision:later.revision,edge:'exact_type'},cutover:{writerGeneration:7,throughJournalRevision:old.revision}});
    expect(later.revision).toBeGreaterThan(old.revision);
  });

  it('aborts admitted original source writes if the genuine routing revision is absent',async()=>{
    await install();const before=await records().find({}).sort({kind:1,key:1}).lean().exec();
    expect(before).toHaveLength(2);
    expect(before.find(row=>row.kind===SOURCE_CONTROL_KIND)).toMatchObject({...controlScope(),data:control()});
    expect(before.find(row=>row.kind===SOURCE_DRAIN_KIND)).toMatchObject({tenantId,policyId:sourceControlPolicyId(tenantId),key:'fixture-prepare',data:drain()});
    await expect(transact(session=>seed(session,'event-opening'))).rejects.toMatchObject({status:503});
    for(const model of [alerts(),incidents(),journals()])expect(await model.countDocuments()).toBe(0);
    expect(await sourceRows()).toEqual([]);expect(await records().find({}).sort({kind:1,key:1}).lean().exec()).toEqual(before);
    expect((await records().findOne(controlScope()).lean().exec())?.fence).toBeUndefined();
  });

  it('rolls back actual alert/link/journal, immutable facts and domain trigger/intent together on a downstream fault',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const failed=new MongoNotificationSourceOwner(connection,routing,{captureInSession:async(session,fact,trigger)=>{
      await domain.captureInSession(session,fact,trigger);throw new Error('fixture crash after original domain intent');}});
    await expect(transact(session=>seed(session,'event-opening',true,true,failed))).rejects.toThrow('fixture crash after original domain intent');
    for(const model of [alerts(),incidents(),journals()])expect(await model.countDocuments()).toBe(0);
    expect(await records().countDocuments({kind:{$nin:[SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND]}})).toBe(0);
    expect((await records().findOne(controlScope()).lean().exec())?.fence).toBeUndefined();
  });

  it('persists both source edges and their SOURCE-only receipt in the inbound owner transaction',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const opening=await transact(async session=>{
      const result=await seed(session,'event-opening');
      if(result.result?.status!=='captured')throw new Error('source fixture not captured');
      const capture=result.result;
      const rows=await records().find({tenantId,kind:SOURCE_FACT_KIND}).session(session).lean().exec();
      const completion=await records().findOne({tenantId,kind:SOURCE_COMPLETION_KIND,key:capture.trigger.causalActionId}).session(session).lean().exec();
      const receipt=SourceProducerCompletionSchema.parse(completion?.data);
      expect(rows.map(row=>SourceFactRecordSchema.parse(row.data).fact.edge).sort()).toEqual(['exact_type','group_open']);
      expect(receipt.producer).toBe('source');expect(receipt.causalActionId).toBe(capture.trigger.causalActionId);
      const snapshot=await records().findOne({tenantId,kind:'i4.policy-candidates',key:capture.trigger.causalActionId}).session(session).lean().exec();
      expect(snapshot?.data).toMatchObject({tenantId,registryId:cameraId,causalActionId:capture.trigger.causalActionId,candidates:[],evaluatorEnrollment:'pending'});
      expect(receipt.references.map(ref=>ref.id).sort()).toEqual(capture.facts.map(fact=>fact.id).sort());
      expect(await records().countDocuments({tenantId,kind:{$in:['i4.decision','i4.route']}}).session(session)).toBe(0);
      return capture;
    });
    expect((await domain.resolve(opening.trigger)).status).toBe('held');
    expect(await records().countDocuments({tenantId,kind:{$in:['i4.decision','i4.route']}})).toBe(0);
  });

  it('holds an explicit test replay and denies a source later marked as replay',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const held=await transact(async session=>{
      await seed(session,'event-opening',true,false);
      await alerts().updateOne({tenantId,id:'event-opening'},{$set:{testReplay:true}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true});
    });
    expect(held).toMatchObject({status:'held',reason:'notification_test_replay'});
    expect(await alerts().countDocuments({tenantId,id:'event-opening'})).toBe(1);
    expect(await sourceRows()).toEqual([]);
    await alerts().updateOne({tenantId,id:'event-opening'},{$set:{testReplay:false}});
    const captured=await transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true}));
    if(captured.status!=='captured')throw new Error('source fixture not captured');
    await alerts().updateOne({tenantId,id:'event-opening'},{$set:{testReplay:true}});
    expect(await owner.current(actionableReference(captured.facts[0]) as SourceActionableReference,Date.now())).toBeNull();
  });

  it('refuses retained source replay and current receipt after the Alerts tenant purge tombstone',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const created=await transact(session=>seed(session,'event-opening'));
    if(created.result?.status!=='captured')throw new Error('source fixture not captured');
    const opening=created.result,reference=actionableReference(opening.facts[0]) as SourceActionableReference;
    const generation=connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    await generation.updateOne({tenantId},{$set:{purgedAt:new Date()}}).exec();
    expect(await owner.current(reference,Date.now())).toBeNull();
    expect(await owner.currentSourceCompletion(tenantId,opening.trigger.causalActionId)).toBeNull();
    await expect(transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true}))).rejects.toThrow();
    expect((await generation.findOne({tenantId}).lean().exec())?.purgedAt).toBeInstanceOf(Date);
  });

  it('projects a neutral notification view from the exact current source without copying private payload',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const created=await transact(session=>seed(session,'event-opening'));
    if(created.result?.status!=='captured')throw new Error('source fixture not captured');
    const ref=actionableReference(created.result.facts[0]) as SourceActionableReference;
    const view=await owner.currentNotificationEvent(ref);
    expect(view).toMatchObject({tenantId,id:'event-opening',deviceId:cameraId,type:'person_down',category:'operational',severity:'high',
      message:`Incident reference ${incidentId}`,payload:{}});
    expect(JSON.stringify(view)).not.toContain('fixture-secret');expect(JSON.stringify(view)).not.toContain('fixture-private');
    const notifications=new NotificationService(new ConfigService({ALERTS_WEB_BASE_URL:'https://staging.veyviz.com',
      ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture',SMTP_FROM:'alerts@example.invalid'}));
    const email=notifications.buildI4SourceEmail(view,'fixture@example.invalid','en');
    expect(email.text).toContain(`Incident reference ${incidentId}`);expect(email.presentation.alertUrl).toContain('alertId=event-opening');
    const twilio=new NotificationService(new ConfigService({ALERTS_WEB_BASE_URL:'https://staging.veyviz.com',
      ALERTS_WHATSAPP_PROVIDER:'twilio',TWILIO_ACCOUNT_SID:`AC${'a'.repeat(32)}`,TWILIO_AUTH_TOKEN:'fixture-only-no-provider-access'}));
    const whatsapp=twilio.buildI4SourceWhatsapp(view,'+15550000001','en');
    expect(whatsapp.payload.body).toContain(`Incident reference ${incidentId}`);expect(whatsapp.payload.body).toContain('alertId=event-opening');
    const meta=new NotificationService({get:(name:string)=>name==='ALERTS_WHATSAPP_PROVIDER'?'meta':undefined} as never);
    expect(()=>meta.buildI4SourceWhatsapp(view,'+15550000001','en')).toThrow('reference format unavailable');
    expect(JSON.stringify(email)).not.toContain('fixture-secret');
    expect(await owner.currentNotificationEvent({...ref,tenantId:'other-tenant'})).toBeNull();
    expect(await owner.currentNotificationEvent({...ref,registryId:'other-camera'})).toBeNull();
    await alerts().updateOne({tenantId,id:'event-opening'},{$unset:{category:1}});
    expect(await owner.currentNotificationEvent(ref)).toBeNull();
  });

  it('seals the real empty-policy source cut and refuses it after current policy publication',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const created=await transact(session=>seed(session,'event-opening'));
    if(created.result?.status!=='captured')throw new Error('source fixture not captured');
    const opening=created.result,refs=opening.facts.map(actionableReference),decisionStore=new MongoNotificationDecisionStore(connection);
    const ownerCut=new MongoSourceOnlyCut(connection,decisionStore,owner),cut=await ownerCut.current(opening.trigger,refs,Date.now());
    expect(cut?.reasons).toHaveLength(2);
    if(!cut)throw new Error('empty policy cut unavailable');
    expect(await decisionStore.transaction(tenantId,occurrenceId(opening.trigger),tx=>ownerCut.assertCutInSession(tx,cut))).toBe(true);
    const original=policyFixture(),policy={...original,tenantId,policyId:'later-policy',selectors:original.selectors.map(value=>({...value,registryIds:[cameraId]}))};
    await new MongoResponsePolicyStore(connection).transaction(tenantId,policy.policyId,async tx=>{
      await tx.append('revision','1',policy);await tx.put('head','head',{revision:1,publishedRevision:1,enabled:true});
    });
    expect(await ownerCut.current(opening.trigger,refs,Date.now())).toBeNull();
    expect(await decisionStore.transaction(tenantId,occurrenceId(opening.trigger),tx=>ownerCut.assertCutInSession(tx,cut))).toBe(false);
    expect(await records().countDocuments({tenantId,kind:{$in:['i4.decision','i4.route']}})).toBe(0);
  });

  it('captures the exact current camera policy revision as a pending candidate before resolving an occurrence',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const ownerStore=new MongoResponsePolicyStore(connection), original=policyFixture();
    const current={...original,tenantId,policyId:'policy-current',selectors:original.selectors.map(value=>({...value,registryIds:[cameraId]}))};
    const other={...original,tenantId,policyId:'policy-other-camera'};
    const policyService=new ResponsePolicyService(ownerStore,policyAuthorityFixture().authority);
    for(const policy of [current,other])await policyService.savePolicy(policy,0,'fixture-admin',`publish-${policy.policyId}`);
    await ownerStore.transaction(tenantId,current.policyId,tx=>tx.put('case','case-pinned',{
      id:'case-pinned',tenantId,policyId:current.policyId,revision:1,locationKey:'fixture-location',openedAt:base,updatedAt:base,
      status:'active',version:1,facts:[],registryIds:[cameraId],stages:{},acknowledged:false,timerGeneration:0}));
    const result=await transact(session=>seed(session,'event-opening'));
    if(result.result?.status!=='captured')throw new Error('source fixture not captured');
    const row=await records().findOne({tenantId,kind:'i4.policy-candidates',key:result.result.trigger.causalActionId}).lean().exec();
    expect(row?.data).toMatchObject({evaluatorEnrollment:'pending',candidates:[{policyId:'policy-current',revision:1,policyHash:policyHash(current),ruleIds:['crowd-rule']}],
      pinnedCases:[{policyId:'policy-current',caseId:'case-pinned',revision:1,policyHash:policyHash(current)}]});
    const sourceOnly=new MongoSourceOnlyCut(connection,new MongoNotificationDecisionStore(connection),owner);
    expect(await sourceOnly.current(result.result.trigger,result.result.facts.map(actionableReference),Date.now())).toBeNull();
    expect((await domain.resolve(result.result.trigger)).status).toBe('held');
    await expect(policyService.withdraw(tenantId,current.policyId,'fixture-admin',1)).resolves.toEqual({revision:1,enabled:false});
    expect(await records().countDocuments({tenantId,policyId:current.policyId,kind:'case',key:'case-pinned'})).toBe(1);
    const afterWithdrawal=await transact(session=>seed(session,'event-after-withdraw',false));
    if(afterWithdrawal.result?.status!=='captured')throw new Error('post-withdraw source fixture not captured');
    const withdrawnRow=await records().findOne({tenantId,kind:'i4.policy-candidates',key:afterWithdrawal.result.trigger.causalActionId}).lean().exec();
    expect(withdrawnRow?.data).toMatchObject({evaluatorEnrollment:'pending',candidates:[],pinnedCases:[]});
    const withdrawnCut=await sourceOnly.current(afterWithdrawal.result.trigger,afterWithdrawal.result.facts.map(actionableReference),Date.now());
    expect(withdrawnCut).not.toBeNull();
    if(!withdrawnCut)throw new Error('withdrawn source cut unavailable');
    expect(await new MongoNotificationDecisionStore(connection).transaction(tenantId,occurrenceId(afterWithdrawal.result.trigger),tx=>sourceOnly.assertCutInSession(tx,withdrawnCut))).toBe(true);
    const republished={...current,revision:2};
    await policyService.savePolicy(republished,1,'fixture-admin','publish-current-revision-2');
    const afterRepublish=await transact(session=>seed(session,'event-after-republish',false));
    if(afterRepublish.result?.status!=='captured')throw new Error('republished source fixture not captured');
    const republishedRow=await records().findOne({tenantId,kind:'i4.policy-candidates',key:afterRepublish.result.trigger.causalActionId}).lean().exec();
    expect(republishedRow?.data).toMatchObject({candidates:[{policyId:current.policyId,revision:2,policyHash:policyHash(republished)}],pinnedCases:[]});
    const headKey={tenantId,policyId:current.policyId,kind:'head',key:'head'};
    const head=await records().findOne(headKey).lean().exec();if(!head)throw new Error('published fixture head missing');
    await records().deleteOne(headKey);
    await expect(transact(session=>seed(session,'event-missing-head',false))).rejects.toThrow('notification_policy_head_unavailable');
    await records().create({...head,_id:head._id});
    await records().updateOne(headKey,{$set:{'data.withdrawnThroughRevision':'invalid'}});
    await expect(transact(session=>seed(session,'event-malformed-head',false))).rejects.toThrow('notification_policy_head_unavailable');
    expect(await alerts().countDocuments({tenantId,id:{$in:['event-missing-head','event-malformed-head']}})).toBe(0);
    expect(await records().countDocuments({tenantId,kind:{$in:['i4.decision','i4.route']}})).toBe(0);
  });

  it('refuses a missing journal cursor when retained journal evidence exists',async()=>{
    await transact(session=>seed(session,'preexisting',true,false));
    await connection.model(AlertsIncidentJournalCursorEntity.name).deleteOne({tenantId});
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);await jobs.collection.createIndex(LEGACY_CUTOVER_KEYS,{name:LEGACY_CUTOVER_INDEX});
    await alerts().collection.createIndex(LEGACY_INVENTORY_KEYS,{name:LEGACY_INVENTORY_INDEX});
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never);
    await expect(new SourceCutoverCoordinator(connection,notification).prepare(tenantId,'missing-cursor')).rejects.toThrow('source_cutover_watermark_unavailable');
  });
  it('keeps cutover held for a pre-instrumentation alert without an owner admission receipt',async()=>{
    await transact(session=>seed(session,'preinstrumented',true,false));
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);await jobs.collection.createIndex(LEGACY_CUTOVER_KEYS,{name:LEGACY_CUTOVER_INDEX});
    await alerts().collection.createIndex(LEGACY_INVENTORY_KEYS,{name:LEGACY_INVENTORY_INDEX});
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    await coordinator.prepare(tenantId,'ambiguous');
    expect(await coordinator.pauseAndDrain(tenantId,'ambiguous')).toMatchObject({status:'held',reason:'source_cutover_preinstrumented_ambiguous'});
    await expect(coordinator.complete(tenantId,'ambiguous')).rejects.toThrow();
  });

  it('reads legacy, paused, active and damaged SOURCE state without writes',async()=>{
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    const snapshot=async()=>({records:await records().find({tenantId}).sort({kind:1,key:1}).lean().exec(),workspace:await connection.model(AlertTriageGenerationEntity.name).findOne({tenantId}).lean().exec()});
    const initial=await snapshot();expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'legacy_available'});expect(await snapshot()).toEqual(initial);
    await coordinator.prepare(tenantId,'status-prepare',true);const paused=await snapshot();
    expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'recovery_held',reason:'pending_paused'});expect(await snapshot()).toEqual(paused);
    expect(await coordinator.status(tenantId,'different')).toEqual({status:'recovery_held',reason:'scope_mismatch'});
    const pendingControl=await records().findOne(controlScope()).lean().exec();if(!pendingControl)throw new Error('fixture_status_control_missing');
    await records().deleteOne(controlScope());const missing=await snapshot();
    expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'recovery_held',reason:'control_unavailable'});expect(await snapshot()).toEqual(missing);
    await records().create({...controlScope(),data:pendingControl.data});
    const pendingData=PendingSourceControlSchema.parse(pendingControl.data),{attemptsPaused:_paused,...unpaused}=pendingData;
    await records().updateOne(controlScope(),{$set:{data:unpaused}});const unpausedBefore=await snapshot();
    expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'recovery_held',reason:'pending_unpaused'});expect(await snapshot()).toEqual(unpausedBefore);
    await records().updateOne(controlScope(),{$set:{data:pendingData}});
    expect(await coordinator.status('foreign-tenant','status-prepare')).toEqual({status:'legacy_available'});
    expect(await coordinator.recordHistoricalBaseline(tenantId,'status-prepare')).toMatchObject({status:'complete'});
    expect(await coordinator.pauseAndDrain(tenantId,'status-prepare',true)).toMatchObject({status:'drained'});
    const active=await coordinator.complete(tenantId,'status-prepare',true),before=await snapshot();
    expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'active',prepareId:'status-prepare',writerGeneration:active.writerGeneration,
      throughJournalRevision:active.throughJournalRevision,drainReceiptHash:active.drainReceiptHash});expect(await snapshot()).toEqual(before);
    const drainScope={tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:'status-prepare'},row=await records().findOne(drainScope).lean().exec();
    if(!row)throw new Error('fixture_status_drain_missing');const receipt=SourceDrainReceiptSchema.parse(row.data);await records().deleteOne(drainScope);
    expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'recovery_held',reason:'receipt_unavailable'});
    await records().create({...drainScope,data:{...receipt,writerGeneration:receipt.writerGeneration+1}});
    expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'recovery_held',reason:'receipt_unavailable'});
    await records().deleteOne(drainScope);await records().create({...drainScope,data:receipt});
    await records().deleteOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.historical-exclusion-progress',key:'status-prepare'});
    expect(await coordinator.status(tenantId,'status-prepare')).toEqual({status:'recovery_held',reason:'history_unavailable'});
  });
  it('excludes verified historical inventory without SOURCE or provider work, pauses legacy attempts and replays once',async()=>{
    await transact(session=>seed(session,'historical-baseline',true,false));
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    await coordinator.prepare(tenantId,'historical-release',true);
    expect(await transact(session=>coordinator.legacyAdmissionInSession(session,tenantId,'attempt','historical-baseline'))).toBe(false);
    expect(await coordinator.recordHistoricalBaseline(tenantId,'historical-release')).toMatchObject({status:'complete'});
    expect(await coordinator.recordHistoricalBaseline(tenantId,'historical-release')).toMatchObject({status:'complete'});
    expect(await records().countDocuments({kind:'i4.historical-exclusion'})).toBe(1);
    expect((await coordinator.pauseAndDrain(tenantId,'historical-release')).status).toBe('drained');
    expect(await coordinator.complete(tenantId,'historical-release')).toMatchObject({status:'active'});
    expect(await sourceRows()).toHaveLength(0);expect(await records().countDocuments({kind:'i4.legacy-admission'})).toBe(0);
    expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(0);
    expect(await transact(session=>coordinator.legacyAdmissionInSession(session,tenantId,'enqueue','historical-baseline'))).toBe(false);
  });
  it.each(['alert-changed','extra-job','post-watermark','wrong-prepare'] as const)('holds altered historical release evidence: %s',async variant=>{
    await transact(session=>seed(session,'historical-negative',true,false));
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    await coordinator.prepare(tenantId,'history-negative',true);
    expect(await coordinator.recordHistoricalBaseline(tenantId,'history-negative')).toMatchObject({status:'complete'});
    if(variant==='alert-changed')await alerts().updateOne({tenantId,id:'historical-negative'},{$set:{type:'changed'}});
    if(variant==='extra-job')await connection.model(DeliveryJobEntity.name).collection.insertOne({tenantId,sourceDomain:'alerts',sourceId:'historical-negative',status:'sent',providerAcceptanceState:'accepted',recipientHash:'retained-fixture',channel:'email',provider:'smtp'});
    if(variant==='post-watermark')await transact(session=>seed(session,'after-release-cut',false,false));
    if(variant==='wrong-prepare')await expect(coordinator.recordHistoricalBaseline(tenantId,'other')).rejects.toThrow('source_cutover_release_baseline_required');
    else expect((await coordinator.pauseAndDrain(tenantId,'history-negative')).status).toBe('held');
    expect(await sourceRows()).toHaveLength(0);
  });
  it('rejects a paused release replay of an earlier unpaused preparation',async()=>{
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    await coordinator.prepare(tenantId,'original-mode');
    const before=await records().findOne(controlScope()).lean();
    await expect(coordinator.prepare(tenantId,'original-mode',true)).rejects.toThrow('source_cutover_release_mode_required');
    await expect(coordinator.pauseAndDrain(tenantId,'original-mode',true)).rejects.toThrow('source_cutover_release_mode_required');
    await expect(coordinator.complete(tenantId,'original-mode',true)).rejects.toThrow('source_cutover_release_mode_required');
    expect(await records().findOne(controlScope()).lean()).toEqual(before);
  });
  it('the real outbox default gate blocks paused enqueue, attempts and retries without another provider call',async()=>{
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name),attempts=connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    await transact(session=>seed(session,'paused-source',true,false));
    const outbox=new DeliveryOutboxService(jobs,attempts),send=jest.fn(async()=>{
      expect(await jobs.findOne({tenantId,sourceId:'paused-source'}).lean()).toMatchObject({status:'sending',payload:{subject:'Isolated fixture',text:'Legacy owner test'}});
      return {providerMessageId:'isolated-provider-receipt'};});
    const input:import('../../services/delivery-outbox.service').EnqueueDeliveryJobInput={tenantId,sourceDomain:'alerts',sourceId:'paused-source',recipient:'qa@example.invalid',channel:'email' as const,provider:'smtp',idempotencyKey:'before-pause-fixture',payload:{subject:'Isolated fixture',text:'Legacy owner test'}};
    try{
      await outbox.enqueueAndSend(input,{channel:'email',provider:'smtp',send});
      for(let i=0;i<200;i++){if((await jobs.findOne({tenantId,sourceId:'paused-source'}).lean())?.status==='sent')break;await new Promise(resolve=>setTimeout(resolve,10));}
      const baseline=await jobs.findOne({tenantId,sourceId:'paused-source'}).lean();expect(baseline).toMatchObject({status:'sent',providerAcceptanceState:'accepted'});expect(send).toHaveBeenCalledTimes(1);
      await coordinator.prepare(tenantId,'actual-outbox-pause',true);send.mockClear();
      await expect(outbox.enqueueAndSend({...input,idempotencyKey:'new-paused-fixture'},{channel:'email',provider:'smtp',send})).rejects.toThrow('legacy_cutover_admission_held');
      // Clone a validated persisted job to exercise the actual attempt gate independently of enqueue.
      const {_id:oldId,...validJob}=baseline!;const cloned=await jobs.collection.insertOne({...validJob,idempotencyKey:'paused-persisted-fixture',payload:input.payload,status:'queued',providerAcceptanceState:'not_started',attemptCount:0,retryAfter:new Date(Date.now()-1000),providerMessageId:undefined});
      const pending=await jobs.findById(cloned.insertedId).lean();expect(pending).toMatchObject({payload:input.payload,channel:'email',provider:'smtp',status:'queued',providerAcceptanceState:'not_started'});
      expect(pending?.retryAfter?.getTime()).toBeLessThanOrEqual(Date.now());
      await outbox.processDueJobs();
      for(let i=0;i<200;i++){if((await jobs.findById(cloned.insertedId).lean())?.failureReason==='legacy_cutover_attempt_held'||send.mock.calls.length)break;await new Promise(resolve=>setTimeout(resolve,10));}
      expect(await jobs.findById(cloned.insertedId).lean()).toMatchObject({failureReason:'legacy_cutover_attempt_held',providerAcceptanceState:'not_started'});
      expect(send).not.toHaveBeenCalled();expect(await attempts.countDocuments({deliveryJobId:String(cloned.insertedId)})).toBe(0);
      await jobs.updateOne({_id:cloned.insertedId},{$set:{status:'retry_dead',providerAcceptanceState:'not_started'}});
      await outbox.retryForTenant({tenantId,sourceDomain:'alerts',deliveryJobId:String(cloned.insertedId)});
      expect((await jobs.findById(cloned.insertedId).lean())?.status).toBe('retry_dead');expect(send).not.toHaveBeenCalled();
    }finally{outbox.onModuleDestroy();}
  },30000);


  it.each([false,true])('commits ten terminal admission proofs before paused preparation retries (indeterminate tail=%s)',async indeterminate=>{
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name),attempts=connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);
    const notification=new NotificationService(new ConfigService({ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture',SMTP_FROM:'alerts@example.invalid'}),{registerAdapter:()=>undefined} as never);
    const coordinator=new SourceCutoverCoordinator(connection,notification);
    for(let index=0;index<(indeterminate?11:10);index++){
      const eventId=`batch-${String(index).padStart(2,'0')}`;
      await transact(async session=>{await seed(session,eventId,index===0,false);
        await alerts().updateOne({tenantId,id:eventId},{$set:{incidentNotification:true,notifications:{email:['qa@example.invalid']}}},{session});
        expect(await owner.captureInSession(session,{tenantId,eventId,incidentId,groupOpened:index===0})).toMatchObject({status:'legacy',admissionEventId:eventId});});
      const alert=await alerts().findOne({tenantId,id:eventId}).lean(),plan=notification.legacyDurablePlan(alert!);expect(plan).toHaveLength(1);
      const target=plan![0];
      const job=await jobs.create({tenantId,sourceDomain:'alerts',sourceId:eventId,recipientHash:target.recipientHash,recipientMasked:'qa@â€¦invalid',recipientResolvedAt:new Date(),recipientLabel:'Isolated fixture',channel:target.channel,provider:target.provider,status:'sent',providerAcceptanceState:'accepted',idempotencyKey:eventId,payload:{},expiresAt:new Date(Date.now()+3600000)});
      // The actual legacy-plan owner proves the valid job before the one negative mutation.
      expect(await coordinator.completeLegacyAdmission(tenantId,eventId)).toEqual({status:'awaiting_jobs'});
      if(indeterminate&&index===10)await jobs.updateOne({_id:job._id},{$set:{status:'retry_dead',providerAcceptanceState:'indeterminate'}});
    }
    const count=await jobs.countDocuments();expect(await records().countDocuments({kind:'i4.legacy-admission','data.status':'awaiting_jobs'})).toBe(count);
    await expect(coordinator.prepare(tenantId,'bounded-progress',true)).rejects.toThrow('source_cutover_legacy_not_quiescent');
    const completed=await records().find({kind:'i4.legacy-admission','data.status':'complete'}).lean();expect(completed).toHaveLength(10);
    expect(completed.every(row=>/^[a-f0-9]{64}$/.test(String(Reflect.get(row.data as object,'jobProofHash'))))).toBe(true);
    expect(await records().countDocuments({kind:SOURCE_CONTROL_KIND})).toBe(0);
    expect((await connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).lean())?.i4EverAdmitted).not.toBe(true);
    if(indeterminate){await expect(coordinator.prepare(tenantId,'bounded-progress',true)).rejects.toThrow('source_cutover_legacy_not_quiescent');expect(await records().countDocuments({kind:SOURCE_CONTROL_KIND})).toBe(0);expect(await records().countDocuments({kind:'i4.legacy-admission','data.status':'awaiting_jobs'})).toBe(1);}
    else await expect(coordinator.prepare(tenantId,'bounded-progress',true)).resolves.toMatchObject({status:'pending',attemptsPaused:true});
    expect(await jobs.countDocuments()).toBe(count);expect(await attempts.countDocuments()).toBe(0);expect(await sourceRows()).toHaveLength(0);
  });

  it('refuses no-send preparation before mutation while a retained legacy job is queued',async()=>{
    await transact(session=>seed(session,'queued-before-release',true,false));
    await connection.model(DeliveryJobEntity.name).collection.insertOne({tenantId,sourceDomain:'alerts',sourceId:'queued-before-release',status:'queued',providerAcceptanceState:'not_started'});
    const notification=new NotificationService(new ConfigService({}),{registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    await expect(coordinator.prepare(tenantId,'release-held',true)).rejects.toThrow('source_cutover_legacy_not_quiescent');
    expect(await records().countDocuments({kind:SOURCE_CONTROL_KIND})).toBe(0);
    expect(await sourceRows()).toHaveLength(0);
  });

  it('holds cutover across an actual in-flight legacy attempt and completes only after its owner job is terminal',async()=>{
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name),attempts=connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);
    await jobs.collection.createIndex(LEGACY_CUTOVER_KEYS,{name:LEGACY_CUTOVER_INDEX});
    await alerts().collection.createIndex(LEGACY_INVENTORY_KEYS,{name:LEGACY_INVENTORY_INDEX});
    const outbox=new DeliveryOutboxService(jobs,attempts);
    // This stub only prevents NotificationService from registering real adapters; durable job/attempt owners below are real.
    const notification=new NotificationService(new ConfigService({ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture',SMTP_FROM:'alerts@example.invalid'}),
      {registerAdapter:()=>undefined} as never);
    const coordinator=new SourceCutoverCoordinator(connection,notification);
    let release!:()=>void,signal!:()=>void;const entered=new Promise<void>(resolve=>{signal=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
    const send=jest.fn(async()=>{signal();await resume;return {providerMessageId:'fixture-provider-receipt'};});
    const legacy=await transact(async session=>{await seed(session,'event-legacy',true,false);
      await alerts().updateOne({tenantId,id:'event-legacy'},{$set:{incidentNotification:true,notifications:{email:['qa@example.invalid']}}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-legacy',incidentId,groupOpened:true});});
    expect(legacy).toMatchObject({status:'legacy',admissionEventId:'event-legacy'});
    try{
      await outbox.enqueueAndSend({tenantId,sourceDomain:'alerts',sourceId:'event-legacy',recipient:'qa@example.invalid',channel:'email',provider:'smtp',idempotencyKey:'fixture-legacy',payload:{subject:'Isolated fixture',text:'Legacy owner test'}},
        {channel:'email',provider:'smtp',send});
      await entered;await coordinator.prepare(tenantId,'prepare-a');
      expect((await coordinator.pauseAndDrain(tenantId,'prepare-a')).status).toBe('held');
      await expect(coordinator.complete(tenantId,'prepare-a')).rejects.toThrow();
      release();for(let i=0;i<100;i++){if((await jobs.findOne({tenantId,sourceId:'event-legacy'}).lean())?.status==='sent')break;await new Promise(resolve=>setTimeout(resolve,10));}
      expect((await jobs.findOne({tenantId,sourceId:'event-legacy'}).lean())?.providerAcceptanceState).toBe('accepted');
      expect((await coordinator.completeLegacyAdmission(tenantId,'event-legacy')).status).toBe('awaiting_jobs');
      expect((await coordinator.pauseAndDrain(tenantId,'prepare-a')).status).toBe('drained');
      expect(await coordinator.complete(tenantId,'prepare-a')).toMatchObject({status:'active',throughJournalRevision:expect.any(Number)});
      expect(await coordinator.complete(tenantId,'prepare-a')).toMatchObject({status:'active'});
      await expect(coordinator.prepare(tenantId,'different-activation')).rejects.toThrow('source_cutover_already_admitted');
      expect(send).toHaveBeenCalledTimes(1);
    }finally{release();outbox.onModuleDestroy();}
  },30000);

  it('refuses cutover when a legacy provider acceptance is indeterminate and never blindly retries',async()=>{
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name),attempts=connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);
    await jobs.collection.createIndex(LEGACY_CUTOVER_KEYS,{name:LEGACY_CUTOVER_INDEX});
    await alerts().collection.createIndex(LEGACY_INVENTORY_KEYS,{name:LEGACY_INVENTORY_INDEX});
    const outbox=new DeliveryOutboxService(jobs,attempts),notification=new NotificationService(new ConfigService({ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture',SMTP_FROM:'alerts@example.invalid'}),
      {registerAdapter:()=>undefined} as never),coordinator=new SourceCutoverCoordinator(connection,notification);
    const legacy=await transact(async session=>{await seed(session,'event-unknown',true,false);
      await alerts().updateOne({tenantId,id:'event-unknown'},{$set:{incidentNotification:true,notifications:{email:['qa@example.invalid']}}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-unknown',incidentId,groupOpened:true});});
    expect(legacy.status).toBe('legacy');
    const send=jest.fn(async()=>{throw new DeliveryProviderError('fixture timeout',{acceptanceIndeterminate:true});});
    try{
      await outbox.enqueueAndSend({tenantId,sourceDomain:'alerts',sourceId:'event-unknown',recipient:'qa@example.invalid',channel:'email',provider:'smtp',idempotencyKey:'fixture-unknown',payload:{subject:'Isolated fixture',text:'Legacy owner test'}},
        {channel:'email',provider:'smtp',send});
      for(let i=0;i<100;i++){if((await jobs.findOne({tenantId,sourceId:'event-unknown'}).lean())?.providerAcceptanceState==='indeterminate')break;await new Promise(resolve=>setTimeout(resolve,10));}
      expect((await jobs.findOne({tenantId,sourceId:'event-unknown'}).lean())?.providerAcceptanceState).toBe('indeterminate');
      await coordinator.completeLegacyAdmission(tenantId,'event-unknown');await coordinator.prepare(tenantId,'prepare-unknown');
      expect((await coordinator.pauseAndDrain(tenantId,'prepare-unknown')).status).toBe('held');
      await expect(coordinator.complete(tenantId,'prepare-unknown')).rejects.toThrow();
      await outbox.retryForTenant({tenantId,sourceDomain:'alerts',sourceId:'event-unknown'});
      expect(send).toHaveBeenCalledTimes(1);
    }finally{outbox.onModuleDestroy();}
  },30000);

  it('enqueues one selected SOURCE job after the real empty-policy cut and keeps revoked camera scope at zero',async()=>{
    await install();await connection.model(AlertTypeEntity.name).create({tenantId,key:'person_down',label:'Person down',category:'operational',enabled:true,notifications:{email:['qa@example.invalid'],notifyOnSeverities:['high']}});
    await routing.setSettings(tenantId,{recipients:[{id:'mail-one',label:'Operator',channel:'email',contact:'qa@example.invalid'}]});
    await routing.setI4Binding(tenantId,{recipientId:'mail-one',principalId:'principal-one',consent:'opted_in',expectedRevision:1,commandId:'binding-one'},'admin');
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name),attempts=connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);
    const outbox=new DeliveryOutboxService(jobs,attempts),iam=new NotificationRecipientAuthority(routing);
    const assessment=jest.spyOn(iam,'assess').mockResolvedValue('eligible'); // IAM boundary fixture; not live camera proof.
    const notification=new NotificationService(new ConfigService({ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture',SMTP_FROM:'alerts@example.invalid'}));
    const runtime=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);
    const opening=await transact(async session=>{await seed(session,'event-opening',true,false);
      return runtime.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true});});
    if(opening.status!=='captured')throw new Error('fixture opening unavailable');
    expect((await runtime.process(opening.trigger)).status).toBe('held');expect(await jobs.countDocuments({tenantId})).toBe(0);
    const captured=await transact(async session=>{await seed(session,'event-runtime',false,false);
      await alerts().updateOne({tenantId,id:'event-runtime'},{$set:{notifications:{email:['qa@example.invalid'],notifyOnSeverities:['high']}}},{session});
      return runtime.captureInSession(session,{tenantId,eventId:'event-runtime',incidentId,groupOpened:false});});
    if(captured.status!=='captured')throw new Error('fixture source unavailable');
    const restarted=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);
    const outcomes=await Promise.all([runtime.process(captured.trigger),restarted.process(captured.trigger)]);
    expect(outcomes.some(outcome=>outcome.status==='processed_batch')).toBe(true);
    expect(await jobs.countDocuments({tenantId,'i4Reference.recipientId':'mail-one'})).toBe(1);
    const savedDecision=await records().findOne({tenantId,policyId:occurrencePolicyId(occurrenceId(captured.trigger)),kind:'i4.decision'}).lean();
    expect(savedDecision?.data).toMatchObject({payload:{reasonIds:[captured.facts[0].id],incidentIds:[incidentId]},status:'queued'});
    expect(await jobs.findOne({tenantId}).lean()).toMatchObject({sourceDomain:'alerts',channel:'email',provider:'smtp',providerAcceptanceState:'not_started',payload:{notificationDecision:{occurrenceId:occurrenceId(captured.trigger)}}});
    await runtime.process(captured.trigger);expect(await jobs.countDocuments({tenantId})).toBe(1);
    assessment.mockResolvedValue('unavailable');
    const send=jest.fn(async()=>({providerMessageId:'fixture-only'}));
    Reflect.set(outbox,'requestDrain',()=>undefined); // Drive both owner passes explicitly in this fixture.
    outbox.registerAdapter({channel:'email',provider:'smtp',send});expect(await outbox.processDueJobs()).toEqual({processed:1});
    expect(send).not.toHaveBeenCalled();expect(await attempts.countDocuments({tenantId})).toBe(0);
    expect(await jobs.findOne({tenantId}).lean()).toMatchObject({providerAcceptanceState:'not_started',failureReason:'notification_current_authority_unavailable',status:'retry_scheduled'});
    await jobs.updateOne({tenantId},{$set:{retryAfter:new Date(0)}}); // owned fixture clock advancement, no provider execution
    assessment.mockResolvedValue('denied');expect(await outbox.processDueJobs()).toEqual({processed:1});
    expect(send).not.toHaveBeenCalled();expect(await attempts.countDocuments({tenantId})).toBe(0);
    expect(await jobs.countDocuments({tenantId})).toBe(1);
    expect(await jobs.findOne({tenantId}).lean()).toMatchObject({providerAcceptanceState:'not_started',failureReason:'notification_current_authority_denied',status:'retry_dead'});
    const suppressed=await records().findOne({tenantId,policyId:occurrencePolicyId(occurrenceId(captured.trigger)),kind:'i4.decision'}).lean();
    expect(suppressed?.data).toMatchObject({status:'suppressed',reason:'notification_current_authority_denied'});
    iam.onModuleDestroy();outbox.onModuleDestroy();
  });

  it.each([
    ['event-only',false,'generic',0,2,1,true],
    ['both-opening',true,'person_down',2,2,2,true],
    ['group-then-event',true,'generic',2,4,1,true],
    ['opted-out',true,'person_down',0,0,0,false],
  ] as const)('fans out explicit subscriptions for %s without repeat sends',async(_name,groupOpen,openingType,openingJobs,laterJobs,openingReasons,optedIn)=>{
    await install();
    const contacts={email:['qa@example.invalid'],whatsapp:['+15555550123'],notifyOnSeverities:['high']};
    await connection.model(AlertTypeEntity.name).create([
      {tenantId,key:'generic',label:'Generic',category:'operational',enabled:true,notifications:{}},
      {tenantId,key:'person_down',label:'Person down',category:'operational',enabled:true,notifications:contacts},
    ]);
    await routing.setSettings(tenantId,{recipients:[
      {id:'mail-one',label:'Operator',channel:'email',contact:'qa@example.invalid'},
      {id:'wa-one',label:'Operator',channel:'whatsapp',contact:'+15555550123'},
    ]});
    const subscriptions={groupOpen,eventTypes:['person_down']};
    await routing.setI4Binding(tenantId,{recipientId:'mail-one',principalId:'principal-one',consent:optedIn?'opted_in':'opted_out',subscriptions,expectedRevision:1,commandId:'binding-mail'},'admin');
    await routing.setI4Binding(tenantId,{recipientId:'wa-one',principalId:'principal-one',consent:optedIn?'opted_in':'opted_out',subscriptions,expectedRevision:2,commandId:'binding-wa'},'admin');
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name),attempts=connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);
    const outbox=new DeliveryOutboxService(jobs,attempts),iam=new NotificationRecipientAuthority(routing);
    const assessment=jest.spyOn(iam,'assess').mockResolvedValue('eligible'); // Fixture transport, not a live IAM result.
    const notification=new NotificationService(new ConfigService({ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture',SMTP_FROM:'alerts@example.invalid',
      ALERTS_WHATSAPP_PROVIDER:'twilio',TWILIO_ACCOUNT_SID:'fixture',TWILIO_AUTH_TOKEN:'fixture',TWILIO_WHATSAPP_FROM:'whatsapp:+15555550124'}));
    const runtime=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);
    const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldTokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const capture=async(eventId:string,groupOpened:boolean,typeKey:string,observe=false)=>transact(async session=>{
      await seed(session,eventId,groupOpened,false,owner,typeKey);
      await alerts().updateOne({tenantId,id:eventId},{$set:{notifications:typeKey==='person_down'?contacts:{},...(observe?{ruleEpisodeOperation:'observe'}:{})}},{session});
      return runtime.captureInSession(session,{tenantId,eventId,incidentId,groupOpened});
    });
    try{
      const opening=await capture('event-opening',true,openingType);if(opening.status!=='captured')throw new Error('opening capture unavailable');
      await runtime.process(opening.trigger);await runtime.process(opening.trigger);
      expect(await jobs.countDocuments({tenantId})).toBe(openingJobs);
      if(openingJobs){
        const decisions=await records().find({tenantId,policyId:occurrencePolicyId(occurrenceId(opening.trigger)),kind:'i4.decision'}).lean();
        expect(decisions).toHaveLength(2);
        for(const row of decisions)expect((row.data as any).payload.reasonIds).toHaveLength(openingReasons);
      }
      if(openingType==='generic'){
        const later=await capture('event-later',false,'person_down');if(later.status!=='captured')throw new Error('later capture unavailable');
        const restarted=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);
        await restarted.process(later.trigger);await runtime.process(later.trigger);
        expect(await jobs.countDocuments({tenantId})).toBe(laterJobs);
        await runtime.process({...later.trigger,tenantId:'other-tenant'});expect(await jobs.countDocuments({tenantId:'other-tenant'})).toBe(0);
      }
      const sampleCount=_name==='both-opening'?300:1;
      for(let index=0;index<sampleCount;index++){
        const observed=await capture(`event-observe-${index}`,false,'person_down',true);if(observed.status!=='captured')throw new Error('observe capture unavailable');
        await runtime.process(observed.trigger);
      }
      expect(await jobs.countDocuments({tenantId})).toBe(laterJobs);
      expect(await incidents().countDocuments({tenantId,id:incidentId})).toBe(1);
      expect(await attempts.countDocuments({tenantId})).toBe(0);
      assessment.mockRestore();
      process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
      Reflect.set(iam,'client',{send:()=>of({data:['different-camera']}),close:()=>undefined});
      const excluded=await capture('event-camera-denied',false,'person_down');if(excluded.status!=='captured')throw new Error('scope capture unavailable');
      await runtime.process(excluded.trigger);expect(await jobs.countDocuments({tenantId})).toBe(laterJobs);
      await routing.setI4Binding(tenantId,{recipientId:'mail-one',principalId:'principal-one',consent:'opted_out',subscriptions,expectedRevision:3,commandId:'revoke-mail'},'admin');
      const send=jest.fn(async()=>({providerMessageId:'fixture-only'}));
      outbox.registerAdapter({channel:'email',provider:'smtp',send});outbox.registerAdapter({channel:'whatsapp',provider:'twilio',send});
      await outbox.processDueJobs();expect(send).not.toHaveBeenCalled();expect(await attempts.countDocuments({tenantId})).toBe(0);
    }finally{iam.onModuleDestroy();outbox.onModuleDestroy();
      if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;
      if(oldTokenFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldTokenFile;}
  },180000);

  it('reads selected contacts only from the exact current stored SOURCE alert',async()=>{
    await install();await connection.model(AlertTypeEntity.name).create({tenantId,key:'person_down',label:'Person down',category:'operational',enabled:true,notifications:{email:['selected@example.test'],whatsapp:[],notifyOnSeverities:['high']}});
    await routing.setSettings(tenantId,{recipients:[]});
    const captured=await transact(async session=>{
      await seed(session,'event-selection',true,false);
      await alerts().updateOne({tenantId,id:'event-selection'},{$set:{notifications:{email:['selected@example.test'],whatsapp:[],notifyOnSeverities:['high']}}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-selection',incidentId,groupOpened:true});
    });
    if(captured.status!=='captured')throw new Error('fixture source unavailable');
    const ref=actionableReference(captured.facts[0]) as SourceActionableReference;
    const selected=await owner.currentNotificationSelection(ref);
    expect(selected).toEqual({email:['selected@example.test'],whatsapp:[],notifyOnSeverities:['high'],sourceOperation:null,selectionHash:expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect(await transact(session=>owner.assertNotificationSelectionInSession(session,ref,selected!.selectionHash))).toBe(true);
    await alerts().updateOne({tenantId,id:'event-selection'},{$set:{'notifications.email':['changed@example.test']}});
    expect(await transact(session=>owner.assertNotificationSelectionInSession(session,ref,selected!.selectionHash))).toBe(false);
    await alerts().updateOne({tenantId,id:'event-selection'},{$set:{watchlistPersonId:'watchlist-owner-ref'}});
    expect(await owner.currentNotificationSelection(ref)).toBeNull();
    await alerts().updateOne({tenantId,id:'event-selection'},{$unset:{watchlistPersonId:1}});
    await alerts().updateOne({tenantId,id:'event-selection'},{$set:{'payload.watchlistHit':'ambiguous'}});
    expect(await owner.currentNotificationSelection(ref)).toBeNull();
    await alerts().updateOne({tenantId,id:'event-selection'},{$unset:{'payload.watchlistHit':1}});
    expect(await owner.currentNotificationSelection({...ref,registryId:'other-camera'})).toBeNull();
    await alerts().updateOne({tenantId,id:'event-selection'},{$set:{incidentJournalRevision:999}});
    expect(await owner.currentNotificationSelection(ref)).toBeNull();
  });

  it.each(['receipt-first','source-first'])('keeps a historical count projection held in %s arrival order without claiming a live SOURCE',async order=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const event='frame-native',effectHash='f'.repeat(64),legacyPayloadHash='1'.repeat(64),decisionHash='d'.repeat(64);
    const scope={tenantId,registryId:cameraId,ruleId:'rule-a',episodeId:'episode-a'};
    const detection=ruleEpisodeEventId(scope,'observe',event);
    const effect={version:1,...scope,streamGeneration:1,decisionId:'decision-a',decisionHash,operation:'observe' as const,effectHash,legacyPayloadHash,detectionId:detection};
    const rule={ruleId:'rule-a',ruleRevisionId:'revision-a',ruleHash:`sha256:${'c'.repeat(64)}`};
    const body={version:1 as const,actionId:'action-a',tenantId,registryId:cameraId,sourceInstanceId:'source-a',frameEventId:event,
      framePayloadHash:'a'.repeat(64),projectionSeq:1,projectionHash:'b'.repeat(64),calibrationVersion:1,
      assignment:{tenantId,registryId:cameraId,assignmentId:'assignment-a',measurementBindingIds:['binding-a'],publisherId:'publisher-a',installationRef:'installation-a',sessionEpoch:1,sourceInstanceId:'source-a',workGeneration:1,state:'active' as const,expiresAt:new Date(Date.now()+3600000).toISOString()},
      configuredAuthority:{contractVersion:'analytics.configured-rule-evaluation.v1' as const,capabilityVersion:1 as const,authorityRef:'configured-a',expiresAt:new Date(Date.now()+3600000).toISOString()},
      bindings:[{measurementBindingId:'binding-a',authorityEventId:'work-a',admitted:false,status:'not_in_frame' as const}],obligations:[rule],
      completions:[{...rule,decisionId:'decision-a',decisionHash,result:'true' as const,effectsHash:'e'.repeat(64)}],boundaryCompletions:[],
      effects:[{ruleId:'rule-a',decisionId:'decision-a',effectHash,operation:'observe' as const}],policyEvaluation:'not_performed' as const};
    const canonical=(v:unknown):string=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?
      `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical((v as Record<string,unknown>)[k])}`).join(',')}}`:JSON.stringify(v)??'null';
    const receipt={...body,receiptHash:createHash('sha256').update(canonical(body)).digest('hex')};
    const fakeOwner={send:(pattern:{cmd:string})=>pattern.cmd==='analytics.measurements.configured-action.effect.read.v1'?
      of({data:{effect,sourceEventId:event}}):of({data:receipt}),close:()=>undefined};
    const intake=new ConfiguredActionIntake(connection),join=new ConfiguredActionJoin(connection,owner);
    Reflect.set(intake,'client',fakeOwner);Reflect.set(join,'client',fakeOwner);
    const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const materialize=async()=>{await transact(async session=>{await seed(session,'event-opening',true,false);
      await incidents().updateOne({tenantId,id:incidentId},{$set:{ruleId:'rule-a',episodeId:'episode-a',lifecycle:'rule_episode',sourceAssociationMode:'canonical_detection_rows_v1'}},{session});});
      await transact(async session=>{await seed(session,detection,false,false);
        await alerts().updateOne({tenantId,id:detection},{$set:{ruleEpisodeOperation:'observe',ruleEpisodePayloadHash:legacyPayloadHash,ruleEpisodeSourceEventId:event,
          'payload.measurementRuleCounts':{decisionId:'decision-a',decisionHash,effectHash,streamGeneration:1}}},{session});
        return owner.captureInSession(session,{tenantId,eventId:detection,incidentId,groupOpened:false});});};
    try{
      if(order==='receipt-first')await intake.accept(receipt);else await materialize();
      if(order==='receipt-first'){
        const early=await records().findOne({tenantId,kind:'i4.configured-effect-pending'}).lean();
        expect(await join.reconcile(tenantId,early!.policyId,early!.key)).toBe('held');await materialize();
      }else await intake.accept(receipt);
      const candidate=await records().findOne({tenantId,kind:'i4.configured-effect-pending'}).lean();
      expect(await join.reconcile(tenantId,candidate!.policyId,candidate!.key)).toBe('held');
      expect(await join.reconcile(tenantId,candidate!.policyId,candidate!.key)).toBe('held');
      expect(await join.reconcile('other-tenant',candidate!.policyId,candidate!.key)).toBe('held');
      expect((await records().findOne({_id:candidate!._id}).lean())?.data).toMatchObject({status:'awaiting_effect_and_source',candidate:{detectionId:detection,effectHash}});
      expect((await records().findOne({tenantId,kind:'i4.configured-action-intake'}).lean())?.data).toMatchObject({status:'awaiting_source_owner',receipt:{policyEvaluation:'not_performed'}});
    }finally{intake.onModuleDestroy();join.onModuleDestroy();if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;
      if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
  });

  it('rejects a stale type selection when a more-specific catalog row is inserted before admission',async()=>{
    await install();const types=new AlertTypesService(connection.model(AlertTypeEntity.name) as never);
    const notifications={email:['selected@example.test'],notifyOnSeverities:['high' as const]};
    await types.create({key:'person_down',label:'Default',category:'operational',enabled:true,notifications},tenantId);
    await routing.setSettings(tenantId,{recipients:[]});
    const captured=await transact(async session=>{await seed(session,'event-type-race',true,false);
      await alerts().updateOne({tenantId,id:'event-type-race'},{$set:{notifications}},{session});
      return owner.captureInSession(session,{tenantId,eventId:'event-type-race',incidentId,groupOpened:true});});
    if(captured.status!=='captured')throw new Error('fixture source unavailable');
    const ref=actionableReference(captured.facts[0]) as SourceActionableReference,selection=await owner.currentNotificationSelection(ref);
    if(!selection)throw new Error('fixture selection unavailable');
    let release!:()=>void,signal!:()=>void,first=true;const entered=new Promise<void>(resolve=>{signal=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
    const session=await connection.startSession();
    const pending=session.withTransaction(async()=>{await alerts().findOne({tenantId,id:'event-type-race'}).session(session).lean().exec();
      if(first){first=false;signal();await resume;}return owner.assertNotificationSelectionInSession(session,ref,selection.selectionHash);
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    try{await entered;await types.create({key:'person_down',label:'Camera override',category:'operational',enabled:true,
      scope:{cameraIds:[cameraId]},notifications:{email:[],notifyOnSeverities:['high']}},tenantId);release();
      expect(await pending).toBe(false);
    }finally{release();await session.endSession();}
  });

  it('captures one opening occurrence with both immutable edges, exact replay and a separate later event without copying hidden fields',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const first=await transact(session=>seed(session,'event-opening'));
    if(first.result?.status!=='captured')throw new Error('source fixture not captured');
    const opening=first.result;
    expect(opening.facts.map(fact=>fact.edge)).toEqual(['group_open','exact_type']);
    expect(new Set(opening.facts.map(fact=>fact.causalActionId)).size).toBe(1);
    for(const fact of opening.facts){expect(fact.sourceRevision).toBe(first.revision);
      expect(await owner.current(actionableReference(fact) as SourceActionableReference,Date.now())).toEqual(fact);}
    await transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true}));
    expect(await facts()).toHaveLength(2);
    const intent=await records().findOne({tenantId,policyId:occurrencePolicyId(occurrenceId(opening.trigger)),kind:'i4.intent',key:'head'}).lean().exec();
    expect(intent?.data).toMatchObject({version:2,references:expect.any(Array)});
    expect((await domain.resolve(opening.trigger)).status).toBe('held'); // No genuine closed reason-cut owner/recipient adapter.
    expect(await records().countDocuments({kind:{$in:['i4.decision','i4.route']}})).toBe(0);
    const later=await transact(session=>seed(session,'event-later',false));
    if(later.result?.status!=='captured')throw new Error('later source fixture not captured');
    expect(later.result.facts).toHaveLength(1);expect(later.result.trigger.causalActionId).not.toBe(opening.trigger.causalActionId);
    expect(await facts()).toHaveLength(3);
    const metadata=JSON.stringify(await sourceRows());expect(metadata).not.toContain('fixture-private');expect(metadata).not.toContain('snapshotToken');
    await expect(transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:false}))).rejects.toMatchObject({status:409});
    expect(await facts()).toHaveLength(3);
  });

  it.each(['alert','journal','incident','routing','control'])('refuses changed %s owner facts/current authority without reclassifying retained source',async variant=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});const captured=await transact(session=>seed(session,'event-opening'));
    if(captured.result?.status!=='captured')throw new Error('source fixture not captured');
    const fact=captured.result.facts[0],reference=actionableReference(fact) as SourceActionableReference;
    const immutable=await sourceRows();
    expect(await owner.current({...reference,tenantId:'wrong-tenant'},Date.now())).toBeNull();
    expect(await owner.current({...reference,registryId:'wrong-camera'},Date.now())).toBeNull();
    if(variant==='alert')await alerts().updateOne({tenantId,id:fact.eventId},{$set:{type:'changed'}});
    if(variant==='journal')await journals().updateOne({tenantId,sourceEventId:fact.eventId},{$set:{cameraId:'wrong-camera'}});
    if(variant==='incident')await incidents().updateOne({tenantId,id:incidentId},{$set:{cameraId:'wrong-camera'}});
    if(variant==='routing')await routing.setSettings(tenantId,{recipients:[]});
    if(variant==='control')await records().updateOne(controlScope(),{$set:{data:control({writerGeneration:8,legacyAcknowledgedGeneration:8,newAcknowledgedGeneration:8})}});
    expect(await owner.current(reference,Date.now())).toBeNull();expect(await sourceRows()).toEqual(immutable);
  });

  it('rejects a foreign MongoClient session before source metadata or intent writes',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});await transact(session=>seed(session,'event-opening',true,false));
    const other=await createConnection(uri!,{dbName}).asPromise(),session=await other.startSession();
    try{await session.withTransaction(async()=>{
      await expect(owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true})).rejects.toMatchObject({status:503});
    });}finally{await session.endSession();await other.close();}
    expect(await records().countDocuments({kind:{$nin:[SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND]}})).toBe(0);
    expect((await records().findOne(controlScope()).lean().exec())?.fence).toBeUndefined();
  });

  it('fences a real intervening tenant-control withdrawal instead of committing the stale generation',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    let release!:()=>void,entered!:()=>void,first=true;
    const enteredPromise=new Promise<void>(resolve=>{entered=resolve;}),releasePromise=new Promise<void>(resolve=>{release=resolve;});
    const guardedRouting={readVersioned:routing.readVersioned.bind(routing),assertVersionInSession:async(session:ClientSession,version:Parameters<NotificationRoutingService['assertVersionInSession']>[1])=>{
      const valid=await routing.assertVersionInSession(session,version);if(first){first=false;entered();await releasePromise;}return valid;}};
    const guarded=new MongoNotificationSourceOwner(connection,guardedRouting,domain);
    const pending=transact(session=>seed(session,'event-opening',true,true,guarded));
    const rejected=expect(pending).rejects.toMatchObject({status:503,message:'notification_source_owner_proof_unavailable'});
    await enteredPromise;
    try{await records().updateOne(controlScope(),{$set:{data:control({status:'inactive'})}});}finally{release();}
    await rejected;
    for(const model of [alerts(),incidents(),journals()])expect(await model.countDocuments()).toBe(0);
    expect(await records().countDocuments({kind:{$nin:[SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND]}})).toBe(0);
    expect((await records().findOne(controlScope()).lean().exec())?.data).toMatchObject({status:'inactive'});
  },30000);
  it('commits exactly one SOURCE completion with capture and facts, rejects altered replay, and does not claim a global cut',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const first=await transact(session=>seed(session,'event-opening'));
    if(first.result?.status!=='captured')throw new Error('source fixture not captured');
    const rows=await records().find({kind:SOURCE_COMPLETION_KIND}).lean().exec();expect(rows).toHaveLength(1);
    const receipt=SourceProducerCompletionSchema.parse(rows[0].data);
    expect(receipt).toMatchObject({producer:'source',tenantId,causalActionId:first.result.trigger.causalActionId,sourceRevision:first.revision,routingRevision:1});
    expect(receipt.references.map(ref=>ref.id).sort()).toEqual(first.result.facts.map(fact=>fact.id).sort());
    expect(receipt).not.toHaveProperty('expectedProducers');
    expect(await owner.currentSourceCompletion(tenantId,receipt.causalActionId)).toEqual(receipt);
    expect(await owner.currentSourceCompletion('other-tenant',receipt.causalActionId)).toBeNull();
    await transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true}));
    expect(await records().countDocuments({kind:SOURCE_COMPLETION_KIND})).toBe(1);
    await records().updateOne({_id:rows[0]._id},{$set:{'data.captureHash':'f'.repeat(64)}});
    expect(await owner.currentSourceCompletion(tenantId,receipt.causalActionId)).toBeNull();
    await expect(transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true}))).rejects.toThrow();
  });
  it('withholds source completion after the current routing owner revision changes',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const created=await transact(session=>seed(session,'event-opening'));
    if(created.result?.status!=='captured')throw new Error('source fixture not captured');
    const causal=created.result.trigger.causalActionId;
    expect(await owner.currentSourceCompletion(tenantId,causal)).not.toBeNull();
    await routing.setSettings(tenantId,{recipients:[]});
    expect(await owner.currentSourceCompletion(tenantId,causal)).toBeNull();
  });
});

