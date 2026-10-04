'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto');
const r=require('../lpr-effects/runtime.cjs'),{ConfigService}=require('@nestjs/config');
const {DeliveryOutboxService}=r.product('alerts','services/delivery-outbox.service');
const {NotificationService}=r.product('alerts','notification.service');
const {DeliveryJobSchema}=r.product('alerts','models/delivery-job.model');
const {DeliveryAttemptSchema}=r.product('alerts','models/delivery-attempt.model');
const id=r.randomUUID(),dbName='workflow_n03_'+id.replaceAll('-',''),tenantId='n03-'+id;
const hash=p=>crypto.createHash('sha256').update(r.fs.readFileSync(p)).digest('hex');
const pins=Object.keys(require.cache).filter(p=>p.startsWith(r.root)&&/[\\/]dist[\\/].*\.js$/.test(p)).flatMap(dist=>{
 const source=dist.replace(/[\\/]dist[\\/]/,'/src/').replace(/\.js$/,'.ts');
 return r.fs.existsSync(source)?[{source,dist,sourceSha256:hash(source),distSha256:hash(dist)}]:[];
});
const checks=[],requests=[],cases=[];let conn,cold,server,worker,mode='healthy';
const normalized=value=>JSON.parse(JSON.stringify(value));
async function waitFor(work,label){const end=Date.now()+10000;while(Date.now()<end){const value=await work();if(value)return value;await new Promise(resolve=>setTimeout(resolve,25));}throw new Error(label+' timed out');}
(async()=>{
 try{
  conn=await r.connection(dbName);const jobs=conn.model('DeliveryJob',DeliveryJobSchema),attempts=conn.model('DeliveryAttempt',DeliveryAttemptSchema);
  await Promise.all([jobs.init(),attempts.init()]);
  server=http.createServer((req,res)=>{let body='';req.on('data',chunk=>{body+=chunk;if(body.length>65536)req.destroy();});req.on('end',()=>{
   assert.equal(req.method,'POST');assert(requests.length<40);const parsed=JSON.parse(body);
   requests.push({mode,campaignName:parsed.campaignName,templateParams:parsed.templateParams,at:new Date().toISOString()});
   if(mode==='network'){req.socket.destroy();return;}if(mode==='timeout')return;
   res.setHeader('content-type','application/json');res.statusCode=mode==='healthy'?200:Number(mode);
   res.end(JSON.stringify(mode==='healthy'?{id:'local-receipt-'+requests.length}:{error:{code:'fixture_rejection',message:'Isolated failure'}}));
  });});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const values={ALERTS_WHATSAPP_PROVIDER:'aisensy',ALERTS_EMAIL_ENABLED:'false',AISENSY_DRY_RUN:'false',AISENSY_API_CAMPAIGN_KEY:'synthetic-local-only',AISENSY_API_BASE_URL:'http://127.0.0.1:'+server.address().port,AISENSY_REQUEST_TIMEOUT_MS:'1000'};
  const config=new ConfigService();config.get=key=>values[key];const adapter=new NotificationService(config).createAisensyWhatsappAdapter();
  worker=new DeliveryOutboxService(jobs,attempts);
  const input=label=>({tenantId,sourceDomain:'alerts',sourceId:label,recipient:'+10000000000',channel:'whatsapp',provider:'aisensy',idempotencyKey:'fixture:'+label,...(label==='failure-default503'?{}:{maxAttempts:3}),payload:{destination:'10000000000',campaignName:label,templateParams:['Original isolated context']}});
  for(const fault of ['408','429','500','503','400','401','403','404','network','timeout','default503']){
   mode=fault==='default503'?'503':fault;const beforeRequests=requests.length,label='failure-'+fault;
   const created=await worker.enqueueAndSend(input(label),adapter);
   let job=await waitFor(async()=>{const row=await jobs.findById(created._id).lean();return row&&['retry_scheduled','retry_dead'].includes(row.status)?row:null;},label);
   const transient=['408','429','500','503','default503'].includes(fault),unknown=['network','timeout'].includes(fault),limit=fault==='default503'?5:3;
   assert.equal(job.maxAttempts,limit);
   assert.equal(job.attemptCount,1);assert.equal(job.status,transient?'retry_scheduled':'retry_dead');assert.equal(job.providerAcceptanceState,unknown?'indeterminate':'rejected');
   const snapshots=[normalized(job)];
   if(transient){
    assert.equal(new Date(job.retryAfter)-new Date(job.lastAttemptAt),30000);
    assert.equal((await worker.processDueJobs(new Date(new Date(job.retryAfter).getTime()-1))).processed,0);assert.equal(requests.length,beforeRequests+1);
    for(let number=2;number<=limit;number++){
     if(number===limit&&!['408','default503'].includes(fault))mode='healthy';
     await worker.processDueJobs(new Date(job.retryAfter));job=await jobs.findById(created._id).lean();assert.equal(job.attemptCount,number);
     const terminal=number===limit;assert.equal(job.status,terminal?(['408','default503'].includes(fault)?'retry_dead':'sent'):'retry_scheduled');
     if(!terminal)assert.equal(new Date(job.retryAfter)-new Date(job.lastAttemptAt),30000*2**(number-1));
     else assert.equal(job.providerAcceptanceState,['408','default503'].includes(fault)?'rejected':'accepted');
     snapshots.push(normalized(job));
    }
   }
   const requestsAtTerminal=requests.length;await worker.processDueJobs(new Date(Date.now()+3600000));assert.equal(requests.length,requestsAtTerminal);
   const publicRows=await worker.listForTenant({tenantId,sourceId:label});assert.equal(publicRows.length,1);if(unknown)assert.equal(publicRows[0].state,'unknown');
   assert.equal(await attempts.countDocuments({deliveryJobId:String(created._id)}),transient?limit:1);
   cases.push({fault,snapshots,publicRows,physicalRequests:requests.length-beforeRequests});checks.push({name:label,passed:true});
  }
  const original={jobs:normalized(await jobs.find({tenantId}).sort({sourceId:1}).lean()),attempts:normalized(await attempts.find({tenantId}).sort({sourceId:1,attemptNumber:1}).lean())};
  cold=await r.connection(dbName);const coldJobs=cold.model('DeliveryJob',DeliveryJobSchema),coldAttempts=cold.model('DeliveryAttempt',DeliveryAttemptSchema);
  const independent={jobs:normalized(await coldJobs.find({tenantId}).sort({sourceId:1}).lean()),attempts:normalized(await coldAttempts.find({tenantId}).sort({sourceId:1,attemptNumber:1}).lean())};assert.deepEqual(independent,original);checks.push({name:'independent complete native cold rows',passed:true});
  for(const pin of pins){assert.equal(hash(pin.source),pin.sourceSha256);assert.equal(hash(pin.dist),pin.distSha256);}
  cases.push({independent});
 }catch(error){cases.push({error:r.safeError(error)});process.exitCode=1;}
 finally{
  worker?.onModuleDestroy();server?.closeAllConnections();if(server)await new Promise(resolve=>server.close(resolve));if(cold)await cold.close();if(conn)await conn.close();
  const artifact='N03-native-default-attempt-bound-'+new Date().toISOString().replaceAll(':','-')+'-'+id+'.json';
  const receipt={capturedAt:new Date().toISOString(),completed:checks.length===12&&checks.every(x=>x.passed),dbName,tenantId,checks,cases,requests,pins,fixtureSha256:hash(__filename),limits:'Native NotificationService/AiSensy adapter and supported durable outbox enqueue/drain/list with real Mongo, capped loopback HTTP only. Explicit due-drain clock inputs exercise30s/60s/120s/240s intervals and default five-attempt ceiling without waiting real minutes. No provider account, human browser, full N03 acceptance or external sends.'};
  r.fs.writeFileSync(r.path.join(__dirname,artifact),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({artifact,completed:receipt.completed,checks,physicalRequests:requests.length,pins:pins.length}));
 }
})().catch(error=>{console.error(r.safeError(error));process.exitCode=1;});
