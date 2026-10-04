'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), https = require('node:https');
const assert = require('node:assert/strict'), mongoose = require('mongoose');
const { randomUUID, createHash, createHmac } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const r = require('../ai-sync/runtime.cjs'), identityFixture = require('./W01-W04-identity.cjs');
const root=path.resolve(__dirname,"../../../.."), retained=process.env.WATCHLIST_TAIL_MANIFEST?JSON.parse(fs.readFileSync(process.env.WATCHLIST_TAIL_MANIFEST)):null, runId=retained?.runId??randomUUID(), tenantId=retained?.tenantId??`w01w04-${runId}`, dbName=retained?.dbName??`workflow_w01w04_${runId.replaceAll("-","")}`,personId=retained?.personId??randomUUID();
const cleanup = [], pins = [], sha = bytes => createHash('sha256').update(bytes).digest('hex');
const proof = { status: 'running', runId, tenantId, dbName, checks: [], pins,
  limits: ['Actual native DeviceIdentity PostgreSQL bootstrap/certificate/active-purpose authority, verified HTTPS peer, Gateway Watchlist proxy, Watchlist Mongo/Redis and Alerts current lookup.',
    'Fixture HTTPS edge invokes native certificate identity/status and enforces native returned watchlist.sync.read; deployed ingress/full OIDC guard chain is not proved.',
    'Actual integration-dispatcher signed HTTPS delivery/state and native DeviceIdentity subscription RPC. Approved synthetic HTTPS hostname maps only to capped loopback TLS transport; no external traffic.',
    'Snapshot/delta receipt and webhook200 are RECEIVED/DELIVERED only. No Watchlist Applied owner contract or independent matcher/index implementation exists in inspected sources/local AI mock tools; no inference/application claim.',
    'Synthetic owned initial PNG/profile input through native DTO/controller; no external storage/provider/message. Already-admitted Alerts finish race remains separate; this proves fresh current lookup refusal. Retained datasets are not deleted.'] };
function product(owner, file) { const source = `services/${owner}/src/${file}.ts`, dist = `services/${owner}/dist/${file}.js`;
  assert(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs, `stale:${source}`);
  if (!pins.some(p => p.source === source)) pins.push({ source, dist, sourceSha: sha(fs.readFileSync(path.join(root, source))), distSha: sha(fs.readFileSync(path.join(root, dist))) });
  return require(path.join(root, dist)); }
function unused(name) { return new Proxy({}, { get(_, key) { if (key === 'then' || typeof key === 'symbol' || /^onModule|^onApplication/.test(key)) return undefined; return () => { throw Error(`unused_fixture_leaf:${name}:${String(key)}`); }; } }); }
function checked(name, observed) { proof.checks.push({ name, passed: true, observed }); }
const mongoUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
async function owner() {
  const c = await mongoose.createConnection(mongoUri, { dbName, serverSelectionTimeoutMS: 5000, maxPoolSize: 5 }).asPromise(); cleanup.push(() => c.close());
  const model = (file, schema) => c.model(schema, product('watchlist', `models/${file}`)[schema]);
  const people = model('watchlist-person.model', 'WatchlistPersonSchema'), matches = model('watchlist-match.model', 'WatchlistMatchSchema'), subscribers = model('watchlist-subscriber.model', 'WatchlistSubscriberSchema'), sync = model('watchlist-sync-config.model', 'WatchlistSyncConfigSchema'), policies = model('watchlist-policy.model', 'WatchlistPolicySchema');
  await Promise.all([people, matches, subscribers, sync, policies].map(m => m.init()));
  const { WatchlistStore } = product('watchlist', 'services/watchlist.store'), { WatchlistService } = product('watchlist', 'services/watchlist.service'), { StorageService } = product('watchlist', 'services/storage.service');
  const store = new WatchlistStore(people, matches, subscribers, sync, policies); await store.onModuleInit(); cleanup.push(() => store.redis?.status !== 'end' ? store.onModuleDestroy() : undefined);
  const storage = new StorageService(); assert.equal(storage.isEnabled(), false);
  const service = new WatchlistService(store, storage), { WatchlistDomainService } = product('watchlist', 'domains/watchlist/watchlist.service'), { WatchlistDomainController } = product('watchlist', 'domains/watchlist/watchlist.controller');
  const domain = new WatchlistDomainService(service, unused('policy'), unused('purge'), unused('topology'));
  const { HttpRpcExceptionFilter } = product('watchlist', 'http-rpc-exception.filter');
  const port = await r.freePort(); const app = await r.tcpOwner([WatchlistDomainController], [{ provide: WatchlistDomainService, useValue: domain }], port, new HttpRpcExceptionFilter()); cleanup.push(() => app.close());
  Object.assign(process.env, { WATCHLIST_SERVICE_HOST: '127.0.0.1', WATCHLIST_SERVICE_PORT: String(port) });
  const { WatchlistService: Proxy } = product('api-gateway', 'api/watchlist/watchlist.service');
  const { AppI18nService } = product('api-gateway', 'i18n/app-i18n.service');
  return { c, people, matches, store, domain, controller: new WatchlistDomainController(domain), app, proxy: new Proxy(new AppI18nService(undefined)) };
}
async function closeServer(server) { if (server.listening) await new Promise((yes, no) => server.close(error => error ? no(error) : yes())); }
async function waitDue(db, dispatcher, subscription) { const state = await dispatcher.loadDeliveryState(dispatcher.deliveryStates(db), subscription); const delay = Math.max(0, new Date(state.nextRetryAt || 0).getTime() - Date.now()) + 30; assert(delay < 10000); if (delay) await new Promise(yes => setTimeout(yes, delay)); }

