// Produces only this lane's NEW derived runner; the passing original stays byte-identical.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const directory=__dirname,source=path.join(directory,'O1-connected-real-owner.cjs'),target=path.join(directory,'O1-Dashboard-connected-real-owner.cjs');
let code=fs.readFileSync(source,'utf8');assert.equal(createHash('sha256').update(code).digest('hex'),'4b0045fea23c07616ea3dbd4682479571b325f641ce589cb2d996bb90689aac1');
function change(before,after){assert.equal(code.split(before).length,2,'replacement must be unique: '+before.slice(0,110));code=code.replace(before,after);}
change("const root=process.cwd(),RealDate=Date", "const support=require('./O1-Dashboard-connected-support.cjs');\nconst root=process.cwd(),RealDate=Date");
change('prefix=`O1-connected-', 'prefix=`O1-Dashboard-connected-');change("'O1-connected-source-pins.json'","'O1-Dashboard-connected-source-pins.json'");
change("const apps=[],clients=[];let conn,cold,runtime,alertOwner;","const apps=[],clients=[],cleanup=[];const browserPrefix=path.join(__dirname,prefix);let conn,cold,runtime,alertOwner;");
change("const watchdog=setTimeout", "const watchdog=setTimeout"); // explicitly retained below; no product timeout changes
change("},150000);", "},300000);");
change("await models.sites.create({tenantId,id:siteId,name:'Owned O1 site'});", "await models.sites.create({tenantId,id:siteId,name:'Owned O1 site'});await models.agents.create({tenantId,id:agentId,siteId,name:'Owned O1 floor',lastSeen:Date.now()});");
change("const topoPort=await bounded('topology-tcp'", "support.topology(topo,models,{tenantId,registryId,cameraId});const topoPort=await bounded('topology-tcp'");
change("new AlertsDomainService(alertOwner,taxonomy,{},{},{})", "new AlertsDomainService(alertOwner,taxonomy,{},{},support.delivery(conn),undefined,undefined,alerts,types)");
change("new AnalyticsDomainService(undefined,runtime)", "support.analytics(conn,runtime,perimeters,eventModel,{tenantId,registryId,cameraId},clients)");
change("const resolver={resolvePermissions:async()=>['topology.ai_rule_measurements.ingest','alerts.alerts.read','alerts.stats.read','analytics.infrastructure.read']", "const resolver={resolvePermissions:async()=>['topology.ai_rule_measurements.ingest','alerts.alerts.read','alerts.stats.read','analytics.infrastructure.read','analytics.perimeters.read','analytics.global_kpis.read','analytics.leaderboards.read','analytics.conversion.read','analytics.trends.read','dashboard.snapshots.read','dashboard.history.read','dashboard.events.read','camera.streams.read','camera.registry.read','topology.agents.read','topology.zones.read','topology.sites.read']");
change("recordPolicyDecision:async()=>{}};", "hasAnyScopedPermission:async()=>false,recordPolicyDecision:async()=>{}};");
change("class GatewayModule{}Module(", "const parts=support.parts(resolver,clients);if(!process.argv.includes('--native-only'))await bounded('runtime-policy-owner',()=>support.startRuntime(conn,cleanup));class GatewayModule{}Module(");
change("controllers:[pick('api-gateway'", "controllers:[...parts.controllers,pick('api-gateway'");
change("providers:[{provide:MeasurementService", "providers:[...parts.providers,{provide:MeasurementService");
change("apps.push(http);clients.push(http.get(GatewayAlerts).alertsClient);", "apps.push(http);support.closeGatewayClients(http,parts,clients);clients.push(http.get(GatewayAlerts).alertsClient);");
change("if(req.headers['x-qa-fixture']===runId)", "if(req.headers['x-qa-fixture']===runId||req.headers.authorization==='Bearer local-e2e-access-token-admin')");
change("await http.listen(0,'127.0.0.1');", "await http.listen(process.argv.includes('--native-only')?0:3443,'127.0.0.1');");
change("preflight();proof.status='passed';", "const dashboardSnapshot=await req('/api/dashboard/snapshot');proof.nativeDashboardReadModel=dashboardSnapshot;check('actual native Dashboard snapshot reads persisted owner configuration/observations',()=>{assert(dashboardSnapshot.data);assert.equal(dashboardSnapshot.data.floors.length,1);});if(!process.argv.includes('--native-only'))await bounded('actual-Dashboard-browser',()=>support.browser({proof,base,freePort,cleanup,prefix:browserPrefix,tenantId,siteId,T,final}),180000);assert.deepEqual(await snapshots(),final,'browser/readmodel cannot mutate native Alert lineage');preflight();proof.status='passed';");
change("for(const c of clients)", "for(const close of cleanup.reverse())try{await close();}catch(e){(proof.cleanupErrors??=[]).push({name:e.name,message:e.message});proof.status='failed';process.exitCode=1;}for(const c of clients)");
fs.writeFileSync(target,code);console.log(JSON.stringify({target,sha256:createHash('sha256').update(code).digest('hex')}));
