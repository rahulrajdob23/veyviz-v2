'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
exports.prepare=async({tenantId,runId,cleanup})=>{
 const file=path.join(process.cwd(),'artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4');
 const clip=fs.readFileSync(file),frame=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-ss','5','-i',file,'-frames:v','1','-f','image2pipe','-vcodec','mjpeg','pipe:1'],{maxBuffer:4*1024*1024,timeout:15000,windowsHide:true});
 const bucket='f06-'+runId.slice(0,8),clipKey=`tenants/${tenantId}/recordings/owned-recording/clip.mp4`,frameKey=`tenants/${tenantId}/forensics/frame.jpg`,requests=[];
 const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 const server=http.createServer((req,res)=>{
  const uri=new URL(req.url,'http://127.0.0.1'),match=uri.pathname.match(/\/b\/([^/]+)\/o\/(.+)$/),key=match?decodeURIComponent(match[2]):null;
  requests.push({method:req.method,key,media:uri.searchParams.get('alt')==='media',range:req.headers.range??null});
  if(!match||match[1]!==bucket||![clipKey,frameKey].includes(key)){res.writeHead(404,{'content-type':'application/json'}).end(JSON.stringify({error:{code:404,message:'Owned fixture object absent'}}));return;}
  const bytes=key===clipKey?clip:frame,contentType=key===clipKey?'video/mp4':'image/jpeg';
  if(uri.searchParams.get('alt')!=='media'){res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({name:key,bucket,generation:'1',size:String(bytes.length),contentType,etag:sha(bytes)}));return;}
  const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/),start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
  if(start>=bytes.length||end<start){res.writeHead(416,{'content-range':`bytes */${bytes.length}`}).end();return;}
  res.writeHead(range?206:200,{'content-type':contentType,'content-length':end-start+1,...(range?{'content-range':`bytes ${start}-${end}/${bytes.length}`}:{})}).end(bytes.subarray(start,end+1));
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 cleanup.push(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 Object.assign(process.env,{GCS_PROJECT_ID:'f06-loopback',STORAGE_EMULATOR_HOST:'http://127.0.0.1:'+server.address().port,GCS_RECORDINGS_BUCKET:bucket,GCS_ALERTS_BUCKET:bucket,RECORDING_MEDIA_READ_ALLOWED_BUCKETS:bucket,RECORDING_MEDIA_INGEST_ALLOWED_BUCKETS:bucket});
 return{bucket,clipKey,frameKey,clip,frame,requests,clipSha256:sha(clip),frameSha256:sha(frame),clipUrl:`https://storage.googleapis.com/${bucket}/${clipKey}`,frameUrl:`https://storage.googleapis.com/${bucket}/${frameKey}`,offsetSeconds:5,durationSeconds:16.47};
};
