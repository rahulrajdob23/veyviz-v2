'use strict';
// W04 repair proof: native terminal withdrawal, projection recovery and delayed-writer fences.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose'), Redis = require('ioredis');
const { throwError } = require('rxjs');
const r = require('../lpr-effects/runtime.cjs');
const root = process.cwd(), runId = randomUUID(), tenantId = `withdrawal-${randomUUID()}`;
const personId = randomUUID(), dbName = `watchlist_withdrawal_after_${runId.replaceAll('-', '')}`;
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

function pausePoller(o) { o.store.withdrawalPoller?.stop(); }
const personInput = id => ({ id, name: 'Synthetic terminal profile', riskLevel: 'medium', enabled: true,
  faces: [{ id: 'owned-face', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] });
async function create(o, id = personId) { return o.controller.create(payload({ body: personInput(id) })); }
const fenceKey = id => `tenant:${tenantId}:watchlist:person:${id}:withdrawn`;
async function terminal(o, id) {
  const row = await o.people.findOne({ tenantId, personId: id }).lean();
  assert.ok(row?.withdrawal, 'Retained terminal authority must exist'); assert.equal(row.person, undefined);
  assert.equal(row.faces, undefined); assert.equal(row.withdrawal.personId, id);
  assert.equal(await o.store.getPerson(tenantId, id), null);
  assert.equal(await inspector.get(`tenant:${tenantId}:watchlist:person:${id}`), null);
  return row.withdrawal;
}
async function deleteEvents(id) {
  const rows = await inspector.xrange(streamKey, '-', '+');
  return rows.map(([cursor, fields]) => ({ cursor, fields: Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]])) }))
    .filter(x => x.fields.type === 'watchlist.person.delete' && x.fields.personId === id);
}
function gate() { let release, entered; return { wait: new Promise(r => { release = r; }), signal: new Promise(r => { entered = r; }), release: () => release(), entered: () => entered() }; }
async function waitFor(name, predicate) { return bounded(name, async () => { for (let i = 0; i < 100; i++) { if (await predicate()) return; await new Promise(r => setTimeout(r, 100)); } throw Error('Native recovery did not complete'); }, 12000); }
async function main() {
  process.env.NODE_ENV = 'test'; process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb'; process.env.WATCHLIST_REDIS_URL = redisUrl;
  process.env.WATCHLIST_CHANGE_STREAM = streamName; process.env.WATCHLIST_SERVICE_TLS_ENABLED = 'false'; process.env.WATCHLIST_INGEST_TIMEOUT_MS = '2000';
  for (const key of ['WATCHLIST_REDIS_URL_FILE', 'REDIS_URL_FILE', 'INTERNAL_SERVICE_TOKEN_FILE', 'GCS_CREDENTIALS_JSON', 'GCS_CREDENTIALS_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_PROJECT_ID', 'GCS_WATCHLIST_BUCKET']) delete process.env[key];
  proof.limitations.push('Some owned native pollers paused only for deterministic race barriers; the cold-restart case admits the actual native adaptive poller. No physical process kill is claimed.',
    'Only the unique fixture tenant stream/fence keys are removed for declared Redis-state-loss inputs. No FLUSH, shared Redis stop or other tenant mutation.',
    'An already-admitted Alert finishing after withdrawal is separate and unproved by fresh current-authority refusal.');
  proof.driverSha256 = sha(fs.readFileSync(__filename)); proof.helperSha256 = sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs'))); load('alerts', 'http-rpc-exception.filter');
  inspector = new Redis(redisUrl, { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }); await inspector.connect(); assert.equal(await inspector.ping(), 'PONG');
  const first = await owner(); pausePoller(first); await create(first);
  const before = await state(first), initialCursor = before.stream[0][0]; assert.equal(before.mongoPeople, 1);
  const nativeDelete = first.store.deletePersonAuthority.bind(first.store); let saved;
  first.store.deletePersonAuthority = async (...args) => { saved = await nativeDelete(...args); assert.ok(saved.eventId); first.store.redis.disconnect(false); return saved; };
  await assert.rejects(first.controller.delete(payload({ id: personId })), /Connection is closed/);
  const rawFault = await first.people.findOne({ tenantId, personId }).lean(); assert.equal(rawFault.person, undefined); assert.equal(rawFault.withdrawal.status, 'pending');
  assert.equal(await inspector.get(cacheKey) !== null, true); assert.equal((await deleteEvents(personId)).length, 0);
  proof.initialFault = { immutableIdentity: { eventId: saved.eventId, occurredAt: saved.occurredAt }, terminalRow: rawFault, independentRedisPing: await inspector.ping() };
  const cold = await owner(); pausePoller(cold);
  const retry = await cold.store.deletePerson(tenantId, personId), repeat = await cold.store.deletePerson(tenantId, personId);
  assert.equal(retry.eventId, saved.eventId); assert.equal(retry.occurredAt, saved.occurredAt); assert.deepEqual(repeat, retry);
  const stable = await terminal(cold, personId); assert.equal(stable.status, 'projected');
  assert.equal((await deleteEvents(personId)).length, 1); assert.equal(await inspector.llen(facesKey), 0); assert.equal(await inspector.zscore(indexKey, personId), null);
  assert.equal((await cold.store.listChanges(tenantId, initialCursor)).changes[0].type, 'watchlist.person.delete');
  await assert.rejects(create(cold, personId), /enroll with a new person id/);
  proof.checks.push('Original Mongo→Redis fault cold-retry projects the retained PII-free stable withdrawal once; repeat and same-ID reenrollment cannot restore profile');

  const ackId = randomUUID(); await create(cold, ackId);
  const nativeMulti = cold.store.redis.multi.bind(cold.store.redis); let loseAck = true;
  cold.store.redis.multi = (...args) => { const p = nativeMulti(...args), exec = p.exec.bind(p); p.exec = async (...execArgs) => { const result = await exec(...execArgs); if (loseAck) { loseAck = false; throw Error('Controlled response lost AFTER native Redis EXEC'); } return result; }; return p; };
  await assert.rejects(cold.controller.delete(payload({ id: ackId })), /AFTER native Redis EXEC/); cold.store.redis.multi = nativeMulti;
  const beforeAckRetry = await deleteEvents(ackId); assert.equal(beforeAckRetry.length, 1);
  const ackRetry = await cold.store.deletePerson(tenantId, ackId); assert.equal(ackRetry.eventId, beforeAckRetry[0].fields.eventId);
  assert.deepEqual(await deleteEvents(ackId), beforeAckRetry); await terminal(cold, ackId);
  proof.checks.push('Lost Redis projection acknowledgement reuses exact logical event/cursor with no duplicate stream append');

  const beforeMongoId = randomUUID(); await create(cold, beforeMongoId); const beforeMongo = gate(), nativePersist = cold.store.persistPersonAuthority.bind(cold.store);
  cold.store.persistPersonAuthority = async (...args) => { if (args[1].id === beforeMongoId && !args[3]) { beforeMongo.entered(); await beforeMongo.wait; } return nativePersist(...args); };
  const preUpdate = cold.store.updatePerson(tenantId, beforeMongoId, { name: 'Delayed old update' }); await beforeMongo.signal;
  await cold.store.deletePerson(tenantId, beforeMongoId); beforeMongo.release(); assert.equal(await preUpdate, null); cold.store.persistPersonAuthority = nativePersist;
  await terminal(cold, beforeMongoId); assert.equal((await deleteEvents(beforeMongoId)).length, 1);
  proof.checks.push('Update paused before real Mongo conditional write cannot upsert/resurrect a terminal row');

  const afterMongoId = randomUUID(); const oldPerson = (await create(cold, afterMongoId)).data, afterMongo = gate(), nativeProject = cold.store.projectPerson.bind(cold.store);
  cold.store.projectPerson = async (...args) => { if (args[1].id === afterMongoId) { afterMongo.entered(); await afterMongo.wait; } return nativeProject(...args); };
  const postUpdate = cold.store.updatePerson(tenantId, afterMongoId, { name: 'Delayed projection' }); const postRefusal = assert.rejects(postUpdate, /withdrawn/); await afterMongo.signal;
  await cold.store.deletePerson(tenantId, afterMongoId); afterMongo.release(); await postRefusal; cold.store.projectPerson = nativeProject;
  await terminal(cold, afterMongoId); assert.equal((await deleteEvents(afterMongoId)).length, 1);
  await cold.store.updateLastSeen(tenantId, afterMongoId, new Date().toISOString()); await terminal(cold, afterMongoId);
  proof.checks.push('Update paused after real Mongo write is refused atomically by terminal Redis fence; last-seen cannot restore cache');

  const concurrentId = randomUUID(); await create(cold, concurrentId); const other = await owner(); pausePoller(other);
  const deletes = await Promise.all([cold.store.deletePerson(tenantId, concurrentId), other.store.deletePerson(tenantId, concurrentId)]);
  assert.equal(deletes[0].eventId, deletes[1].eventId); assert.equal(deletes[0].occurredAt, deletes[1].occurredAt); assert.equal((await deleteEvents(concurrentId)).length, 1);
  await terminal(other, concurrentId); proof.checks.push('Concurrent independent native owners preserve one terminal identity/stream event');

  const raceId = randomUUID(); await create(cold, raceId); const snapshotGate = gate(), nativeList = cold.store.listPeople.bind(cold.store);
  cold.store.listPeople = async (...args) => { snapshotGate.entered(); await snapshotGate.wait; return nativeList(...args); };
  const racingSnapshot = cold.store.getSnapshot(tenantId); await snapshotGate.signal; await other.store.deletePerson(tenantId, raceId); snapshotGate.release();
  const snapshot = await racingSnapshot; cold.store.listPeople = nativeList; assert.equal(snapshot.people.some(p => p.id === raceId), false);
  const racedChanges = await cold.store.listChanges(tenantId, snapshot.nextCursor); assert.ok(racedChanges.changes.some(x => x.personId === raceId && x.type === 'watchlist.person.delete'));
  proof.snapshotRace = { nextCursor: snapshot.nextCursor, people: snapshot.people.map(p => p.id), changes: racedChanges.changes.map(x => ({ cursor: x.cursor, type: x.type, personId: x.personId })) };
  proof.checks.push('Snapshot cursor-before-inventory boundary keeps concurrent withdrawal replayable');

  const autoId = randomUUID(); const broken = await owner(); pausePoller(broken); await create(broken, autoId);
  const autoDelete = broken.store.deletePersonAuthority.bind(broken.store); broken.store.deletePersonAuthority = async (...args) => { const row = await autoDelete(...args); broken.store.redis.disconnect(false); return row; };
  await assert.rejects(broken.store.deletePerson(tenantId, autoId), /Connection is closed/);
  const automatic = await owner(); // Leave the actual registered native adaptive poller running.
  await waitFor('cold native poller resumes pending withdrawal without DELETE request', async () => (await automatic.people.findOne({ tenantId, personId: autoId }).lean()).withdrawal.status === 'projected');
  await terminal(automatic, autoId); assert.equal((await deleteEvents(autoId)).length, 1); pausePoller(automatic);
  proof.checks.push('Cold native adaptive poller independently claims and recovers pending withdrawal without another human DELETE');

  const priorLatest = (await inspector.xrevrange(streamKey, '+', '-', 'COUNT', 1))[0][0];
  proof.beforeOwnedRedisLoss = { latest: priorLatest, rows: (await inspector.xrange(streamKey, '-', '+')).length };
  await inspector.del(streamKey, fenceKey(afterMongoId));
  await assert.rejects(cold.store.listChanges(tenantId, priorLatest), /recover with snapshot/);
  assert.ok(await inspector.get(fenceKey(afterMongoId)), 'Sync recovery must restore lost terminal fence');
  await assert.rejects(nativeProject(tenantId, oldPerson, [], ['eventId', randomUUID(), 'type', 'watchlist.person.upsert']), /withdrawn/);
  await assert.rejects(cold.store.listChanges(tenantId, '9999999999999-0'), /recover with snapshot/);
  const reset = await cold.store.getSnapshot(tenantId); assert.deepEqual(reset.people, []); assert.ok(reset.nextCursor);
  proof.afterOwnedRedisLoss = { snapshot: reset, events: (await inspector.xrange(streamKey, '-', '+')).length, originalLogicalId: (await deleteEvents(personId))[0].fields.eventId };
  assert.equal(proof.afterOwnedRedisLoss.originalLogicalId, saved.eventId); proof.checks.push('Owned Redis stream/fence loss restores terminal guards before sync/upsert and requires missing/ahead cursor reset; same logical withdrawal IDs survive');

  const { WatchlistDomainService } = watchlist('domains/watchlist/watchlist.service'), { WatchlistDomainController } = watchlist('domains/watchlist/watchlist.controller');
  const served = await r.serve(WatchlistDomainController, WatchlistDomainService, cold.domain); apps.push(served.app); process.env.WATCHLIST_SERVICE_HOST = '127.0.0.1'; process.env.WATCHLIST_SERVICE_PORT = String(served.port);
  const { WatchlistEventsService } = load('alerts', 'services/watchlist-events.service'); alertLookup = new WatchlistEventsService(); alertLookup.onModuleInit();
  assert.equal(await alertLookup.getPerson(tenantId, personId), null); const threshold = await alertLookup.resolveMatchThreshold(tenantId, personId); assert.equal(threshold.resolved, false);
  proof.lateCurrentLookup = { person: null, threshold }; proof.checks.push('Actual native Alerts fresh current-profile/threshold RPC refuses withdrawn profile; admitted-in-flight race remains separate');
  for (const p of proof.pins) { assert.equal(sha(fs.readFileSync(p.source)), p.sourceSha256); assert.equal(sha(fs.readFileSync(p.dist)), p.distSha256); }
  assert.equal(sha(fs.readFileSync(__filename)), proof.driverSha256); assert.equal(sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs'))), proof.helperSha256);
  proof.status = 'passed';
}
const watchdog = setTimeout(() => { console.error('Withdrawal after overall deadline'); process.exit(1); }, 120000); watchdog.unref();
main().catch(e => { proof.status = 'failed_setup_or_oracle'; proof.failure = { ...r.safeError(e), stage: proof.stage, stack: String(e.stack).split('\n').slice(0,5) }; }).finally(async () => {
  await alertLookup?.onModuleDestroy(); for (const app of apps.reverse()) await app.close();
  for (const o of owners) { if (o.store.redis?.status === 'end') { o.store.redis = null; o.store.ready = false; } await o.store.onModuleDestroy().catch(() => {}); }
  if (inspector?.status !== 'end') await inspector?.quit(); for (const c of connections) if (c.readyState) await c.close(); clearTimeout(watchdog);
  proof.finishedAt = new Date().toISOString(); const file = `withdrawal-after-real-owner-${proof.finishedAt.replaceAll(':','-')}-${runId}.json`;
  fs.writeFileSync(path.join(__dirname, file), JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' }); console.log(JSON.stringify({ status: proof.status, receipt: file, checks: proof.checks.length }));
  if (proof.status !== 'passed') process.exitCode = 1;
});
