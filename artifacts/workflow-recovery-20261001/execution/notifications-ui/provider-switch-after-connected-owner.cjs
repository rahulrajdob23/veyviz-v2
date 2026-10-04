'use strict';
// Actual notification owner/outbox; external vendor HTTP acceptance/failure is a capped loopback leaf.
const assert = require('node:assert/strict'), http = require('node:http');
const {createHash} = require('node:crypto');
const r = require('../lpr-effects/runtime.cjs');
const {ConfigService} = require('@nestjs/config');
const {NotificationService} = r.product('alerts','notification.service');
const {DeliveryOutboxService} = r.product('alerts','services/delivery-outbox.service');
const {NotificationRoutingService} = r.product('alerts','services/notification-routing.service');
const {DeliveryJobSchema} = r.product('alerts','models/delivery-job.model');
const {DeliveryAttemptSchema} = r.product('alerts','models/delivery-attempt.model');
const {NotificationRoutingSchema} = r.product('alerts','models/notification-routing.model');
const {AlertTypeSchema} = r.product('alerts','models/alert-type.model');
const nativeFetch=global.fetch, digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fileHash=file=>createHash('sha256').update(r.fs.readFileSync(file)).digest('hex');
const reviewedSourceHashes={
  "services/alerts/src/notification.service.ts": "25073e2abde10b5cfdc7c5ba66c8ebbf0b77e91c6c6a6e1c47107bd52531e51a",
  "services/alerts/src/notification.service.spec.ts": "8f94ca94aaaf97c81755ce347f36d1d4320196bcae69c31cfea7b373e4b1ef34",
  "services/alerts/src/services/delivery-outbox.service.ts": "7c8f455b8c333a01ccec51087d6b450942efa031f2e1e3dd26c0f1865fb688a8",
  "services/alerts/src/services/delivery-outbox.service.spec.ts": "df2256f89529d5754010a3df67e67a994a09379275682e5de97a9fddf618b9a8"
};
const reviewedDistHashes={
  "services/alerts/dist/notification.service.js": "93fde3bde2ed5719a3fb5f4b4764b063c00d9f193a5faf7c8bf1c0706077d0eb",
  "services/alerts/dist/services/delivery-outbox.service.js": "e672aebe9196e9e32a7358af4517d3bc225b770ee8d3319272c9cb9b3eecb062"
};
const priorName='meta-callback-connected-owner-2026-10-02T17-46-32.306Z-bc02ec9f-066d-4182-bead-9f7c6e1b10a9.json';
const oldContact='+10000000000',newContact='+10000000001',snapshot='https://storage.googleapis.com/workflow-synthetic/snapshot.jpg';
async function main(){
  const runId=r.randomUUID(),checks=[],cases=[],physical=[],connections=[],workers=[];
  let server,failure,stage='preflight',initialPins,initialDriver,initialNotes,sourceHashesStable=false;
  const capturePins=()=>{
    const prior=JSON.parse(r.fs.readFileSync(r.path.join(__dirname,priorName),'utf8'));
    const pins={};
    for(const [relative,hash] of Object.entries(prior.sourcePins)){
      const file=r.path.join(r.root,relative);const expected=reviewedSourceHashes[relative]??reviewedDistHashes[relative]??hash;assert.equal(fileHash(file),expected,`changed prior native pin:${relative}`);pins[relative]=expected;
      if(/^services\/[^/]+\/dist\/.+\.js$/.test(relative)){
        const source=file.replace(/[\\/]dist[\\/]/,'/src/').replace(/\.js$/,'.ts');
        assert(r.fs.statSync(file).mtimeMs>=r.fs.statSync(source).mtimeMs,`stale native compiled owner:${relative}`);
      }
    }
    for(const file of Object.keys(require.cache)){
      const relative=r.path.relative(r.root,file).replaceAll('\\','/');
      if(!/^services\/[^/]+\/dist\/.+\.js$/.test(relative))continue;
      const source=relative.replace('/dist/','/src/').replace(/\.js$/,'.ts');
      assert(r.fs.statSync(file).mtimeMs>=r.fs.statSync(r.path.join(r.root,source)).mtimeMs,`stale loaded owner:${relative}`);
      pins[relative]=fileHash(file);pins[source]=fileHash(r.path.join(r.root,source));
    }
    return pins;
  };
  const check=(name,action)=>{try{checks.push({name,status:'pass',actual:action()});}catch(error){checks.push({name,status:'failed',error:r.safeError(error)});}};
  const wait=async(predicate,label)=>{const end=Date.now()+5000;while(Date.now()<end){if(await predicate())return;await new Promise(ok=>setTimeout(ok,20));}throw Error(`deadline:${label}`);};
  const settle=worker=>wait(()=>!worker.draining&&!worker.drainRequested,'native-worker-settle');
  const modelSet=conn=>({jobs:conn.model('DeliveryJob',DeliveryJobSchema),attempts:conn.model('DeliveryAttempt',DeliveryAttemptSchema),routing:conn.model('NotificationRouting',NotificationRoutingSchema),types:conn.model('AlertType',AlertTypeSchema)});
  const save=()=>{
    const capturedAt=new Date().toISOString(),name=`provider-switch-after-connected-${capturedAt.replaceAll(':','-')}-${runId}.json`;
    const proof={capturedAt,runId,completed:!failure&&checks.length>0&&checks.every(x=>x.status==='pass'),stage,checks,cases,physical,failure,hashes:initialPins,driverSha256:initialDriver,notesSha256:initialNotes,sourceHashesStable,fixturesRetained:true,limitations:[
      'NotificationService constructor/config/routing and durable Mongo enqueue/claim/retry/recovery are actual. AlertEvent is a synthetic notification owner input, not native Alert source creation/full N01 or human configuration auth proof.',
      'Only external Meta/AiSensy/snapshot fetches and the genuine Twilio RequestClient axios HTTP leaf are redirected to capped loopback receivers. Native adapter payload, credential validation, public-host snapshot validation and durable provider receipt parsing are unchanged. Vendor acceptance/error JSON is fixture input, not a product reply. Actual Twilio SDK URL/form construction/error/receipt parsing is unchanged; native getter instrumentation only attaches the exact known-URL loopback transport after real client creation.',
      'Provider selection is process configuration captured by a new native owner constructor; recipient address-book changes use actual routing.setSettings. The source event notifications and queued recipient/provider/template remain immutable; retries never substitute new contacts.',
      'Abandoned claims are actual native claim calls followed by cold owner recreation with explicit future lease time. No physical process kill, provider call after claim, completed row seeding, manual adapter registration, external sends or full N08 acceptance.',
    ]};
    r.fs.writeFileSync(r.path.join(__dirname,name),JSON.stringify(proof,null,2));console.log(JSON.stringify({artifact:name,completed:proof.completed,checks,failure},null,2));if(!proof.completed)process.exitCode=1;
  };
  const watchdog=setTimeout(()=>{failure={name:'Error',message:'180-second owned runner watchdog'};save();process.exit(1);},180000);
  try{
    process.env.NOTIFICATION_DELIVERY_WORKER_INTERVAL_MS='100';
    initialPins=capturePins();initialDriver=fileHash(__filename);initialNotes=fileHash(r.path.join(__dirname,'PROVIDER-SWITCH-AFTER-CONNECTED-PREPARED.md'));
    const jpeg=r.fs.readFileSync(r.path.join(__dirname,'../face-connected-ui/pg-recovery-native-journey-20261002/pg-recovery-synthetic-face.jpg'));
    let active,requests=0;
    server=http.createServer((req,res)=>{const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>{
      if(++requests>96||physical.length>=32){res.statusCode=429;res.end('{}');return;}
      if(req.url==='/snapshot'){res.setHeader('content-type','image/jpeg');res.end(jpeg);return;}
      res.setHeader('content-type','application/json');
      if(req.url==='/media'){res.end(JSON.stringify({id:`fixture-media-${runId}`}));return;}
      const rawBody=Buffer.concat(chunks).toString();
      const body=req.url==='/twilio'?Object.fromEntries(new URLSearchParams(rawBody)):JSON.parse(rawBody),provider=req.url==='/messages'?'meta':req.url==='/twilio'?'twilio':'aisensy';
      const destination=provider==='meta'?body.to:provider==='twilio'?body.To.replace(/^whatsapp:\+/, ''):body.destination;
      physical.push({caseId:active.caseId,phase:active.phase,provider,destination,payloadHash:digest(provider==='meta'?body:{...body,apiKey:undefined}),template:provider==='meta'?body.template.name:provider==='twilio'?'native-message-body':body.campaignName});
      if(active.phase==='initial-refusal'){res.statusCode=503;res.end(JSON.stringify(provider==='twilio'?{message:'Controlled temporary provider refusal',status:503,code:20503}:{error:{message:'Controlled temporary provider refusal'}}));return;}
      res.end(JSON.stringify(provider==='meta'?{messages:[{id:`fixture-meta-${physical.length}` }]}:provider==='twilio'?{sid:`SM${physical.length.toString().padStart(32,'0')}`}:{id:`fixture-aisensy-${physical.length}`}));
    });});
    await new Promise((ok,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',ok);});const sink=`http://127.0.0.1:${server.address().port}`;
    global.fetch=(url,init)=>{const u=new URL(String(url));
      if(u.hostname==='graph.facebook.com'&&/^\/v26\.0\/1234567890\/(media|messages)$/.test(u.pathname))return nativeFetch(`${sink}/${u.pathname.split('/').at(-1)}`,init);
      if(u.hostname==='backend.aisensy.com'&&u.pathname==='/campaign/t1/api/v2')return nativeFetch(`${sink}/aisensy`,init);
      if(String(url)===snapshot)return nativeFetch(`${sink}/snapshot`,init);
      throw Error('External fixture HTTP refused');
    };
    const config=provider=>new ConfigService({ALERTS_WHATSAPP_PROVIDER:provider,ALERTS_EMAIL_ENABLED:'false',AISENSY_DRY_RUN:'false',AISENSY_API_CAMPAIGN_KEY:'synthetic-loopback-only',META_WHATSAPP_TOKEN:'synthetic-loopback-only',META_PHONE_NUMBER_ID:'1234567890',ALERT_SNAPSHOT_ALLOWED_HOSTS:'storage.googleapis.com',ATTACH_IMAGE:'true',TWILIO_ACCOUNT_SID:'AC00000000000000000000000000000000',TWILIO_AUTH_TOKEN:'synthetic-loopback-only',TWILIO_WHATSAPP_FROM:'whatsapp:+10000000002'});
    const installTwilioTransport=owner=>{
      const get=owner.getTwilioClient.bind(owner);
      const install=client=>{if(!client||client.httpClient.fixtureTransportInstalled)return client;
        client.httpClient.fixtureTransportInstalled=true;
        client.httpClient.axios=async options=>{
          assert.equal(options.url,'https://api.twilio.com/2010-04-01/Accounts/AC00000000000000000000000000000000/Messages.json');
          const response=await nativeFetch(`${sink}/twilio`,{method:options.method,headers:{'content-type':'application/x-www-form-urlencoded'},body:options.data});
          return{status:response.status,data:await response.text(),headers:Object.fromEntries(response.headers)};
        };return client;
      };
      install(owner.twilioClient);owner.getTwilioClient=()=>install(get());
    };
    for(const vector of [{old:'aisensy',next:'meta',claim:false},{old:'meta',next:'aisensy',claim:false},{old:'aisensy',next:'meta',claim:true},{old:'meta',next:'aisensy',claim:true},{old:'aisensy',next:'disabled',claim:false},{old:'meta',next:'disabled',claim:false},{old:'aisensy',next:'disabled',claim:true},{old:'meta',next:'disabled',claim:true},{old:'twilio',next:'meta',claim:false},{old:'twilio',next:'disabled',claim:false}]){
      const caseId=`${vector.old}-to-${vector.next}-${vector.claim?'abandoned-claim':'queued'}`,id=r.randomUUID(),dbName=`workflow_provider_${id.replaceAll('-','')}`,tenantId=`fixture-${id}`;
      assert(dbName.length<=63);active={caseId,phase:'initial-refusal'};stage=caseId;
      const row={caseId,dbName,tenantId,vector};cases.push(row);
      const conn=await r.connection(dbName);connections.push(conn);const m=modelSet(conn);await r.deadline(Promise.all(Object.values(m).map(x=>x.init())),'native-indexes');
      const oldWorker=new DeliveryOutboxService(m.jobs,m.attempts);workers.push(oldWorker);const routing=new NotificationRoutingService(m.routing,m.types);
      const settingsBefore=await routing.setSettings(tenantId,{recipients:[{id:'old',label:'Original recipient',channel:'whatsapp',contact:oldContact}]});

      const oldOwner=new NotificationService(config(vector.old),oldWorker,routing);installTwilioTransport(oldOwner);
      oldWorker.onModuleInit();
      const alert={id:`source-${id}`,tenantId,type:'intrusion',severity:'critical',message:'Synthetic owned notification intent',deviceId:'camera-owned',createdAt:new Date().toISOString(),snapshotUrl:snapshot,payload:{cameraName:'Original camera',siteName:'Original site'},notifications:{whatsapp:[oldContact],email:[]}};
      const sourceHash=digest(alert);await oldOwner.notify(alert);
      await wait(async()=>{const job=await m.jobs.findOne({tenantId,sourceId:alert.id}).lean();row.initialObserved=job;return job&&job.status==='retry_scheduled';},'native-initial-provider-refusal');await settle(oldWorker);
      const queued=await m.jobs.findOne({tenantId,sourceId:alert.id}).lean();assert(queued);assert.equal(queued.status,'retry_scheduled');assert.equal(queued.provider,vector.old);
      const originalPayload=digest(queued.payload),originalSummary=digest(queued.payloadSummary);
      const settingsAfter=await routing.setSettings(tenantId,{recipients:[{id:'new',label:'Replacement recipient',channel:'whatsapp',contact:newContact}]});
      let claim;
      if(vector.claim){claim=await oldWorker.claimDueJob(oldWorker.adapters.get(`whatsapp:${vector.old}`),new Date(new Date(queued.retryAfter).getTime()+1));assert.equal(String(claim._id),String(queued._id));assert.equal(claim.status,'sending');}
      oldWorker.onModuleDestroy();await settle(oldWorker);
      const cold=await r.connection(dbName);connections.push(cold);const cm=modelSet(cold),coldRouting=new NotificationRoutingService(cm.routing,cm.types),newWorker=new DeliveryOutboxService(cm.jobs,cm.attempts);workers.push(newWorker);
      active.phase='cold-recovery';const newOwner=new NotificationService(config(vector.next),newWorker,coldRouting);installTwilioTransport(newOwner);newWorker.onModuleInit();await settle(newWorker);
      const registration=[...newWorker.adapters.keys()];
      if(vector.claim)await newWorker.processDueJobs(new Date(new Date(claim.claimExpiresAt).getTime()+1));
      else{await newWorker.retryForTenant({tenantId,sourceId:alert.id});await settle(newWorker);await newWorker.processDueJobs();}
      await settle(newWorker);const recovered=await cm.jobs.findById(queued._id).lean();
      const casePhysical=()=>physical.filter(x=>x.caseId===caseId),recoveryPhysical=casePhysical().filter(x=>x.phase==='cold-recovery');
      Object.assign(row,{settingsBefore,settingsAfter,coldSettings:await coldRouting.getSettings(tenantId),sourceHash,sourceHashAfter:digest(alert),original:{jobId:String(queued._id),provider:queued.provider,recipientHash:queued.recipientHash,recipientLabel:queued.recipientLabel,payloadHash:originalPayload,payloadSummaryHash:originalSummary},claim:claim?{jobId:String(claim._id),status:claim.status,claimExpiresAt:claim.claimExpiresAt,attemptCount:claim.attemptCount}:undefined,registeredAdapters:registration,recovered,providerCalls:casePhysical(),attempts:await cm.attempts.find({deliveryJobId:String(queued._id)}).lean()});
      check(`${caseId}: recipient/provider/source snapshot remains exact; no unintended fanout`,()=>{assert.equal(recovered.provider,vector.old);assert.equal(recovered.recipientHash,queued.recipientHash);assert.equal(recovered.recipientLabel,queued.recipientLabel);assert.equal(digest(recovered.payloadSummary),originalSummary);if(recovered.payload)assert.equal(digest(recovered.payload),originalPayload);assert.equal(digest(alert),sourceHash);assert.equal(row.coldSettings.recipients.filter(x=>x.contact===newContact).length,1);assert(recoveryPhysical.every(x=>x.destination==='10000000000'));return{provider:recovered.provider,state:recovered.status,originalRecipientHash:true,sourceUnchanged:true,physical:recoveryPhysical.length};});
      check(`${caseId}: native new-owner registry can process/recover original provider`,()=>{if(vector.claim){assert.equal(recovered.providerAcceptanceState,'indeterminate');assert.equal(recovered.status,'retry_dead');assert.equal(recoveryPhysical.length,0);}else if(vector.next==='disabled'){assert.equal(recovered.providerAcceptanceState,'rejected');assert.equal(recovered.status,'retry_dead');assert.match(recovered.failureReason,/WhatsApp delivery disabled/);assert.equal(recoveryPhysical.length,0);}else{assert.equal(recovered.providerAcceptanceState,'accepted');assert.equal(recovered.status,'sent');assert.equal(recoveryPhysical.length,1);assert.equal(recoveryPhysical[0].provider,vector.old);}return{registeredAdapters:registration,state:recovered.status,acceptance:recovered.providerAcceptanceState};});
      // Positive selected-provider control is a different source/recipient, never a retry fanout.
      active.phase='new-selected-provider';await newOwner.notify({...alert,id:`fresh-${id}`,notifications:{whatsapp:[newContact],email:[]}});
      if(vector.next!=='disabled')await wait(async()=>{const job=await cm.jobs.findOne({tenantId,sourceId:`fresh-${id}`}).lean();row.freshObserved=job;return job&&['sent','retry_dead','failed'].includes(job.status);},'native-fresh-provider-settle');await settle(newWorker);
      const fresh=await cm.jobs.findOne({tenantId,sourceId:`fresh-${id}`}).lean();row.fresh=fresh;row.providerCalls=casePhysical();
      check(`${caseId}: newly selected provider works for only newly configured recipient`,()=>{const calls=casePhysical().filter(x=>x.phase==='new-selected-provider');if(vector.next==='disabled'){assert.equal(fresh,null);assert.equal(calls.length,0);return{newProvider:'disabled',newJobs:0,physical:0};}assert.equal(fresh.provider,vector.next);assert.equal(fresh.providerAcceptanceState,'accepted');assert.equal(calls.length,1);assert.equal(calls[0].provider,vector.next);assert.equal(calls[0].destination,'10000000001');return{newProvider:fresh.provider,acceptance:fresh.providerAcceptanceState,physical:1};});
      const beforeReplay=casePhysical().length;active.phase='original-source-replay';await newOwner.notify(alert);await settle(newWorker);
      check(`${caseId}: source replay preserves one original job and never adds recipients`,()=>{assert.equal(casePhysical().length,beforeReplay);assert.equal(digest(alert),sourceHash);return{sameSourceId:alert.id,physicalUnchanged:true};});
      row.providerCalls=casePhysical();
      row.originalSourceRows=await cm.jobs.find({tenantId,sourceId:alert.id}).lean();
      check(`${caseId}: cold unchanged source keeps one native delivery job across provider switch`,()=>{assert.equal(row.originalSourceRows.length,1);return{jobs:row.originalSourceRows.length};});
      newWorker.onModuleDestroy();await settle(newWorker);
    }
    const beforeReceiptName='provider-switch-connected-2026-10-02T18-27-08.247Z-35fbb888-ef2e-4171-be44-edb68dee0bb3.json';
    const beforeReceipt=JSON.parse(r.fs.readFileSync(r.path.join(__dirname,beforeReceiptName),'utf8'));
    for(const legacyCase of ['aisensy-to-disabled-queued','meta-to-disabled-queued']){
      stage=`legacy-${legacyCase}`;active={caseId:stage,phase:'legacy-original-job'};
      const prior=beforeReceipt.cases.find(x=>x.caseId===legacyCase),conn=await r.connection(prior.dbName);connections.push(conn);
      const m=modelSet(conn),worker=new DeliveryOutboxService(m.jobs,m.attempts);workers.push(worker);
      const original=await m.jobs.findById(prior.original.jobId).lean();assert(original);
      assert.equal(original.recipientHash,prior.original.recipientHash);assert.equal(original.idempotencyKey,prior.originalSourceRows[0].idempotencyKey);
      const owner=new NotificationService(config(legacyCase.startsWith('aisensy')?'meta':'aisensy'),worker,new NotificationRoutingService(m.routing,m.types));installTwilioTransport(owner);
      worker.onModuleInit();
      const adapter=legacyCase.startsWith('aisensy')?owner.createMetaWhatsappAdapter():owner.createAisensyWhatsappAdapter();
      const result=await worker.enqueueAndSend({tenantId:prior.tenantId,sourceDomain:'alerts',sourceId:original.sourceId,recipient:legacyCase.startsWith('aisensy')?'10000000000':'whatsapp:+10000000000',channel:'whatsapp',provider:adapter.provider,idempotencyKey:'different-caller-key',payload:{destination:'10000000000'}},adapter);
      await wait(async()=>{const row=await m.jobs.findById(original._id).lean();return row.status==='sent';},'legacy-native-original-send');await settle(worker);
      const cold=await r.connection(prior.dbName);connections.push(cold);const cm=modelSet(cold),rows=await cm.jobs.find({tenantId:prior.tenantId,sourceId:original.sourceId}).lean(),final=rows.find(x=>String(x._id)===String(original._id));
      const row={caseId:stage,dbName:prior.dbName,tenantId:prior.tenantId,retainedNativeBeforeReceipt:beforeReceiptName,original,result,final,rows,providerCalls:physical.filter(x=>x.caseId===stage)};cases.push(row);
      check(`${stage}: actual old-format row remains same ID/hash/key/provider without creating new intent`,()=>{assert.equal(String(result._id),String(original._id));assert.equal(rows.length,1);assert.equal(final.recipientHash,original.recipientHash);assert.equal(final.idempotencyKey,original.idempotencyKey);assert.equal(final.provider,original.provider);assert.equal(digest(final.payloadSummary),digest(original.payloadSummary));return{oldProvider:final.provider,oldHashPreserved:true,oldKeyPreserved:true,jobs:1};});
      check(`${stage}: erased accepted payload replay adds no effect; queued native payload uses its original provider only`,()=>{assert.equal(final.status,'sent');assert.equal(final.providerAcceptanceState,'accepted');assert.equal(row.providerCalls.length,legacyCase.startsWith('aisensy')?0:1);assert(row.providerCalls.every(x=>x.provider===original.provider&&x.destination==='10000000000'));return{accepted:true,physical:row.providerCalls.length,preRepairPayloadErased:!original.payload};});
      worker.onModuleDestroy();await settle(worker);
    }
    stage='canonical-concurrency-and-separation';active={caseId:stage,phase:'concurrent-new'};
    const id=r.randomUUID(),dbName=`workflow_provider_${id.replaceAll('-','')}`,tenantId=`fixture-${id}`,conn=await r.connection(dbName);connections.push(conn);
    const m=modelSet(conn);await Promise.all(Object.values(m).map(x=>x.init()));
    const worker=new DeliveryOutboxService(m.jobs,m.attempts);workers.push(worker);const owner=new NotificationService(config('aisensy'),worker,new NotificationRoutingService(m.routing,m.types));worker.onModuleInit();
    const adapter=owner.createAisensyWhatsappAdapter(),sourceId=`concurrent-${id}`,payload={destination:'10000000000',campaignName:'fixture-original',userName:'fixture',source:'fixture',templateParams:[],tags:[],attributes:{}};
    const base={tenantId,sourceDomain:'alerts',sourceId,recipient:'10000000000',channel:'whatsapp',provider:'aisensy',idempotencyKey:'caller-key',payload};
    const formats=['10000000000','+10000000000','whatsapp:+10000000000','whatsapp:10000000000'];
    await Promise.all(formats.map(recipient=>worker.enqueueAndSend({...base,recipient},adapter)));
    await wait(async()=>{const rows=await m.jobs.find({tenantId,sourceId}).lean();return rows.length===1&&rows[0].status==='sent';},'canonical-concurrent-native-send');await settle(worker);
    const first=await m.jobs.findOne({tenantId,sourceId}).lean(),beforeReplay=physical.filter(x=>x.caseId===stage).length;
    await Promise.all(formats.map(recipient=>worker.enqueueAndSend({...base,recipient,idempotencyKey:'replay-other-key'},adapter)));await settle(worker);
    const row={caseId:stage,dbName,tenantId,first,rows:await m.jobs.find({tenantId,sourceId}).lean()};cases.push(row);
    check(`${stage}: native unique canonical identity sends exactly once across simultaneous formats/replays`,()=>{assert.equal(row.rows.length,1);assert.equal(beforeReplay,1);assert.equal(physical.filter(x=>x.caseId===stage).length,1);assert.equal(first.recipientHash,require('@veyviz/shared/dist/domain/delivery-outbox-hash').hashDeliveryRecipient('10000000000'));return{formats:4,jobs:1,physical:1};});
    const separate=[{tenantId:`other-${id}`},{sourceId:`other-${id}`},{sourceDomain:'reports'},{recipient:'10000000001',payload:{...payload,destination:'10000000001'}}];
    await Promise.all(separate.map(delta=>worker.enqueueAndSend({...base,...delta},adapter)));await settle(worker);
    const emailAdapter=owner.createEmailAdapter();
    worker.registerAdapter(emailAdapter);await worker.enqueueAndSend({...base,channel:'email',provider:'smtp',recipient:'10000000000',payload:{to:'10000000000'}},emailAdapter);
    await settle(worker);
    const cold=await r.connection(dbName);connections.push(cold);const cm=modelSet(cold);row.separatedRows=await cm.jobs.find({}).lean();row.providerCalls=physical.filter(x=>x.caseId===stage);
    check(`${stage}: tenant/source/domain/different recipient/email remain separate native identities`,()=>{assert.equal(row.separatedRows.length,6);assert.equal(new Set(row.separatedRows.map(x=>x.idempotencyKey)).size,6);assert.equal(row.separatedRows.filter(x=>x.channel==='email').length,1);return{jobs:6,distinctKeys:6};});
    worker.onModuleDestroy();await settle(worker);
    stage='postflight';assert.deepEqual(capturePins(),initialPins);assert.equal(fileHash(__filename),initialDriver);assert.equal(fileHash(r.path.join(__dirname,'PROVIDER-SWITCH-AFTER-CONNECTED-PREPARED.md')),initialNotes);
    sourceHashesStable=true;
  }catch(error){failure=r.safeError(error);process.exitCode=1;}
  finally{clearTimeout(watchdog);global.fetch=nativeFetch;for(const worker of workers)worker.onModuleDestroy();for(const conn of connections)await r.deadline(conn.close(),'close-native-mongo',5000).catch(()=>{});if(server)await new Promise(ok=>server.close(ok));save();}
}
main().catch(error=>{console.error(r.safeError(error));process.exitCode=1;});
