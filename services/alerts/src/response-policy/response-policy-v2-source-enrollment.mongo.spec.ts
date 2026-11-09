import {DeliveryProviderError} from '@veyviz/shared/dist/domain/delivery-outbox';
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
import {actionableReference,occurrenceId,occurrencePolicyId} from '../notification-decisions/notification-decisions.contract';
import {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {snapshotPolicyCandidatesInSession} from '../notification-decisions/source-owner/notification-policy-manifest';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,MongoResponsePolicyStore,type ResponsePolicyRecord} from './response-policy.store';
import {policy as legacyPolicy} from './response-policy.test-fixtures';
import {ResponsePolicyV2SourceEnrollment} from './response-policy-v2-source-enrollment';
import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {PreparedPolicyOperation} from '../notification-decisions/prepared-policy-operation';
import {GenericCameraAuthority,ResponsePolicyV2GenericEvidence} from './response-policy-v2-generic-evidence';
import {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import {GENERIC_EVENT_ADMISSION_KIND,genericEventAdmissionReceipt} from './response-policy-v2-generic-admission';
import {ResponsePolicyService} from './response-policy.service';
import {ResponsePolicyV2ActionableCapture} from './response-policy-v2-actionable-capture';
import {ResponsePolicyResultProjection} from './response-policy-result-projection';
import {MongoSourceOnlyCut} from '../notification-decisions/source-owner/notification-source-only-cut';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema} from '../workflow/alerts-outbox.store';
import {of} from 'rxjs';
import {NotificationRecipientAuthority} from '../notification-decisions/notification-recipient-authority';
import {RuntimeSourceRecipients} from '../notification-decisions/notification-runtime-recipient';
import {PolicyNotificationRoutes} from '../notification-decisions/policy-notification-routes';
import {ConfiguredCurrentAuthority} from '../notification-decisions/configured-current-authority';
import {RuntimeConfiguredOutbox} from '../notification-decisions/notification-configured-outbox';
import {DeliveryJobEntity,DeliveryJobSchema} from '../models/delivery-job.model';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from '../models/delivery-attempt.model';
import {DeliveryOutboxService} from '../services/delivery-outbox.service';
import {NotificationService} from '../notification.service';
import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {ResponsePolicyGenericTaskClosureOwner} from './response-policy-generic-task-closure.owner';
import {policyHash} from './response-policy.contract';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI,dbName=`veyviz_v2_enrollment_${randomUUID().replaceAll('-','')}`;
// Controlled Mongo owner fixture; it does not represent an actual producer clock or an installed runtime.
(uri?describe:describe.skip)('V2 enrollment from committed SOURCE — real Alerts owners',()=>{
  let connection:Connection,owner:MongoNotificationSourceOwner,subject:ResponsePolicyV2SourceEnrollment,decisions:NotificationDecisionsService;
  let pendingKey='',callbackFailure=false,callbackObservations=0;
  let previousInternalToken:string|undefined,previousInternalTokenFile:string|undefined;
  const tenantId='tenant',cameraId='camera-a',incidentId='incident',eventId='event',base=Date.now()-5000;
  const fixtureIamClient=()=>({send:jest.fn((pattern:{cmd:string},input:{tenantId:string;internalToken:string;body:unknown})=>{
    expect(pattern).toEqual({cmd:'iam.allowed_cameras.resolve'});expect(input).toEqual({tenantId,internalToken:'fixture-internal-token',
      body:{principalType:'user',principalIds:['principal'],permissionId:'alerts.alerts.read'}});return of({data:[cameraId]});}),close:()=>undefined});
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
    connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema);
    connection.model(DeliveryJobEntity.name,DeliveryJobSchema);connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema);
    for(const model of Object.values(connection.models))await model.init();
    const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    const authority=new NotificationActionableAuthority(undefined,undefined,{assertTriggerInSession:(tx,fact,trigger)=>owner.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    decisions=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    owner=new MongoNotificationSourceOwner(connection,routing,decisions,undefined,async(session,reference,snapshot)=>{
      const keys=await subject.enqueueSnapshotInSession(session,reference,snapshot);callbackObservations++;
      if(keys.length>1)throw new Error('unexpected V2 enrollments');if(keys.length===1)pendingKey=keys[0];
      if(callbackFailure)throw new Error('fixture rollback after enrollment');
    });subject=new ResponsePolicyV2SourceEnrollment(connection,owner);
  },60000);
  beforeEach(async()=>{previousInternalToken=process.env.INTERNAL_SERVICE_TOKEN;previousInternalTokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='fixture-internal-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    pendingKey='';callbackFailure=false;callbackObservations=0;for(const model of Object.values(connection.models))await model.deleteMany({});});
  afterEach(()=>{if(previousInternalToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previousInternalToken;
    if(previousInternalTokenFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=previousInternalTokenFile;});
  afterAll(async()=>{try{if(connection){if(connection.name!==dbName||!/^veyviz_v2_enrollment_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture cleanup refused');
    const allowed=new Set(Object.values(connection.models).map(model=>model.collection.name));
    const actual=await connection.db!.listCollections({},{nameOnly:true}).toArray();if(actual.some(row=>!allowed.has(row.name)))throw new Error('foreign fixture collection');
    for(const row of actual)await connection.db!.dropCollection(row.name);}}finally{await connection?.close();}},60000);
  it('installs the bounded pending recovery index in the existing owner collection',async()=>{
    const indexes=await records().collection.indexes(),index=indexes.find(value=>value.name==='response_policy_v2_source_pending');
    expect(index?.key).toEqual({kind:1,'data.status':1,'data.nextAttemptAt':1,_id:1});
    expect(index?.partialFilterExpression).toEqual({kind:'i3.v2-source-pending','data.status':'pending'});
  });
  it('preserves empty receipt evidence on create and update without reinterpreting historical pruned rows',async()=>{
    const body={eventId:'verify',evidenceRefs:{}},bodyHash=policyHash(body),scope={tenantId,policyId:'receipt-fixture',kind:'receipt',key:'new'};
    await records().create({...scope,data:{body,bodyHash}});
    const created=await records().findOne(scope).lean().exec();expect(created?.data).toEqual({body,bodyHash});
    await records().updateOne(scope,{$set:{data:{body:{...body,eventId:'updated'},bodyHash:policyHash({...body,eventId:'updated'})}}});
    const updated=await records().findOne(scope).lean().exec();expect(updated?.data).toEqual({body:{eventId:'updated',evidenceRefs:{}},bodyHash:policyHash({...body,eventId:'updated'})});
    const historic={...scope,key:'historic'};await records().collection.insertOne({...historic,data:{body:{eventId:'verify'},bodyHash}});
    const retained=await records().findOne(historic).lean().exec();expect(policyHash(retained?.data?.body)).not.toBe(retained?.data?.bodyHash);
  });
  it('keeps a retained verify fact while blocked camera scope prevents a closure',async()=>{
    // Seeded retained fact exercises the actual Mongo camera fence, not a live Ledger RPC.
    const opening={sourceKind:'generic_alert',incidentId:'incident',siteId:'site',registryId:cameraId,openingAlertId:'event',sourceEventId:'event',sourceActionableId:'source',
      sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
    const fact={tenantId,factId:'verify-fact',eventId:'ledger-event',incidentId:'incident',cameraId,registryId:cameraId,opening,sourceEventIds:['event'],taskVersion:2,
      actorId:'staff',occurredAt:base,eventType:'operations.ledger.task.transition.v1',action:'verify',evidenceRefs:{},taskTransition:{taskCycleId:'cycle',commandId:'verify'}};
    const scope=`i3-ledger-deadline:${policyHash(tenantId)}`,key=policyHash(fact.factId),data={version:1,body:fact,bodyHash:policyHash(fact),journalRevision:1};
    await records().create({tenantId,policyId:scope,kind:'i3.generic-ledger-task-transition-receipt',key,data});
    const projection=new GenericCameraScopeProjection(connection);
    await transact(session=>projection.blockInSession(session,{version:1,tenantId,commandId:'block',requestHash:'c'.repeat(64),cohortDigest:'a'.repeat(64),members:[{registryId:cameraId,generation:1}]}));
    const closure=new ResponsePolicyGenericTaskClosureOwner(connection);
    await expect(closure.process({version:1,tenantId,factId:fact.factId})).rejects.toThrow();
    expect((await records().findOne({tenantId,policyId:scope,kind:'i3.generic-ledger-task-transition-receipt',key}).lean().exec())?.data).toEqual(data);
    expect(await records().countDocuments({tenantId,kind:'ledger-case-closure'})).toBe(0);
  });
  it.each([['custom-a','custom-b',false,false],['custom-a','custom-b',false,true],['custom-a','custom-b',true,false],['custom-a','custom-b',true,true],
    ['vehicle','gate',false,false],['vehicle','gate',false,true],['vehicle','gate',true,false],['vehicle','gate',true,true]])
  ('attributes two already committed %s/%s SOURCE events to one case (recovery reverse %s, delivery reverse %s)',async(firstKey,secondKey,reverse,reverseDelivery)=>{
    const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    await routing.setSettings(tenantId,{recipients:[{id:'recipient',channel:'email',contact:'fixture@example.invalid',label:'Fixture'}]});
    await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'principal',consent:'opted_in',subscriptions:{groupOpen:true,eventTypes:[firstKey,secondKey,'custom-unrelated']},expectedRevision:1,commandId:'fixture-binding'},'fixture-admin');
    const drain={version:1,tenantId,prepareId:'prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:base-1000};
    await transact(async session=>{await touchActiveAlertsTenant(connection,session,tenantId);await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      await records().create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:7,throughJournalRevision:0,prepareId:'prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},
        {tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.cutover-drain',key:'prepare',data:drain}],{session,ordered:true});});
    const notification={email:['fixture@example.invalid']};
    const types=connection.model(AlertTypeEntity.name);for(const key of [firstKey,secondKey,'custom-unrelated'])await types.create({tenantId,id:`id-${key}`,key,label:key,category:'operational',enabled:true,scope:{cameraIds:[cameraId]},notifications:notification});
    const serviceTypes=new AlertTypesService(types as never),selections=await Promise.all([firstKey,secondKey].map(key=>serviceTypes.resolveCatalogSelection(tenantId,key,{cameraId,siteId:'site'})));
    if(!selections[0]||!selections[1])throw new Error('selection unavailable');
    const {windowMs:unused,...legacy}=legacyPolicy();void unused;const canonicalScope={siteId:'site',cameraId};
    const projection=new GenericCameraScopeProjection(connection),camera=new GenericCameraAuthority(connection,projection);
    const cameraScope={tenantId,registryId:cameraId,...canonicalScope};
    const block={version:1 as const,tenantId,commandId:'fixture-command',requestHash:'c'.repeat(64),cohortDigest:'a'.repeat(64),members:[{registryId:cameraId,generation:1}]};
    await transact(async session=>{await projection.blockInSession(session,block);await projection.confirmInSession(session,{...block,outcome:'applied',members:[{registryId:cameraId,generation:1,canonicalScope:cameraScope,semanticHash:ruleEpisodeHash({...cameraScope,enabled:true}),enabled:true}]});});
    const policy={...legacy,schemaVersion:'responsePolicyV2',location:{kind:'camera',id:cameraId,siteId:'site',revision:`camera-scope:${ruleEpisodeHash({tenantId,registryId:cameraId,...canonicalScope})}`},selectors:selections.map((s,i)=>({id:i?'b':'a',kind:'alert_type',sourceId:i?secondKey:firstKey,
      sourceRevision:s!.revision,domainClass:'operational',registryIds:[cameraId]})),stages:[{id:'medium',severity:'medium',requires:[],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'all',timing:{kind:'unrestricted'},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}],clear:'manual'};
    await records().create([{tenantId,policyId:policy.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},{tenantId,policyId:policy.policyId,kind:'revision',key:'1',data:policy}]);
    const runtimeIam=new NotificationRecipientAuthority(routing);Reflect.set(runtimeIam,'client',fixtureIamClient());
    const runtimeJobs=connection.model(DeliveryJobEntity.name),runtimeAttempts=connection.model(DeliveryAttemptEntity.name),runtimeOutbox=new DeliveryOutboxService(runtimeJobs as never,runtimeAttempts as never);
    const runtimeRenderer=Object.assign(Object.create(NotificationService.prototype),{mailer:{},emailConfig:{from:'fixture@example.invalid'},waConfig:{enabled:false}}) as NotificationService;
    const offOutbox=new DeliveryOutboxService(runtimeJobs as never,runtimeAttempts as never),offRuntime=new NotificationRuntime(connection,routing,runtimeIam,offOutbox,runtimeRenderer,runtimeJobs);
    expect(offRuntime.v2GenericPointCapability()).toBeUndefined();offRuntime.onModuleDestroy();offOutbox.onModuleDestroy();
    const operations=new PreparedPolicyOperation(connection),runtime=new NotificationRuntime(connection,routing,runtimeIam,runtimeOutbox,runtimeRenderer,runtimeJobs,true,operations,undefined,undefined,false,false,false,true,projection);
    const liveOwner=Reflect.get(runtime,'source') as MongoNotificationSourceOwner,liveEnrollment=Reflect.get(runtime,'v2Source') as ResponsePolicyV2SourceEnrollment,liveDecisions=Reflect.get(runtime,'decisions') as NotificationDecisionsService;
    expect(runtime.v2GenericPointCapability()).toBeDefined();
    const send=jest.fn(async()=>({providerMessageId:'fixture-provider-id'}));Reflect.set(runtimeOutbox,'requestDrain',()=>undefined);runtimeOutbox.registerAdapter({channel:'email',provider:'smtp',send},{supportsProviderIdempotency:false});
    const policyStore=new MongoResponsePolicyStore(connection),evidence=new ResponsePolicyV2GenericEvidence(connection,liveOwner,camera,undefined,5000),capture=new ResponsePolicyV2ActionableCapture(connection,liveOwner,liveDecisions),project=new ResponsePolicyResultProjection(connection,liveOwner);
    const evaluator=new ResponsePolicyService(policyStore,{} as never,undefined,undefined,Date.now,undefined,undefined,undefined,undefined,undefined,evidence.owner,
      (tx,p,before,after,fact,cut,operation)=>capture.captureInSession(tx,p,before,after,fact,cut,operation),
      (tx,p,_before,after,facts,cut)=>project.recordV2(tx,p,after,facts,cut));
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    const captured=[];const keys=[];
    for(let i=0;i<2;i++){
      const eventId=`generic-${i}`,incidentId=`generic-incident-${i}`,type=i?secondKey:firstKey,occurredAt=base+i*100;
      const value=await transact(async session=>{await connection.model(AlertIncidentEntity.name).create([{id:incidentId,tenantId,cameraId,activeMatchKey:`group-${i}`,status:'active',ruleId:type,type,severity:'high',severityRank:3,firstSeenAt:occurredAt,lastSeenAt:occurredAt,detectionCount:1,alertTags:[],sourceEventIds:[eventId],latestEventId:eventId}],{session});
        const [alert]=await alerts().create([{id:eventId,dedupeKey:eventId,tenantId,cameraId,siteId:'site',incidentId,ts:occurredAt,type,category:'operational',severity:'high',payload:{},notifications:notification,status:'active'}],{session});
        const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:eventId,incidentId,occurredAt,type,severity:'high'},session);await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
        return runtime.captureInSession(session,{tenantId,eventId,incidentId,groupOpened:true},{eligible:true,selection:selections[i]!},
          {tenantId,registryId:cameraId,eventId,principalType:'client',principalId:'producer',inputHash:(i?'b':'a').repeat(64),cameraIdentityHash:'d'.repeat(64),occurredAtMs:occurredAt,receivedAtMs:base+1000});});
      if(value.status!=='captured')throw new Error('fixture SOURCE unavailable');captured.push(value);const exact=value.facts.find(fact=>fact.edge==='exact_type');if(!exact)throw new Error('fixture exact SOURCE missing');keys.push(ruleEpisodeHash([exact.id,policy.policyId]));
    }
    // Uses the actual retained SOURCE owner and real Mongo transaction; the workspace wrapper is a fixture, not an installed RPC proof.
    const openingOwner=new ResponsePolicyV2GenericLedgerOpening(connection,{sharesConnection:(value:Connection)=>value===connection,
      transaction:async<T>(tenant:string,work:(session:ClientSession)=>Promise<T>)=>transact(async session=>{await touchActiveAlertsTenant(connection,session,tenant);return work(session);})} as never,liveOwner,projection);
    const exact=captured[0].facts.find(fact=>fact.edge==='exact_type');if(!exact)throw new Error('fixture SOURCE unavailable');
    await expect(openingOwner.resolve({tenantId,incidentId:exact.incidentId,sourceActionableId:exact.id,allowedCameraIds:[cameraId]})).resolves.toMatchObject({tenantId,
      opening:{sourceKind:'generic_alert',incidentId:exact.incidentId,registryId:cameraId,openingAlertId:exact.eventId,sourceEventId:exact.eventId,sourceActionableId:exact.id},
      display:{typeKey:firstKey,timeAssurance:'unverified'}});
    await expect(openingOwner.resolve({tenantId,incidentId:exact.incidentId,sourceActionableId:exact.id,allowedCameraIds:['foreign']})).rejects.toThrow('generic_incident_opening_unavailable');
    const order=reverse?[1,0]:[0,1];
    if(firstKey==='custom-a'&&!reverse&&!reverseDelivery){
      // Revoke the exact SOURCE control after the intended case write, in the same transaction.
      const control={tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'};
      const originalControl=await records().findOne(control).lean().exec(),beforeCases=await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'});
      const originalRead=liveOwner.readCurrentInSession.bind(liveOwner);let revoked=false;
      const spy=jest.spyOn(liveOwner,'readCurrentInSession').mockImplementation(async(session,reference)=>{
        const advanced=await records().findOne({tenantId,policyId:policy.policyId,kind:'case','data.version':1}).session(session).lean().exec();
        if(advanced&&!revoked&&reference.id===exact.id){const changed=await records().updateOne(control,{$set:{'data.status':'blocked'}},{session}).exec();if(changed.matchedCount!==1)throw new Error('fixture control missing');revoked=true;}
        return originalRead(session,reference);
      });
      try{await expect(liveEnrollment.recoverPending(tenantId,keys[order[0]])).rejects.toThrow('response_policy_v2_authority_changed');}
      finally{spy.mockRestore();}
      expect(revoked).toBe(true);expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(beforeCases);
      expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'v2.event-receipt'})).toBe(0);
      expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'actionable'})).toBe(0);
      expect((await records().findOne(control).lean().exec())?.data).toEqual(originalControl?.data);
    }
    await liveEnrollment.recoverPending(tenantId,keys[order[0]]);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'actionable'})).toBe(0);
    let genericEventCalled=false,genericEventPassed=false;
    const cutStore=new MongoNotificationDecisionStore(connection);
    const cut=new MongoSourceOnlyCut(connection,cutStore,liveOwner,
      async(session,tenant,pid,id)=>!!await policyStore.inSession(tenant,pid,session,tx=>evaluator.currentActionableInSession(tx,tenant,pid,id)),
      async(session,tenant,pid,caseId,id,hash)=>{genericEventCalled=true;const result=await policyStore.inSession(tenant,pid,session,tx=>evaluator.currentGenericEventInSession(tx,tenant,pid,caseId,id,hash));genericEventPassed=result===true;return result;});
    const initialCut=await cut.current(captured[order[0]].trigger,captured[order[0]].facts.map(actionableReference),Date.now());
    if(!initialCut){try{const exactRef=captured[order[0]].facts.find(fact=>fact.edge==='exact_type');
      const eventReceipt=exactRef?await records().findOne({tenantId,policyId:policy.policyId,kind:'v2.event-receipt',key:policyHash([exactRef.id])}).lean().exec():null;
      const writeSet=exactRef?await records().findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i3.generic-case-write-set',key:policyHash([exactRef.id,policy.policyId])}).lean().exec():null;
      console.error('C1_PENDING_CUT_DIAGNOSTIC',JSON.stringify({exactSource:!!exactRef,eventReceipt:!!eventReceipt,writeSet:!!writeSet,genericEventCalled,genericEventPassed}));
      }catch{console.error('C1_PENDING_CUT_DIAGNOSTIC',JSON.stringify({diagnosticReadFailed:true}));}}
    expect(initialCut).not.toBeNull();
    const assertOwnerSeal=async(value:NonNullable<typeof initialCut>)=>{
      const occurrence=occurrenceId(value.trigger),scope={tenantId,policyId:occurrencePolicyId(occurrence),kind:'i4.generic-source-cut',key:'original'};
      const seal=await records().findOne(scope).lean().exec();if(!seal)throw new Error('fixture_generic_seal_unavailable');
      const check=()=>cutStore.transaction(tenantId,occurrence,tx=>cut.assertCutInSession(tx,value));
      expect(await check()).toBe(true);
      try{await records().updateOne({_id:seal._id},{$set:{'data.fixtureTamper':true}});expect(await check()).toBe(false);}
      finally{await records().updateOne({_id:seal._id},{$set:{data:seal.data}});}
      try{await records().updateOne({_id:seal._id},{$set:{kind:'i3.generic-source-cut'}});expect(await check()).toBe(false);}
      finally{await records().updateOne({_id:seal._id},{$set:{kind:'i4.generic-source-cut'}});}
      expect(await check()).toBe(true);
    };
    const inspectOwnerSeal=firstKey==='custom-a'&&!reverse&&!reverseDelivery;
    if(inspectOwnerSeal&&initialCut)await assertOwnerSeal(initialCut);
    const beforeC=await records().findOne({tenantId,policyId:policy.policyId,kind:'case'}).lean();if(!beforeC)throw new Error('fixture A case unavailable');
    const selectionC=await serviceTypes.resolveCatalogSelection(tenantId,'custom-unrelated',{cameraId,siteId:'site'});if(!selectionC)throw new Error('fixture C selection unavailable');
    const unrelated=await transact(async session=>{const eventId='generic-c',incidentId='generic-incident-c',occurredAt=base+200;
      await connection.model(AlertIncidentEntity.name).create([{id:incidentId,tenantId,cameraId,activeMatchKey:'group-c',status:'active',ruleId:'custom-unrelated',type:'custom-unrelated',severity:'high',severityRank:3,firstSeenAt:occurredAt,lastSeenAt:occurredAt,detectionCount:1,alertTags:[],sourceEventIds:[eventId],latestEventId:eventId}],{session});
      const [alert]=await alerts().create([{id:eventId,dedupeKey:eventId,tenantId,cameraId,siteId:'site',incidentId,ts:occurredAt,type:'custom-unrelated',category:'operational',severity:'high',payload:{},notifications:notification,status:'active'}],{session});
      const appended=await journal.appendInSession({tenantId,cameraId,sourceEventId:eventId,incidentId,occurredAt,type:'custom-unrelated',severity:'high'},session);
      await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
      return runtime.captureInSession(session,{tenantId,eventId,incidentId,groupOpened:true},{eligible:true,selection:selectionC},
        {tenantId,registryId:cameraId,eventId,principalType:'client',principalId:'producer',inputHash:'c'.repeat(64),cameraIdentityHash:'d'.repeat(64),occurredAtMs:occurredAt,receivedAtMs:base+1000});});
    if(unrelated.status!=='captured')throw new Error('fixture C SOURCE unavailable');
    const cRefs=unrelated.facts.map(actionableReference),cCut=await cut.current(unrelated.trigger,cRefs,Date.now());expect(cCut).not.toBeNull();
    if(inspectOwnerSeal&&cCut)await assertOwnerSeal(cCut);
    const policyHead=await records().findOne({tenantId,policyId:policy.policyId,kind:'head',key:'head'}).lean();if(!policyHead)throw new Error('fixture policy head unavailable');
    await records().updateOne({_id:policyHead._id},{$set:{'data.enabled':false}});
    expect(await cut.current(unrelated.trigger,cRefs,Date.now())).toBeNull();await records().updateOne({_id:policyHead._id},{$set:{data:policyHead.data}});
    await types.updateOne({tenantId,key:'custom-unrelated'},{$set:{enabled:false}});expect(await cut.current(unrelated.trigger,cRefs,Date.now())).toBeNull();
    await types.updateOne({tenantId,key:'custom-unrelated'},{$set:{enabled:true}});
    const restartedCut=new MongoSourceOnlyCut(connection,new MongoNotificationDecisionStore(connection),liveOwner,
      async(session,tenant,pid,id)=>!!await policyStore.inSession(tenant,pid,session,tx=>evaluator.currentActionableInSession(tx,tenant,pid,id)),
      async(session,tenant,pid,caseId,id,hash)=>policyStore.inSession(tenant,pid,session,tx=>evaluator.currentGenericEventInSession(tx,tenant,pid,caseId,id,hash)));
    expect(await restartedCut.current(unrelated.trigger,cRefs,Date.now())).not.toBeNull();
    const cIam=new NotificationRecipientAuthority(routing);Reflect.set(cIam,'client',fixtureIamClient());
    const cRoutes=new PolicyNotificationRoutes(connection,routing,cIam,liveOwner,new RuntimeSourceRecipients(routing,cIam,liveOwner));
    const cRecipients=await cRoutes.resolve(cCut!,Date.now());expect(cRecipients.recipients).toHaveLength(1);
    expect(cRecipients.recipients[0].eligibleReasonIds.every(id=>unrelated.facts.some(fact=>fact.id===id))).toBe(true);
    const cStore=new MongoNotificationDecisionStore(connection),cAuthority=new NotificationActionableAuthority(evaluator,cut,cut,liveOwner);
    const cCurrent=new ConfiguredCurrentAuthority({} as never,{} as never,cAuthority,async()=>null,undefined,cStore,(trigger,refs)=>cut.hasGenericOrigin(trigger,refs));
    const cJobs=connection.model(DeliveryJobEntity.name),cAttempts=connection.model(DeliveryAttemptEntity.name),cOutbox=new DeliveryOutboxService(cJobs as never,cAttempts as never);
    const cRenderer=Object.assign(Object.create(NotificationService.prototype),{mailer:{},emailConfig:{from:'fixture@example.invalid'},waConfig:{enabled:false}}) as NotificationService;
    const cExecution=new NotificationDecisionsService(cStore,cCurrent,cRoutes,new RuntimeConfiguredOutbox(cJobs,cOutbox,routing,liveOwner,cRenderer,cCurrent,cRoutes),{resolve:async()=>{throw new Error('native_cut_must_not_run');}});
    expect(await cExecution.resolve(unrelated.trigger)).toMatchObject({status:'resolved',decisions:1});
    const originalCDecision=await records().findOne({tenantId,kind:'i4.decision','data.occurrenceId':occurrenceId(unrelated.trigger)}).lean().exec();
    if(!originalCDecision)throw new Error('fixture C decision unavailable');
    const delayedC=firstKey==='vehicle'&&!reverse&&reverseDelivery;
    if(!delayedC){await runtime.process(unrelated.trigger);await runtime.process(unrelated.trigger);
      expect(await cJobs.countDocuments({tenantId,status:'queued'})).toBe(1);await runtimeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);}
    cIam.onModuleDestroy();
    const afterC=await records().findOne({_id:beforeC._id}).lean();expect(afterC?.data).toEqual(beforeC.data);
    const link=await records().findOne({tenantId,kind:'i3.generic-case-write-set',key:keys[order[0]]}).lean();if(!link)throw new Error('fixture attribution unavailable');
    await records().updateOne({_id:link._id},{$set:{'data.afterCaseSetHash':'f'.repeat(64)}});
    const restarted=new ResponsePolicyV2SourceEnrollment(connection,liveOwner,Date.now,evaluator,camera);
    await expect(restarted.recoverPending(tenantId,keys[order[1]])).rejects.toThrow();
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'actionable'})).toBe(0);
    await records().updateOne({_id:link._id},{$set:{data:link.data}});
    const firstExact=captured[order[0]].facts.find(fact=>fact.edge==='exact_type'),secondExact=captured[order[1]].facts.find(fact=>fact.edge==='exact_type');
    if(!firstExact||!secondExact)throw new Error('fixture_exact_source_unavailable');expect(firstExact.id).not.toBe(secondExact.id);
    let secondCurrent=false;const currentEvent=Reflect.get(evidence.owner,'currentEvent');if(typeof currentEvent!=='function')throw new Error('fixture_current_event_unavailable');
    Reflect.set(evidence.owner,'currentEvent',async(...args:unknown[])=>{if(Reflect.get(args[1] as object,'eventRef')===secondExact.id)secondCurrent=true;return Reflect.apply(currentEvent,evidence.owner,args);});
    await restarted.recoverPending(tenantId,keys[order[1]]);expect(secondCurrent).toBe(true);
    expect(await restarted.recoverPending(tenantId,keys[order[1]])).toMatchObject({status:'complete'});
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'case'})).toBe(1);
    expect(await records().countDocuments({tenantId,kind:'i3.generic-case-write-set'})).toBe(2);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'actionable'})).toBe(1);
    expect(await records().countDocuments({tenantId,policyId:policy.policyId,kind:'response-result-decision'})).toBe(1);
    const first=captured[order[0]],last=captured[order[1]],firstRefs=first.facts.map(actionableReference);
    const actionRow=await records().findOne({tenantId,policyId:policy.policyId,kind:'actionable'}).lean();if(!actionRow)throw new Error('fixture action unavailable');
    const lastRefs=[...last.facts.map(actionableReference),actionableReference(actionRow.data as never)];
    const deliveries=reverseDelivery?[[last.trigger,lastRefs],[first.trigger,firstRefs]] as const:[[first.trigger,firstRefs],[last.trigger,lastRefs]] as const;
    let lastCut:Awaited<ReturnType<typeof cut.current>>=null;
    for(const [trigger,refs] of deliveries){const closed=await cut.current(trigger,refs,Date.now());expect(closed).not.toBeNull();if(trigger.causalActionId===last.trigger.causalActionId)lastCut=closed;}
    if(!lastCut)throw new Error('fixture cut unavailable');
    if(inspectOwnerSeal)await assertOwnerSeal(lastCut);
    const iam=new NotificationRecipientAuthority(routing);Reflect.set(iam,'client',fixtureIamClient());
    const sourceRecipients=new RuntimeSourceRecipients(routing,iam,liveOwner),routes=new PolicyNotificationRoutes(connection,routing,iam,liveOwner,sourceRecipients);
    if(delayedC){
      const afterRestart=new MongoSourceOnlyCut(connection,new MongoNotificationDecisionStore(connection),liveOwner,
        async(session,tenant,pid,id)=>!!await policyStore.inSession(tenant,pid,session,tx=>evaluator.currentActionableInSession(tx,tenant,pid,id)),
        async(session,tenant,pid,caseId,id,hash)=>policyStore.inSession(tenant,pid,session,tx=>evaluator.currentGenericEventInSession(tx,tenant,pid,caseId,id,hash)));
      const later=await afterRestart.current(unrelated.trigger,cRefs,Date.now());expect(later?.reasonCut).toEqual(cCut?.reasonCut);expect(later?.reasons).toEqual(cCut?.reasons);
      await runtime.process(unrelated.trigger);await runtime.process(unrelated.trigger);await runtimeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
      const currentCDecision=await records().findOne({_id:originalCDecision._id}).lean().exec();
      expect(currentCDecision?.data).toMatchObject({key:originalCDecision.data.key,payloadHash:originalCDecision.data.payloadHash,recipient:originalCDecision.data.recipient});
    }
    const recipientCut=await routes.resolve(lastCut,Date.now());expect(recipientCut.recipients).toHaveLength(1);
    expect(recipientCut.recipients[0].eligibleReasonIds.every(id=>last.facts.some(fact=>fact.id===id))).toBe(true);
    expect(recipientCut.recipients[0].eligibleReasonIds).not.toContain((actionRow.data as {id:string}).id);
    const decisionStore=new MongoNotificationDecisionStore(connection),sourceAuthority=new NotificationActionableAuthority(evaluator,cut,cut,liveOwner);
    const current=new ConfiguredCurrentAuthority({} as never,{} as never,sourceAuthority,async()=>null,undefined,decisionStore,(trigger,refs)=>cut.hasGenericOrigin(trigger,refs));
    const jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name),attempts=connection.model(DeliveryAttemptEntity.name),outbox=new DeliveryOutboxService(jobs as never,attempts as never);
    const renderer=Object.assign(Object.create(NotificationService.prototype),{mailer:{},emailConfig:{from:'fixture@example.invalid'},waConfig:{enabled:false}}) as NotificationService;
    const delivery=new RuntimeConfiguredOutbox(jobs,outbox,routing,liveOwner,renderer,current,routes);
    const execution=new NotificationDecisionsService(decisionStore,current,routes,delivery,{resolve:async()=>{throw new Error('native_cut_must_not_run');}});
    expect(await execution.resolve(last.trigger)).toMatchObject({status:'resolved',decisions:1});
    await runtime.process(last.trigger);await runtime.process(last.trigger);
    expect(await jobs.countDocuments({tenantId,status:'queued'})).toBe(1);
    if(firstKey==='custom-a'&&!reverse&&!reverseDelivery){
      // A deliberately unsupported marker must never fall through to the ordinary SOURCE adapter.
      const queued=await jobs.findOne({tenantId,status:'queued'}).lean().exec();if(!queued)throw new Error('fixture queued job unavailable');
      await jobs.updateOne({_id:queued._id},{$set:{'payload.notificationDecision.policyExecutionVersion':3}});
      await runtimeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
      const held=await jobs.findOne({_id:queued._id}).lean().exec();expect(held?.status).toBe('retry_scheduled');
      await jobs.updateOne({_id:queued._id},{$unset:{'payload.notificationDecision.policyExecutionVersion':1},$set:{retryAfter:new Date()}});
    }
    if(firstKey==='vehicle'&&reverse&&reverseDelivery){
      const version=await routing.readVersioned(tenantId);if(!version)throw new Error('fixture routing unavailable');
      await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'principal',consent:'opted_out',expectedRevision:version.routingRevision,commandId:'fixture-revoke'},'fixture-admin');
      // Replaying retained A after routing changes must not promote it to a new SOURCE.
      const savedCase=await records().findOne({tenantId,policyId:policy.policyId,kind:'case'}).lean().exec();
      const savedReceipt=await records().findOne({tenantId,policyId:policy.policyId,kind:'v2.event-receipt',key:policyHash([exact.id])}).lean().exec();
      if(!savedCase?.data?.id||!Number.isSafeInteger(savedReceipt?.data?.beforeVersion))throw new Error('fixture duplicate receipt unavailable');
      const currentSpy=jest.spyOn(liveOwner,'readCurrentInSession'),retainedSpy=jest.spyOn(liveOwner,'readRetainedGenericInSession');
      try{await expect(evaluator.advanceV2Case(tenantId,policy.policyId,savedCase.data.id,{kind:'event',eventRef:exact.id,expectedCaseVersion:savedReceipt!.data.beforeVersion})).resolves.toMatchObject({status:'duplicate'});
        expect(currentSpy).not.toHaveBeenCalled();expect(retainedSpy).toHaveBeenCalled();}
      finally{currentSpy.mockRestore();retainedSpy.mockRestore();}
      expect((await records().findOne({_id:savedCase._id}).lean().exec())?.data).toEqual(savedCase.data);
      await runtimeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
      expect(await jobs.countDocuments({tenantId,status:'sent'})).toBe(1);
      runtime.onModuleDestroy();runtimeOutbox.onModuleDestroy();operations.onModuleDestroy();runtimeIam.onModuleDestroy();iam.onModuleDestroy();return;
    }
    const blocked={...block,commandId:'fixture-blocked',cohortDigest:'f'.repeat(64),members:[{registryId:cameraId,generation:2}]};
    await transact(session=>projection.blockInSession(session,blocked));
    await runtimeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    const delayed=await jobs.findOne({tenantId,status:'retry_scheduled'}).lean().exec();if(!delayed?.retryAfter)throw new Error('fixture guarded retry unavailable');
    await transact(session=>projection.confirmInSession(session,{...blocked,outcome:'applied',members:[{registryId:cameraId,generation:2,canonicalScope:cameraScope,semanticHash:ruleEpisodeHash({...cameraScope,enabled:true}),enabled:true}]}));
    const indeterminate=firstKey==='custom-a'&&!reverse&&!reverseDelivery;
    if(indeterminate)send.mockRejectedValueOnce(new DeliveryProviderError('fixture acknowledgement lost',{acceptanceIndeterminate:true}));
    const guardOutcomes:string[]=[],originalGuard=Reflect.get(runtimeOutbox,'i4AttemptGuard');
    if(typeof originalGuard==='function')Reflect.set(runtimeOutbox,'i4AttemptGuard',async(...args:unknown[])=>{const result=await Reflect.apply(originalGuard,runtimeOutbox,args);guardOutcomes.push(typeof result==='string'&&['eligible','denied','unavailable'].includes(result)?result:'other');return result;});
    const providerOwner=Reflect.get(runtimeOutbox,'i4ProviderExecutionOwner'),originalExecute=providerOwner&&Reflect.get(providerOwner,'execute'),executionOutcomes:string[]=[];
    if(typeof originalExecute==='function')Reflect.set(providerOwner,'execute',async(...args:unknown[])=>{const result=await Reflect.apply(originalExecute,providerOwner,args);executionOutcomes.push(typeof result==='string'&&['invoked','held','reconcile'].includes(result)?result:'other');return result;});
    let retryResult:{processed:number};try{retryResult=await runtimeOutbox.processDueJobs(delayed.retryAfter);}finally{
      if(typeof originalGuard==='function')Reflect.set(runtimeOutbox,'i4AttemptGuard',originalGuard);if(typeof originalExecute==='function')Reflect.set(providerOwner,'execute',originalExecute);}
    if(send.mock.calls.length!==2){try{const job=await jobs.findById(delayed._id).lean().exec(),attemptRows=await cAttempts.find({tenantId,deliveryJobId:String(delayed._id)}).limit(21).lean().exec();
      const safe=(value:unknown)=>typeof value==='string'&&['queued','sending','sent','retry_scheduled','retry_dead','failed','pending','accepted','rejected','indeterminate',
        'notification_provider_execution_held','notification_current_authority_unavailable','notification_provider_execution_owner_unavailable','open','prepared','executing','returned','complete','committed','reconciliation'].includes(value)?value:'other';
      const operations=await records().find({tenantId,kind:'i4.generic-provider-operation'}).select({data:1}).limit(21).lean().exec(),binding=job?.payload?.notificationDecision;
      const decision=job?await records().findOne({tenantId,kind:'i4.decision','data.key':job.sourceId}).select({data:1}).lean().exec():null;
      console.error('GENERIC_RETRY_DIAGNOSTIC',JSON.stringify({processed:retryResult.processed,jobPresent:!!job,status:safe(job?.status),reason:safe(job?.failureReason),
        marker:binding&&typeof binding==='object'&&Reflect.get(binding,'policyExecutionVersion')===2?'v2':'other',guardOutcomes,executionOutcomes,attempts:attemptRows.map(value=>safe(value.status)),
        decisionFound:!!decision,decisionStatus:safe(decision?.data?.status),decisionReason:safe(decision?.data?.reason),
        operations:operations.map(value=>({state:safe(value.data?.state),phase:safe(value.data?.providerExecution?.phase)})),overflow:attemptRows.length>20||operations.length>20}));
      }catch{console.error('GENERIC_RETRY_DIAGNOSTIC',JSON.stringify({diagnosticReadFailed:true}));}}
    expect(send).toHaveBeenCalledTimes(2);
    if(indeterminate)expect(await jobs.countDocuments({tenantId,providerAcceptanceState:'indeterminate'})).toBe(1);
    await runtimeOutbox.processDueJobs(new Date(Date.now()+3600000));expect(send).toHaveBeenCalledTimes(2);
    runtime.onModuleDestroy();runtimeOutbox.onModuleDestroy();operations.onModuleDestroy();runtimeIam.onModuleDestroy();iam.onModuleDestroy();
  },180000);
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
    // Seeded producer receipt and camera callback exercise the actual reader/session;
    // they do not represent a real producer or installed authority.
    const binding=await records().findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.catalog-event-binding',key:reference.id}).lean();
    const receipt=genericEventAdmissionReceipt({tenantId,registryId:cameraId,eventId,principalType:'client',principalId:'producer',inputHash:'a'.repeat(64),cameraIdentityHash:'d'.repeat(64),
      occurredAtMs:base,receivedAtMs:base+1000},undefined,reference,incidentId,selection.definition.id,binding?.data.digest);
    if(!receipt||!firstCase)throw new Error('fixture receipt unavailable');
    await records().create({tenantId,policyId:sourceControlPolicyId(tenantId),kind:GENERIC_EVENT_ADMISSION_KIND,key:reference.id,data:receipt});
    const evidence=new ResponsePolicyV2GenericEvidence(connection,owner,{current:async()=>true} as never,undefined,5000),capture=jest.fn(async()=>undefined),project=jest.fn(async()=>undefined);
    const service=new ResponsePolicyService(new MongoResponsePolicyStore(connection),{} as never,undefined,undefined,Date.now,
      undefined,undefined,undefined,undefined,undefined,evidence.owner,capture,project);
    expect(await service.advanceV2Case(tenantId,policy.policyId,firstCase.key,{kind:'event',eventRef:reference.id,expectedCaseVersion:0})).toMatchObject({status:'applied',version:1});
    const advanced=await records().findOne({tenantId,policyId:policy.policyId,kind:'case',key:firstCase.key}).lean();
    expect(advanced?.data.v2?.committedStages.medium).toMatchObject({timeKind:'unknown',start:null,completion:null});
    expect(capture).toHaveBeenCalledTimes(1);expect(project).toHaveBeenCalledTimes(1);
    expect(await service.advanceV2Case(tenantId,policy.policyId,firstCase.key,{kind:'event',eventRef:reference.id,expectedCaseVersion:0})).toMatchObject({status:'duplicate',version:1});
    expect(capture).toHaveBeenCalledTimes(1);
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
