// Real Analytics ingress/outbox -> authenticated Alerts TCP -> actual create/link Mongo transaction.
// Reuses retained UUID owner fixture authority. Notification/provider adapters never send externally.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
require('reflect-metadata');
const mongoose=require('mongoose'),{NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common'),{Transport,ClientProxyFactory}=require('@nestjs/microservices'),{firstValueFrom,timeout}=require('rxjs');
const load=(service,file)=>require(path.join(process.cwd(),'services',service,'dist',file));
const {AppService}=load('alerts','app.service'),{AlertsDomainService}=load('alerts','domains/alerts/alerts.service'),{AlertsDomainController}=load('alerts','domains/alerts/alerts.controller'),{HttpRpcExceptionFilter}=load('alerts','http-rpc-exception.filter');
const {AlertTypesService}=load('alerts','services/alert-types.service'),{AlertsIncidentJournalService}=load('alerts','services/alerts-incident-journal.service'),{AlertsIncidentChangesService}=load('alerts','services/alerts-incident-changes.service');
const {AlertSchema}=load('alerts','models/alert.model'),{AlertIncidentSchema}=load('alerts','models/alert-incident.model'),{AlertTypeSchema}=load('alerts','models/alert-type.model');
const {AlertsIncidentJournalSchema,AlertsIncidentJournalCursorSchema}=load('alerts','models/alerts-incident-journal.model'),{AlertsIncidentChangeSchema,AlertsIncidentChangeCursorSchema}=load('alerts','models/alerts-incident-change.model');
const {TopologyDomainService}=load('topology','domains/topology/topology.service'),{TopologyDomainController}=load('topology','domains/topology/topology.controller'),{CamerasService}=load('topology','services/cameras.service'),{SitesService}=load('topology','services/sites.service');
const {MeasurementV2Service}=load('analytics','services/measurement-v2.service'),{MeasurementV2OutboxService}=load('analytics','services/measurement-v2-outbox.service'),{MeasurementConfigProjectionService}=load('analytics','services/measurement-config-projection.service');
const {MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MEASUREMENT_V2_DURABLE_MODELS}=load('analytics','models/measurement-v2.model');
async function main(){
  process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';process.env.INTERNAL_SERVICE_TOKEN='analytics-alerts-connected-local-only';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  delete process.env.REDIS_URL;delete process.env.REDIS_URL_FILE;delete process.env.WATCHLIST_REDIS_URL;delete process.env.WATCHLIST_REDIS_URL_FILE;
  process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';
  const ownerProof=JSON.parse(fs.readFileSync(path.join(__dirname,'../owners/alerts-rule-episode-real-mongo.json'),'utf8'));
  assert.match(ownerProof.dbName,/^workflow_rule_episode_[a-f0-9]{32}$/);
  const conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:ownerProof.dbName}).asPromise();
  const generic=name=>conn.model(name,new mongoose.Schema({id:String},{strict:false,id:false,versionKey:false}),name);
  const alerts=conn.model('Alerts',AlertSchema,'alerts'),incidents=conn.model('Incidents',AlertIncidentSchema,'alert_incidents'),types=conn.model('Types',AlertTypeSchema,'alert_types');
  const journalRows=conn.model('Journal',AlertsIncidentJournalSchema,'alerts_incident_journal'),journalCursors=conn.model('JournalCursor',AlertsIncidentJournalCursorSchema,'alerts_incident_journal_cursors'),changeRows=conn.model('Changes',AlertsIncidentChangeSchema,'alerts_incident_changes'),changeCursors=conn.model('ChangeCursor',AlertsIncidentChangeCursorSchema,'alerts_incident_change_cursors');
  const cameras=generic('cameras'),sites=generic('sites'),zones=generic('zones'),agents=generic('agents'),localCopies=generic('alerts_camera_copies');
  const configModel=conn.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)conn.model(name,schema);
  const ingress=new MeasurementV2Service(conn),projector=new MeasurementConfigProjectionService(configModel),sender=new MeasurementV2OutboxService(conn);
  const apps=[],clients=[],notifications=[],workflows=[];let owner,restarted;
  const port=54000+Math.floor(Math.random()*7000);
  const serve=async(controller,provider,instance,at)=>{class LocalModule{};Module({controllers:[controller],providers:[{provide:provider,useValue:instance}]})(LocalModule);const app=await NestFactory.createMicroservice(LocalModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port:at},logger:false});app.useGlobalFilters(new HttpRpcExceptionFilter());apps.push(app);await app.listen();};
  try{
    await ingress.onModuleInit();ingress.onModuleDestroy();await projector.onModuleInit();
    assert.equal(await cameras.countDocuments({tenantId:'tenant-a',id:'resource-a',siteId:'site-a'}),1);assert.equal(await types.countDocuments({tenantId:'tenant-a',key:'synthetic_crowd'}),1);
    await serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)),port);
    process.env.TOPOLOGY_SERVICE_HOST='127.0.0.1';process.env.TOPOLOGY_SERVICE_PORT=String(port);
    owner=new AppService(alerts,localCopies,zones,agents,new AlertTypesService(types),{isEnabled:()=>false},{notify:async event=>notifications.push(event.id)},{},{ensureEnqueued:async event=>workflows.push(event.aggregateId)},incidents,new AlertsIncidentJournalService(journalRows,journalCursors),new AlertsIncidentChangesService(changeRows,changeCursors,alerts));
    await serve(AlertsDomainController,AlertsDomainService,new AlertsDomainService(owner,new AlertTypesService(types),{},{},{}),port+1);
    process.env.ALERTS_SERVICE_HOST='127.0.0.1';process.env.ALERTS_SERVICE_PORT=String(port+1);process.env.ALERTS_SERVICE_TLS_ENABLED='false';
    const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:port+1}});clients.push(client);
    const rpc=(command,payload)=>firstValueFrom(client.send({cmd:command},{...payload,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000)));
    const id=randomUUID(),hash=`sha256:${'a'.repeat(64)}`,at=Date.now()-20_000,iso=new Date(at).toISOString(),ruleId=`connected-rule-${id}`,bindingId=`binding-${id}`;
    const scope={tenantId:'tenant-a',siteId:'site-a',registryId:'resource-a',cameraId:'local-a',calibrationVersion:1};const {siteId:_,...ruleScope}=scope;
    const projection={...scope,projectionSeq:1,projectedAt:iso,geometries:[{...scope,geometryId:'geometry-a',geometryRevisionId:`geometry-${id}`,geometryHash:hash,geometryType:'polygon',points:[{x:0,y:0},{x:1,y:0},{x:1,y:1}],createdBy:'local-fixture',createdAt:iso}],bindings:[{...scope,geometryId:'geometry-a',measurementBindingId:bindingId,measurementKind:'queue_depth',intent:'queue_zone',objectClass:'person',requiredCapabilities:[],currentAnalyticsEnabled:false,historyAnalyticsEnabled:true,siteOccupancyContribution:false,freshnessThresholdSeconds:60,enabled:true,bindingRevisionId:`revision-${id}`,bindingHash:hash,createdBy:'local-fixture',createdAt:iso,updatedBy:'local-fixture',updatedAt:iso}],rules:[{...ruleScope,ruleId,ruleRevisionId:`rule-revision-${id}`,ruleHash:hash,name:'Connected scalar queue',geometryId:'geometry-a',measurementBindingIds:[bindingId],condition:{operator:'all',predicates:[{predicate:'queue_depth',comparison:'gte',value:10}]},schedule:{mode:'always_active',timezone:'UTC',windows:[]},alertTypeKey:'synthetic_crowd',episodePolicy:{clearDurationSeconds:0,cooldownSeconds:0,evidenceLossGraceSeconds:0},enabled:true,active:true,reviewStatus:'approved',updatedBy:'local-fixture',updatedAt:iso}],geometryRevisionIdByMeasurementBindingId:{[bindingId]:`geometry-${id}`},geometryRevisionIdByRuleId:{[ruleId]:`geometry-${id}`}};
    const prior=await configModel.findOne({tenantId:'tenant-a',registryId:'resource-a'}).lean();projection.projectionSeq=(prior?.projectionSeq??0)+1;
    assert.equal((await projector.project('tenant-a',projection)).data.status,'accepted');
    const frame=(event,sequence,value,offset=0)=>({schemaVersion:2,eventId:`${event}-${id}`,sourceInstanceId:`source-${id}`,sequence,occurredAt:new Date(at+offset).toISOString(),emittedAt:new Date(at+offset).toISOString(),registryId:'resource-a',calibrationVersion:1,projectionSeq:projection.projectionSeq,deliveryMode:'live',ruleTargets:[{ruleId,ruleRevisionId:projection.rules[0].ruleRevisionId,ruleHash:hash}],observations:[{geometryId:'geometry-a',measurementBindingId:bindingId,bindingRevisionId:projection.bindings[0].bindingRevisionId,bindingHash:hash,objectClass:'person',measurementKind:'queue_depth',queueDepth:value}]});
    const open=frame('open',1,12);assert.equal((await ingress.submit('tenant-a','connected-publisher',open)).data.result,'accepted');
    assert.equal(await incidents.countDocuments({'canonicalRuleEpisode.ruleId':ruleId}),0);
    const beforeAlerts=await alerts.countDocuments(),beforeJournals=await journalRows.countDocuments(),beforeChanges=await changeRows.countDocuments();
    // Actual owner commits, then local fault discards acknowledgement before sender persists it.
    assert.equal(await sender.drainOnce(async(command,payload)=>{const ack=await rpc(command,payload);assert.equal(ack.data.status,'accepted');throw new Error('injected acknowledgement loss after actual owner commit');}),false);
    const pending=await conn.model('AnalyticsBusinessOutbox').findOne({ruleId}).lean();assert.equal(pending.status,'pending');
    assert.equal(await alerts.countDocuments(),beforeAlerts+1);assert.equal(await incidents.countDocuments({id:pending.payload?.episodeId}),0);
    restarted=new MeasurementV2OutboxService(conn);
    assert.equal(await restarted.drainOnce(undefined,Date.now()+10_000),true);
    let receipt=await conn.model('AnalyticsBusinessOutbox').findOne({ruleId}).lean();assert.equal(receipt.ownerReceipt.status,'duplicate');const incidentId=receipt.ownerReceipt.incidentId;
    assert.equal(await alerts.countDocuments(),beforeAlerts+1);assert.equal(await journalRows.countDocuments(),beforeJournals+1);assert.equal(await changeRows.countDocuments(),beforeChanges+1);
    const afterOpenNotifications=notifications.length;
    assert.equal((await ingress.submit('tenant-a','connected-publisher',frame('observe',2,15,5000))).data.result,'accepted');assert.equal(await restarted.drainOnce(),true);
    assert.equal((await incidents.findOne({id:incidentId}).lean()).detectionCount,2);assert.equal(notifications.length,afterOpenNotifications);
    assert.equal((await ingress.submit('tenant-a','connected-publisher',frame('clear',3,0,10000))).data.result,'accepted');assert.equal(await restarted.drainOnce(),true);
    const closed=await incidents.findOne({id:incidentId}).lean();assert.equal(closed.status,'closed');assert.equal(notifications.length,afterOpenNotifications);
    assert.equal(await alerts.countDocuments(),beforeAlerts+2);assert.equal(await journalRows.countDocuments(),beforeJournals+2);assert.equal(await changeRows.countDocuments(),beforeChanges+2);
    assert.equal((await new MeasurementV2Service(conn).submit('tenant-a','connected-publisher',open)).data.result,'duplicate');
    assert.equal(await conn.model('AnalyticsBusinessOutbox').countDocuments({ruleId,status:'delivered'}),3);
    restarted.onModuleDestroy();
    const proof={status:'passed',capturedAt:new Date().toISOString(),dbName:conn.name,ruleId,incidentId,fixturesRetained:true,checks:['Actual Analytics transaction created pending open','Actual authenticated Alerts owner committed before injected lost acknowledgement','Restart real default TCP sender received duplicate exact receipt without duplicate incident/source/journal','Repeated true owner observation increments same incident once without another notification','Fresh false explicit close reaches owner; source journal/change remain detection-only with open+observe rows','Committed frame retry has no new effects'],limitations:['Close changes incident lifecycle/receipt only; no incident closure journal/change row in current owner contract','Notification/provider/storage/workflow adapters substituted; no external send','Local real Mongo and Nest TCP; no deployment, live UI or external worker proof']};fs.writeFileSync(path.join(__dirname,'v2-alerts-connected.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify(proof,null,2));
  }finally{restarted?.onModuleDestroy();sender.onModuleDestroy();ingress.onModuleDestroy();for(const client of clients.reverse())await client.close();if(owner)await owner.topologyClient.close();for(const app of apps.reverse())await app.close();await conn.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
