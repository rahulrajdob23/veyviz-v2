// Actual authenticated Alerts/Topology TCP, owner Mongo transactions and Reports projection.
// The 84-day coverage manifest is explicitly synthetic: no product history authority is inferred.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
require('reflect-metadata');
const mongoose=require('mongoose'),{NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common');
const {Transport,ClientProxyFactory}=require('@nestjs/microservices'),{firstValueFrom,timeout}=require('rxjs');
const load=(service,file)=>require(path.join(process.cwd(),'services',service,'dist',file));
const {AppService}=load('alerts','app.service'),{AlertsDomainService}=load('alerts','domains/alerts/alerts.service'),{AlertsDomainController}=load('alerts','domains/alerts/alerts.controller'),{HttpRpcExceptionFilter}=load('alerts','http-rpc-exception.filter');
const {AlertTypesService}=load('alerts','services/alert-types.service'),{AlertsIncidentJournalService}=load('alerts','services/alerts-incident-journal.service'),{AlertsIncidentChangesService}=load('alerts','services/alerts-incident-changes.service');
const {AlertSchema}=load('alerts','models/alert.model'),{AlertIncidentSchema}=load('alerts','models/alert-incident.model'),{AlertTypeSchema}=load('alerts','models/alert-type.model');
const {AlertsIncidentJournalSchema,AlertsIncidentJournalCursorSchema}=load('alerts','models/alerts-incident-journal.model'),{AlertsIncidentChangeSchema,AlertsIncidentChangeCursorSchema}=load('alerts','models/alerts-incident-change.model');
const {TopologyDomainService}=load('topology','domains/topology/topology.service'),{TopologyDomainController}=load('topology','domains/topology/topology.controller'),{CamerasService}=load('topology','services/cameras.service'),{SitesService}=load('topology','services/sites.service');
// Reports has a workspace-root TypeScript outDir; its imports live under this service prefix.
const report=file=>load('reports',`services/reports/src/${file}`);
const projectionModels=report('models/incident-projection.model'),{ReportIncidentProjectionService}=report('services/report-incident-projection.service');
const {forecastHistoryWindow,adaptDailyDetectionForecast}=report('services/report-forecast-owner-adapter');
const {buildIncidentSourceAudit}=report('services/report-source-reconciliation');
const {deriveReportIncidentFacts,materializeReportIncidentFacts,reportIncidentIdentityEvidence}=report('services/report-incident-facts');
const {ReportRunSchema}=report('models/report-run.model'),{ReportSnapshotsService}=report('services/report-snapshots.service');
const {buildReportTemplateData}=report('services/report-template.builder'),{renderEnterpriseReportHtml}=report('services/report-html.renderer');

async function main(){
  process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';process.env.INTERNAL_SERVICE_TOKEN='reports-r3-r4-connected-local-only';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  delete process.env.REDIS_URL;delete process.env.REDIS_URL_FILE;delete process.env.WATCHLIST_REDIS_URL;delete process.env.WATCHLIST_REDIS_URL_FILE;
  const prior=JSON.parse(fs.readFileSync(path.join(__dirname,'../owners/alerts-rule-episode-real-mongo.json'),'utf8'));
  assert.match(prior.dbName,/^workflow_rule_episode_[a-f0-9]{32}$/);
  const uri='mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
  const authority=await mongoose.createConnection(uri,{dbName:prior.dbName,serverSelectionTimeoutMS:3000}).asPromise();
  let fixtureCamera,fixtureSite,fixtureType;
  try{
    fixtureCamera=await authority.collection('cameras').findOne({tenantId:'tenant-a',id:'resource-a',siteId:'site-a'});
    fixtureSite=await authority.collection('sites').findOne({tenantId:'tenant-a',id:'site-a'});
    fixtureType=await authority.collection('alert_types').findOne({tenantId:'tenant-a',key:'synthetic_crowd'});
    assert.ok(fixtureCamera&&fixtureSite&&fixtureType,'retained isolated owner authority is required');
  }finally{await authority.close();}
  const dbName=`workflow_reports_forecast_${randomUUID().replaceAll('-','')}`;
  const conn=await mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000}).asPromise();
  const generic=name=>conn.model(name,new mongoose.Schema({id:String},{strict:false,id:false,versionKey:false}),name);
  const alerts=conn.model('Alerts',AlertSchema,'alerts'),incidents=conn.model('Incidents',AlertIncidentSchema,'alert_incidents'),types=conn.model('Types',AlertTypeSchema,'alert_types');
  const journalRows=conn.model('Journal',AlertsIncidentJournalSchema,'alerts_incident_journal'),journalCursors=conn.model('JournalCursor',AlertsIncidentJournalCursorSchema,'alerts_incident_journal_cursors'),changeRows=conn.model('Changes',AlertsIncidentChangeSchema,'alerts_incident_changes'),changeCursors=conn.model('ChangeCursor',AlertsIncidentChangeCursorSchema,'alerts_incident_change_cursors');
  const cameras=generic('cameras'),sites=generic('sites'),zones=generic('zones'),agents=generic('agents'),copies=generic('alerts_camera_copies');
  const model=prefix=>conn.model(projectionModels[`${prefix}Entity`].name,projectionModels[`${prefix}Schema`]);
  const cursors=model('ReportIncidentProjectionCursor'),detections=model('ReportIncidentDetection'),mutations=model('ReportIncidentMutation'),buckets=model('ReportIncidentTimeBucket'),bucketCursors=model('ReportIncidentTimeBucketCursor');
  const projection=new ReportIncidentProjectionService(cursors,detections,mutations,buckets,bucketCursors);
  const snapshots=new ReportSnapshotsService(conn.model('ReportRun',ReportRunSchema));
  const apps=[],clients=[],notifications=[],workflows=[],checks=[];let owner;
  const port=54000+Math.floor(Math.random()*6000);
  const serve=async(controller,provider,value,at)=>{class LocalModule{};Module({controllers:[controller],providers:[{provide:provider,useValue:value}]})(LocalModule);const app=await NestFactory.createMicroservice(LocalModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port:at},logger:false});app.useGlobalFilters(new HttpRpcExceptionFilter());apps.push(app);await app.listen();};
  try{
    // Only authority fixture documents are copied; detection facts use owner commands below.
    await cameras.create(fixtureCamera);await sites.create(fixtureSite);await types.create(fixtureType);
    await Promise.all([alerts,incidents,journalRows,journalCursors,changeRows,changeCursors].map(value=>value.createIndexes()));
    await projection.onModuleInit();
    assert.equal(await cameras.countDocuments({tenantId:'tenant-a',id:'resource-a',siteId:'site-a'}),1);
    await serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)),port);
    process.env.TOPOLOGY_SERVICE_HOST='127.0.0.1';process.env.TOPOLOGY_SERVICE_PORT=String(port);
    const changes=new AlertsIncidentChangesService(changeRows,changeCursors,alerts);
    owner=new AppService(alerts,copies,zones,agents,new AlertTypesService(types),{isEnabled:()=>false},{notify:async event=>notifications.push(event.id)},{},{ensureEnqueued:async event=>workflows.push(event.aggregateId)},incidents,new AlertsIncidentJournalService(journalRows,journalCursors),changes);
    await serve(AlertsDomainController,AlertsDomainService,new AlertsDomainService(owner,new AlertTypesService(types),{},{},{},undefined,undefined,alerts,types,changes),port+1);
    const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:port+1}});clients.push(client);
    const rpc=(command,payload)=>firstValueFrom(client.send({cmd:command},{...payload,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000)));
    const id=randomUUID(),capturedAt=new Date().toISOString(),window=forecastHistoryWindow(capturedAt,'UTC');
    const scope={tenantId:'tenant-a',siteId:'site-a',cameraIds:['resource-a','local-a'],timezone:'UTC',...window};
    const ruleId=`workflow-recovery-reports-forecast-${id}`;
    const beforeChanges=await changeRows.countDocuments({tenantId:'tenant-a'});
    const opening={tenantId:'tenant-a',ruleId,ruleRevisionId:`revision-${id}`,ruleHash:'fixture-hash',registryId:'resource-a',cameraId:'local-a',siteId:'site-a',calibrationVersion:1,geometryId:'geometry-fixture',geometryRevisionId:'geometry-revision-fixture',geometryHash:'geometry-fixture-hash',alertTypeKey:'synthetic_crowd',measurementBindingIds:['binding-fixture'],measuredEvidence:{queueDepth:2,fixture:true}};
    for(let index=0;index<84;index++){
      const at=window.from+index*86400_000+12*3600_000,episodeId=`forecast-${id}-day-${index}`;
      const open={...opening,episodeId,openedAt:new Date(at).toISOString(),sourceEventId:`forecast-${id}-open-${index}`};
      assert.equal((await rpc('alerts.rule-episode.open',open)).data.status,'accepted');
      assert.equal((await rpc('alerts.rule-episode.observe',{tenantId:scope.tenantId,ruleId,episodeId,sourceEventId:`forecast-${id}-observe-${index}`,occurredAt:new Date(at+1000).toISOString(),measuredEvidence:{queueDepth:2,fixture:true}})).data.status,'accepted');
      assert.equal((await rpc('alerts.rule-episode.close',{tenantId:scope.tenantId,ruleId,episodeId,closedAt:new Date(at+2000).toISOString(),reason:'condition_cleared'})).data.status,'accepted');
    }
    assert.equal(await changeRows.countDocuments({tenantId:'tenant-a'}),beforeChanges+168);
    checks.push('84 open+observe+close episodes through actual authenticated owner: 168 detection changes; closures do not fabricate detections');
    const reader={readSnapshot:tenantId=>rpc('alerts.incidents.changes.snapshot.v2',{tenantId}),readPage:payload=>rpc('alerts.incidents.changes.page.v2',payload)};
    const facts=await projection.readFacts(scope,capturedAt,reader);
    assert.equal(facts.detectionTotal,168);assert.equal(facts.total,84);assert.equal(facts.daily.length,84);assert.ok(facts.daily.every(row=>row.detectionCount===2&&row.incidentCount===1));
    const retainedWithoutAuthority=adaptDailyDetectionForecast({...scope,capturedAt,history:{facts}});
    assert.equal(retainedWithoutAuthority.status,'unavailable');assert.equal(retainedWithoutAuthority.reason,'history_coverage_unavailable');
    const coverage={tenantId:scope.tenantId,siteId:scope.siteId,cameraIds:scope.cameraIds,throughRevision:facts.journalCursor.throughRevision,sourceContractVersion:facts.reportSnapshot.sourceContractVersion,completeFrom:new Date(window.from).toISOString(),completeThrough:new Date(window.to).toISOString(),claim:'as_of_committed_owner_detections',provenance:{kind:'synthetic_fixture_manifest',manifestId:id}};
    const input={...scope,capturedAt,history:{facts,coverage}};
    assert.equal(adaptDailyDetectionForecast(input).reason,'synthetic_history_is_not_owner_authority');
    const forecast=adaptDailyDetectionForecast({...input,allowSyntheticFixture:true});
    assert.equal(forecast.status,'available');assert.deepEqual(forecast.forecast.map(row=>row.point),Array(7).fill(2));
    checks.push('Actual Reports transaction/buckets preserve detection-vs-incident units; absent authority unavailable; explicit fixture-only authority accepted');
    const sourceRows=await journalRows.find({tenantId:scope.tenantId}).lean();
    const legacyEvents=sourceRows.map(row=>({...row,occurredAt:row.occurredAt}));
    const legacyCursor={fromRevision:0,throughRevision:Math.max(...sourceRows.map(row=>row.revision)),baselineComplete:true};
    const legacy=materializeReportIncidentFacts(deriveReportIncidentFacts({events:legacyEvents,scope,generatedAt:capturedAt,journalCursor:legacyCursor}),scope,{identityEvidence:reportIncidentIdentityEvidence(legacyEvents,scope,'alerts.incidents.journal.page.v1',legacyCursor)});
    const audit=buildIncidentSourceAudit('shadow','legacy',capturedAt,legacy,facts);
    assert.equal(audit.comparison.status,'not_comparable');assert.ok(audit.comparison.reasons.includes('different_revision_basis'));
    const same=buildIncidentSourceAudit('shadow','legacy',capturedAt,facts,structuredClone(facts));assert.equal(same.comparison.status,'equal');
    checks.push('Same scoped revision/identities comparable without closure feed; real v1/v2 independent revision bases not comparable despite equal totals');
    const template=buildReportTemplateData({meta:{reportId:`RPT-fixture-${id}`,siteName:'Isolated forecast fixture',siteLocation:'Local owner fixture',preparedFor:'Workflow recovery',generatedAt:capturedAt,dateFrom:new Date(window.from).toISOString(),dateTo:new Date(window.to).toISOString(),classification:'Synthetic fixture',window:'84 complete UTC days',locale:'en',direction:'ltr'},summary:{status:'Nominal',text:'Synthetic fixture evidence; does not establish tenant forecast readiness.'},kpis:{totalOccupancy:0,peakOccupancy:0,peakTime:'-',cameraHealth:0,cameraTotal:1,cameraOffline:0,totalEntries:0,floorsMonitored:0,activeZones:0},demographics:{distribution:[]},timeAnalysis:{hourly:[],segments:[]},floorPerformance:[],alerts:{total:facts.total,byCategory:[],byType:[],byZone:[],byFloor:[],queueBreaches:[]},analytics:{footfall:{totalIn:0,totalOut:0,netTally:0,peakHour:'-',entries:[]},perimeters:[],hourlyFootfall:[],occupancyCurve:[],anomalies:[],hotColdZones:{hot:[],cold:[]},conversionFunnel:[],leaderboards:{byVolume:[],byDensity:[],byDwellTime:[]},offlineCameras:[],systemUptimePct:0,avgCaptureRate:0}});
    template.forecast=forecast;template.incidentFacts={...facts,sourceAudit:audit};template.sourceAvailability={forecast:'available',fixture:'synthetic'};
    const runId=template.meta.reportId,runScope=JSON.stringify(scope);
    await snapshots.freeze(scope.tenantId,runId,runScope,{template,fixtureCoverageManifest:coverage});
    const frozen=await snapshots.read(scope.tenantId,runId,runScope);
    const html=renderEnterpriseReportHtml({data:frozen.snapshot.template});
    assert.ok(html.includes(forecast.forecast[0].day));assert.ok(html.includes('Four held-out observations per horizon cannot establish 90% coverage'));assert.ok(html.includes('Held-out mean absolute error'));
    const oldRevision=frozen.snapshot.template.forecast.scope.sourceRevision;
    const laterEpisode=`later-${id}`;
    await rpc('alerts.rule-episode.open',{...opening,episodeId:laterEpisode,openedAt:new Date().toISOString(),sourceEventId:`later-${id}`});
    await projection.readFacts(scope,new Date().toISOString(),reader);
    const retry=await snapshots.read(scope.tenantId,runId,runScope);
    assert.equal(retry.snapshot.template.forecast.scope.sourceRevision,oldRevision);assert.equal(renderEnterpriseReportHtml({data:retry.snapshot.template}),html);
    checks.push('Actual Mongo report run freezes forecast/method/source audit; later owner revision preserves saved HTML and forecast');
    fs.writeFileSync(path.join(__dirname,'r3-r4-fixture.html'),html);
    const proof={status:'passed',capturedAt:new Date().toISOString(),dbName:conn.name,authorityFixtureSource:prior.dbName,fixtureManifestId:id,ruleId,runId,scope,throughRevision:facts.journalCursor.throughRevision,fixtureCoverage:coverage,forecast:forecast.scope,checks,fixturesRetained:true,limitations:['Coverage authority is explicitly synthetic fixture-only; no existing product owner checkpoint proves 84 days','Isolated camera/site/type authority fixture documents copied from prior real owner harness; no Topology create-route acceptance claim','Notification/provider/storage/workflow adapters substituted; no external send','Detection counts and membership only; no open/closed/as-of/duration metric claim','No other projection families, deployment, or live Web acceptance']};
    fs.writeFileSync(path.join(__dirname,'r3-r4-real-owner.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify(proof,null,2));
  }finally{for(const client of clients.reverse())await client.close();if(owner)await owner.topologyClient.close();for(const app of apps.reverse())await app.close();await conn.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
