'use strict';
// Import-only W06 admission. No owner constructors, model registration, hooks or runtime calls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../../..'),base='artifacts/workflow-recovery-20261001/execution/';
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8')),sha=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
const receipt={mode:'readonly_consumed_import_admission',completed:false,runtimeExecution:false,instantiatedOwners:0,consumedCount:0,coveredCount:0,consumedPaths:[],missing:[],mismatched:[],conflicts:[],rows:[]};
let activePath;
function hole(kind,file,expected,actual){receipt[kind].push({path:file,...(expected?{expected,actual}: {})});throw Error(kind+':'+file);}
function match(file,expected){activePath=file;if(!fs.existsSync(path.join(root,file)))hole('missing',file);const actual=sha(file);if(actual!==expected)hole('mismatched',file,expected,actual);return actual;}
const normalized=file=>file===null?null:path.relative(root,path.resolve(root,file.replaceAll('\\','/'))).replaceAll('\\','/');
function audit(file,expected){if(!expected||!fs.existsSync(path.join(root,file))){receipt.missing.push({path:file,reason:expected?'file_absent':'saved_hash_absent'});return false;}const actual=sha(file);if(actual!==expected){receipt.mismatched.push({path:file,expected,actual});return false;}return true;}
try{
 const freeze=read(base+'lpr-watchlist/W06-setup-freeze.json'),handoff=read(base+'reports/R09-bson-native-handoff.json'),mainPath=base+'reports/'+handoff.main.path;
 match(mainPath,handoff.main.sha256);const main=read(mainPath);assert.equal(main.sourcePins.length,193);assert.equal(main.sourcePins.filter(row=>row.source===null&&row.sourceSHA===null).length,1);
 const r09=new Map(main.sourcePins.map(row=>[row.dist,row])),shared=read(base+'drawing/D07-verified-shared-handoff.json'),buildPath=base+'drawing/'+shared.shared.receipt;
 match(buildPath,shared.shared.receiptSHA);const build=read(buildPath);assert.equal(build.passed,true);assert.equal(build.closed,true);assert.equal(build.exitCode,0);assert.equal(shared.shared.passed,true);
 const sharedDist=new Map(build.manifest.map(row=>[row.path,row.sha256])),archive=new Map(read(base+'drawing/D07-source-before/custody.json').rows.map(row=>[row.path,row]));
 const daPath=base+'analytics/DA04-native-admission-compatible-pins.json',lpPath=base+'lpr-watchlist/LP08-connected-2026-10-03T10-29-19.004Z-06c67adf-d635-4dd5-a3d2-a5a883098393.json',da=read(daPath),lp=read(lpPath),extra=new Map();
 assert.equal(lp.completed,true);assert.equal(lp.sourceHashesStable,true);
 for(const [inventory,records,sourceKey,distKey]of [[daPath,da.pairs,'sourceSha256','distSha256'],[lpPath,lp.graph,'sourceHash','distHash']])for(const row of records){const candidate={source:normalized(row.source),dist:normalized(row.dist),sourceSHA:row[sourceKey],distSHA:row[distKey],custody:inventory};assert.equal(typeof candidate.dist,'string');assert.equal(typeof candidate.distSHA,'string');assert.equal(typeof candidate.sourceSHA,'string');extra.set(candidate.dist,[...(extra.get(candidate.dist)??[]),candidate]);}
 receipt.inventories={setup:base+'lpr-watchlist/W06-setup-freeze.json',r09:mainPath,shared:buildPath,archive:base+'drawing/D07-source-before/custody.json',da04:daPath,lp08:lpPath};
 const currentBuilt=new Map();receipt.inventories.currentBuilds=[];
 for(const filename of fs.readdirSync(__dirname).filter(file=>/^W06-current-build-(contracts|topology|api-gateway|iam|legal|recordings|watchlist|reports)-.*\.json$/.test(file)&&!file.endsWith('.collection.json')).sort()){
  const saved=read(base+'lpr-watchlist/'+filename);if(saved.phase!=='complete'||saved.nativeExit!==0||saved.sourceStable!==true||saved.completed!==true||!saved.pairs?.length)continue;
  match(saved.log,saved.logSHA);receipt.inventories.currentBuilds.push({path:base+'lpr-watchlist/'+filename,sha256:sha(base+'lpr-watchlist/'+filename)});
  for(const row of saved.pairs)currentBuilt.set(normalized(row.dist),{...row,source:normalized(row.source),dist:normalized(row.dist),custody:'current_canonical_build:'+filename});
  for(const dependency of saved.executedDependencyBuilds??[])if(dependency.completed===true&&!dependency.missingPlannedOutputs.length)for(const row of dependency.pairs)currentBuilt.set(normalized(row.dist),{...row,source:normalized(row.source),dist:normalized(row.dist),custody:'current_canonical_dependency_hook:'+filename});
 }
 require('reflect-metadata');
 // Same process-local signer prerequisite as W06-prepare; no ticket or external configuration.
 delete process.env.WS_TICKET_SECRET_FILE;process.env.WS_TICKET_SECRET=crypto.randomBytes(32).toString('base64url');
 const r=require('../ai-sync/runtime.cjs'),load=(owner,file)=>{activePath='services/'+owner+'/dist/'+file+'.js';r.product(owner,file+'.js');};
 const imports={
  iam:['clients/keycloak-admin.service','domain/keycloak-provisioner.service','clients/policy-audit.client','domain/live-reader-security-outbox.service','domain/session-revocations.service','domain/iam.service','iam.controller','clients/topology-camera-references.client','domain/authorization-snapshot-signer','http-rpc-exception.filter'],
  'policy-audit':['policy-audit-runtime.service','policy-audit.controller'],
  topology:['services/topology-sync-outbox.service','services/sites.service','services/camera-calibration-frames.service','services/ai-rule-criteria.service','services/camera-calibrations.service','services/camera-calibration-readiness.service','services/derived-measurement-configuration.service','services/site-operator-fact-configuration.service','services/iam-authorization.client','services/agents.service','services/cameras.service','services/zones.service','domains/topology/topology.service','domains/topology/topology.controller','domains/topology/site-operator-fact-configuration.controller','http-rpc-exception.filter'],
  watchlist:['services/watchlist.store','services/storage.service','services/watchlist.service','services/watchlist-alert-policy.service','domains/watchlist/tenant-purge.service','domains/watchlist/watchlist.service','domains/watchlist/watchlist.controller','http-rpc-exception.filter'],
  alerts:['workflow/alerts-outbox.store','services/alert-types.service','app.service','domains/alerts/alerts.service','domains/alerts/alerts.controller','services/alerts-incident-journal.service','services/alerts-incident-changes.service','services/watchlist-events.service','services/delivery-outbox.service','notification.service','services/storage.service','http-rpc-exception.filter'],
  recordings:['services/storage.service','services/recordings.service','services/vault.service','services/media-owner.service','domains/recordings/recordings.service','domains/recordings/recordings.controller','http-rpc-exception.filter'],
  analytics:['ws/realtime-ws.service','services/analytics.service','services/operational-telemetry.service','services/analytics-queries.service','services/dashboard-read-model.service','domains/analytics/analytics.service','operator-facts/topology-operator-fact-configuration.owner','operator-facts/operator-fact-mongo-owner','operator-facts/occupancy-correction.store','operator-facts/operator-fact-site-reader','operator-facts/operator-fact.controller','domains/analytics-core/analytics-core.controller','http-rpc-exception.filter'],
  legal:['legal.service','legal-command.controller','http-rpc-exception.filter'],
  reports:['services/report-snapshots.service','services/storage.service','services/report-settings.service','services/report-summary-llm.service','services/delivery-outbox.service','services/reports.service','domains/reports/reports.service','domains/reports/reports.controller','http-rpc-exception.filter'],
  'api-gateway':['auth/permissions-resolver.service','auth/revocations-resolver.service','security/jwt-assertion-verifier.service','auth/oidc.guard','auth/roles.guard','auth/permissions.guard','api/iam/iam.controller','api/iam/iam.service','i18n/app-i18n.service','common/problem.filter','services/storage.service','api/reports/reports.controller','services/reports.service','services/alert-types.service','services/report-settings.service','api/lpr/lpr-authority-routing.service','api/cameras/ai-hd-client-access.service','api/service-clients/service-clients.service']
 };
 const models={iam:['iam-permission','iam-role','iam-role-permission','iam-principal-binding','iam-destroyed-principal','live-reader-security-outbox','session-revocation'],topology:['site','camera','agent','zone','camera-calibration','camera-calibration-frame','ai-rule-criteria','topology-sync-event','sync-counter','camera-calibration-readiness','site-operator-fact-configuration'],watchlist:['watchlist-person','watchlist-match','watchlist-subscriber','watchlist-sync-config','watchlist-policy'],alerts:['alert','alert-incident','alert-type','alerts-incident-journal','alerts-incident-change','delivery-job','delivery-attempt'],recordings:['recording'],analytics:['perimeter','perimeter-event','lnpr-event','lpr-visit-session','lpr-vehicle-policy','camera','agent','heartbeat','live-state','lpr-purpose'],legal:['legal-document','legal-acceptance'],reports:['report-run','report-settings','scheduled-report-tick','delivery-job','delivery-attempt','report-delivery-event']};
 for(const [owner,files]of Object.entries(models))imports[owner].push(...files.map(file=>'models/'+file+'.model'));
 for(const name of ['legal','watchlist','alerts','recordings','media','analytics','sites','cameras','agents','zones'])for(const suffix of ['controller','service'])imports['api-gateway'].push('api/'+name+'/'+name+'.'+suffix);
 for(const [owner,files]of Object.entries(imports))for(const file of files)load(owner,owner==='reports'?'services/reports/src/'+file:file);
 const consumed=Object.keys(require.cache).map(file=>path.relative(root,file).replaceAll('\\','/')).filter(file=>/^(services|libs)\/[^/]+\/dist\/.*\.js$/.test(file)).sort();receipt.consumedPaths=consumed;receipt.consumedCount=consumed.length;
 for(const dist of consumed){
  let source,sourceSHA,distSHA,custody;
  if(currentBuilt.has(dist))({source,sourceSHA,distSHA,custody}=currentBuilt.get(dist));
  else if(dist.startsWith('libs/shared/dist/')){
   distSHA=sharedDist.get(dist);source=dist.replace('/dist/','/src/').replace(/\.js$/,'.ts');sourceSHA=source===shared.sharedPair.source?shared.sharedPair.sourceSHA:freeze.sourcePins[source];custody='completed_current_Shared_build';
  }else if(r09.has(dist))({source,sourceSHA,distSHA}=r09.get(dist),custody='R09_final_saved_pair');
  else{const savedSource=dist.replace('/dist/','/src/').replace(/\.js$/,'.ts');source=freeze.sourcePins[savedSource]?savedSource:undefined;sourceSHA=freeze.sourcePins[source];distSHA=freeze.sourcePins[dist];custody='W06_setup_saved_pair';}
  const primaryComplete=Boolean(distSHA&&(sourceSHA||source===null)),candidates=[...(primaryComplete?[{dist,source,sourceSHA,distSHA,custody}]:[]),...(extra.get(dist)??[])];
  if(!primaryComplete&&candidates.length)({source,sourceSHA,distSHA,custody}=candidates[0]);
  const conflicting=candidates.some(row=>row.source!==source||row.sourceSHA!==sourceSHA||row.distSHA!==distSHA);
  const resolved=conflicting&&(['completed_current_Shared_build','R09_final_saved_pair'].includes(custody)||custody.startsWith('current_canonical_'));
  if(conflicting)receipt.conflicts.push({path:dist,candidates,resolved,selectedCustody:custody,qualification:resolved?'explicit completed current build, current Shared or final R09 authority; older inventory candidates preserved':'conflicting saved pair candidates require review'});
  const distOK=audit(dist,distSHA);
  let sourceRead=source,historical=false;
  let sourceOK=true;
  if(source===undefined)sourceOK=false;
  else if(source!==null){
   if(source?.startsWith('services/topology/src/')&&fs.existsSync(path.join(root,source))&&sha(source)!==sourceSHA){const saved=archive.get(source);if(saved?.sha256===sourceSHA){sourceRead=saved.before;historical=true;}}
   sourceOK=audit(sourceRead,sourceSHA);
  }else if(dist!=='services/reports/dist/libs/shared/src/domain/report-run-context.js'){receipt.missing.push({path:dist,reason:'unsaved_dist_only_exception'});sourceOK=false;}
  const covered=distOK&&sourceOK&&(!conflicting||resolved);
  receipt.rows.push({dist,distSHA,source,sourceSHA,sourceRead,custody,candidates,covered,historicalSource:historical,qualification:source===undefined?'uncovered pair; no source counterpart asserted':historical?'retained compiled output with exact archived source; not current Topology output':source===null?'saved dist-only record; no invented source counterpart':custody==='completed_current_Shared_build'?'current Shared build; unchanged legacy schema remains qualified by retained source hash':'retained consumed pair'});if(covered)receipt.coveredCount++;
 }
 receipt.completed=receipt.coveredCount===receipt.consumedCount;if(!receipt.completed)process.exitCode=1;
}catch(error){if(!receipt.missing.length&&!receipt.mismatched.length)receipt.error={path:activePath??null,name:error.name,code:error.code??null,message:String(error.message).split('\n')[0].slice(0,240)};process.exitCode=1;}
finally{receipt.consumedPaths=Object.keys(require.cache).map(file=>path.relative(root,file).replaceAll('\\','/')).filter(file=>/^(services|libs)\/[^/]+\/dist\/.*\.js$/.test(file)).sort();receipt.consumedCount=receipt.consumedPaths.length;receipt.elapsedSeconds=process.uptime();const filename='W06-consumer-admission-'+new Date().toISOString().replaceAll(':','-')+'.json';fs.writeFileSync(path.join(__dirname,filename),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({receipt:filename,completed:receipt.completed,consumedCount:receipt.consumedCount,coveredCount:receipt.coveredCount,missing:receipt.missing,mismatched:receipt.mismatched,conflicts:receipt.conflicts,error:receipt.error}));}
