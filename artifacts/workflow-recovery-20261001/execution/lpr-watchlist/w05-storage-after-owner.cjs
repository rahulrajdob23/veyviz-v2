'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash, generateKeyPairSync, verify } = require('node:crypto');
const http=require('node:http');
const {Storage}=require('@google-cloud/storage');
let storageEndpoint, credentials, objectKey, goodKey;
const objectRequests=[];
const signingKeys=generateKeyPairSync('rsa',{modulusLength:2048});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=','base64');
const r = require('../lpr-effects/runtime.cjs');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout, throwError } = require('rxjs');
const runId = randomUUID(), tenantId = `invalid-image-${runId}`, dbName = `watchlist_image_${runId.replaceAll('-', '')}`;
const receiptPath = path.join(__dirname, `w05-storage-after-${new Date().toISOString().replaceAll(':', '-')}-${runId}.json`);
const proof = { status: 'running', runId, tenantId, dbName, checks: [], pins: [], limitations: ['Actual trusted internal Watchlist TCP/schema/service/Mongo/Redis; native storage is unconfigured, no external uploads or messages.', 'This tests owner validation before persistence; public human authorization, configured object storage and browser form retry remain separate checks.'], fixturesRetained: true };
const owners = [], connections = [], apps = [], clients = [];
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function load(file) {
  const source = `services/watchlist/src/${file}.ts`, dist = `services/watchlist/dist/${file}.js`;
  assert.ok(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `Stale build: ${source}`);
  if (!proof.pins.some(x => x.source === source)) proof.pins.push({ source, dist, sourceSha256: sha(source), distSha256: sha(dist) });
  return require(path.resolve(dist));
}
async function owner() {
  const c = await r.connection(dbName); connections.push(c);
  const model = (file, schema) => c.model(schema, load(`models/${file}`)[schema]);
  const people = model('watchlist-person.model', 'WatchlistPersonSchema'), matches = model('watchlist-match.model', 'WatchlistMatchSchema');
  const subscribers = model('watchlist-subscriber.model', 'WatchlistSubscriberSchema'), sync = model('watchlist-sync-config.model', 'WatchlistSyncConfigSchema'), policies = model('watchlist-policy.model', 'WatchlistPolicySchema');
  await Promise.all([people, matches, subscribers, sync, policies].map(m => m.createIndexes()));
  const { WatchlistStore } = load('services/watchlist.store'), { WatchlistService } = load('services/watchlist.service'), { StorageService } = load('services/storage.service');
  const { WatchlistDomainService } = load('domains/watchlist/watchlist.service'), { WatchlistDomainController } = load('domains/watchlist/watchlist.controller');
  const store = new WatchlistStore(people, matches, subscribers, sync, policies); owners.push(store); await store.onModuleInit();
  const storage = new StorageService(); assert.equal(storage.isEnabled(), true);
  // Actual installed SDK; only external credential/endpoint leaves point to capped loopback.
  storage.storageClient=new Storage({projectId:'fixture-watchlist',apiEndpoint:storageEndpoint,credentials,retryOptions:{autoRetry:false,maxRetries:0}});
  const domain = new WatchlistDomainService(new WatchlistService(store, storage), {}, {}, { send: () => throwError(() => Error('Unrelated topology method must not run')) });
  const served = await r.serve(WatchlistDomainController, WatchlistDomainService, domain); apps.push(served.app);
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: served.port } }); clients.push(client);
  return { people, call: (cmd, fields) => firstValueFrom(client.send({ cmd }, { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...fields }).pipe(timeout(10000))) };
}
async function main() {
  process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb'; process.env.WATCHLIST_REDIS_URL = 'redis://127.0.0.1:51471'; process.env.WATCHLIST_CHANGE_STREAM = `fixture:invalid-image:${runId}`;
  for (const key of ['WATCHLIST_REDIS_URL_FILE', 'GCS_CREDENTIALS_JSON', 'GCS_CREDENTIALS_FILE', 'GOOGLE_APPLICATION_CREDENTIALS']) delete process.env[key];
  process.env.GCS_PROJECT_ID='fixture-watchlist'; process.env.GCS_WATCHLIST_BUCKET='fixture-watchlist-bucket';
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
    const valid=signature&&verify('RSA-SHA256',Buffer.from('GET\n\n\n'+expires+'\n'+url.pathname),signingKeys.publicKey,Buffer.from(signature,'base64'));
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
    const coldMissing=await coldStorage.call('watchlist.get',{id:missingId});assert.equal(coldMissing.data.attachments[0].availability,'unavailable');assert.equal(coldMissing.data.attachments[0].url,'');const renewed=await coldStorage.call('watchlist.get',{id:goodId});
    assert.ok(renewed.data.attachments[0].url.startsWith(storageEndpoint+'/'));const renewedOpen=await fetch(renewed.data.attachments[0].url,{signal:AbortSignal.timeout(5000)});
    assert.equal(renewedOpen.status,200);assert.deepEqual(Buffer.from(await renewedOpen.arrayBuffer()),png);
    assert.deepEqual(await coldStorage.people.find({tenantId}).sort({personId:1}).lean(),before);
    proof.checks.push({name:'Real short signed link expires403; independent cold native owner renews same exact object without row mutation',status:'pass'});
    proof.externalTransport={kind:'Capped loopback object metadata/media API',requests:objectRequests,cap:40,externalRequests:0,credentials:'Ephemeral RSA memory only; actual installed SDK signing/metadata transport'};
    proof.limitations=['Actual native Watchlist TCP/schema/service/Mongo/Redis and installed GCS SDK signing/metadata I/O. Synthetic initial object/profile references and capped loopback external API fault inputs; no staging/GCS authorization claim.','Human identity/site guards and browser form preservation remain separate; no URLs/signatures/keys stored in receipt.'];

    proof.status = proof.checks.every(x => x.status === 'pass') ? 'passed' : 'failed';
    if (proof.status !== 'passed') process.exitCode = 1;
  } catch (e) { proof.status = 'failed'; proof.error = r.safeError(e); process.exitCode = 1; }
  finally {
    for (const x of clients.reverse()) x.close(); for (const x of apps.reverse()) await x.close();
    for (const x of owners.reverse()) await x.onModuleDestroy(); for (const x of connections.reverse()) await x.close();
    proof.pinsUnchanged = proof.pins.every(x => sha(x.source) === x.sourceSha256 && sha(x.dist) === x.distSha256);
    assert.ok(proof.pinsUnchanged); proof.resourcesClosed = true; proof.driverSha256 = sha(__filename);
    fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2)); console.log(JSON.stringify({ receiptPath, status: proof.status, checks: proof.checks, coldPersistedCount: proof.coldPersistedCount, pinsUnchanged: proof.pinsUnchanged }));
  }
}
main().catch(e => { console.error(r.safeError(e)); process.exitCode = 1; });
