'use strict';
// W04 real lease expiry/reclaim: stale projection failure cannot reset a replacement claim.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose'), Redis = require('ioredis');
const { throwError } = require('rxjs');
const r = require('../lpr-effects/runtime.cjs');
const root = process.cwd(), runId = randomUUID(), tenantId = `withdrawal-${randomUUID()}`;
const personId = randomUUID(), dbName = `watchlist_withdrawal_claim_${runId.replaceAll('-', '')}`;
const redisUrl = 'redis://127.0.0.1:51471', streamName = `fixture:withdrawal:${runId}`;
const sha = value => createHash('sha256').update(value).digest('hex');
const proof = { status: 'running', runId, dbName, tenantId, personId, startedAt: new Date().toISOString(), pins: [], checks: [],
  limitations: ['Native Watchlist store/service/domain/controller, real Mongo and real Redis; synthetic initial profile/data URL with native storage disabled.',
    'Fault disconnects only the first store-owned Redis client after its real Mongo deletion has completed, before native MULTI; no Redis reply or Mongo result fabrication.',
    'Actual Alerts WatchlistEventsService current lookup/threshold RPC is separate from worker inference/application and a full qualifying Alert journey.',
    'Snapshot content is inspected, not claimed worker-applied. No external storage/provider/messages, global Redis command, cleanup, database drop, or deployment.'], fixturesRetained: true };
const connections = [], owners = [], apps = []; let inspector, alertLookup;
function load(service, file) {
  const source = `services/${service}/src/${file}.ts`, dist = `services/${service}/dist/${file}.js`;
  assert.ok(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `Stale compiled owner: ${source}`);
  if (!proof.pins.some(p => p.source === source)) proof.pins.push({ source, dist, sourceSha256: sha(fs.readFileSync(source)), distSha256: sha(fs.readFileSync(dist)) });
  return require(path.join(root, dist));
}
function watchlist(file) { return load('watchlist', file); }
async function bounded(name, fn, ms = 20000) { proof.stage = name; console.log('[watchlist-withdrawal] ' + name); return r.deadline(Promise.resolve().then(fn), name, ms); }
async function connection() { const c = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 4000, socketTimeoutMS: 10000 }).asPromise(); connections.push(c); return c; }
async function owner() {
  const c = await connection();
  const model = (file, schema) => c.model(schema, watchlist('models/' + file)[schema]);
  const people = model('watchlist-person.model', 'WatchlistPersonSchema'), matches = model('watchlist-match.model', 'WatchlistMatchSchema');
  const subscribers = model('watchlist-subscriber.model', 'WatchlistSubscriberSchema'), sync = model('watchlist-sync-config.model', 'WatchlistSyncConfigSchema'), policies = model('watchlist-policy.model', 'WatchlistPolicySchema');
  await Promise.all([people, matches, subscribers, sync, policies].map(m => m.createIndexes()));
  const { WatchlistStore } = watchlist('services/watchlist.store'), { WatchlistService } = watchlist('services/watchlist.service'), { StorageService } = watchlist('services/storage.service');
  const { WatchlistDomainService } = watchlist('domains/watchlist/watchlist.service'), { WatchlistDomainController } = watchlist('domains/watchlist/watchlist.controller');
  const store = new WatchlistStore(people, matches, subscribers, sync, policies);
  const item = { c, people, matches, store }; owners.push(item);
  await store.onModuleInit();
  const storage = new StorageService(); assert.equal(storage.isEnabled(), false, 'No external storage allowed');
  const service = new WatchlistService(store, storage);
  const denied = async () => { throw Error('Policy/purge outside withdrawal proof'); };
  const topology = { send: () => throwError(() => Error('Topology not used in tenant profile CRUD proof')) };
  const domain = new WatchlistDomainService(service, { get: denied, update: denied }, { purgeTenant: denied }, topology);
  Object.assign(item, { service, domain, controller: new WatchlistDomainController(domain) }); return item;
}
const payload = body => ({ tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...body });
const cacheKey = `tenant:${tenantId}:watchlist:person:${personId}`;
const facesKey = `${cacheKey}:faces`, indexKey = `tenant:${tenantId}:watchlist:persons`, streamKey = `tenant:${tenantId}:${streamName}`;
async function state(o) {
  return { mongoPeople: await o.people.countDocuments({ tenantId }), mongoMatches: await o.matches.countDocuments({ tenantId }),
    cachePresent: Boolean(await inspector.get(cacheKey)), faceCount: await inspector.llen(facesKey), indexed: await inspector.zscore(indexKey, personId),
    stream: await inspector.xrange(streamKey, '-', '+') };
}
function boundedState(s) { return { ...s, stream: s.stream.map(([cursor, fields]) => ({ cursor, fields: Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]])) })) }; }

