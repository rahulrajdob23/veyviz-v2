'use strict';
// W04 reproduction: native Mongo deletion commits before an owned Redis connection is lost.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose'), Redis = require('ioredis');
const { throwError } = require('rxjs');
const r = require('../lpr-effects/runtime.cjs');
const root = process.cwd(), runId = randomUUID(), tenantId = `withdrawal-${randomUUID()}`;
const personId = randomUUID(), dbName = `watchlist_withdrawal_${runId.replaceAll('-', '')}`;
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
async function main() {
  process.env.NODE_ENV = 'test'; process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb'; process.env.WATCHLIST_REDIS_URL = redisUrl;
  process.env.WATCHLIST_CHANGE_STREAM = streamName; process.env.WATCHLIST_SERVICE_TLS_ENABLED = 'false'; process.env.WATCHLIST_INGEST_TIMEOUT_MS = '2000';
  for (const key of ['WATCHLIST_REDIS_URL_FILE', 'REDIS_URL_FILE', 'INTERNAL_SERVICE_TOKEN_FILE', 'GCS_CREDENTIALS_JSON', 'GCS_CREDENTIALS_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_PROJECT_ID', 'GCS_WATCHLIST_BUCKET']) delete process.env[key];
  proof.driverSha256 = sha(fs.readFileSync(__filename)); proof.helperSha256 = sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs')));
  load('alerts', 'http-rpc-exception.filter');
  inspector = new Redis(redisUrl, { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }); await bounded('independent real Redis PING', async () => { await inspector.connect(); assert.equal(await inspector.ping(), 'PONG'); });
  const first = await bounded('native owner creation with real Mongo authority', owner);
  const created = await first.controller.create(payload({ body: { id: personId, name: 'Synthetic withdrawal profile', riskLevel: 'medium', enabled: true,
    faces: [{ id: 'owned-face', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] } }));
  assert.equal(created.data.id, personId); const before = await state(first); assert.equal(before.mongoPeople, 1); assert.equal(before.cachePresent, true); assert.equal(before.faceCount, 1); assert.equal(before.stream.length, 1);
  const cursor = before.stream[0][0], initialChanges = await first.store.listChanges(tenantId); assert.equal(initialChanges.changes[0].type, 'watchlist.person.upsert');
  proof.before = boundedState(before); proof.originalCursor = cursor; proof.checks.push('Supported native profile creation persisted Mongo authority, Redis cache/faces/index and real upsert stream');
  const nativeDelete = first.store.deletePersonAuthority.bind(first.store); let committed = false, nativeMultiCalls = 0;
  const nativeMulti = first.store.redis.multi.bind(first.store.redis);
  first.store.redis.multi = (...args) => { nativeMultiCalls++; return nativeMulti(...args); };
  first.store.deletePersonAuthority = async (...args) => {
    await nativeDelete(...args); assert.equal(await first.people.countDocuments({ tenantId, personId }), 0); committed = true;
    first.store.redis.disconnect(false); // Actual owned transport loss; no global Redis outage or fabricated exec result.
  };
  let deletionError; try { await bounded('real delete then owned Redis transport loss', () => first.controller.delete(payload({ id: personId }))); } catch (e) { deletionError = r.safeError(e); }
  assert.equal(committed, true); assert.ok(deletionError, 'Connection loss must be visible'); assert.equal(nativeMultiCalls, 1);
  const afterFault = await state(first); assert.equal(afterFault.mongoPeople, 0); assert.equal(afterFault.cachePresent, true); assert.deepEqual(afterFault.stream, before.stream);
  proof.fault = { deletionError, nativeMultiCalls, mongoCommittedBeforeTransportLoss: committed, state: boundedState(afterFault), independentRedisPing: await inspector.ping() };
  proof.checks.push('Real Mongo delete committed; actual failed MULTI leaves cache and upsert stream untouched while independent Redis remains healthy');
  const cold = await bounded('cold native owner/new Mongo and Redis clients', owner);
  let retryError; try { await cold.controller.delete(payload({ id: personId })); } catch (e) { retryError = r.safeError(e); }
  assert.equal(retryError?.status, 404); assert.equal(await cold.store.deletePerson(tenantId, personId), null);
  const afterRetry = await state(cold); assert.deepEqual(afterRetry, afterFault);
  const changes = await cold.controller.changes(payload({ after: cursor, limit: 100 })); assert.deepEqual(changes.data.changes, []); assert.equal(changes.data.nextCursor, cursor);
  const snapshot = await cold.controller.snapshot(payload({})); assert.deepEqual(snapshot.data.people, []); assert.equal(snapshot.data.nextCursor, cursor);
  proof.cold = { retryError, state: boundedState(afterRetry), changes: changes.data, snapshot: snapshot.data };
  proof.checks.push('Cold delete retries 404/null and emit no tombstone or forced snapshot-reset; full explicit snapshot shows empty authoritative inventory');
  const { WatchlistDomainService } = watchlist('domains/watchlist/watchlist.service'), { WatchlistDomainController } = watchlist('domains/watchlist/watchlist.controller');
  const served = await r.serve(WatchlistDomainController, WatchlistDomainService, cold.domain); apps.push(served.app); process.env.WATCHLIST_SERVICE_HOST = '127.0.0.1'; process.env.WATCHLIST_SERVICE_PORT = String(served.port);
  const { WatchlistEventsService } = load('alerts', 'services/watchlist-events.service'); alertLookup = new WatchlistEventsService(); alertLookup.onModuleInit();
  const latePerson = await alertLookup.getPerson(tenantId, personId), lateThreshold = await alertLookup.resolveMatchThreshold(tenantId, personId);
  assert.equal(latePerson, null); assert.equal(lateThreshold.resolved, false); assert.equal(lateThreshold.reasonCode, 'watchlist_person_not_found_or_wrong_tenant');
  proof.lateCurrentLookup = { person: latePerson, threshold: lateThreshold }; proof.checks.push('Actual Alerts current lookup and threshold RPC refuse deleted owner profile; separate from worker withdrawal application');
  for (const p of proof.pins) { assert.equal(sha(fs.readFileSync(p.source)), p.sourceSha256); assert.equal(sha(fs.readFileSync(p.dist)), p.distSha256); }
  assert.equal(sha(fs.readFileSync(__filename)), proof.driverSha256); assert.equal(sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs'))), proof.helperSha256);
  proof.status = 'reproduced_gap'; proof.failedOracle = 'A committed withdrawal must remain replayable/recoverable after transport loss; cold incremental reconnect has neither tombstone nor reset signal.';
}
const watchdog = setTimeout(() => { console.error('Withdrawal overall deadline'); process.exit(1); }, 90000); watchdog.unref();
main().catch(e => { proof.status = 'failed_setup_or_oracle'; proof.failure = { ...r.safeError(e), stage: proof.stage, stack: String(e.stack).split('\n').slice(0,5) }; }).finally(async () => {
  await alertLookup?.onModuleDestroy(); for (const app of apps.reverse()) await app.close();
  for (const o of owners) { if (o.store.redis?.status === 'end') { o.store.redis = null; o.store.ready = false; } await o.store.onModuleDestroy().catch(() => {}); }
  if (inspector?.status !== 'end') await inspector?.quit(); for (const c of connections) if (c.readyState) await c.close(); clearTimeout(watchdog);
  proof.finishedAt = new Date().toISOString(); const file = `withdrawal-real-owner-${proof.finishedAt.replaceAll(':','-')}-${runId}.json`;
  fs.writeFileSync(path.join(__dirname, file), JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' }); console.log(JSON.stringify({ status: proof.status, receipt: file, checks: proof.checks.length }));
  if (proof.status !== 'passed') process.exitCode = 1;
});
