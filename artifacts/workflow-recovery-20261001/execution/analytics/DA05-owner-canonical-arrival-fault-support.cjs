'use strict';
// Prepared artifact only. Importing this explicitly adds native owner/media pairs to the proof.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {generateKeyPairSync,createHash,verify}=require('node:crypto');
const {Storage}=require('@google-cloud/storage');
exports.prepare=async function({root,runId,tenantId,registryId,cameraId,agentId,cleanup,proof}){
 const bucket='owned-da05-media',requests=[],objects=new Map();
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
 const clipPath=path.join(root,'artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4'),clip=fs.readFileSync(clipPath);assert.equal(createHash('sha256').update(clip).digest('hex'),'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f');
 const pair=generateKeyPairSync('rsa',{modulusLength:2048}),credentials={client_email:'da05-fixture@fixture.invalid',private_key:pair.privateKey.export({type:'pkcs8',format:'pem'})};
 const server=http.createServer(async(req,res)=>{
  if(requests.length>=256){res.writeHead(429);return res.end();}
  const signed=new URL(req.url,'http://fixture.invalid');if(signed.searchParams.has('Signature')){const expires=Number(signed.searchParams.get('Expires')),signature=signed.searchParams.get('Signature'),key=decodeURIComponent(signed.pathname).replace('/'+bucket+'/',''),object=objects.get(key);const signatureVerified=verify('RSA-SHA256',Buffer.from('GET\n\n\n'+expires+'\n'+signed.pathname),pair.publicKey,Buffer.from(signature,'base64'));const expired=Date.now()>=expires*1000;requests.push({method:req.method,key,signed:true,signatureVerified,expired,at:new Date().toISOString()});if(req.method!=='GET'||!signatureVerified||expired||!object){res.writeHead(403);return res.end('Owned actual signing authority refused');}res.writeHead(200,{'content-type':object.contentType,'content-length':String(object.bytes.length)});return res.end(object.bytes);}
  const url=new URL(req.url,'http://fixture.invalid'),decoded=decodeURIComponent(url.pathname),prefix='/storage/v1/b/'+bucket+'/o/',download='/download/storage/v1/b/'+bucket+'/o/',sdk='/b/'+bucket+'/o/';
  const key=decoded.startsWith(prefix)?decoded.slice(prefix.length):decoded.startsWith(download)?decoded.slice(download.length):decoded.startsWith(sdk)?decoded.slice(sdk.length):null,object=objects.get(key),media=url.searchParams.get('alt')==='media'||decoded.startsWith(download);
  requests.push({method:req.method,key,mode:object?.mode??'unconfigured',media,range:req.headers.range??null,at:new Date().toISOString()});
  if(req.method!=='GET'||!object){res.writeHead(403);return res.end();}
  if(object.mode==='pending')await new Promise(resolve=>setTimeout(resolve,1200));
  const status=object.mode==='missing'?404:object.mode==='denied'||object.mode==='expired-read-credential'?403:object.mode==='network'?503:null;
  if(status){res.writeHead(status,{'content-type':'application/json'});return res.end(JSON.stringify({error:{code:status,message:'Declared isolated external object transport '+object.mode}}));}
  const bytes=object.bytes;
  if(!media){res.setHeader('content-type','application/json');return res.end(JSON.stringify({name:key,bucket,size:String(bytes.length),contentType:object.contentType,generation:'1'}));}
  const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??''),start=match?Number(match[1]):0,end=match&&match[2]?Math.min(bytes.length-1,Number(match[2])):bytes.length-1;
  if(start>end||start>=bytes.length){res.writeHead(416,{'content-range':`bytes */${bytes.length}`});return res.end();}
  res.writeHead(match?206:200,{'content-type':object.contentType,'content-length':String(end-start+1),'accept-ranges':'bytes',...(match?{'content-range':`bytes ${start}-${end}/${bytes.length}`}:{})});res.end(bytes.subarray(start,end+1));
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});cleanup.push(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 process.env.GCS_PROJECT_ID='da05-isolated';process.env.STORAGE_EMULATOR_HOST='http://127.0.0.1:'+server.address().port;process.env.GCS_ALERTS_BUCKET=bucket;process.env.ALERT_MEDIA_INGEST_ALLOWED_BUCKETS=bucket;process.env.ALERT_MEDIA_READ_ALLOWED_BUCKETS=bucket;
 const native=(s,p)=>require(path.join(root,'services',s,'dist',p));
 const GatewayStorage=native('api-gateway','services/storage.service').StorageService,MediaService=native('api-gateway','api/media/media.service').MediaService,MediaController=native('api-gateway','api/media/media.controller').MediaController;
 const NativeStorage=native('alerts','services/storage.service').StorageService,MediaOwner=native('alerts','services/media-owner.service').AlertsMediaOwnerService;
 const storage=new GatewayStorage();storage.storageClient=new Storage({projectId:'da05-isolated',apiEndpoint:'http://127.0.0.1:'+server.address().port,credentials,retryOptions:{autoRetry:false,maxRetries:0}});
 const nativeStorage=new NativeStorage();nativeStorage.storageClient=storage.storageClient;const owner=new MediaOwner(nativeStorage);
 const declarations=[];
 function initialInput(kind,mode='healthy',explicitId){
  const alertId=explicitId??('owned-da05-'+kind+'-'+runId),objectKey=`tenants/${tenantId}/alerts/${alertId}/snapshot.png`,clipKey=`tenants/${tenantId}/alerts/${alertId}/clip.mp4`;
  objects.set(objectKey,{id:alertId,mode,bytes:png,contentType:'image/png'});objects.set(clipKey,{id:alertId,mode,bytes:clip,contentType:'video/mp4'});
  const input={alertId,type:'ai_rule_queue_threshold',timestamp:Date.now(),camera:{id:registryId,name:'Declared owned media camera'},floor:{id:agentId},zone:{id:'queue-geometry'},snapshot:{bucket,objectKey,publicUrl:kind==='expired-url'?'https://storage.googleapis.com/'+bucket+'/'+objectKey+'?Expires=1&Signature=owned-expired-placeholder':undefined},alertRecording:{bucket,objectKey:clipKey},metadata:{title:'Owned DA05 '+kind,aiRule:{ruleId:'queue-rule',geometryId:'queue-geometry',intent:'queue_zone',thresholdType:'ai_rule_queue_threshold',metrics:{queueDepth:12},thresholds:{queueDepthThreshold:11}}}};
  declarations.push({kind,mode,alertId,objectKey,clipKey,scope:{tenantId,registryId,cameraId},initialInput:true});return input;
 }
 Object.assign(proof,{da05MediaTransport:{basis:'Installed Google SDK with actual Gateway StorageService, 256-request capped external object transport, ephemeral in-memory RSA credentials. This is not a remote provider authorization proof.',bucket,requests,declarations,ownedClipSha256:createHash('sha256').update(clip).digest('hex'),ownedPngSha256:createHash('sha256').update(png).digest('hex'),processingAuthority:'No asset processing/expiry field exists in current Alert owner metadata. Pending means actual external read in flight only; expired legacy read URL is separate from object expiry.'}});
 return{MediaService,MediaController,GatewayStorage,storage,owner,nativeStorage,initialInput,setMode:(alertId,mode)=>{for(const row of objects.values())if(row.id===alertId)row.mode=mode;},requests,declarations};
};