function gate() { let release, entered; return { wait: new Promise(r => { release = r; }), signal: new Promise(r => { entered = r; }), release: () => release(), entered: () => entered() }; }
async function main() {
  process.env.NODE_ENV = 'test'; process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb'; process.env.WATCHLIST_REDIS_URL = redisUrl;
  process.env.WATCHLIST_CHANGE_STREAM = streamName; process.env.WATCHLIST_SERVICE_TLS_ENABLED = 'false';
  for (const key of ['WATCHLIST_REDIS_URL_FILE', 'REDIS_URL_FILE', 'INTERNAL_SERVICE_TOKEN_FILE', 'GCS_CREDENTIALS_JSON', 'GCS_CREDENTIALS_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_PROJECT_ID', 'GCS_WATCHLIST_BUCKET']) delete process.env[key];
  proof.limitations.push('Native owned pollers are paused so two explicit calls exercise the same production projectPendingWithdrawals claim path deterministically.',
    'Lease expires with the actual native wall clock; no Date replacement or manual lease/completion/status writes. Only the old claimed owner Redis client is disconnected.');
  proof.driverSha256 = sha(fs.readFileSync(__filename)); proof.helperSha256 = sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs')));
  inspector = new Redis(redisUrl, { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }); await inspector.connect(); assert.equal(await inspector.ping(), 'PONG');
  const old = await owner(), newer = await owner(); old.store.withdrawalPoller.stop(); newer.store.withdrawalPoller.stop();
  await old.controller.create(payload({ body: { id: personId, name: 'Synthetic claim profile', riskLevel: 'medium', faces: [{ id: 'owned-face', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] } }));
  const savedProjection = old.store.projectWithdrawal.bind(old.store);
  old.store.projectWithdrawal = async () => { throw Error('Controlled interruption before Redis projection'); };
  await assert.rejects(old.controller.delete(payload({ id: personId })), /before Redis projection/);
  const initial = await old.people.findOne({ tenantId, personId }).lean(); assert.equal(initial.withdrawal.status, 'pending'); assert.equal(initial.person, undefined);
  const oldGate = gate(), newGate = gate(); let oldClaim, newClaim;
  old.store.projectWithdrawal = async (tenant, w, claimed) => { oldClaim = w; assert.equal(claimed, true); oldGate.entered(); await oldGate.wait; return savedProjection(tenant, w, claimed); };
  const nativeNewProjection = newer.store.projectWithdrawal.bind(newer.store);
  newer.store.projectWithdrawal = async (tenant, w, claimed) => { newClaim = w; assert.equal(claimed, true); newGate.entered(); await newGate.wait; return nativeNewProjection(tenant, w, claimed); };
  const oldWork = old.store.projectPendingWithdrawals(); await bounded('actual first Mongo claim acquired', () => oldGate.signal);
  assert.equal(oldClaim.attemptCount, 1); assert.ok(oldClaim.leaseUntil instanceof Date); assert.equal(oldClaim.eventId, initial.withdrawal.eventId);
  proof.firstClaim = { ...oldClaim }; proof.checks.push('Actual conditional Mongo claim owns attempt1 and a native BSON Date lease');
  await bounded('actual30second lease expires without manual Date/row changes', () => new Promise(resolve => setTimeout(resolve, Math.max(1, oldClaim.leaseUntil.getTime() - Date.now() + 50))), 32000);
  const newWork = newer.store.projectPendingWithdrawals(); await bounded('actual replacement Mongo claim acquired', () => newGate.signal);
  assert.equal(newClaim.attemptCount, 2); assert.ok(newClaim.leaseUntil instanceof Date); assert.ok(newClaim.leaseUntil.getTime() > oldClaim.leaseUntil.getTime()); assert.equal(newClaim.eventId, oldClaim.eventId);
  const beforeStale = await newer.people.findOne({ tenantId, personId }).lean(); assert.equal(beforeStale.withdrawal.status, 'projecting');
  proof.replacementClaim = { ...newClaim }; proof.checks.push('Independent actual owner reclaims the genuinely expired lease as attempt2 with the same immutable event');
  old.store.redis.disconnect(false); oldGate.release(); assert.equal(await bounded('stale owner native failure returns', () => oldWork), true);
  const afterStale = await newer.people.findOne({ tenantId, personId }).lean(); assert.deepEqual(afterStale, beforeStale);
  assert.equal(await inspector.ping(), 'PONG'); proof.checks.push('Stale attempt1 real Redis transport failure cannot reset attempt2 status/lease/backoff or mutate the retained row');
  newGate.release(); assert.equal(await bounded('replacement actual Redis projection completes', () => newWork), true);
  const final = await newer.people.findOne({ tenantId, personId }).lean(); assert.equal(final.withdrawal.status, 'projected'); assert.equal(final.withdrawal.attemptCount, 2); assert.equal(final.withdrawal.eventId, oldClaim.eventId);
  assert.equal(final.withdrawal.leaseUntil, undefined); assert.equal(await inspector.get(cacheKey), null); assert.equal(await inspector.llen(facesKey), 0);
  const events = (await inspector.xrange(streamKey, '-', '+')).map(([cursor, fields]) => ({ cursor, fields: Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]])) }));
  const deletes = events.filter(x => x.fields.type === 'watchlist.person.delete'); assert.equal(deletes.length, 1); assert.equal(deletes[0].fields.eventId, oldClaim.eventId);
  proof.final = { withdrawal: final.withdrawal, deleteEvent: deletes[0] }; proof.checks.push('Replacement owner completes one real Redis withdrawal with exact immutable event identity and terminal PII-free row');
  for (const p of proof.pins) { assert.equal(sha(fs.readFileSync(p.source)), p.sourceSha256); assert.equal(sha(fs.readFileSync(p.dist)), p.distSha256); }
  assert.equal(sha(fs.readFileSync(__filename)), proof.driverSha256); assert.equal(sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs'))), proof.helperSha256); proof.status = 'passed';
}
const watchdog = setTimeout(() => { console.error('Withdrawal claim overall deadline'); process.exit(1); }, 90000); watchdog.unref();
main().catch(e => { proof.status = 'failed_setup_or_oracle'; proof.failure = { ...r.safeError(e), stage: proof.stage, stack: String(e.stack).split('\n').slice(0,5) }; }).finally(async () => {
  for (const o of owners) { if (o.store.redis?.status === 'end') { o.store.redis = null; o.store.ready = false; } await o.store.onModuleDestroy().catch(() => {}); }
  if (inspector?.status !== 'end') await inspector?.quit(); for (const c of connections) if (c.readyState) await c.close(); clearTimeout(watchdog);
  proof.finishedAt = new Date().toISOString(); const file = `withdrawal-claim-race-real-owner-${proof.finishedAt.replaceAll(':','-')}-${runId}.json`;
  fs.writeFileSync(path.join(__dirname, file), JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' }); console.log(JSON.stringify({ status: proof.status, receipt: file, checks: proof.checks.length })); if (proof.status !== 'passed') process.exitCode = 1;
});
