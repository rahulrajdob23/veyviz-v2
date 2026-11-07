import {policyHash,ResponsePolicyV1Schema} from '../response-policy/response-policy.contract';
import {lstatSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import type {ResponsePolicyTopologyScope} from '../response-policy/response-policy.topology-scope';
import {PolicyLocationV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {ExternalPolicyFactAdapter} from '../notification-decisions/external-policy-evidence';
import {policy as fixturePolicy} from '../response-policy/response-policy.test-fixtures';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../models/notification-routing.model';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../response-policy/response-policy.store';
import {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {MongoNotificationDecisionStore} from '../notification-decisions/notification-decisions.store';
import {NotificationDecisionsService} from '../notification-decisions/notification-decisions.service';
import {NotificationActionableAuthority} from '../notification-decisions/notification-actionable-authority';
import {sourceControlPolicyId,SOURCE_FACT_KIND} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {actionableReference} from '../notification-decisions/notification-decisions.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {AlertsWatchlistProjectionDispatcher} from '../services/alerts-watchlist-projection-dispatcher';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema} from '../models/alerts-incident-journal.model';
import {from} from 'rxjs';
import {WatchlistDomainController} from '../../../watchlist/src/domains/watchlist/watchlist.controller';
import {WatchlistDomainService} from '../../../watchlist/src/domains/watchlist/watchlist.service';
import {WatchlistMatchEntity,WatchlistMatchSchema} from '../../../watchlist/src/models/watchlist-match.model';
import {WatchlistStore} from '../../../watchlist/src/services/watchlist.store';
import {of} from 'rxjs';
import {WatchlistEventsService} from '../services/watchlist-events.service';
import {createHash,randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema,AlertsOutboxStore,type AlertsWorkflowOutboxEntity} from './alerts-outbox.store';
import {ALERT_WATCHLIST_MATCH_REQUESTED_V2,ALERT_WATCHLIST_RECEIPT_PENDING,watchlistClassificationHash} from './watchlist-match-projection.event';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('Watchlist receipt obligation - real disposable Mongo',()=>{
 let connection:Connection,store:AlertsOutboxStore;const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;const tenantId='receipt-tenant',now=new Date('2026-07-20T00:00:00.000Z');
 const classification={alertId:'alert',watchlistPersonId:'person',cameraResourceId:'camera',occurredAt:now.toISOString(),matchScore:0.8,thresholdApplied:0.6,thresholdSource:'person',decision:'matched',evidenceState:'still'} as const;
 beforeAll(async()=>{delete process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='fixture-token';connection=await createConnection(uri!,{dbName:`watchlist_receipt_${randomUUID().replaceAll('-','')}`}).asPromise();
  await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();store=new AlertsOutboxStore(connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL));});
 afterAll(async()=>{if(connection){const name=connection.name;if(!/^watchlist_receipt_[a-f0-9]{32}$/.test(name))throw new Error('fixture_database_scope_unavailable');try{await connection.getClient().db(name).dropDatabase();}finally{await connection.close();}}if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;});
 beforeEach(async()=>{for(const model of Object.values(connection.models))await model.deleteMany({}).exec();});
 it('atomically retains one matched obligation and a parent-bound receipt, holding wrong scope and replay',async()=>{
  const rows=connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL),created=await rows.create({tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'alert',payload:classification,status:'claimed',claimToken:'claim',attemptCount:1,maxAttempts:8});
  const claimed={_id:created._id,tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'alert',payload:classification,claimToken:'claim',attemptCount:1,maxAttempts:8};
  await store.publishWatchlistMatchWithReceipt(claimed,now);
  expect(await rows.countDocuments({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING})).toBe(1);expect((await rows.findById(created._id).lean().exec())?.status).toBe('published');
  await expect(store.publishWatchlistMatchWithReceipt(claimed,now)).rejects.toThrow('watchlist_receipt_unavailable');expect(await rows.countDocuments({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING})).toBe(1);
  const pending=await rows.findOne({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING}).lean().exec();if(!pending)throw new Error('missing obligation');
  await rows.updateOne({_id:pending._id},{$set:{status:'claimed',claimToken:'receipt-claim'}}).exec();
  const obligation={_id:pending._id,tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert',payload:pending.payload,claimToken:'receipt-claim',attemptCount:1,maxAttempts:8};
  const bodyHash=watchlistClassificationHash(tenantId,classification),receipt={version:1,kind:'watchlist.classification.receipt.v1',tenantId,classification,bodyHash};
  await connection.model(AlertEntity.name).collection.insertOne({tenantId,id:'alert',cameraId:'camera',watchlistPersonId:'person',ts:now.getTime()});
  await expect(store.recordWatchlistReceipt(obligation,{...receipt},now)).rejects.toThrow('watchlist_receipt_unavailable');
  await expect(store.recordWatchlistReceipt(obligation,{...receipt,tenantId:'foreign'},now)).rejects.toThrow();
  expect((await rows.findById(pending._id).lean().exec())?.status).toBe('claimed');
  const reader=new WatchlistEventsService();Reflect.set(reader,'client',{send:()=>of(receipt)});const issued=await reader.readMatchedReceipt(tenantId,classification);
  await store.recordWatchlistReceipt(obligation,issued,now);const saved=await rows.findById(pending._id).lean().exec();expect(saved?.status).toBe('published');expect(saved?.payload.receipt).toEqual(receipt);
  await expect(store.recordWatchlistReceipt(obligation,issued,now)).rejects.toThrow('watchlist_receipt_unavailable');
 });
 it('requires the existing exact idempotency index before publishing a matched ACK',async()=>{
  const rows=connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL),valid={...classification,alertId:'valid-index'};
  const first=await rows.create({tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'valid-index',payload:valid,status:'claimed',claimToken:'valid',attemptCount:1,maxAttempts:8});
  await store.publishWatchlistMatchWithReceipt({_id:first._id,tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'valid-index',payload:valid,claimToken:'valid',attemptCount:1,maxAttempts:8},now);
  const second=await rows.create({tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'alert',payload:classification,status:'claimed',claimToken:'claim',attemptCount:1,maxAttempts:8});
  await rows.collection.dropIndex('alerts_outbox_idempotency_unique');
  try{await expect(store.publishWatchlistMatchWithReceipt({_id:second._id,tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'alert',payload:classification,claimToken:'claim',attemptCount:1,maxAttempts:8},now)).rejects.toThrow('watchlist_receipt_index_unavailable');
   expect((await rows.findById(second._id).lean().exec())?.status).toBe('claimed');expect(await rows.countDocuments({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert'})).toBe(0);
  }finally{await rows.createIndexes();}
 });
 it('rolls back the matched ACK when an existing obligation conflicts',async()=>{
  const rows=connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL),valid={...classification,alertId:'valid-alert'};
  const first=await rows.create({tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'valid-alert',payload:valid,status:'claimed',claimToken:'valid',attemptCount:1,maxAttempts:8});
  await store.publishWatchlistMatchWithReceipt({_id:first._id,tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'valid-alert',payload:valid,claimToken:'valid',attemptCount:1,maxAttempts:8},now);
  expect((await rows.findById(first._id).lean().exec())?.status).toBe('published');
  const row=await rows.create({tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'alert',payload:classification,status:'claimed',claimToken:'claim',attemptCount:1,maxAttempts:8});
  const idempotencyKey=`watchlist-receipt:${createHash('sha256').update(JSON.stringify([tenantId,'alert'])).digest('hex')}`;
  await rows.create({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert',idempotencyKey,payload:{bodyHash:'f'.repeat(64)},status:'pending',attemptCount:0,maxAttempts:8});
  await expect(store.publishWatchlistMatchWithReceipt({_id:row._id,tenantId,eventType:ALERT_WATCHLIST_MATCH_REQUESTED_V2,aggregateId:'alert',payload:classification,claimToken:'claim',attemptCount:1,maxAttempts:8},now)).rejects.toThrow('watchlist_receipt_conflict');
  expect((await rows.findById(row._id).lean().exec())?.status).toBe('claimed');expect(await rows.countDocuments({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert'})).toBe(1);
 });
 it('reads the real persisted Watchlist owner receipt through the authenticated controller and binds its Alert parent',async()=>{
  const name=`watchlist_receipt_owner_${randomUUID().replaceAll('-','')}`,ownerConnection=await createConnection(uri!,{dbName:name}).asPromise();
  try{
   const matches=ownerConnection.model(WatchlistMatchEntity.name,WatchlistMatchSchema);await matches.createIndexes();const owner=new WatchlistStore(undefined,matches);
   let projected=false;const pipeline={lpush:()=>pipeline,ltrim:()=>pipeline,exec:async()=>[]};
   Object.assign(owner,{redis:{set:jest.fn().mockResolvedValue('OK'),eval:jest.fn().mockImplementation(async()=>{if(!projected){projected=true;return 1;}return 0;}),sadd:jest.fn(),multi:()=>pipeline},ready:true,updateLastSeen:jest.fn().mockResolvedValue(undefined)});
   jest.spyOn(owner,'getPerson').mockResolvedValue({id:'person',name:'fixture',riskLevel:'high',enabled:true,similarityThreshold:0.6,photoCount:0,attachments:[],createdAt:'2026-01-01T00:00:00.000Z'});
   jest.spyOn(owner,'getPolicy').mockResolvedValue(undefined);
   let identityWitness:unknown={kind:'watchlist-replay-identity-v1',probeUnavailable:true};const collection=matches.collection,original=Reflect.get(collection,'findOne'),descriptor=Object.getOwnPropertyDescriptor(collection,'findOne');let installed=false;
   if(process.env.WATCHLIST_IDENTITY_PRIVATE_DIAGNOSTIC==='true'&&typeof original==='function'){
    const wrapped=async function(this:unknown,...args:unknown[]){const result=await Reflect.apply(original,this,args);
     try{const m=result&&typeof result==='object'?Reflect.get(result,'match'):undefined;if(m&&typeof m==='object'&&!Array.isArray(m)){
      const expected={id:classification.alertId,alertId:classification.alertId,personId:classification.watchlistPersonId,cameraId:classification.cameraResourceId,cameraResourceId:classification.cameraResourceId,ts:classification.occurredAt,similarity:classification.matchScore,matchScore:classification.matchScore,thresholdApplied:classification.thresholdApplied,thresholdSource:classification.thresholdSource,decision:classification.decision,evidenceState:classification.evidenceState};
      const own=(key:string)=>Object.prototype.hasOwnProperty.call(m,key),category=(key:string)=>!own(key)?'absent':Reflect.get(m,key)===undefined?'undefined':Reflect.get(m,key)===null?'null':typeof Reflect.get(m,key)==='string'?'string':typeof Reflect.get(m,key)==='number'?'number':'other';
      identityWitness={kind:'watchlist-replay-identity-v1',probeUnavailable:false,mandatoryEqual:Object.entries(expected).every(([key,value])=>Reflect.get(m,key)===value),optional:Object.fromEntries(['profileRevision','matcherVersion'].map(key=>[key,{storedOwn:own(key),storedCategory:category(key),expectedOwn:true,expectedCategory:'undefined',equal:Reflect.get(m,key)===undefined}]))};
     }}catch{/* The observer never changes the real read. */}return result;};
    try{installed=Reflect.set(collection,'findOne',wrapped)&&Reflect.get(collection,'findOne')===wrapped;}catch{/* Leave the real owner unchanged. */}
   }
   try{expect(await owner.ingestAlertMatch(tenantId,classification)).toBe('projected');expect(await owner.ingestAlertMatch(tenantId,classification)).toBe('already_projected');}
   catch(error){if(process.env.WATCHLIST_IDENTITY_PRIVATE_DIAGNOSTIC==='true')try{const root='/run/veyviz-private/capture-predicate-owner',id=process.env.BUILD_ID,marker=root+'/owner',directory=lstatSync(root),ownerMarker=lstatSync(marker);
      if(!id||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)||!directory.isDirectory()||directory.isSymbolicLink()||realpathSync(root)!==root||!ownerMarker.isFile()||ownerMarker.isSymbolicLink()||readFileSync(marker,'utf8')!==id)throw new Error('fixture_private_capture_unavailable');
      writeFileSync(root+'/watchlist-replay-identity.json',JSON.stringify(identityWitness)+'\n',{flag:'wx',mode:0o600});
    }catch{/* Preserve the original failure. */}throw error;}
   finally{if(installed)try{if(descriptor)Object.defineProperty(collection,'findOne',descriptor);else Reflect.deleteProperty(collection,'findOne');}catch{/* Preserve the original result. */}}

   const domain=Object.create(WatchlistDomainService.prototype) as WatchlistDomainService;Reflect.set(domain,'watchlist',{readMatchReceipt:(tenant:string,body:Parameters<WatchlistStore['readMatchReceipt']>[1])=>owner.readMatchReceipt(tenant,body)});
   const controller=new WatchlistDomainController(domain),reader=new WatchlistEventsService();Reflect.set(reader,'client',{send:(_pattern:unknown,payload:Parameters<WatchlistDomainController['readMatchReceipt']>[0])=>from(controller.readMatchReceipt(payload))});
   const issued=await reader.readMatchedReceipt(tenantId,classification),bodyHash=watchlistClassificationHash(tenantId,classification);
   await expect(reader.readMatchedReceipt('foreign',classification)).rejects.toThrow('watchlist_receipt_unavailable');
   await expect(reader.readMatchedReceipt(tenantId,{...classification,cameraResourceId:'foreign'})).rejects.toThrow('watchlist_receipt_unavailable');
   await expect(reader.readMatchedReceipt(tenantId,{...classification,matchScore:0.9})).rejects.toThrow('watchlist_receipt_unavailable');
   expect(await reader.readMatchedReceipt(tenantId,classification)).toEqual(issued);
   const rows=connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL),row=await rows.create({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert',payload:{classification,bodyHash},status:'claimed',claimToken:'claim',attemptCount:1,maxAttempts:8});
   await connection.model(AlertEntity.name).collection.insertOne({tenantId,id:'alert',cameraId:'camera',incidentId:'incident',incidentJournalRevision:1,type:'watchlist_match',category:'operational',severity:'high',watchlistPersonId:'person',ts:now.getTime(),dedupeKey:'parent-1'});
   const obligation={_id:row._id,tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert',payload:{classification,bodyHash},claimToken:'claim',attemptCount:1,maxAttempts:8};
   const originalParent=await connection.model(AlertEntity.name).collection.findOne({tenantId,id:'alert'});expect(originalParent).not.toBeNull();
   await expect(connection.model(AlertEntity.name).collection.insertOne({tenantId,id:'alert',cameraId:'camera',incidentId:'incident',incidentJournalRevision:1,type:'watchlist_match',severity:'high',watchlistPersonId:'person',ts:now.getTime(),dedupeKey:'parent-2'})).rejects.toMatchObject({code:11000});
   expect(await connection.model(AlertEntity.name).countDocuments({tenantId,id:'alert'})).toBe(1);expect(await connection.model(AlertEntity.name).collection.findOne({tenantId,id:'alert'})).toEqual(originalParent);
   await expect(store.recordWatchlistReceipt(obligation,issued,now)).rejects.toThrow('watchlist_receipt_parent_unavailable');expect((await rows.findById(row._id).lean().exec())?.status).toBe('claimed');
   await connection.model(AlertsIncidentJournalEntity.name).collection.insertOne({tenantId,sourceEventId:'alert',incidentId:'incident',cameraId:'camera',revision:1,type:'watchlist_match',severity:'high',occurredAt:now.getTime()});
   await store.recordWatchlistReceipt(obligation,issued,now);
   expect((await rows.findById(row._id).lean().exec())?.payload.receipt).toEqual(issued);
   const publication=await rows.findOne({tenantId,eventType:'alerts.watchlist.classification.publication.pending.v1'}).lean().exec();
   expect(publication?.payload).toMatchObject({parentAlertId:'alert',parentIncidentId:'incident',parentJournalRevision:1,registryId:'camera',timeAuthority:'watchlist_server_wall_unverified'});
   expect(typeof publication?.payload.parentAlertHash).toBe('string');expect(await rows.countDocuments({tenantId,eventType:'alerts.watchlist.classification.publication.pending.v1'})).toBe(1);
   expect(await connection.getClient().db(connection.name).collection('alerts_response_policy_records').countDocuments({tenantId})).toBe(0);
   await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{upsert:true});
   const drain={version:1,tenantId,prepareId:'prepare',writerGeneration:1,throughJournalRevision:0,quiescedAt:0};
   await connection.model(RESPONSE_POLICY_MODEL).create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.cutover-drain',key:'prepare',data:drain},{tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.source-control',key:'head',data:{version:2,writerGeneration:1,throughJournalRevision:0,prepareId:'prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}}]);
   await connection.model(AlertIncidentEntity.name).collection.insertOne({tenantId,id:'incident',cameraId:'camera'});
   const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);await routing.setSettings(tenantId,{recipients:[]});
   const locationBody={version:1,tenantId,locationId:'site',siteId:'site',name:'Fixture site',enabled:true,revision:1,createdBy:'admin',createdAt:'2026-11-05T08:00:00Z',members:[{registryId:'camera',geometryId:'area-camera',geometryRevisionId:'geometry-r1',geometryHash:'geometry-hash',calibrationVersion:1}]},locationHash=ruleEpisodeHash(locationBody),location={kind:'named_location' as const,id:'site',siteId:'site',revision:`policy-location-revision:${locationHash}`},locationRecord=PolicyLocationV1Schema.parse({...locationBody,revisionId:location.revision,payloadHash:locationHash}),topology={publishedSourceLocationCurrent:async(policy:{location:unknown},record:unknown)=>policyHash(policy.location)===policyHash(location)&&policyHash(record)===policyHash(locationRecord),currentCameraContext:async(t:string,id:string)=>t===tenantId&&id==='camera'?{tenantId:t,registryId:id,cameraId:id,siteId:'site'}:null,sourceLocationContext:async(t:string,value:Parameters<ResponsePolicyTopologyScope['sourceLocationContext']>[1],ids:string[],actor:string,allowed:ReadonlySet<string>)=>t===tenantId&&value.kind==='named_location'&&value.id===location.id&&value.siteId===location.siteId&&value.revision===location.revision&&actor==='admin'&&ids.length>0&&ids.every(id=>id==='camera'&&allowed.has(id))?locationRecord:null};
   expect(await topology.sourceLocationContext(tenantId,{...location,revision:'wrong'},['camera'],'admin',new Set(['camera']))).toBeNull();expect(await topology.sourceLocationContext(tenantId,location,['camera'],'admin',new Set<string>())).toBeNull();
   const approvals=new ResponsePolicySourceOwner(connection,topology),definition={name:'Classification',enabled:true,siteId:'site',registryIds:['camera'],location,kind:'watchlist_match' as const,typeKey:'watchlist_match',domainClass:'operational' as const,maintenance:'none' as const};
   let source!:MongoNotificationSourceOwner;const authority=new NotificationActionableAuthority(undefined,undefined,{assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
   source=new MongoNotificationSourceOwner(connection,routing,new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority),approvals);
   const dispatcher=new AlertsWatchlistProjectionDispatcher(store,reader,{publishWatchlistClassification:(event:Parameters<MongoNotificationSourceOwner['publishWatchlistClassification']>[0],value:unknown)=>source.publishWatchlistClassification(event,value)} as never);
   const first=await dispatcher.dispatchDue(now);expect(first.publishedCount).toBe(1);
   expect(await rows.countDocuments({tenantId,eventType:'alerts.watchlist.classification.publication.pending.v1',status:'published'})).toBe(1);
   const sourceRows=await connection.model(RESPONSE_POLICY_MODEL).find({tenantId,kind:SOURCE_FACT_KIND}).lean().exec();expect(sourceRows).toHaveLength(1);
   const fact=sourceRows[0].data.fact,reference=actionableReference(fact);if(reference.kind!=='source_actionable')throw new Error('fixture_source_reference_unavailable');
   expect(await source.current(reference,Date.now())).toEqual(fact);expect(await source.currentNotificationEvent(reference)).toMatchObject({id:'alert',deviceId:'camera'});
   const external=new ExternalPolicyFactAdapter(connection,source,{} as never),candidatePolicy=fixturePolicy();candidatePolicy.tenantId=tenantId;candidatePolicy.selectors.push({id:'watchlist',kind:'external_alert',sourceId:'approved-source',domainClass:'operational',registryIds:['camera']});expect(await external.inspect(reference.id,candidatePolicy)).toEqual({status:'held',reason:'external_source_time_unavailable'});
   expect(await source.current({...reference,tenantId:'other'},Date.now())).toBeNull();
   expect(await source.current({...reference,registryId:'other'},Date.now())).toBeNull();expect(await source.current({...reference,originKind:undefined},Date.now())).toBeNull();
   expect((await dispatcher.dispatchDue(now)).publishedCount).toBe(0);expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({tenantId,kind:SOURCE_FACT_KIND})).toBe(1);
   await connection.model(AlertTypeEntity.name).create({tenantId,key:'watchlist_match',label:'Watchlist',category:'operational',enabled:true});
   const envelope={tenantId,internalToken:'fixture-token',actorId:'admin',actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:['camera']};
   const one=await approvals.save({...envelope,body:{approvalId:'one',expectedRevision:0,commandId:'create-one',definition}}),two=await approvals.save({...envelope,body:{approvalId:'two',expectedRevision:0,commandId:'create-two',definition}});
   const policyOne={...candidatePolicy,location,selectors:[{id:'crowd',kind:'external_alert' as const,sourceId:one.data.sourceId,domainClass:'operational' as const,registryIds:['camera']}]},policyTwo={...policyOne,policyId:'other-policy',selectors:[{...policyOne.selectors[0],sourceId:two.data.sourceId}]};
   expect(await approvals.allows(policyOne,new Set(['camera']),false)).toBe(true);expect(await approvals.allows(policyTwo,new Set(['camera']),false)).toBe(true);
   expect(await approvals.allows(policyOne,new Set(['camera']),true)).toBe(false);expect(await approvals.allows(policyTwo,new Set(['camera']),true)).toBe(false);
   const policyThree={...policyOne,policyId:'foreign-scope-policy',selectors:[{...policyOne.selectors[0],registryIds:['camera','foreign']}]};const policyRows=connection.model(RESPONSE_POLICY_MODEL);for(const policy of [policyOne,policyTwo,policyThree]){ResponsePolicyV1Schema.parse(policy);await policyRows.create([{tenantId,policyId:policy.policyId,kind:'head',key:'head',data:{revision:policy.revision,publishedRevision:policy.revision,enabled:true}},{tenantId,policyId:policy.policyId,kind:'revision',key:String(policy.revision),data:policy},{tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision),data:{tenantId,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),location:locationRecord}}]);}
   let issuedCapability:object|undefined;const originalPrepare=approvals.prepareWatchlistSelection.bind(approvals),prepare=jest.spyOn(approvals,'prepareWatchlistSelection').mockImplementation(async scope=>{const capability=await originalPrepare(scope);issuedCapability=capability;await approvals.save({...envelope,body:{approvalId:'two',expectedRevision:1,commandId:'withdraw-two',definition:{...definition,enabled:false}}});return capability;});
   projected=false;const secondClassification={...classification,alertId:'alert-two'};await owner.ingestAlertMatch(tenantId,secondClassification);const secondReceipt=await reader.readMatchedReceipt(tenantId,secondClassification);
   await connection.model(AlertEntity.name).collection.insertOne({tenantId,id:'alert-two',cameraId:'camera',incidentId:'incident-two',incidentJournalRevision:2,type:'watchlist_match',category:'operational',severity:'high',watchlistPersonId:'person',ts:now.getTime(),dedupeKey:'parent-two'});
   await connection.model(AlertsIncidentJournalEntity.name).collection.insertOne({tenantId,sourceEventId:'alert-two',incidentId:'incident-two',cameraId:'camera',revision:2,type:'watchlist_match',severity:'high',occurredAt:now.getTime()});await connection.model(AlertIncidentEntity.name).collection.insertOne({tenantId,id:'incident-two',cameraId:'camera'});
   const secondHash=watchlistClassificationHash(tenantId,secondClassification),secondPending=await rows.create({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert-two',payload:{classification:secondClassification,bodyHash:secondHash},status:'claimed',claimToken:'second',attemptCount:1,maxAttempts:8});
   await store.recordWatchlistReceipt({_id:secondPending._id,tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert-two',payload:{classification:secondClassification,bodyHash:secondHash},claimToken:'second',attemptCount:1,maxAttempts:8},secondReceipt,now);
   let foreignRefused=false;const originalRecord=approvals.recordWatchlistSelectionInSession.bind(approvals),record=jest.spyOn(approvals,'recordWatchlistSelectionInSession').mockImplementation(async(session,scope,capability,catalogHash,sourceFact)=>{await expect(originalRecord(session,{...scope,registryId:'foreign'},capability,catalogHash,sourceFact)).rejects.toThrow('watchlist_selection_unavailable');foreignRefused=true;return originalRecord(session,scope,capability,catalogHash,sourceFact);});
   try{expect((await dispatcher.dispatchDue(now)).publishedCount).toBe(1);expect(prepare).toHaveBeenCalledTimes(1);expect(foreignRefused).toBe(true);}finally{prepare.mockRestore();record.mockRestore();}
   const selections=await policyRows.find({tenantId,kind:'i4.watchlist-source-selection'}).lean().exec();expect(selections).toHaveLength(3);const selectedOne=selections.find(row=>row.data.policyId===policyOne.policyId),selectedTwo=selections.find(row=>row.data.policyId===policyTwo.policyId),selectedThree=selections.find(row=>row.data.policyId===policyThree.policyId);
   expect(selectedOne?.data.selectors).toEqual([expect.objectContaining({sourceSelection:'eligible',status:'held',reason:'external_source_time_unavailable'})]);expect(selectedTwo?.data.selectors).toEqual([expect.objectContaining({sourceSelection:'unavailable',status:'held',reason:'watchlist_source_approval_unavailable',approval:two.data})]);expect(selectedThree?.data.selectors).toEqual([expect.objectContaining({sourceSelection:'unavailable',status:'held',reason:'watchlist_source_approval_unavailable'})]);expect(await policyRows.countDocuments({tenantId,kind:SOURCE_FACT_KIND})).toBe(2);
   const replayRow=await rows.findOne({tenantId,eventType:'alerts.watchlist.classification.publication.pending.v1',aggregateId:secondReceipt.classificationOccurrenceId,status:'published'}).lean().exec();if(!replayRow)throw new Error('fixture_publication_missing');
   const headsBefore=await policyRows.find({tenantId,kind:'head'}).sort({policyId:1}).lean().exec(),selectionBefore=await policyRows.find({tenantId,kind:'i4.watchlist-source-selection'}).sort({key:1}).lean().exec();
   await rows.updateOne({_id:replayRow._id},{$set:{status:'claimed',claimToken:'replay'}}).exec();const replayPrepare=jest.spyOn(approvals,'prepareWatchlistSelection');
   await source.publishWatchlistClassification({_id:replayRow._id,tenantId,eventType:'alerts.watchlist.classification.publication.pending.v1',aggregateId:replayRow.aggregateId,payload:replayRow.payload,claimToken:'replay',attemptCount:1,maxAttempts:8},secondReceipt);
   expect(replayPrepare).not.toHaveBeenCalled();replayPrepare.mockRestore();expect(await policyRows.find({tenantId,kind:'head'}).sort({policyId:1}).lean().exec()).toEqual(headsBefore);expect(await policyRows.find({tenantId,kind:'i4.watchlist-source-selection'}).sort({key:1}).lean().exec()).toEqual(selectionBefore);expect(await policyRows.countDocuments({tenantId,kind:SOURCE_FACT_KIND})).toBe(2);
   if(!issuedCapability||!selectedOne)throw new Error('fixture_selection_capability_missing');const closedSession=await connection.startSession();try{await closedSession.withTransaction(async()=>{await expect(approvals.recordWatchlistSelectionInSession(closedSession,{tenantId,registryId:'foreign',occurrenceId:selectedOne.data.occurrenceId,receiptHash:selectedOne.data.receiptHash,parentAlertHash:selectedOne.data.parentAlertHash,typeKey:'watchlist_match',sourceFactId:selectedOne.data.sourceFactId},issuedCapability!,'a'.repeat(64),fact)).rejects.toThrow('watchlist_selection_unavailable');});}finally{await closedSession.endSession();}expect(await policyRows.countDocuments({tenantId,kind:'i4.watchlist-source-selection'})).toBe(3);
   expect(await approvals.allows(policyOne,new Set(['camera']),false)).toBe(true);expect(await approvals.allows(policyTwo,new Set(['camera']),false)).toBe(false);expect(await source.current(reference,Date.now())).toEqual(fact);

   await connection.model(AlertEntity.name).updateOne({tenantId,id:'alert'},{$set:{severity:'low'}});expect(await source.current(reference,Date.now())).toBeNull();

  }finally{if(ownerConnection.name!==name||!/^watchlist_receipt_owner_[a-f0-9]{32}$/.test(name))throw new Error('fixture_database_scope_unavailable');try{await ownerConnection.getClient().db(name).dropDatabase();}finally{await ownerConnection.close();}}
 });
 it('holds an exact receipt if the persisted parent camera or classification is different',async()=>{
  const rows=connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL),bodyHash=watchlistClassificationHash(tenantId,classification),row=await rows.create({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert',payload:{classification,bodyHash},status:'claimed',claimToken:'claim',attemptCount:1,maxAttempts:8});
  const claimed={_id:row._id,tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert',payload:{classification,bodyHash},claimToken:'claim',attemptCount:1,maxAttempts:8};
  const receipt={version:1,kind:'watchlist.classification.receipt.v1',tenantId,classification,bodyHash};
  await connection.model(AlertEntity.name).collection.insertOne({tenantId,id:'alert',cameraId:'camera',watchlistPersonId:'person',ts:now.getTime()});
  const reader=new WatchlistEventsService();Reflect.set(reader,'client',{send:()=>of(receipt)});const issued=await reader.readMatchedReceipt(tenantId,classification);
  await store.recordWatchlistReceipt(claimed,issued,now);expect((await rows.findById(row._id).lean().exec())?.status).toBe('published');
  const second=await rows.create({tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:'alert',payload:{classification,bodyHash},status:'claimed',claimToken:'second',attemptCount:1,maxAttempts:8});
  await connection.model(AlertEntity.name).collection.updateOne({tenantId,id:'alert'},{$set:{cameraId:'foreign'}});
  await expect(store.recordWatchlistReceipt({...claimed,_id:second._id,claimToken:'second'},issued,now)).rejects.toThrow('watchlist_receipt_parent_unavailable');
  expect((await rows.findById(second._id).lean().exec())?.status).toBe('claimed');
 });
});