async function setup(observer={}){ try{
 Object.assign(observer,{runId,tenantId,dbName,personId});
 for(const key of Object.keys(process.env))if(/^(GCS_|GOOGLE_APPLICATION|INTERNAL_SERVICE|DEVICE_IDENTITY_INTERNAL|WATCHLIST_|INGEST_API|INGEST_BOOTSTRAP)/.test(key)&&/TOKEN|CERT|KEY|TLS|BUCKET|CREDENTIAL|BASE|ENDPOINT|CACHE/.test(key))delete process.env[key];
 Object.assign(process.env,{NODE_ENV:'test',INTERNAL_SERVICE_TOKEN:randomUUID(),INTERNAL_SERVICE_TLS_ENABLED:'false',DEVICE_IDENTITY_SERVICE_TLS_ENABLED:'false',WATCHLIST_SERVICE_TLS_ENABLED:'false',WATCHLIST_DURABLE_AUTHORITY:'mongodb',WATCHLIST_REDIS_URL:'redis://127.0.0.1:51471',WATCHLIST_CHANGE_STREAM:retained?.changeStream??'fixture:w01w04:'+runId,MTLS_CERT_STATUS_CACHE_TTL_MS:'0'});delete process.env.GCS_WATCHLIST_BUCKET;
 const identity=await r.deadline(identityFixture.prepare(tenantId,cleanup,retained?.identityDatabase),'identity_setup',60000);
 observer.identityDatabase=identity.database;
 const stateDirectory=retained?.stateDirectory??path.relative(root,path.join(__dirname,'W01-W04-state-'+runId)).replaceAll('\\','/');
 const credentials=require('../ai-sync/applying-mock/issued-credentials.cjs').credentials;
 observer.stateDirectory=stateDirectory;let worker;
 if(retained&&!retained.reissue){const stored=credentials(path.join(root,stateDirectory));worker={clientId:retained.machine.clientId,fingerprint:retained.machine.fingerprint,cert:stored.workerCertificate,key:stored.workerKey,chain:stored.serverCa};}
 else{if(retained?.reissue)await identity.revoke('owned-w01w04-reader');worker=await identity.bootstrap('owned-w01w04-reader',['watchlist_sync']);credentials(path.join(root,stateDirectory),{workerCertificate:worker.cert,workerKey:worker.key,serverCa:worker.chain});}
 let current=await owner();
 const {resolveServiceClientMtlsIdentity}=product('api-gateway','auth/service-client-mtls-identity'),{MtlsCertificateStatusService}=product('api-gateway','auth/mtls-certificate-status.service');
 const statusOwner=new MtlsCertificateStatusService();cleanup.push(()=>statusOwner.identityClient.close());const pki=r.serverPki();
 const edge=https.createServer({key:pki.key,cert:pki.cert,ca:worker.chain,requestCert:true,rejectUnauthorized:true},async(req,res)=>{try{assert(req.socket.authorized);const peer=req.socket.getPeerCertificate(),principal=resolveServiceClientMtlsIdentity({'x-client-cert-verified':'SUCCESS','x-client-cert-der-base64':peer.raw.toString('base64')});assert(principal.verified);const permissions=await statusOwner.assertServiceClientCertificateActive(principal.tenantId,principal.clientId,principal.fingerprint,true);if(!permissions.includes('watchlist.sync.read'))throw Object.assign(Error('watchlist_capability_required'),{status:403});const url=new URL(req.url,'https://fixture.invalid');let result;if(url.pathname==='/api/watchlist/snapshot')result=await current.proxy.getSnapshot(principal.tenantId);else if(url.pathname==='/api/watchlist/changes')result=await current.proxy.listChanges(principal.tenantId,url.searchParams.get('after')||undefined,100);else throw Object.assign(Error('route_not_found'),{status:404});res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(result));}catch(error){res.writeHead(error.getStatus?.()||error.status||500,{'content-type':'application/json'});res.end(JSON.stringify({error:r.safeError(error)}));}});
 const port=await r.freePort();await new Promise(yes=>edge.listen(port,'127.0.0.1',yes));cleanup.push(()=>closeServer(edge));
 const get=async(route,client=worker)=>{const response=await r.request(port,pki.ca,client,route);assert.equal(response.status,200,'watchlist_https_status');return response.body.data;};
 return{root,runId,tenantId,dbName,personId,stateDirectory,identityDatabase:identity.database,machine:{clientId:worker.clientId,fingerprint:worker.fingerprint,persisted:true,purpose:'watchlist_sync'},changeStream:process.env.WATCHLIST_CHANGE_STREAM,pins,get,current:()=>current,tokenPayload:body=>({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,...body}),async reopen(){await current.app.close();await current.store.onModuleDestroy();current=await owner();return current;},async close(){for(const close of cleanup.reverse())await r.deadline(Promise.resolve().then(close),'close',10000);},custody(){for(const filename of Object.keys(require.cache)){const dist=path.relative(root,filename).replaceAll('\\','/');if(!/^(services|libs)\/[^/]+\/dist\/.*\.js$/.test(dist))continue;const source=dist.replace('/dist/','/src/').replace(/\.js$/,'.ts');if(fs.existsSync(path.join(root,source))&&!pins.some(p=>p.source===source))pins.push({source,dist,sourceSha:sha(fs.readFileSync(path.join(root,source))),distSha:sha(fs.readFileSync(filename))});}return structuredClone(pins);}}
 }catch(error){for(const close of cleanup.reverse())try{await r.deadline(Promise.resolve().then(close),'failed_setup_close',10000)}catch{}throw error;}
}
module.exports={setup};
