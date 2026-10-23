'use strict';
// Existing isolated worker's bounded native HTTPS pull extended with durable local application.
// Polling is sufficient; no inbound worker endpoint or broker is started.
const assert=require('node:assert/strict'),https=require('node:https'),readline=require('node:readline'),path=require('node:path');
const {ActiveConfig,hash}=require('./active-config.cjs'),{credentials}=require('./issued-credentials.cjs');
const {AiConfigurationAppliedRequestSchema,AiConnectorAssociationSchema,AiAssignmentReadinessSchema}=require('@veyviz/contracts');
let config,identity,store,association,serial=Promise.resolve();
const emit=value=>process.stdout.write(JSON.stringify(value)+'\n');
async function request(route,body){
 return new Promise((resolve,reject)=>{
  const bytes=body?Buffer.from(JSON.stringify(body)):null;
  const req=https.request({host:'127.0.0.1',port:config.httpsPort,path:route,method:body?'POST':'GET',cert:identity.workerCertificate,key:identity.workerKey,ca:identity.serverCa,rejectUnauthorized:true,headers:bytes?{'content-type':'application/json','content-length':bytes.length}:{}},res=>{
   const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024)req.destroy(Error('worker_response_budget'));else chunks.push(chunk)});
   res.on('end',()=>{try{const data=JSON.parse(Buffer.concat(chunks));if(res.statusCode<200||res.statusCode>=300)throw Object.assign(Error('native_http_'+res.statusCode),{statusCode:res.statusCode,ownerCode:data.code??data.error?.code});resolve(data);}catch(e){reject(e)}});
  });req.setTimeout(7000,()=>req.destroy(Error('worker_https_timeout')));req.on('error',reject);req.end(bytes);
 });
}
async function acknowledge(){
 const outcome=store.state.outcome;if(!outcome||store.state.acknowledgedOutcome===hash(outcome)||(outcome.status==='applied'&&!store.canReportApplied()))return;
 const report=AiConfigurationAppliedRequestSchema.parse({tenantId:association.tenantId,connectorAgentId:association.connectorAgentId,serviceClientId:association.serviceClientId,associationVersion:association.associationVersion,family:'topology',revision:'config_'+outcome.revision,cursor:outcome.cursor,status:outcome.status,...(outcome.status==='rejected'?{reason:'consumer_validation_rejected'}:{})});
 const response=await request('/api/topology/ai-sync/applied',report);
 assert.equal(response.accepted,true,'native_report_not_accepted');
 store.persist({...store.state,acknowledgedOutcome:hash(outcome),acknowledgedAt:new Date().toISOString()});
 emit({kind:'native_report',status:report.status,cursor:report.cursor,revision:report.revision,accepted:true,idempotent:response.idempotent??null});
}
async function pull(origin,snapshot=false){
 await acknowledge();let response,usedSnapshot=snapshot||!store.state.appliedRevision||store.state.outcome?.status==='rejected'||!store.canReportApplied();
 const snapshotPath='/api/topology/snapshot'+(config.includeMeasurementConfig?'?includeMeasurementConfig=true':'');
 try{response=await request(usedSnapshot?snapshotPath:`/api/topology/changes?after=${encodeURIComponent(store.state.receivedCursor)}&limit=1${config.includeMeasurementConfig?'&includeMeasurementConfig=true':''}`);}
 catch(e){if(e.statusCode!==410)throw e;usedSnapshot=true;response=await request(snapshotPath);}
 const result=store.receive(response.data,usedSnapshot);await acknowledge();
 const data={receivedCursor:store.state.receivedCursor,appliedCursor:store.state.appliedCursor,appliedRevision:store.state.appliedRevision,status:result.status,origin,snapshot:usedSnapshot,eventIds:response.data.changes?.map(value=>value.eventId)??[],activeSha:hash(store.state.active),at:new Date().toISOString()};
 emit({kind:'pull',data});return data;
}
function observation(){const at=Date.now(),state=store.state,applicable=store.canReportApplied();return {contactedAt:state.contactedAt,receivedAt:state.receivedAt,appliedAt:applicable?state.appliedAt:null,receivedCursor:state.receivedCursor,appliedCursor:state.appliedCursor,activeSha:hash(state.active),ready:Boolean(applicable&&state.appliedAt&&at-Date.parse(state.appliedAt)<=config.staleAfterMs),staleAfterMs:config.staleAfterMs};}
async function reportReadiness(){const o=observation(),now=new Date().toISOString(),unknown={state:'unknown',observedAt:null,staleAfterMs:config.staleAfterMs};const report=AiAssignmentReadinessSchema.parse({association,connector:{state:o.contactedAt?'ready':'waiting',observedAt:o.contactedAt,staleAfterMs:config.staleAfterMs},mqttSubscription:unknown,localRelay:unknown,aiWorker:{state:'ready',observedAt:now,staleAfterMs:config.staleAfterMs},cameraInput:unknown,appliedConfiguration:{state:o.ready?'ready':'waiting',observedAt:o.appliedAt,staleAfterMs:config.staleAfterMs,...(!o.ready?{reason:'application_stale'}:{})},result:unknown,evidence:unknown,pendingJobs:0,effectiveMode:'https_fallback'});const response=await request('/api/topology/ai-sync/readiness',report);assert.equal(response.accepted,true,'native_readiness_not_accepted');return {...o,nativeReadinessAccepted:true};}
async function start(raw){
 const allowed=['operation','httpsPort','stateDirectory','association','staleAfterMs','workerCertificate','workerKey','serverCa','calibrationVersions','includeMeasurementConfig'];assert(Object.keys(raw).every(key=>allowed.includes(key)));
 assert.equal(Object.keys(process.env).filter(key=>/TOKEN|SECRET|PASSWORD|CONNECTOR/i.test(key)).length,0);
 assert(Number.isInteger(raw.httpsPort)&&raw.httpsPort>0&&raw.httpsPort<65536);assert(Number.isSafeInteger(raw.staleAfterMs)&&raw.staleAfterMs>0);
 association=AiConnectorAssociationSchema.parse(raw.association);assert(association.enabled);assert(raw.includeMeasurementConfig===undefined||typeof raw.includeMeasurementConfig==='boolean','invalid_compiled_opt_in');config={httpsPort:raw.httpsPort,staleAfterMs:raw.staleAfterMs,includeMeasurementConfig:raw.includeMeasurementConfig===true};
 identity=credentials(raw.stateDirectory,raw.workerKey?{workerCertificate:raw.workerCertificate,workerKey:raw.workerKey,serverCa:raw.serverCa}:undefined);
 assert(Array.isArray(raw.calibrationVersions)&&raw.calibrationVersions.every(version=>version==='1'),'invalid_mock_capability');
 store=new ActiveConfig(path.join(raw.stateDirectory,'active-config.json'),association.tenantId,raw.calibrationVersions,config.includeMeasurementConfig);
 emit({kind:'ready',workerPid:process.pid,durableState:true,credentialProtection:'Windows DPAPI CurrentUser',receivedCursor:store.state.receivedCursor,appliedCursor:store.state.appliedCursor});
}
const input=readline.createInterface({input:process.stdin});
input.on('line',line=>{serial=serial.then(async()=>{const command=JSON.parse(line);if(!config){assert.equal(command.operation,'start');await start(command);return;}try{
 if(command.operation==='poll'||command.operation==='snapshot'){const data=await pull(command.origin,command.operation==='snapshot');emit({kind:'reply',id:command.id,data});}
 else if(command.operation==='observe')emit({kind:'reply',id:command.id,data:await reportReadiness()});
 else if(command.operation==='stop'){emit({kind:'closed'});input.close();process.stdin.destroy();}
 else throw Error('worker_command_invalid');
 }catch(error){emit({kind:'reply',id:command.id,error:{name:error.name,code:error.code??error.ownerCode??null,statusCode:error.statusCode??null,message:error.message.split('\n')[0]}});}
 }).catch(error=>{emit({kind:'fatal',error:{name:error.name,code:error.code??null,message:error.message.split('\n')[0]}});process.exitCode=1;input.close();process.stdin.destroy();});});
