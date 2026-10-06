'use strict';
const https=require('node:https'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function start({read,cleanup,requests,tls=require('./P02-native-shared-local-pki11-20261006.cjs').serverPki()}){
 const signingKey=crypto.randomBytes(32);let port,closed=false;
 const signature=(pathname,expires)=>crypto.createHmac('sha256',signingKey).update(pathname+'\n'+expires).digest('hex');
 const server=https.createServer({key:tls.key,cert:tls.cert},async(req,res)=>{
  try{
   assert.equal(req.method,'GET');const url=new URL(req.url,'https://127.0.0.1'),match=url.pathname.match(/^\/b\/([^/]+)\/o\/(.+)$/);assert(match);
   const expires=url.searchParams.get('expires'),sig=url.searchParams.get('sig');
   if(!/^\d{13}$/.test(expires??'')||Number(expires)<=Date.now()||!/^[a-f0-9]{64}$/.test(sig??'')||!crypto.timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(signature(url.pathname,expires),'hex'))){res.writeHead(403,{'cache-control':'no-store'}).end();return;}
   const bucket=decodeURIComponent(match[1]),key=decodeURIComponent(match[2]),row=await read(bucket,key),bytes=row.bytes;
   assert(Buffer.isBuffer(bytes));const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);if(req.headers.range&&!range){res.writeHead(416,{'content-range':`bytes */${bytes.length}`}).end();return;}
   const first=range?Number(range[1]):0,last=range&&range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
   requests.push({bucket,key,range:req.headers.range??null});if(first>last||first>=bytes.length){res.writeHead(416,{'content-range':`bytes */${bytes.length}`}).end();return;}
   res.writeHead(range?206:200,{'content-type':row.metadata?.contentType??'application/octet-stream','content-length':last-first+1,'cache-control':'private, no-store',...(range?{'content-range':`bytes ${first}-${last}/${bytes.length}`}:{})}).end(bytes.subarray(first,last+1));
  }catch(error){if(!res.headersSent)res.writeHead(error.code===404?404:400);res.end();}
 });
 const close=async()=>{if(closed)return;closed=true;server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));signingKey.fill(0);};
 cleanup.push(close);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});port=server.address().port;
 return{close,sign(bucket,key,input){assert.equal(closed,false);assert.equal(input?.action,'read');const expires=input.expires instanceof Date?input.expires.valueOf():input.expires;assert(Number.isSafeInteger(expires)&&expires>Date.now()&&expires<=Date.now()+86400000,'native bounded read expiry');const pathname='/b/'+encodeURIComponent(bucket)+'/o/'+encodeURIComponent(key);return`https://127.0.0.1:${port}${pathname}?expires=${expires}&sig=${signature(pathname,String(expires))}`;},evidence:{kind:'P02-actual-owned-HTTPS-signed-media-transport11',tlsVerification:true,caSHA256:sha(tls.ca),signedExpiryEnforced:true,hmacValidatedBeforeObjectRead:true,privateKeysInMemoryOnly:true,retainedPrivateFiles:0,productResponsesFulfilled:0,familyAccepted:false}};
}
module.exports={start};
