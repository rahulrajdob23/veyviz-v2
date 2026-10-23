'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const r = require('../lpr-effects/runtime.cjs');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout, throwError } = require('rxjs');
const runId = randomUUID(), tenantId = `invalid-image-${runId}`, dbName = `watchlist_image_${runId.replaceAll('-', '')}`;
const receiptPath = path.join(__dirname, `w05-invalid-image-after-${new Date().toISOString().replaceAll(':', '-')}-${runId}.json`);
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
  const storage = new StorageService(); assert.equal(storage.isEnabled(), false);
  const domain = new WatchlistDomainService(new WatchlistService(store, storage), {}, {}, { send: () => throwError(() => Error('Unrelated topology method must not run')) });
  const served = await r.serve(WatchlistDomainController, WatchlistDomainService, domain); apps.push(served.app);
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: served.port } }); clients.push(client);
  return { people, call: (cmd, fields) => firstValueFrom(client.send({ cmd }, { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...fields }).pipe(timeout(10000))) };
}
async function main() {
  process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb'; process.env.WATCHLIST_REDIS_URL = 'redis://127.0.0.1:51471'; process.env.WATCHLIST_CHANGE_STREAM = `fixture:invalid-image:${runId}`;
  for (const key of ['WATCHLIST_REDIS_URL_FILE', 'GCS_CREDENTIALS_JSON', 'GCS_CREDENTIALS_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_PROJECT_ID', 'GCS_WATCHLIST_BUCKET']) delete process.env[key];
  try {
    const first = await owner();
    const cases = [['Non-image bytes labelled PNG', 'data:image/png;base64,' + Buffer.from('this is not an image').toString('base64')], ['HTML data URL', 'data:text/html;base64,' + Buffer.from('<script>fixture</script>').toString('base64')]];
    const ids = [];
    for (const [name, dataUrl] of cases) {
      const id = randomUUID(); ids.push(id); let refused = false, error;
      try { await first.call('watchlist.create', { body: { id, name: 'Synthetic invalid photo', riskLevel: 'low', faces: [{ id: randomUUID(), dataUrl }] } }); }
      catch (e) { refused = true; error = r.safeError(e); }
      const persisted = await first.people.findOne({ tenantId, personId: id }).lean();
      proof.checks.push({ name, status: refused && !persisted ? 'pass' : 'failed', refused, persisted: Boolean(persisted), error });
    }
    const validId = randomUUID(), validFace = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=';
    await first.call('watchlist.create', { body: { id: validId, name: 'Synthetic valid photo', riskLevel: 'low', faces: [{ id: 'valid-face', dataUrl: validFace }] } });
    const validBefore = await first.people.findOne({tenantId, personId: validId}).lean();
    await assert.rejects(first.call('watchlist.update', { id: validId, body: { name: 'Rejected edited name', facesToAdd: [{ dataUrl: cases[0][1] }] } }), e => (e.statusCode ?? e.status) === 400);
    assert.deepEqual(await first.people.findOne({tenantId, personId: validId}).lean(), validBefore);
    proof.checks.push({name:'Valid native profile persists; invalid photo update refuses400 without changing existing profile',status:'pass'});
    const cold = await owner();
    proof.coldPersistedCount = await cold.people.countDocuments({ tenantId, personId: { $in: ids } });
    assert.deepEqual(await cold.people.findOne({tenantId,personId:validId}).lean(),validBefore);
    proof.checks.push({name:'Independent cold owner retains valid profile and zero rejected profiles',status:proof.coldPersistedCount===0?'pass':'failed'});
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
