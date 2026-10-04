'use strict';
const fs=require('node:fs');
let source=fs.readFileSync(__dirname+'/w05-invalid-image-after-owner.cjs','utf8');
source=source.replace('w05-invalid-image-after-${','w05-storage-before-${');
source=source.replace("const { randomUUID, createHash } = require('node:crypto');", "const { randomUUID, createHash, generateKeyPairSync, verify } = require('node:crypto');\nconst http=require('node:http');\nconst {Storage}=require('@google-cloud/storage');\nlet storageEndpoint, credentials, objectKey, goodKey;\nconst objectRequests=[];\nconst signingKeys=generateKeyPairSync('rsa',{modulusLength:2048});\nconst png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=','base64');");
source=source.replace("const storage = new StorageService(); assert.equal(storage.isEnabled(), false);", `const storage = new StorageService(); assert.equal(storage.isEnabled(), true);
  // Actual installed SDK; only external credential/endpoint leaves point to capped loopback.
  storage.storageClient=new Storage({projectId:'fixture-watchlist',apiEndpoint:storageEndpoint,credentials,retryOptions:{autoRetry:false,maxRetries:0}});`);
source=source.replace("'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_PROJECT_ID', 'GCS_WATCHLIST_BUCKET'", "'GOOGLE_APPLICATION_CREDENTIALS'");
source=source.replace("  try {\n    const first = await owner();",`  process.env.GCS_PROJECT_ID='fixture-watchlist'; process.env.GCS_WATCHLIST_BUCKET='fixture-watchlist-bucket';
  process.env.GCS_PUBLIC_READ='false'; delete process.env.GCS_PUBLIC_BASE_URL;
  credentials={client_email:'watchlist-fixture@fixture.invalid',private_key:signingKeys.privateKey.export({type:'pkcs8',format:'pem'})};
  const server=http.createServer((req,res)=>{
    if(objectRequests.length>=40){res.writeHead(429);res.end();return;}
    const url=new URL(req.url,'http://fixture.invalid');
    const decoded=decodeURIComponent(url.pathname);
    objectRequests.push({method:req.method,pathSha256:createHash('sha256').update(decoded).digest('hex'),metadata:decoded.startsWith('/storage/v1/')});
    const metadata=decoded.startsWith('/storage/v1/b/fixture-watchlist-bucket/o/');
    const key=metadata ? decoded.slice('/storage/v1/b/fixture-watchlist-bucket/o/'.length) : decoded.slice('/fixture-watchlist-bucket/'.length);
    if(req.method!=='GET'||![objectKey,goodKey].includes(key)){res.writeHead(403);res.end();return;}
    if(metadata){
      res.setHeader('content-type','application/json');
      if(key===objectKey){res.writeHead(404);res.end(JSON.stringify({error:{code:404,message:'Synthetic owned object is missing'}}));return;}
      res.end(JSON.stringify({name:key,bucket:'fixture-watchlist-bucket',size:String(png.length),contentType:'image/png'}));return;
    }
    const expires=Number(url.searchParams.get('Expires'));
    const signature=url.searchParams.get('Signature');
    const valid=signature&&verify('RSA-SHA256',Buffer.from('GET\\n\\n\\n'+expires+'\\n'+url.pathname),signingKeys.publicKey,Buffer.from(signature,'base64'));
    if(!valid||expires<=Math.floor(Date.now()/1000)){res.writeHead(403);res.end();return;}
    if(key===objectKey){res.writeHead(404);res.end();return;}
    res.setHeader('content-type','image/png');res.end(png);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  storageEndpoint='http://127.0.0.1:'+server.address().port;
  apps.push({close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))});
  try {
    const first = await owner();
    const missingId=randomUUID(), goodId=randomUUID();
    objectKey='tenant/'+tenantId+'/watchlist/'+missingId+'/missing.png';
    goodKey='tenant/'+tenantId+'/watchlist/'+goodId+'/valid.png';
    const input=(id,key)=>({id,name:'Synthetic owned storage profile',riskLevel:'low',faces:[{id:'stored-face',dataUrl:'https://fixture.invalid/owned.png',storageKey:key,storageBucket:process.env.GCS_WATCHLIST_BUCKET}]});
    // Initial stored metadata is a synthetic input; actual owner create and persistence remain real.
    await first.call('watchlist.create',{body:input(missingId,objectKey)});
    await first.call('watchlist.create',{body:input(goodId,goodKey)});
    const before=await first.people.find({tenantId}).sort({personId:1}).lean();
    const oracle=new Storage({projectId:'fixture-watchlist',apiEndpoint:storageEndpoint,credentials,retryOptions:{autoRetry:false,maxRetries:0}});
    assert.deepEqual(await oracle.bucket(process.env.GCS_WATCHLIST_BUCKET).file(objectKey).exists(),[false]);
    const missing=await first.call('watchlist.get',{id:missingId});
    const attachment=missing.data.attachments[0];
    let missingOpenStatus=null;
    if(attachment.url){assert.ok(attachment.url.startsWith(storageEndpoint+'/'));missingOpenStatus=(await fetch(attachment.url,{signal:AbortSignal.timeout(5000)})).status;}
    proof.checks.push({name:'Missing actual SDK object is unavailable with no signed URL',status:attachment.availability==='unavailable'&&!attachment.url?'pass':'failed',ownerAvailability:attachment.availability??null,hasSignedUrl:Boolean(attachment.url),actualOpenStatus:missingOpenStatus});
    const good=await first.call('watchlist.get',{id:goodId});
    assert.ok(good.data.attachments[0].url.startsWith(storageEndpoint+'/'));assert.notEqual(good.data.attachments[0].availability,'unavailable');
    const opened=await fetch(good.data.attachments[0].url,{signal:AbortSignal.timeout(5000)});assert.equal(opened.status,200);assert.deepEqual(Buffer.from(await opened.arrayBuffer()),png);
    proof.checks.push({name:'Actual SDK RSA-signed owned object opens exact real PNG bytes on capped transport',status:'pass'});
    const file=oracle.bucket(process.env.GCS_WATCHLIST_BUCKET).file(goodKey);
    const [expired]=await file.getSignedUrl({action:'read',expires:Date.now()+1000});
    await new Promise(resolve=>setTimeout(resolve,1500));assert.equal((await fetch(expired,{signal:AbortSignal.timeout(5000)})).status,403);
    const coldStorage=await owner();
    const renewed=await coldStorage.call('watchlist.get',{id:goodId});
    assert.ok(renewed.data.attachments[0].url.startsWith(storageEndpoint+'/'));const renewedOpen=await fetch(renewed.data.attachments[0].url,{signal:AbortSignal.timeout(5000)});
    assert.equal(renewedOpen.status,200);assert.deepEqual(Buffer.from(await renewedOpen.arrayBuffer()),png);
    assert.deepEqual(await coldStorage.people.find({tenantId}).sort({personId:1}).lean(),before);
    proof.checks.push({name:'Real short signed link expires403; independent cold native owner renews same exact object without row mutation',status:'pass'});
    proof.externalTransport={kind:'Capped loopback object metadata/media API',requests:objectRequests,cap:40,externalRequests:0,credentials:'Ephemeral RSA memory only; actual installed SDK signing/metadata transport'};
    proof.limitations=['Actual native Watchlist TCP/schema/service/Mongo/Redis and installed GCS SDK signing/metadata I/O. Synthetic initial object/profile references and capped loopback external API fault inputs; no staging/GCS authorization claim.','Human identity/site guards and browser form preservation remain separate; no URLs/signatures/keys stored in receipt.'];
`);
// The original four input validation cases are still useful, but configured native
// uploads would need a separate scanner/upload API. This new proof owns storage reads only.
const begin=source.indexOf("    const cases =");
const end=source.indexOf("    proof.status =",begin);
if(begin<0||end<0)throw Error('Original validation anchors missing');
source=source.slice(0,begin)+source.slice(end);
fs.writeFileSync(__dirname+'/w05-storage-before-owner.cjs',source);
console.log('NEW native storage proof prepared; original input/HTTP drivers untouched.');
