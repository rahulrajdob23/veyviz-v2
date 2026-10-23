'use strict';
// Native product owners and persistence; only external provider transport is loopback.
const assert = require('node:assert/strict'), http = require('node:http');
const { createHmac, randomBytes, createHash } = require('node:crypto');
const r = require('../lpr-effects/runtime.cjs');
const { ConfigService } = require('@nestjs/config');
const { Module } = require('@nestjs/common'), { NestFactory } = require('@nestjs/core');
const express = require('express');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const { DeliveryOutboxService } = r.product('alerts', 'services/delivery-outbox.service');
const { NotificationService } = r.product('alerts', 'notification.service');
const { DeliveryJobSchema } = r.product('alerts', 'models/delivery-job.model');
const { DeliveryAttemptSchema } = r.product('alerts', 'models/delivery-attempt.model');
const { MetaDeliveryCallbackController } = r.product('alerts', 'domains/meta-delivery-callback.controller');
const { MetaWebhookController } = r.product('api-gateway', 'api/alerts/meta-webhook.controller');
const { ProblemDetailsFilter } = r.product('api-gateway', 'common/problem.filter');
const { AppI18nService } = r.product('api-gateway', 'i18n/app-i18n.service');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const nativeFetch = global.fetch;
const {HttpRpcExceptionFilter}=r.product('alerts','http-rpc-exception.filter');
function allPins() {
  const pins = {};
  for (const loaded of Object.keys(require.cache)) {
    const relative = r.path.relative(r.root, loaded).replaceAll('\\', '/');
    const m = relative.match(/^(services|libs)\/([^/]+)\/dist\/(.+)\.js$/); if (!m) continue;
    const tail = m[3].replace(new RegExp('^services/' + m[2] + '/src/'), '');
    const source = m[1] + '/' + m[2] + '/src/' + tail + '.ts';
    if (!r.fs.existsSync(r.path.join(r.root, source))) continue;
    assert.ok(r.fs.statSync(loaded).mtimeMs >= r.fs.statSync(r.path.join(r.root, source)).mtimeMs, 'Stale native owner: ' + relative);
    for (const file of [source, relative]) pins[file] = createHash('sha256').update(r.fs.readFileSync(r.path.join(r.root, file))).digest('hex');
  }
  for (const file of [__filename, r.path.join(__dirname, '../lpr-effects/runtime.cjs'), r.path.join(__dirname, 'meta-callback-connected-owner.cjs')]) pins[r.path.relative(r.root, file).replaceAll('\\', '/')] = createHash('sha256').update(r.fs.readFileSync(file)).digest('hex');
  return Object.fromEntries(Object.entries(pins).sort(([a], [b]) => a.localeCompare(b)));
}
const pinPath=r.path.join(__dirname,'N04-current-transaction-regression-pins.json');
if(process.argv.includes('--prepare')){
  assert.ok(!r.fs.existsSync(pinPath),'Proof pins immutable');const pins=allPins();
  const prior=JSON.parse(r.fs.readFileSync(r.path.join(__dirname,'N05-meta-callback-transaction-after-pins.json'))).pins;
  for(const[file,sha]of Object.entries(prior)){
    if(file.endsWith('/N05-meta-callback-transaction-after.cjs'))continue;
    assert.equal(pins[file],sha,'Unreviewed dependency change: '+file);
  }
  r.fs.writeFileSync(pinPath,JSON.stringify({pins,originalSha:createHash('sha256').update(r.fs.readFileSync(r.path.join(__dirname,'meta-callback-connected-owner.cjs'))).digest('hex')},null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({prepared:true,pairs:(Object.keys(pins).length-3)/2,pinsSha:createHash('sha256').update(r.fs.readFileSync(pinPath)).digest('hex')}));process.exit(0);
}
async function main() {
  const run = r.randomUUID(), dbName = `n04_current_${run.replaceAll('-', '')}`, tenantId = `fixture-${run}`;
  const checks = [], provider = { media: 0, messages: 0, snapshots: 0 }, ownerApps = [];
  const secret = randomBytes(48).toString('hex'), phoneId = '1234567890', recipient = '10000000000';
  let conn, cold, outbox, server, gateway, beforePins, failure;
  const timer=setTimeout(()=>{console.error('N04 native fixture deadline exceeded');process.exit(1);},60000);timer.unref();
  const check = async (name, action) => {
    try { checks.push({ name, status: 'pass', actual: await action() }); }
    catch (error) { const safe=r.safeError(error);safe.message='Native N04 oracle failed; named check retained';checks.push({ name, status: 'failed', error:safe }); throw error; }
  };
  try {
    const sealed=JSON.parse(r.fs.readFileSync(pinPath));assert.deepEqual(allPins(),sealed.pins);beforePins=sealed.pins;
    conn = await r.connection(dbName);
    const jobs = conn.model('MetaDeliveryJob', DeliveryJobSchema), attempts = conn.model('MetaDeliveryAttempt', DeliveryAttemptSchema);
    await r.deadline(Promise.all([jobs.init(), attempts.init()]), 'indexes');
    outbox = new DeliveryOutboxService(jobs, attempts);
    const jpeg = r.fs.readFileSync(r.path.join(__dirname, '../face-connected-ui/pg-recovery-native-journey-20261002/pg-recovery-synthetic-face.jpg'));
    server = http.createServer((req, res) => {
      const chunks = []; req.on('data', chunk => chunks.push(chunk)); req.on('end', () => {
        if (req.url === '/snapshot') { provider.snapshots++; assert.ok(provider.snapshots<=2); res.setHeader('content-type', 'image/jpeg'); res.end(jpeg); return; }
        res.setHeader('content-type', 'application/json');
        if (req.url === '/media') { provider.media++; assert.ok(provider.media<=2); res.end(JSON.stringify({ id: `media-${provider.media}` })); return; }
        if (req.url === '/messages') {
          provider.messages++; assert.ok(provider.messages<=2); const body = JSON.parse(Buffer.concat(chunks).toString());
          assert.equal(body.to, recipient); assert.equal(body.template.name, 'veyviz_critical_alert_v2');
          res.end(JSON.stringify({ messages: [{ id: `owned-message-${provider.messages}` }] })); return;
        }
        res.statusCode = 404; res.end('{}');
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const sink = `http://127.0.0.1:${server.address().port}`, snapshotFixture = 'https://storage.googleapis.com/workflow-synthetic/snapshot.jpg';
    global.fetch = (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'graph.facebook.com' && /^\/v26\.0\/1234567890\/(media|messages)$/.test(parsed.pathname)) return nativeFetch(`${sink}/${parsed.pathname.split('/').at(-1)}`, init);
      if (String(url) === snapshotFixture) return nativeFetch(`${sink}/snapshot`, init);
      throw new Error('External fixture transport refused');
    };
    const values = { ALERTS_WHATSAPP_PROVIDER: 'meta', ALERTS_EMAIL_ENABLED: 'false', META_WHATSAPP_TOKEN: 'synthetic-loopback-only', META_PHONE_NUMBER_ID: phoneId, ALERT_SNAPSHOT_ALLOWED_HOSTS: 'storage.googleapis.com', ATTACH_IMAGE: 'true' };
    const config = new ConfigService(); config.get = key => values[key];
    const notification = new NotificationService(config), adapter = notification.createMetaWhatsappAdapter();
    const submit = async (sourceId, scope = tenantId) => {
      const queued = await outbox.enqueueAndSend({ tenantId: scope, sourceDomain: 'alerts', sourceId, recipient, channel: 'whatsapp', provider: 'meta', idempotencyKey: `${scope}:${sourceId}`, payload: { destination: recipient, snapshotUrl: snapshotFixture, eventType: 'Synthetic alert', cameraName: 'Owned camera', location: 'Owned floor', siteName: 'Owned site', timestamp: 'Fixture event time' } }, adapter);
      for (let i = 0; i < 120; i++) {
        const row = await jobs.findById(queued._id).lean();
        if (row.status === 'sent' && !outbox.draining && !outbox.drainRequested) return row;
        if (['retry_dead', 'failed'].includes(row.status)) throw new Error(`Native submission ${row.status}`);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Native submission settle deadline');
    };
    const first = await submit('forward-transitions'), second = await submit('failure-recovery', `${tenantId}-other`);
    assert.equal(provider.messages, 2); assert.equal(first.providerAcceptanceState, 'accepted');
    process.env.META_WEBHOOK_ENABLED = 'true'; process.env.META_APP_SECRET = secret; process.env.META_PHONE_NUMBER_ID = phoneId; process.env.META_WEBHOOK_VERIFY_TOKEN = randomBytes(32).toString('hex');
    delete process.env.META_APP_SECRET_FILE; delete process.env.META_PHONE_NUMBER_ID_FILE; delete process.env.META_WEBHOOK_VERIFY_TOKEN_FILE;
    const owner = await r.serve(MetaDeliveryCallbackController, DeliveryOutboxService, outbox); ownerApps.push(owner.app);
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(owner.port); process.env.ALERTS_SERVICE_TLS_ENABLED = 'false';
    class GatewayModule {}
    Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: r.path.join(r.root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [] })], controllers: [MetaWebhookController], providers: [AppI18nService] })(GatewayModule);
    gateway = await NestFactory.create(GatewayModule, { logger: false, abortOnError: false, bodyParser: false });
    gateway.use('/api/alerts/meta-webhook', express.raw({ type: 'application/json', limit: '64kb' }));
    gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
    await gateway.listen(0, '127.0.0.1'); const gatewayPort = gateway.getHttpServer().address().port;
    assert.deepEqual(allPins(),beforePins);
    const baseSeconds = Math.floor(Date.now() / 1000) - 60;
    const body = (messageId, state, offset = 0, overrides = {}) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneId }, statuses: [{ id: messageId, recipient_id: recipient, status: state, timestamp: String(baseSeconds + offset), ...(state === 'failed' ? { errors: [{ code: 131026 }] } : {}), ...overrides }] } }] }] });
    const post = async (payload, options = {}) => {
      const signed = JSON.stringify(payload), raw = options.tamper ? `${signed} ` : signed;
      const signature = createHmac('sha256', secret).update(signed).digest('hex');
      const response = await nativeFetch(`http://127.0.0.1:${gatewayPort}/api/alerts/meta-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${options.badSignature ? '0'.repeat(64) : signature}` }, body: raw, signal: AbortSignal.timeout(5000) });
      await response.text(); return response.status;
    };
    const snapshot = async () => ({ jobs: await jobs.find().sort({ _id: 1 }).lean(), attempts: await attempts.find().sort({ _id: 1 }).lean() });
    await check('Raw signature, byte tamper, phone and recipient refusals leave native state unchanged', async () => {
      const before = await snapshot(); const wrongPhone = body(first.providerMessageId, 'delivered'); wrongPhone.entry[0].changes[0].value.metadata.phone_number_id = '9999999999';
      const statuses = [await post(body(first.providerMessageId, 'delivered'), { badSignature: true }), await post(body(first.providerMessageId, 'delivered'), { tamper: true }), await post(wrongPhone), await post(body(first.providerMessageId, 'delivered', 0, { recipient_id: '10000000001' })), await post(body('unknown-message', 'delivered'))];
      assert.deepEqual(statuses, [403, 403, 403, 503, 503]); assert.deepEqual(await snapshot(), before); return { statuses, unchanged: digest(before), jobs: 2 };
    });
    await check('Accepted remains submitted until genuine authenticated delivered then read callbacks', async () => {
      const submitted = await outbox.listForTenant({ tenantId, sourceId: first.sourceId }); assert.equal(submitted[0].state, 'submitted');
      assert.equal(await post(body(first.providerMessageId, 'delivered', 10)), 200); assert.equal((await outbox.listForTenant({ tenantId, sourceId: first.sourceId }))[0].state, 'delivered');
      const delivered = await snapshot();
      const lateStatuses = [await post(body(first.providerMessageId, 'delivered', 10)), await post(body(first.providerMessageId, 'failed', 15)), await post(body(first.providerMessageId, 'sent', 5))];
      assert.deepEqual(lateStatuses, [200, 200, 200]); assert.deepEqual(await snapshot(), delivered);
      assert.equal(await post(body(first.providerMessageId, 'read', 20)), 200); const row = await jobs.findById(first._id).lean(); assert.equal(row.providerCallbackState, 'read'); assert.equal(row.providerCallbackAuthenticated, true); return { submitted: 'submitted', final: 'read', messages: provider.messages };
    });
    await check('Duplicate and newer failed/delivered/accepted callbacks cannot regress read truth', async () => {
      const before = await snapshot(); const statuses = [];
      for (const [state, offset] of [['read', 20], ['delivered', 30], ['failed', 40], ['sent', 50], ['read', 10]]) statuses.push(await post(body(first.providerMessageId, state, offset)));
      assert.deepEqual(statuses, [200, 200, 200, 200, 200]); assert.deepEqual(await snapshot(), before); return { statuses, unchanged: digest(before), final: 'read' };
    });
    await check('Known failed delivery may advance to delivered/read; concurrent lower state cannot win', async () => {
      assert.equal(await post(body(second.providerMessageId, 'failed', 5)), 200); assert.equal((await jobs.findById(second._id).lean()).providerCallbackState, 'failed');
      const statuses = await Promise.all([post(body(second.providerMessageId, 'read', 25)), post(body(second.providerMessageId, 'delivered', 15))]); assert.deepEqual(statuses, [200, 200]);
      const row = await jobs.findById(second._id).lean(); assert.equal(row.providerCallbackState, 'read'); assert.equal(row.failureReason, undefined); assert.equal(row.failedAt, undefined); assert.equal((await outbox.listForTenant({ tenantId: `${tenantId}-other`, sourceId: second.sourceId }))[0].state, 'read'); return { statuses, final: 'read', staleFailureRemoved: true };
    });
    await check('Cold independent native owner retains exact callback truth and attempts; no extra send', async () => {
      const before = await snapshot(); cold = await r.connection(dbName); const coldJobs = cold.model('ColdMetaJob', DeliveryJobSchema), coldAttempts = cold.model('ColdMetaAttempt', DeliveryAttemptSchema); const coldOwner = new DeliveryOutboxService(coldJobs, coldAttempts);
      assert.deepEqual(await coldJobs.find().sort({ _id: 1 }).lean(), before.jobs); assert.deepEqual(await coldAttempts.find().sort({ _id: 1 }).lean(), before.attempts);
      for (const [scope, source] of [[tenantId, first.sourceId], [`${tenantId}-other`, second.sourceId]]) assert.equal((await coldOwner.listForTenant({ tenantId: scope, sourceId: source }))[0].state, 'read');
      assert.equal(provider.messages, 2); assert.equal(before.jobs.length, 2); assert.equal(before.attempts.length, 2); await coldOwner.onModuleDestroy(); return { jobs: 2, attempts: 2, physicalMessages: 2, coldExact: true };
    });
    assert.deepEqual(allPins(), beforePins);
  } catch (error) { failure = r.safeError(error); failure.message='Native N04 oracle failed; named check retained'; process.exitCode = 1; }
  finally {
    global.fetch = nativeFetch;
    if (gateway) await gateway.close(); for (const app of ownerApps.reverse()) await app.close(); if (outbox) {
      await outbox.onModuleDestroy();
      for (let i = 0; i < 200 && outbox.draining; i++) await new Promise(resolve => setTimeout(resolve, 25));
      if (outbox.draining) { failure ??= { name: 'CleanupDeadline', message: 'Native outbox drain did not settle' }; process.exitCode = 1; }
    }
    if (server) await new Promise(resolve => server.close(resolve)); if (cold) await cold.close(); if (conn) await conn.close();
    for (const name of ['META_APP_SECRET', 'META_PHONE_NUMBER_ID', 'META_WEBHOOK_VERIFY_TOKEN']) delete process.env[name];
    clearTimeout(timer);const capturedAt = new Date().toISOString(), file = `N04-current-transaction-regression-${capturedAt.replaceAll(':', '-')}-${run}.json`;
    const proof = { capturedAt, completed: !failure && checks.length === 5 && checks.every(c => c.status === 'pass'), dbName, tenantId, checks, provider, failure, cleanupClosed:true, originalRunnerSha256:createHash('sha256').update(r.fs.readFileSync(r.path.join(__dirname,'meta-callback-connected-owner.cjs'))).digest('hex'), sourcePins: beforePins, finalPins: allPins(), runnerSha256: createHash('sha256').update(r.fs.readFileSync(__filename)).digest('hex'), fixturesRetained: true, limitations: ['Native Gateway HTTP/raw parser/command contracts -> native Alerts RPC/signature verifier/outbox and actual Mongo. Explicit external provider transport redirected to capped loopback sink; native Meta adapter validates image, uploads multipart, builds approved template and parses receipt.', 'Synthetic provider acceptance and callback inputs are protocol fixtures; no real WhatsApp/email or inbox/handset proof. No OIDC/mTLS/browser history or full N05 acceptance.'] };
    r.fs.writeFileSync(r.path.join(__dirname, file), JSON.stringify(proof, null, 2) + '\n'); console.log(JSON.stringify({ artifact: file, completed: proof.completed, checks, provider, failure }));
  }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
