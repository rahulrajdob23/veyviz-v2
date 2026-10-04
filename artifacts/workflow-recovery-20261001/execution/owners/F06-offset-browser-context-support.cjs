'use strict';
// Native intermediate owner/frozen-facts proof. This is not full Report generation/browser acceptance.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const mongoose=require('mongoose'),{firstValueFrom,timeout}=require('rxjs');
const {ClientProxyFactory,Transport}=require('@nestjs/microservices'),{SignJWT}=require('jose');
const r=require('../ai-sync/runtime.cjs');
exports.prepare=async({load,tenantId,runId,secret,cleanup})=>{
  const database='f06_context_'+runId.replaceAll('-','');assert(database.length<=63);
  const connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/'+database+'?replicaSet=workflowRecoveryLocal',{serverSelectionTimeoutMS:5000}).asPromise();
  cleanup.push(()=>connection.close());
  const sites=connection.model('F06Site',load('topology','models/site.model.js').SiteSchema);
  const cameras=connection.model('F06Camera',load('topology','models/camera.model.js').CameraSchema);
  await sites.create({tenantId,id:'owned-site',name:'Controlled F06 context site'});
  await cameras.create({tenantId,id:'owned-camera',cameraId:'controlled-local-camera',siteId:'owned-site',agentId:'controlled-agent',name:'Controlled F06 context camera',rtspUrl:'rtsp://fixture.invalid/not-opened'});
  const {TopologyDomainService}=load('topology','domains/topology/topology.service.js');
  const {TopologyDomainController}=load('topology','domains/topology/topology.controller.js');
  const {CamerasService}=load('topology','services/cameras.service.js'),{SitesService}=load('topology','services/sites.service.js');
  const {HttpRpcExceptionFilter}=load('topology','http-rpc-exception.filter.js');
  process.env.INTERNAL_SERVICE_TOKEN=secret;delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const port=await r.freePort(),owner=new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites));
  const app=await r.tcpOwner([TopologyDomainController],[{provide:TopologyDomainService,useValue:owner}],port,new HttpRpcExceptionFilter());cleanup.push(()=>app.close());
  const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port}});cleanup.push(()=>client.close());
  const dependency={send:(command,input)=>firstValueFrom(client.send({cmd:command},{...input,internalToken:secret}).pipe(timeout(10000)))};
  const {ReportSnapshotsService}=load('reports','services/report-snapshots.service.js');
  const {ReportRunSchema}=load('reports','models/report-run.model.js');
  const reportModel=connection.model('F06ReportRun',ReportRunSchema),snapshots=new ReportSnapshotsService(reportModel);
  const {readSiteReportFacts}=load('reports','services/report-site-facts.js');
  const joined=await require('./F06-joined-report-support.cjs').prepare({load,connection,tenantId,runId,cleanup,cameras,topologyPort:port,topologyClient:client});
  const iam=await require('./F06-offset-browser-support.cjs').prepareIdentity({connection,topologyPort:port,tenantId,cleanup});
  return {dependency,joined,iam,async verify({forensicsClient,caseRecords,createdFrom,createdTo,receipt,forensicsPort}){
    const scope={tenantId,siteId:'owned-site',cameraIds:['owned-camera'],from:createdFrom,to:createdTo};
    const jwt=await new SignJWT({tokenUse:'internal_service',tenantId,purpose:'forensics.report.site-summary',requestedBy:{sub:'controlled-report-owner',principalType:'user',principalIds:['controlled-report-owner']}})
      .setProtectedHeader({alg:'HS256'}).setIssuer('veyviz-api-gateway').setAudience('veyviz-forensics-service').setSubject('api-gateway').setIssuedAt().setExpirationTime('60s').sign(new TextEncoder().encode(secret));
    const observed=[];
    const facts=await readSiteReportFacts(scope,async(owner,command,input)=>{
      if(owner!=='forensics')throw Error('declared_unserved_'+owner);
      const value=await firstValueFrom(forensicsClient.send({cmd:command},{...input,internalToken:jwt}).pipe(timeout(10000)));observed.push(value);return value.data;
    });
    receipt.reportContextDiagnostics={scope,ownerReplies:observed,siteFacts:facts};
    const expected={searches_total:2,searches_completed:2,person_tasks_total:2,person_tasks_completed:2,person_tasks_completed_with_results:2,person_tasks_completed_without_results:0,result_count:2};
    assert.equal(facts.sources.forensics.status,'partial');for(const[k,v]of Object.entries(expected))assert.equal(facts.sources.forensics.metrics[k],v,k);
    const runIdValue='RPT-f06-context-'+runId;
    const frozen=await snapshots.freeze(tenantId,runIdValue,'controlled-f06-owner-facts', {siteFacts:facts});
    const serial=JSON.stringify(frozen.snapshot);for(const row of caseRecords)for(const value of [row.id,row.taskId,row.personId,row.personName])assert(!serial.includes(value),'report facts must exclude person/search/task identity');
    const cold=await mongoose.createConnection('mongodb://127.0.0.1:51469/'+database+'?replicaSet=workflowRecoveryLocal',{serverSelectionTimeoutMS:5000}).asPromise();
    try{const coldModel=cold.model('F06ReportRun',ReportRunSchema),coldSnapshots=new ReportSnapshotsService(coldModel);const reopened=await coldSnapshots.readRun(tenantId,runIdValue);assert.deepEqual(reopened.snapshot,frozen.snapshot);assert.equal(await coldModel.countDocuments({tenantId}),1);}
    finally{await cold.close();}
    receipt.reportContext={database,reportRunId:runIdValue,expected,ownerReplies:observed,siteFacts:facts,frozenSha256:crypto.createHash('sha256').update(serial).digest('hex'),limits:['Actual Reports owner fact mapper and insert-only snapshot API, not ReportsService generation/PDF/email or user navigation. Other source owners are explicitly unserved; no successful owner response is fabricated. Native initial Topology records are controlled input.']};
    receipt.checks.push({name:'native scoped Forensics outcomes admitted into actual Reports fact mapper and frozen cold snapshot without PII',passed:true});
    const generated=await joined.run({forensicsPort,caseRecords,receipt,snapshots,reportModel});
    const publicOwner=new(load('api-gateway','api/forensics/forensics.service.js').ForensicsService)();
    try{const principal={sub:iam.principals.siteUser,principalType:'user',principalIds:[iam.principals.siteUser]},record=caseRecords[0],status=await publicOwner.getStatus(record.id,tenantId,principal);
    assert.equal(status.items[0].personId,record.personId);assert.equal(status.items[0].personName,record.personName);assert.equal(status.items[0].taskId,record.taskId);
    const mediaPath=JSON.parse(new URL(status.items[0].recordingUrl,'http://127.0.0.1').searchParams.get('path')),media=await publicOwner.getEvidenceMetadata(record.id,mediaPath,tenantId,principal);assert.equal(media.bucket,joined.leaf.bucket);assert.equal(media.objectKey,joined.leaf.clipKey);receipt.authorizedPublicRead={searchId:record.id,item:status.items[0],media};receipt.checks.push({name:'native Gateway authorized Search projection and exact private recording evidence owner resolution',passed:true});
    }finally{publicOwner.client.close();}
    if(!process.argv.includes('--native-only'))await require('./F06-offset-browser-support.cjs').run({connection,tenantId,runId,iam,caseRecords,joined:generated,receipt});
  }};
};
