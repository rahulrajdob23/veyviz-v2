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
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../../response-policy/response-policy.store';
import {MongoNotificationDecisionStore} from '../notification-decisions.store';
import {NotificationDecisionsService} from '../notification-decisions.service';
import {NotificationActionableAuthority} from '../notification-actionable-authority';
import {actionableReference,occurrenceId,occurrencePolicyId,type SourceActionableReference,type Trigger} from '../notification-decisions.contract';
import {MongoNotificationSourceOwner} from './notification-source-owner';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND,SOURCE_CAPTURE_KIND,SOURCE_FACT_KIND,SourceFactRecordSchema} from './notification-source-owner.contract';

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
  const control=(changes:Record<string,unknown>={})=>({writerGeneration:7,throughJournalRevision:0,
    legacyAcknowledgedGeneration:7,newAcknowledgedGeneration:7,status:'active',...changes});
  const install=async(changes:Record<string,unknown>={})=>records().create({...controlScope(),data:control(changes)});
  const transact=async<T>(work:(session:ClientSession)=>Promise<T>)=>{
    const session=await connection.startSession();
    try{const result=await session.withTransaction(async()=>({value:await work(session)}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      if(!result)throw new Error('fixture transaction unconfirmed');return result.value;
    }finally{await session.endSession();}
  };
  // Actual schema writes, journal allocator and same-session link; root owns the original AppService hook integration.
  const seed=async(session:ClientSession,eventId:string,groupOpened=true,capture=true,source=owner)=>{
    const ts=base+(eventId==='event-later'?1000:0);
    if(groupOpened)await incidents().create([{id:incidentId,tenantId,cameraId,activeMatchKey:'fixture-native-group',status:'active',
      ruleId:'native-group',type:'person_down',severity:'high',severityRank:3,firstSeenAt:ts,lastSeenAt:ts,detectionCount:1,
      alertTags:[],sourceEventIds:[eventId],latestEventId:eventId}],{session,ordered:true});
    else await incidents().updateOne({tenantId,id:incidentId},{$inc:{detectionCount:1},$max:{lastSeenAt:ts},$addToSet:{sourceEventIds:eventId}},{session});
    const [alert]=await alerts().create([{id:eventId,dedupeKey:eventId,tenantId,cameraId,incidentId,ts,type:'person_down',severity:'high',
      payload:{privateEvidence:'fixture-private-notification-source',snapshotToken:'fixture-secret-never-copy'},notifications:{},status:'active'}],{session,ordered:true});
    const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:eventId,incidentId,occurredAt:ts,type:'person_down',severity:'high'},session);
    await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
    return {revision:appended.event.revision,result:capture?await source.captureInSession(session,{tenantId,eventId,incidentId,groupOpened}):null};
  };
  const sourceRows=()=>records().find({kind:{$in:[SOURCE_CAPTURE_KIND,SOURCE_FACT_KIND]}}).lean().exec();
  const facts=async()=> (await records().find({kind:SOURCE_FACT_KIND}).sort({key:1}).lean().exec()).map(row=>SourceFactRecordSchema.parse(row.data));
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName}).asPromise();
    const hello=await connection.db!.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('I4 source requires transactional Mongo');
    await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    journal=new AlertsIncidentJournalService(journals(),connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name));
    const authority=new NotificationActionableAuthority(undefined,undefined,{
      assertTriggerInSession:(tx,fact,trigger)=>owner.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    domain=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    owner=new MongoNotificationSourceOwner(connection,routing,domain);
  },30000);
  beforeEach(async()=>{for(const model of Object.values(connection.models))await model.deleteMany({});});
  afterAll(async()=>{await connection?.close();});

  it.each(['missing','inactive','wrong-ack'])('keeps %s cutover at zero new metadata without seeding control or changing legacy alert persistence',async variant=>{
    if(variant!=='missing')await install(variant==='inactive'?{status:'inactive'}:{newAcknowledgedGeneration:6});
    const before=await records().find({}).lean().exec();
    const result=await transact(session=>seed(session,'event-opening'));
    expect(result.result).toMatchObject({status:'held',reason:'notification_source_cutover_unavailable'});
    expect(await alerts().countDocuments()).toBe(1);expect(await journals().countDocuments()).toBe(1);
    expect(await sourceRows()).toEqual([]);expect(await records().find({}).lean().exec()).toEqual(before);
  });

  it('uses the actual allocated positive journal revision and preserves the old prefix without backfill',async()=>{
    const old=await transact(session=>seed(session,'event-opening',true,false));await install({throughJournalRevision:old.revision});
    expect((await transact(session=>owner.captureInSession(session,{tenantId,eventId:'event-opening',incidentId,groupOpened:true}))).status).toBe('held');
    expect(await sourceRows()).toEqual([]);await routing.setSettings(tenantId,{recipients:[]});
    const later=await transact(session=>seed(session,'event-later',false));expect(later.result?.status).toBe('captured');
    const retained=await facts();expect(retained).toHaveLength(1);
    expect(retained[0]).toMatchObject({fact:{eventId:'event-later',sourceRevision:later.revision,edge:'exact_type'},cutover:{writerGeneration:7,throughJournalRevision:old.revision}});
    expect(later.revision).toBeGreaterThan(old.revision);
  });

  it('aborts admitted original source writes if the genuine routing revision is absent',async()=>{
    await install();await expect(transact(session=>seed(session,'event-opening'))).rejects.toMatchObject({status:503});
    for(const model of [alerts(),incidents(),journals()])expect(await model.countDocuments()).toBe(0);
    expect(await sourceRows()).toEqual([]);expect(await records().countDocuments()).toBe(1);
    expect((await records().findOne(controlScope()).lean().exec())?.fence).toBeUndefined();
  });

  it('rolls back actual alert/link/journal, immutable facts and domain trigger/intent together on a downstream fault',async()=>{
    await install();await routing.setSettings(tenantId,{recipients:[]});
    const failed=new MongoNotificationSourceOwner(connection,routing,{captureInSession:async(session,fact,trigger)=>{
      await domain.captureInSession(session,fact,trigger);throw new Error('fixture crash after original domain intent');}});
    await expect(transact(session=>seed(session,'event-opening',true,true,failed))).rejects.toThrow('fixture crash after original domain intent');
    for(const model of [alerts(),incidents(),journals()])expect(await model.countDocuments()).toBe(0);
    expect(await records().countDocuments({kind:{$ne:SOURCE_CONTROL_KIND}})).toBe(0);
    expect((await records().findOne(controlScope()).lean().exec())?.fence).toBeUndefined();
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
    expect(await records().countDocuments({kind:{$ne:SOURCE_CONTROL_KIND}})).toBe(0);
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
    await enteredPromise;
    try{await records().updateOne(controlScope(),{$set:{data:control({status:'inactive'})}});}finally{release();}
    const result=await pending;expect(result.result).toMatchObject({status:'held',reason:'notification_source_cutover_unavailable'});
    expect(await records().countDocuments({kind:{$ne:SOURCE_CONTROL_KIND}})).toBe(0);
    expect((await records().findOne(controlScope()).lean().exec())?.data).toMatchObject({status:'inactive'});
  },30000);
});
