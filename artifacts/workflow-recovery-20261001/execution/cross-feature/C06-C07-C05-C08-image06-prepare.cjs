'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),P='C06-C07-C05-C08-image06-',sha=b=>crypto.createHash('sha256').update(b).digest('hex'),rel=f=>path.relative(root,f).replaceAll('\\','/'),created=[];
function put(name,bytes){const file=path.join(__dirname,P+name);assert(path.basename(file).startsWith(P));fs.writeFileSync(file,bytes);created.push(file);return file;}
function derive(source,name,changes){let bytes=fs.readFileSync(path.join(__dirname,source),'utf8');for(const[before,after]of changes){assert(bytes.includes(before),'exact derivative seam:'+source+':'+before);bytes=bytes.replace(before,after);}return put(name,bytes);}
const life="require('./"+P+"lifecycle.cjs')";
derive('C08-producer-bindings04-20261007.cjs','bindings.cjs',[["const wrapped={receipt:collector.receipt,qualifyCleanup:collector.qualifyCleanup};","const wrapped={receipt:collector.receipt,qualifyCleanup:collector.qualifyCleanup,stop:stopOwnedProducers};"]]);
derive('C01-C02-full-mqtt-20261006.cjs','mqtt.cjs',[
 ["publisher.on('error',errors);cleanup.push(async()=>{for(const client of clients)if(!client.disconnected)await r.deadline(new Promise(resolve=>client.end(true,{},resolve)),'C01-MQTT-client-close',5000);});","publisher.on('error',errors);const closeClients=async()=>{for(const client of clients)if(!client.disconnected)await r.deadline(new Promise(resolve=>client.end(true,{},resolve)),'C01-MQTT-client-close',5000);};cleanup.push(closeClients);"],
 ["cleanup.push(()=>{bridge.closeAllConnections();return new Promise(resolve=>bridge.close(resolve));});","const closeBridge=()=>{bridge.closeAllConnections();if(!bridge.listening)return Promise.resolve();return new Promise(resolve=>bridge.close(resolve));};cleanup.push(closeBridge);"],
 ["return{identitySource,async disconnect()","const owner={identitySource,async disconnect()"],
 ["return receipt.cMqtt.received.at(-1);}};","return receipt.cMqtt.received.at(-1);}};const lifetime="+life+".track(owner,['disconnect','reconnect'],async()=>{const result=await Promise.allSettled([closeClients(),closeBridge()]);const errors=result.filter(x=>x.status==='rejected').map(x=>x.reason);if(errors.length)throw new AggregateError(errors,'C08_MQTT_owned_close_failed');});return{...owner,stop:()=>lifetime.stop()};"]
]);
derive('C07-native-lpr-process-20261007.cjs','lpr-process.cjs',[
 ["let child, closed = false;","let child, closed = false, fullyClosed;"],
 ["cleanup.push(async () => {","const stop=async () => {"],
 ["owner.closed = true; save();\n  });","if(fullyClosed)await fullyClosed;owner.closed = true; save();return{settled:true,pending:0};\n  };cleanup.push(stop);"],
 ["owner.pid = child.pid;","fullyClosed=new Promise(resolve=>child.once('close',resolve));owner.pid = child.pid;"],
 ["pid: child.pid,\n    async crash()","pid: child.pid,stop,\n    async crash()"]
]);
derive('C07-C05-native-crash-attach-20261007.cjs','crash-attach.cjs',[
 ["C07-native-lpr-process-20261007.cjs",P+'lpr-process.cjs'],
 ["out.restart = { oldPID:","graph.c08ReplacementLpr=replacement;out.restart = { oldPID:"]
]);
derive('C06-C07-C05-image04-effects.cjs','effects.cjs',[
 ["cleanup.push(()=>newAlerts.close());","cleanup.push(()=>newAlerts.close());graph.c08AlertsApp=newAlerts;"]
]);
derive('C06-C07-C05-image04-role.cjs','role.cjs',[
 ["await iam.iam.deleteBinding(grant.bindingId, grant.realm, grant.subject);","receipt.assertBeforeInverseWrite();await iam.iam.deleteBinding(grant.bindingId, grant.realm, grant.subject);"],
 ["await iam.iam.deleteRole(grant.roleId, grant.realm, grant.subject);","receipt.assertBeforeInverseWrite();await iam.iam.deleteRole(grant.roleId, grant.realm, grant.subject);"],
 ["require('./C06-C07-C05-image04-effects.cjs')","require('./"+P+"effects.cjs')"],
 ["require('./C07-C05-native-crash-attach-20261007.cjs')","require('./"+P+"crash-attach.cjs')"]
]);
derive('C06-C07-C05-image04-cold.cjs','cold.cjs',[
 ["require('./C06-C07-C05-image04-main.cjs').admit()","require('./"+P+"bootstrap.cjs').effectiveFreeze()"],
 ["'C06-C07-C05-image04-cold-'","'"+P+"cold-'"]
]);
derive('C03-C05-native-topology-20261006.cjs','topology.cjs',[
 ["const args = [new C.AgentsService", "const AiRegistry=load('services/ai-camera-registry.service').AiCameraRegistryService,Refresh=load('services/runtime-config-refresh.service').RuntimeConfigRefreshService,Audit=load('services/policy-audit.service').PolicyAuditService,Store=r.product('runtime-config-controller','authority-store.js').MongoRuntimeConfigAuthorityStore;assert(identitySource,'native registered device identity source');const aiRegistry=new AiRegistry(),policyAudit=new Audit(),runtimeAuthority=new Store(connection.db);await runtimeAuthority.initialize();const runtimeRefresh=new Refresh(m.cameras,identitySource,{ownerBackend:{publishTopologySnapshot:input=>runtimeAuthority.publishSnapshot(input),requestRefresh:(targets,action,requestId)=>runtimeAuthority.requestRefresh({targets,action,mode:'enforce',requestId:requestId??require('node:crypto').randomUUID()})}});const args = [new C.AgentsService"],
 ["runtimeAuthority=new Store(connection.db);await runtimeAuthority.initialize();", "runtimeAuthority=new Store(connection.db),aiClose=aiRegistry.onModuleDestroy.bind(aiRegistry),auditClose=policyAudit.onModuleDestroy.bind(policyAudit);let injectedClosed;const closeInjected=()=>injectedClosed??=(async()=>{const results=await Promise.allSettled([Promise.resolve().then(aiClose),Promise.resolve().then(auditClose)]);const errors=results.filter(x=>x.status==='rejected').map(x=>x.reason);if(errors.length)throw new AggregateError(errors,'C05_camera_injected_cleanup_failed');})();aiRegistry.onModuleDestroy=closeInjected;policyAudit.onModuleDestroy=closeInjected;cleanup.push(closeInjected);await runtimeAuthority.initialize();"],
 ["new C.CamerasService(m.cameras, undefined, undefined, undefined, outbox)","new C.CamerasService(m.cameras, aiRegistry, runtimeRefresh, policyAudit, outbox)"],
 ["iam, polygons, features, fences, delivery, drawing]","iam, polygons, features, fences, delivery, drawing, aiRegistry, policyAudit]"],
 ["nativeLifecycle: true, unavailableUnselectedDomainSlots:","nativeLifecycle: true, cameraConstructorDependencies:{nativeAIRegistry:true,nativeRefreshRequestAndSnapshotAuthority:true,nativePolicyAuditRPC:true,renderOrApplyClaimed:false}, unavailableUnselectedDomainSlots:"],
 ["const domain = new C.TopologyDomainService(...args)","const c08Lifetime="+life+".track(delivery,['drain'],()=>delivery.onModuleDestroy());const domain = new C.TopologyDomainService(...args)"],
 ["return { m, app, port, domain, outbox,","return { stopC08Producer:()=>c08Lifetime.stop(),m, app, port, domain, outbox,"]
]);
derive('C01-C02-full-alerts-20261006.cjs','alerts.cjs',[
 ["operations=new TaxonomyOperationService(m.taxonomyOperations,m.types);","operations=new TaxonomyOperationService(m.taxonomyOperations,m.types);"],
 ["const taxonomy=new", "const c08Stops=[];if(operations)c08Stops.push("+life+".track(operations,['drain'],()=>operations.onModuleDestroy()));const taxonomy=new"],
 ["if(!readOnly)watchlist.onModuleInit();","c08Stops.push("+life+".track(watchlist,['ingestAlertMatch'],()=>watchlist.onModuleDestroy()));if(!readOnly)watchlist.onModuleInit();"],
 ["const deliveryOutbox=new Delivery(jobs,attempts);","const deliveryOutbox=new Delivery(jobs,attempts);c08Stops.push("+life+".track(deliveryOutbox,['processDueJobs'],()=>deliveryOutbox.onModuleDestroy()));"],
 ["return {...m,app,deliveryOutbox,","return {stopC08Producer:()=>"+life+".stopAll(c08Stops.map(x=>()=>x.stop())),...m,app,deliveryOutbox,"]
]);
derive('C01-C02-full-reports-20261006.cjs','reports.cjs',[
 ["const mongoose=require('mongoose')","const c08Lifetime="+life+".track(delivery,['processDueJobs'],()=>delivery.onModuleDestroy());const mongoose=require('mongoose')"],
 ["return{port,runs,snapshots,","return{stopC08Producer:()=>c08Lifetime.stop(),port,runs,snapshots,"]
]);
derive('C03-C05-native-owners-20261006.cjs','owners.cjs',[
 ["const queries=new", "const c08Lifetime="+life+".track(outbox,['drainOnce'],()=>outbox.onModuleDestroy());const queries=new"],
 ["require('./C01-C02-full-reports-20261006.cjs')","require('./"+P+"reports.cjs')"],
 ["return{summaryFacts,port,","return{stopC08Producer:()=>c08Lifetime.stop(),summaryFacts,port,"]
]);
derive('C03-C05-native-business-20261006.cjs','business.cjs',[
 ["cleanup.push(()=>worker.onModuleDestroy());await worker.onModuleInit();","const c08Lifetime="+life+".track(worker,['drainOnce'],()=>worker.onModuleDestroy());cleanup.push(()=>worker.onModuleDestroy());await worker.onModuleInit();"],
 ["return{db,store:nativeStore,","return{stopC08Producer:()=>c08Lifetime.stop(),db,store:nativeStore,"]
]);
derive('C06-C07-C05-image04-graph.cjs','graph.cjs',[
 ["ALERTS_EVENT_CHANNEL: redisName + ':alerts'","AI_REDIS_URL:redisUrl,ALERTS_EVENT_CHANNEL: redisName + ':alerts'"],
 ["await installedSignaling.prepare({ redisUrl, cleanup, receipt });","delete process.env.AI_REDIS_URL_FILE;delete process.env.REDIS_URL_FILE;await installedSignaling.prepare({ redisUrl, cleanup, receipt });"],
 ["await require('./C03-C05-native-topology-scope-20261006.cjs').prepare({topology,fixture,receipt}); const iam =", "const iam ="],
 ["expectedDatabase: fixture.database }), alerts =", "expectedDatabase: fixture.database });await require('./C03-C05-native-topology-scope-20261006.cjs').prepare({topology,fixture,receipt});const alerts ="],
 ...[['C01-C02-full-mqtt-20261006.cjs','mqtt.cjs'],['C03-C05-native-topology-20261006.cjs','topology.cjs'],['C01-C02-full-alerts-20261006.cjs','alerts.cjs'],['C03-C05-native-owners-20261006.cjs','owners.cjs'],['C03-C05-native-business-20261006.cjs','business.cjs'],['C06-C07-C05-image04-role.cjs','role.cjs'],['C01-C02-native-worker-20261006.cjs','worker.cjs']].map(([a,b])=>[a,P+b]),
 ["return {lpr,business,forensics,fixture,","const graph={lpr,business,forensics,fixture,"],
 ["workerStateDirectory, mqtt, media };","workerStateDirectory, mqtt, media };let stopped;graph.stopC08Producers=()=>stopped??=(async()=>{assert(graph.c08ReplacementLpr&&receipt.c07?.restart?.newPID===graph.c08ReplacementLpr.pid,'exact current replacement handoff');const result=await "+life+".stopAll([()=>worker.stop(),()=>mqtt.stop(),()=>graph.c08ReplacementLpr.stop(),()=>topology.stopC08Producer(),()=>alerts.stopC08Producer(),()=>telemetry.stopC08Producer(),()=>telemetry.reports.stopC08Producer(),()=>forensics.stopC08Producer()]);graph.c08Shutdown={...result,workerJoined:true,mqttJoined:true,currentReplacementJoined:true};save();return graph.c08Shutdown;})();return graph;"]
]);
derive('C06-C07-C05-image05-main.cjs','main.cjs',[
 ["require('./C06-C07-C05-image05-bootstrap.cjs')","require('./"+P+"bootstrap.cjs')"],
 ["assert.equal(chain,'C05');assert.equal(path.dirname(prefix)","assert.equal(chain,'C05');assert(!process.env.C08_IMAGE06_ATTACH||process.env.C08_IMAGE06_ATTACH==='approved');assert.equal(path.dirname(prefix)"],
 ["cleanup=[];save();","cleanup=[];Object.defineProperty(cleanup,'push',{value:(...closes)=>Array.prototype.push.apply(cleanup,closes.map(close=>async()=>{receipt.assertBeforeInverseWrite();return close();}))});receipt.assertBeforeInverseWrite=()=>{if(receipt.c08)require('./"+P+"inverse.cjs').assertSettled(receipt,receipt.c08Graph);};save();"],
 ["require('./C06-C07-C05-image04-graph.cjs')","require('./"+P+"graph.cjs')"],
 ["require('./C06-C07-C05-image04-role.cjs')","require('./"+P+"role.cjs')"],
 ["'C06-C07-C05-image04-cold.cjs'","'"+P+"cold.cjs'"],
 ["assert(cold.completed);receipt.image05PolicyAudit=","assert(cold.completed);receipt.c05IndependentColdComplete=true;if(process.env.C08_IMAGE06_ATTACH==='approved'){Object.defineProperty(receipt,'c08Graph',{value:graph});await require('./"+P+"attachment.cjs').run({graph,session,proof,receipt,cleanup,guard,save,freeze,prefix});}receipt.image05PolicyAudit="],
 ["finally{if(child&&child.exitCode", "finally{if(receipt.c08)try{await r.deadline(require('./"+P+"attachment.cjs').stopForCleanup({graph:receipt.c08Graph,receipt,save}),'C08-stop-and-join-before-all-inverses',30000);}catch(error){receipt.cleanup.push({pass:false,stage:'C08-owned-shutdown',name:error.name,message:String(error.message).split('\\n')[0].slice(0,220)});process.exitCode=1;}if(child&&child.exitCode"]
]);
// Existing image05 is immutable; only add derivative pins to its effective freeze.
put('bootstrap.cjs',`'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function packet(){const file=path.join(__dirname,'${P}packet.json'),hash=process.env.C06_C07_C05_C08_IMAGE06_PACKET_SHA;assert.match(hash??'',/^[a-f0-9]{64}$/);assert.equal(sha(fs.readFileSync(file)),hash);const p=JSON.parse(fs.readFileSync(file));assert.equal(p.attempt,'06');assert.equal(p.originalImage05.sha256,process.env.C06_C07_C05_IMAGE05_PACKET_SHA);assert.equal(sha(fs.readFileSync(path.resolve(root,p.originalImage05.path))),p.originalImage05.sha256);for(const row of p.files)assert.equal(sha(fs.readFileSync(path.resolve(root,row.path))),row.sha256,row.path);return p;}
function effectiveFreeze(){const p=packet(),base=require('./C06-C07-C05-image05-bootstrap.cjs').effectiveFreeze(),pins={...base.pins};for(const row of p.files){assert(!Object.hasOwn(pins,row.path));pins[row.path]=row.sha256;}for(const row of p.dependencies){assert.equal(sha(fs.readFileSync(path.resolve(root,row.path))),row.sha256);assert(!Object.hasOwn(pins,row.path)||pins[row.path]===row.sha256);pins[row.path]=row.sha256;}pins['${rel(path.join(__dirname,P+'packet.json'))}']=process.env.C06_C07_C05_C08_IMAGE06_PACKET_SHA;return{...base,pins,image06:p};}module.exports={packet,effectiveFreeze};
`);
for(const [file,name]of [['C06-C07-C05-image05-wrapper.cjs','wrapper.cjs'],['C06-C07-C05-image05-monitor.ps1','monitor.ps1'],['C06-C07-C05-image05-launcher.ps1','launcher.ps1']]){let bytes=fs.readFileSync(path.join(__dirname,file),'utf8').replaceAll('C06-C07-C05-image05-',P).replaceAll("'05'","'06'").replaceAll('image05Admission','image06Admission').replaceAll('C06_C07_C05_IMAGE05_PACKET_SHA','C06_C07_C05_C08_IMAGE06_PACKET_SHA');if(name==='launcher.ps1')bytes=bytes.replace("$taskPrefix=[IO.Path]::GetFullPath", "if(!$taskLease.runtimeLaunchReady -or !$taskLease.rootReviewed){throw 'C_image06_actual_root_review_and_launch_admission_required'}\n$taskPrefix=[IO.Path]::GetFullPath");put(name,bytes);}
const existing=fs.readdirSync(__dirname).filter(x=>x.startsWith(P)&&!['packet.json','descriptor.json','root.command.ps1','SLO-DRAFT.json'].some(suffix=>x===P+suffix)).map(x=>path.join(__dirname,x));
const originalImage05={path:rel(path.join(__dirname,'C06-C07-C05-image05-packet.json')),sha256:'9a700286c60f036241692071844eed78ce61525ca7a46599c7ffba7aa7179d5f'};assert.equal(sha(fs.readFileSync(path.resolve(root,originalImage05.path))),originalImage05.sha256);
const dependencies=['services/topology/src/services/cameras.service.ts','services/topology/dist/services/cameras.service.js',...['ai-camera-registry','runtime-config-refresh','policy-audit'].flatMap(name=>['services/topology/src/services/'+name+'.service.ts','services/topology/dist/services/'+name+'.service.js']),'services/runtime-config-controller/src/authority-store.ts','services/runtime-config-controller/dist/authority-store.js'].map(p=>({path:p,sha256:sha(fs.readFileSync(path.resolve(root,p)))}));
const packet={kind:'C06-C07-C05-C08-image06-optional-source-attachment',attempt:'06',runtimePrefix:path.join(__dirname,P+'run01'),originalImage05,files:existing.map(file=>({path:rel(file),sha256:sha(fs.readFileSync(file))})),dependencies,rootReviewed:false,runtimeLaunchReady:false,runtimeExecuted:false,familyAccepted:false,optionalC08RequiresSeparateRootReviewedExactScopeDescriptor:true};
const packetFile=put('packet.json',JSON.stringify(packet,null,2)+'\n'),packetSHA=sha(fs.readFileSync(packetFile));
const d=JSON.parse(fs.readFileSync(path.join(__dirname,'C06-C07-C05-image05-descriptor.json')));assert.equal(sha(fs.readFileSync(path.join(__dirname,'C06-C07-C05-image05-descriptor.json'))),'a0439f0b35ebb37dad4c10d5fe308de975334e308153260d481a102bed12c96a');d.attempt='06';d.runtimeLaunchReady=false;d.rootReviewed=false;d.runtimeDescriptor.prefix=path.join(__dirname,P+'run01');for(const field of ['main','wrapper','monitor','launcher'])if(d.runtimeDescriptor[field])d.runtimeDescriptor[field]=d.runtimeDescriptor[field].replace('C06-C07-C05-image05-',P);d.image06Admission={path:rel(packetFile),sha256:packetSHA};for(const row of [...packet.files,...packet.dependencies])d.sourcePins[row.path]=row.sha256;d.sourcePins[rel(packetFile)]=packetSHA;d.optionalC08={defaultEnabled:false,separateRootReviewedDescriptor:true,scopedActualParentBeforeEffects:true};const descriptorFile=put('descriptor.json',JSON.stringify(d,null,2)+'\n');
const slo=JSON.parse(fs.readFileSync(path.join(__dirname,'C08-producer-SLO-DRAFT04-20261007.json')));slo.sourcePins.push(...packet.files);for(const kind of Object.keys(slo.producerBindings))slo.producerBindings[kind]={...slo.producerBindings[kind],path:rel(path.join(__dirname,P+'bindings.cjs')),sha256:sha(fs.readFileSync(path.join(__dirname,P+'bindings.cjs')))};slo.attachmentBinding={...slo.attachmentBinding,path:rel(path.join(__dirname,P+'bindings.cjs')),sha256:sha(fs.readFileSync(path.join(__dirname,P+'bindings.cjs')))};slo.rootReviewed=false;slo.runtimeLaunchReady=false;slo.scope=null;put('SLO-DRAFT.json',JSON.stringify(slo,null,2)+'\n');
put('root.command.ps1',`$env:C01_C02_RUNTIME_LEASE='exclusive'\n$env:C06_C07_ATTACH='approved'\n$env:C06_C07_C05_IMAGE04_PACKET_SHA='67bf965730849919feb67ec49cfca1df09f4412bf702e6983cff6046d71626cd'\n$env:C06_C07_C05_IMAGE05_PACKET_SHA='${originalImage05.sha256}'\n$env:C06_C07_C05_C08_IMAGE06_PACKET_SHA='${packetSHA}'\n# Source-only derivative; exact root admission must replace the false launch/review gates first.\n# C08 additionally needs C08_IMAGE06_ATTACH=approved and a separately reviewed exact live-parent descriptor.\n& '${path.join(__dirname,P+'launcher.ps1')}' -DescriptorPath '${descriptorFile}' -DescriptorSHA256 '${sha(fs.readFileSync(descriptorFile))}'\n`);
console.log(JSON.stringify({preparedSourceOnly:true,files:created.length,packet:packetSHA,descriptor:sha(fs.readFileSync(descriptorFile)),runtimeLaunches:0}));
