require('reflect-metadata');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {NestFactory,Reflector}=require('@nestjs/core'),{Module}=require('@nestjs/common');
const load=(file)=>require(path.join(process.cwd(),'services/api-gateway/dist',file));
exports.start=async({face,bases,apps})=>{
 const clipBytes=fs.readFileSync(path.join(process.cwd(),'artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4'));
 const frameBytes=require('node:child_process').execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-ss','2','-i',path.join(process.cwd(),'artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4'),'-frames:v','1','-f','image2pipe','-vcodec','mjpeg','pipe:1'],{maxBuffer:4*1024*1024,windowsHide:true});
 const physical=[],objectKey='tenants/tenant-a/f06/result.jpg',clipKey='tenants/tenant-a/f06/owned-clip.mp4',bucket='f06-private-evidence';let mode='available';
 const leaf=http.createServer((req,res)=>{
  const uri=new URL(req.url,'http://127.0.0.1'),match=uri.pathname.match(/\/b\/([^/]+)\/o\/(.+)$/);
  const key=match?decodeURIComponent(match[2]):null,known=match&&match[1]===bucket&&[objectKey,clipKey].includes(key),payload=key===clipKey?clipBytes:frameBytes,contentType=key===clipKey?'video/mp4':'image/jpeg';
  physical.push({method:req.method,key,media:uri.searchParams.get('alt')==='media',mode,range:req.headers.range||null});
  const status=!known||mode==='missing'?404:mode==='denied'?403:200;
  if(status!==200){res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify({error:{code:status,message:status===404?'Object not found':'Permission denied'}}));return;}
  if(uri.searchParams.get('alt')!=='media'){res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({size:String(payload.length),contentType,generation:'1',etag:crypto.createHash('sha256').update(payload).digest('hex')}));return;}
  const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),payload.length-1):payload.length-1;
  res.writeHead(range?206:200,{'content-type':contentType,'content-length':end-start+1,...(range?{'content-range':`bytes ${start}-${end}/${payload.length}`}:{})}).end(payload.subarray(start,end+1));
 });
 await new Promise(resolve=>leaf.listen(0,'127.0.0.1',resolve));
 Object.assign(process.env,{GCS_PROJECT_ID:'f05-local-private-media',STORAGE_EMULATOR_HOST:'http://127.0.0.1:'+leaf.address().port,
  FORENSICS_SERVICE_HOST:'127.0.0.1',FORENSICS_SERVICE_PORT:String(bases+6),RECORDINGS_SERVICE_HOST:'127.0.0.1',ALERTS_SERVICE_HOST:'127.0.0.1'});
 const {ForensicsService}=load('api/forensics/forensics.service'),{MediaService}=load('api/media/media.service'),{MediaController}=load('api/media/media.controller');
 const {StorageService}=load('services/storage.service'),{PermissionsResolverService}=load('auth/permissions-resolver.service');
 const {RolesGuard}=load('auth/roles.guard'),{PermissionsGuard}=load('auth/permissions.guard');
 const permissions=new PermissionsResolverService(),forensics=new ForensicsService(),media=new MediaService(new StorageService(),permissions,forensics);
 class G{}Module({controllers:[MediaController],providers:[{provide:MediaService,useValue:media},{provide:PermissionsResolverService,useValue:permissions}]})(G);
 let app;
 try{
  app=await NestFactory.create(G,{logger:false,abortOnError:false});apps.push(app);
  app.use((req,res,next)=>{const subject=req.headers['x-fixture-user'];if(subject)req.user={sub:subject,tenantId:req.headers['x-fixture-tenant']||'tenant-a',principalType:subject==='controlled-worker-client'?'client':'user',principalIds:[subject],roles:['viewer'],permissions:['forensics.searches.read'],raw:{}};next();});
  const reflector=new Reflector();app.useGlobalGuards(new RolesGuard(reflector),new PermissionsGuard(reflector,permissions));
  await app.listen(0,'127.0.0.1');
  const origin='http://127.0.0.1:'+app.getHttpServer().address().port;
  return{bucket,objectKey,clipKey,clipBytes,frameBytes,physical,setMode:value=>{mode=value;},async read(publicUrl,options={}){
   const headers={...(options.anonymous?{}:{'x-fixture-user':options.subject||'user-a','x-fixture-tenant':options.tenant||'tenant-a'}),...(options.range?{range:options.range}:{})};
   const response=await fetch(origin+publicUrl.replace(/^\/web-api\//,'/api/'),{headers});const bytes=Buffer.from(await response.arrayBuffer());
   return{status:response.status,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),contentType:response.headers.get('content-type'),cacheControl:response.headers.get('cache-control'),...(response.status<300?{}:{error:bytes.toString().slice(0,200)})};
  },async close(){for(const name of ['recordingsClient','alertsClient','lprClient'])media[name]?.close();forensics.client.close();permissions.client?.close();permissions.iamClient?.close();permissions.policyAuditClient?.close();await app.close();leaf.closeAllConnections();await new Promise(resolve=>leaf.close(resolve));}};
 }catch(error){forensics.client.close();for(const name of ['recordingsClient','alertsClient','lprClient'])media[name]?.close();permissions.client?.close();permissions.iamClient?.close();permissions.policyAuditClient?.close();await app?.close();leaf.closeAllConnections();await new Promise(resolve=>leaf.close(resolve));throw error;}
};
