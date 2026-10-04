// Reuse the owner's retained golden database; no writes or duplicate fixture creation.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
require('ts-node').register({project:'services/reports/tsconfig.json',transpileOnly:true});
require('reflect-metadata');
const mongoose=require('mongoose'),{NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common');
const {ClientProxyFactory,Transport}=require('@nestjs/microservices'),{of}=require('rxjs');
const root=process.cwd(),source=f=>require(path.join(root,
  (f.startsWith('services/reports/')?'services/reports/dist/'+f:f.replace('/src/','/dist/')).replace(/\.ts$/,'.js')));
const previous=JSON.parse(fs.readFileSync(path.join(__dirname,'../owners/real-mongo-owners.json'),'utf8'));
const {LprReadService}=source('services/lpr/src/domains/lpr-read.service.ts');
const {LprReadController}=source('services/lpr/src/domains/lpr-read.controller.ts');
const {WatchlistStore}=source('services/watchlist/src/services/watchlist.store.ts');
const {WatchlistService}=source('services/watchlist/src/services/watchlist.service.ts');
const {WatchlistDomainService}=source('services/watchlist/src/domains/watchlist/watchlist.service.ts');
const {WatchlistDomainController}=source('services/watchlist/src/domains/watchlist/watchlist.controller.ts');
const {RecordingsService}=source('services/recordings/src/services/recordings.service.ts');
const {RecordingsDomainService}=source('services/recordings/src/domains/recordings/recordings.service.ts');
const {RecordingsDomainController}=source('services/recordings/src/domains/recordings/recordings.controller.ts');
const {CamerasService}=source('services/topology/src/services/cameras.service.ts');
const {SitesService}=source('services/topology/src/services/sites.service.ts');
const {TopologyDomainService}=source('services/topology/src/domains/topology/topology.service.ts');
const {TopologyDomainController}=source('services/topology/src/domains/topology/topology.controller.ts');
const {ReportsService}=source('services/reports/src/services/reports.service.ts');
const {readSiteReportFacts}=source('services/reports/src/services/report-site-facts.ts');
async function start(controllers,providers){
  class LocalModule{}; Module({controllers,providers})(LocalModule);
  const probe=require('node:net').createServer();
  await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});
  const port=probe.address().port; await new Promise(resolve=>probe.close(resolve));
  const app=await NestFactory.createMicroservice(LocalModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port},logger:false});
  await app.listen();
  return {app,client:ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port}})};
}
async function main(){
  process.env.INTERNAL_SERVICE_TOKEN='workflow-recovery-reports-owner-read-only';
  const connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:previous.dbName}).asPromise();
  const model=name=>connection.model(name,new mongoose.Schema({id:String},{strict:false,versionKey:false,id:false}),name);
  let topology,owners,reports;
  try{
    topology=await start([TopologyDomainController],[{provide:TopologyDomainService,useValue:new TopologyDomainService(undefined,new CamerasService(model('cameras')),new SitesService(model('sites')))}]);
    const effects={send:()=>of({ok:true})};
    const lpr=new LprReadService(model('lnpr_events'),model('lpr_visit_sessions'),model('lpr_vehicle_policies'),model('lpr_purposes'),{},effects,effects,topology.client);
    const watchlist=new WatchlistDomainService(new WatchlistService(new WatchlistStore(model('watchlist_people'),model('watchlist_matches')),{}),{},{},topology.client);
    const storage={inspectObjectAvailability:async(_bucket,key)=>key.endsWith('/first')||key.endsWith('/third')?'available':'unknown'};
    const recordings=new RecordingsDomainService(new RecordingsService(model('recordings'),{},storage),topology.client);
    owners=await start([LprReadController,WatchlistDomainController,RecordingsDomainController],[{provide:LprReadService,useValue:lpr},{provide:WatchlistDomainService,useValue:watchlist},{provide:RecordingsDomainService,useValue:recordings}]);
    reports=new ReportsService(...Array(13).fill(undefined));
    reports.siteFactsClients.set('topology',topology.client);
    for(const owner of ['lpr','watchlist','recordings'])reports.siteFactsClients.set(owner,owners.client);
    // Unleased notification/Forensics owners are deliberately unavailable, not fabricated successes.
    reports.alertsFactsClient={send:()=>{throw new Error('Notifications outside this proof');},close:()=>{}};
    const authority=await reports.resolveAuthoritativeCameras('site-a','tenant-a');
    assert.deepEqual([...authority.keys.keys()],['resource-a','resource-b']);
    const scope={tenantId:'tenant-a',siteId:'site-a',cameraIds:[...authority.keys.keys()],from:100,to:200};
    const facts=await readSiteReportFacts(scope,reports.readSiteOwner);
    assert.equal(facts.sources.lprPolicies.metrics.policyInventory,2);
    assert.equal(facts.sources.lprPolicies.attribution,'tenant_wide');
    assert.equal(facts.sources.lpr.metrics.totalVisits,1);
    assert.equal(facts.sources.lprDecisions.metrics.decisionEvents,8);
    assert.equal(facts.sources.lprDecisions.metrics.distinctDecidedVisits,2);
    assert.equal(facts.sources.watchlistProfiles.metrics.profileInventory,3);
    assert.equal(facts.sources.watchlist.metrics.confirmedMatchAlerts,2);
    assert.equal(facts.sources.recordings.metrics.indexedCoverageMs,130);
    assert.equal(facts.sources.recordings.metrics.indexedGapsMs,70);
    assert.equal(facts.sources.recordingMedia.metrics.mediaCoverageMs,50);
    assert.equal(facts.sources.recordingMedia.metrics.unknownSegments,2);
    assert.equal(facts.sources.recordingPlayback.status,'unavailable');
    for(const name of ['lpr','lprDecisions','watchlist','recordings','recordingMedia'])assert.equal(facts.sources[name].status,'partial');
    const empty=await reports.resolveAuthoritativeCameras('site-empty','tenant-a');
    assert.equal(empty.keys.size,0);
    const zero=await readSiteReportFacts({...scope,siteId:'site-empty',cameraIds:[]},reports.readSiteOwner);
    assert.equal(zero.sources.lpr.metrics.totalVisits,0);
    assert.equal(zero.sources.lpr.status,'available');
    await assert.rejects(reports.resolveAuthoritativeCameras('missing','tenant-a'));
    await assert.rejects(reports.readSiteOwner('lpr','lpr.report_summary',{...scope,cameraIds:['foreign-camera'],allowedCameraIds:['foreign-camera']}));
    const proof={capturedAt:new Date().toISOString(),status:'PASS',dbName:previous.dbName,fixtureWrites:0,
      path:'actual Reports authority+timed owner adapter -> Nest TCP -> authenticated real LPR/Watchlist/Recordings controllers -> actual Mongo + Topology TCP',facts,
      substitutions:['Owner storage availability adapter retained from original golden fixture, no actual media acceptance','Unleased Notifications/Forensics explicitly unavailable','No full report renderer/browser or principal authorization claim']};
    fs.writeFileSync(path.join(__dirname,'reports-real-owners.json'),JSON.stringify(proof,null,2)+'\n');
    console.log(JSON.stringify(proof,null,2));
  }finally{reports?.onModuleDestroy(); if(owners)await owners.app.close();if(topology)await topology.app.close();await connection.close();}
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
