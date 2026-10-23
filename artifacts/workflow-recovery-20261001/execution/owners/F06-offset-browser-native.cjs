'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{Pool}=require('pg'),{SignJWT}=require('jose');
const {firstValueFrom,timeout}=require('rxjs'),{ClientProxyFactory,Transport}=require('@nestjs/microservices');
const r=require('../ai-sync/runtime.cjs');
const runId=randomUUID(),database=`f06_${runId.replaceAll('-','')}`,tenantId=`f06-${runId.slice(0,8)}`;
const cleanup=[],receipt={runId,database,tenantId,capturedAt:new Date().toISOString(),observations:[],checks:[],limits:[
  'Synthetic initial native search/task/source records are committed through the actual owner store. Callback principal and purpose JWT are controlled authenticated inputs.',
  'Actual Forensics TCP/domain normalization, transaction, public projection and cold raw PostgreSQL rows are authoritative. Secondary audit/realtime transport is explicitly unserved, not fabricated successful.',
  'Actual joined native and browser stages are retained separately. Synthetic identity, physical GCS input and Report File SDK leaf are declared; no automatic Alert association/cloud signer/recognition accuracy claim.'
]};
const hash=b=>createHash('sha256').update(b).digest('hex');
const approvedPairs=JSON.parse(fs.readFileSync(path.join(__dirname,'F06-offset-browser-approved-pairs.json'),'utf8'));

function custody(){const result={};for(const filename of Object.keys(require.cache)){const dist=path.relative(r.root,filename).replaceAll('\\','/');if(!/^(services|libs)\/[^/]+\/dist\/.*\.js$/.test(dist))continue;
  const source=dist.startsWith('services/reports/dist/services/reports/src/')?dist.replace('services/reports/dist/services/reports/src/','services/reports/src/').replace(/\.js$/,'.ts'):dist.replace('/dist/','/src/').replace(/\.js$/,'.ts');if(!fs.existsSync(path.join(r.root,source)))continue;
  assert(fs.statSync(filename).mtimeMs>=fs.statSync(path.join(r.root,source)).mtimeMs,`stale:${source}`);
  result[source]={sourceSha256:hash(fs.readFileSync(path.join(r.root,source))),dist,distSha256:hash(fs.readFileSync(filename))};}for(const[source,pair]of Object.entries(result))if(approvedPairs[source])assert.deepEqual(pair,approvedPairs[source],`unreviewed native pair:${source}`);return result;}
const load=(service,file)=>{const exports=service==='reports'?require(path.join(r.root,'services/reports/dist/services/reports/src',file)):r.product(service,file);const current=custody();for(const[s,pair]of Object.entries(current)){if(receipt.sourceDistBefore?.[s])assert.deepEqual(pair,receipt.sourceDistBefore[s]);else(receipt.sourceDistBefore??={})[s]=pair;}return exports;};
async function main(){try{
  require('./F06-offset-browser-support.cjs').prime();receipt.sourceDistBefore=custody();
  const {ForensicsDbService}=load('forensics','persistence/forensics-db.service.js');
  const {ForensicsStore}=load('forensics','services/forensics.store.js');
  const {ForensicsDomainService}=load('forensics','domains/forensics/forensics.service.js');
  const {ForensicsDomainController}=load('forensics','domains/forensics/forensics.controller.js');
  const {ForensicsOwnerFacade}=load('forensics','domains/forensics/forensics-owner.facade.js');
  const {HttpRpcExceptionFilter}=load('forensics','http-rpc-exception.filter.js');
  const secret=randomUUID()+randomUUID();
  for(const key of Object.keys(process.env))if(/^FORENSICS_(SERVICE|INTERNAL)_JWT_/.test(key))delete process.env[key];
  Object.assign(process.env,{FORENSICS_DB_HOST:'127.0.0.1',FORENSICS_DB_PORT:'51470',FORENSICS_DB_USER:'workflow_forensics',FORENSICS_DB_PASSWORD:'isolated-trust-fixture',
    FORENSICS_DB_NAME:database,FORENSICS_DB_SSLMODE:'disable',FORENSICS_RUN_MIGRATIONS:'true',FORENSICS_SERVICE_JWT_SECRET:secret,
    FORENSICS_CALLBACK_CLIENT_ID:'controlled-worker-client'});
  delete process.env.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON;
  const admin=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:'workflow_forensics_root',connectionTimeoutMillis:5000});
  try{await admin.query(`CREATE DATABASE "${database}"`);}finally{await admin.end();}
  const db=new ForensicsDbService();await db.onModuleInit();cleanup.push(()=>db.onModuleDestroy());
  const store=new ForensicsStore(db);
  const secondary=[];
  const contextProof=await require('./F06-offset-browser-context-support.cjs').prepare({load,tenantId,runId,secret,cleanup});
  const facade=new ForensicsOwnerFacade({send(command,input){if(command==='iam.allowed_cameras.resolve')return contextProof.iam.rpc(command,input.body,input.tenantId);secondary.push(command);return Promise.reject(Error('declared_unserved_secondary'));}});
  const domain=new ForensicsDomainService(store,undefined,undefined,facade,undefined,undefined,undefined,undefined,contextProof.dependency);
  const port=await r.freePort(),app=await r.tcpOwner([ForensicsDomainController],[{provide:ForensicsDomainService,useValue:domain}],port,new HttpRpcExceptionFilter());
  cleanup.push(()=>app.close());
  const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port}});cleanup.push(()=>client.close());
  const callback=async body=>{const jwt=await new SignJWT({tokenUse:'internal_service',tenantId,purpose:'forensics.callbacks.ingest',requestedBy:{sub:'controlled-worker-client',principalType:'client',principalIds:['controlled-worker-client']}})
    .setProtectedHeader({alg:'HS256'}).setIssuer('veyviz-api-gateway').setAudience('veyviz-forensics-service').setSubject('api-gateway').setIssuedAt().setExpirationTime('60s').sign(new TextEncoder().encode(secret));
    return firstValueFrom(client.send({cmd:'forensics.callbacks.ingest'},{tenantId,internalToken:jwt,body}).pipe(timeout(10000)));};
  const caseRecords=[];
  for(const suppliedName of [false,true]){
    const id=randomUUID(),taskId=randomUUID(),personId=`person-${suppliedName?'explicit':'omitted'}`,personName=`Controlled ${personId}`;
    const now=new Date().toISOString(),from='2026-10-02T00:00:00.000Z',to='2026-10-02T00:00:16.470Z';
    const source={type:'recording',recordingId:'owned-recording',cameraId:'owned-camera',siteId:'owned-site',zoneId:'owned-zone',
      url:contextProof.joined.leaf.clipUrl,recordingInterval:{from,to,basis:'recordings_owner'}};
    await store.saveSearch({id,tenantId,status:'queued',createdAt:now,updatedAt:now,source,
      people:[{personId,personName,faceUrl:'https://fixture.invalid/owned-face.png'}],
      tasks:[{taskId,personId,personName,status:'queued',internalStatus:'submitted',submittedAt:now,updatedAt:now,results:[]}],results:[],errors:[]});
    const result={id:`${taskId}:result`,personId,cameraId:source.cameraId,siteId:source.siteId,zoneId:source.zoneId,
      capturedAt:'2026-10-02T00:00:05.000Z',confidence:0.9,frameUrl:contextProof.joined.leaf.frameUrl,recordingUrl:source.url,recordingId:source.recordingId,
      ...(suppliedName?{personName}:{})};
    const body={searchId:id,taskId,job_id:'f06-worker-'+taskId,status:'done',results:[result]};
    const response=await callback(body),saved=await store.getSearch(tenantId,id);
    receipt.observations.push({suppliedName,searchId:id,taskId,expected:{personId,personName,source},
      callbackInput:body,publicItems:response.data.items,nativeTask:saved.tasks[0],nativeResults:saved.results,
      nativeCallback:saved.callbackEvents});
    assert.equal(saved.results[0].personId,personId);assert.equal(saved.results[0].taskId,taskId);
    const rowsBefore=(await db.query('SELECT * FROM forensics_results WHERE tenant_id=$1 AND search_id=$2 ORDER BY result_row_id',[tenantId,id])).rows;
    await callback(body);assert.deepEqual((await db.query('SELECT * FROM forensics_results WHERE tenant_id=$1 AND search_id=$2 ORDER BY result_row_id',[tenantId,id])).rows,rowsBefore);
    caseRecords.push({id,taskId,personId,personName});
  }
  await contextProof.verify({forensicsClient:client,caseRecords,createdFrom:Date.parse(receipt.capturedAt),createdTo:Date.now()+1,receipt,forensicsPort:port});
  const sql={searches:'SELECT * FROM forensics_searches WHERE tenant_id=$1 ORDER BY search_id',tasks:'SELECT * FROM forensics_search_tasks WHERE tenant_id=$1 ORDER BY task_id',
    results:'SELECT * FROM forensics_results WHERE tenant_id=$1 ORDER BY result_row_id',callbacks:'SELECT * FROM forensics_callback_events WHERE tenant_id=$1 ORDER BY event_id',audit:'SELECT * FROM forensics_audit_events WHERE tenant_id=$1 ORDER BY audit_id'};
  const before={};for(const[key,query]of Object.entries(sql))before[key]=(await db.query(query,[tenantId])).rows;
  const cold=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database,connectionTimeoutMillis:5000});
  try{await cold.query('BEGIN READ ONLY');for(const[key,query]of Object.entries(sql))assert.deepEqual((await cold.query(query,[tenantId])).rows,before[key]);await cold.query('COMMIT');}
  finally{await cold.end();}
  receipt.cold=Object.fromEntries(Object.entries(before).map(([key,rows])=>[key,{count:rows.length,sha256:hash(JSON.stringify(rows))}]));
  receipt.checks.push({name:'exact result personId/taskId plus duplicate no-extra-result and independent whole cold rows',passed:true});
  receipt.secondaryUnservedCommands=secondary;
  const failed=receipt.observations.filter(row=>row.nativeResults[0].personName!==row.expected.personName);
  receipt.checks.push({name:'omitted worker name resolves the authoritative committed search person name',passed:failed.length===0});
  receipt.sourceDistAfter=custody();assert.deepEqual(receipt.sourceDistAfter,receipt.sourceDistBefore);
  receipt.status=failed.length?'reproduced_gap':'passed';if(failed.length)process.exitCode=1;
}catch(error){receipt.status='fixture_or_runtime_failure';receipt.error=r.safeError(error);process.exitCode=1;}
finally{receipt.cleanupErrors=[];for(const close of cleanup.reverse())try{await r.deadline(Promise.resolve().then(close),'cleanup',10000);}catch(error){receipt.cleanupErrors.push(r.safeError(error));process.exitCode=1;}
  receipt.closedAt=new Date().toISOString();receipt.driverSha256=hash(fs.readFileSync(__filename));const output=path.join(__dirname,`F06-offset-browser-native-${receipt.capturedAt.replaceAll(':','-')}-${runId}.json`);
  fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({output,status:receipt.status,checks:receipt.checks,error:receipt.error,cleanupErrors:receipt.cleanupErrors}));}}
main();
