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
const { Transport } = require('@nestjs/microservices');
const { HttpRpcExceptionFilter } = r.product('alerts', 'http-rpc-exception.filter');
const masterSha = createHash('sha256').update(r.fs.readFileSync(r.path.join(__dirname, 'meta-callback-connected-owner.cjs'))).digest('hex');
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
const pinPath = r.path.join(__dirname, 'N05-meta-callback-transaction-after-pins.json');
if (process.argv.includes('--prepare')) {
  assert.ok(!r.fs.existsSync(pinPath), 'Proof pins immutable'); const pins = allPins();
  const before = JSON.parse(r.fs.readFileSync(r.path.join(__dirname, 'N05-meta-callback-pins.json'))).pins;
  const allowed = new Set(['services/alerts/src/domains/meta-delivery-callback.controller.ts','services/alerts/dist/domains/meta-delivery-callback.controller.js','services/alerts/src/services/delivery-outbox.service.ts','services/alerts/dist/services/delivery-outbox.service.js']);
  for (const [file, sha] of Object.entries(before)) {
    if (file.endsWith('/N05-meta-callback-connected-owner.cjs')) continue;
    if (!allowed.has(file)) assert.equal(pins[file], sha, 'Unreviewed pin change: ' + file);
  }
  for (const file of allowed) assert.ok(pins[file], 'Missing reviewed source/dist pair');
  r.fs.writeFileSync(pinPath, JSON.stringify({ pins, masterSha }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ prepared: true, pairs: (Object.keys(pins).length - 3) / 2, pinsSha: createHash('sha256').update(r.fs.readFileSync(pinPath)).digest('hex') })); process.exit(0);
}
async function main() {
  const run = r.randomUUID(), dbName = `n05_tx_${run.replaceAll('-', '')}`, tenantId = `fixture-${run}`;
  const checks = [], provider = { media: 0, messages: 0, snapshots: 0 }, ownerApps = [];
  const secret = randomBytes(48).toString('hex'), verifyToken = randomBytes(32).toString('hex'), providerToken = 'private-provider-' + randomBytes(24).toString('hex'), bodyMarker = 'private-body-' + randomBytes(24).toString('hex'), phoneId = '1234567890', recipient = '10000000000', recipientB = '10000000009';
  const logs = [], logger = Object.fromEntries(['log', 'error', 'warn', 'debug', 'verbose', 'fatal'].map(k => [k, (...args) => logs.push(args.map(x => typeof x === 'string' ? x : require('node:util').inspect(x)).join(' '))]));
  const stdoutWrite = process.stdout.write, stderrWrite = process.stderr.write;
  const capture = (chunk, ...args) => { logs.push(String(chunk)); if (typeof args.at(-1) === 'function') args.at(-1)(); return true; };
  process.stdout.write = capture; process.stderr.write = capture;
  let logProof;
  const timer = setTimeout(() => { process.stdout.write = stdoutWrite; process.stderr.write = stderrWrite; console.error('N05 native fixture deadline exceeded'); process.exit(1); }, 110000); timer.unref();
  let conn, cold, outbox, retryOwner, server, gateway, beforePins, failure;
  const check = async (name, action) => {
    try { checks.push({ name, status: 'pass', actual: await action() }); }
    catch (error) { checks.push({ name, status: 'failed', error: { name: error.name, code: error.code, status: error.status, message: 'Native oracle failed; sanitized observations retained' } }); throw error; }
  };
  try {
    const sealed = JSON.parse(r.fs.readFileSync(pinPath)); assert.equal(sealed.masterSha, masterSha); assert.deepEqual(allPins(), sealed.pins); beforePins = sealed.pins;
    conn = await r.connection(dbName);
    const jobs = conn.model('MetaDeliveryJob', DeliveryJobSchema), attempts = conn.model('MetaDeliveryAttempt', DeliveryAttemptSchema);
    await r.deadline(Promise.all([jobs.init(), attempts.init()]), 'indexes');
    outbox = new DeliveryOutboxService(jobs, attempts);
    const jpeg = r.fs.readFileSync(r.path.join(__dirname, '../face-connected-ui/pg-recovery-native-journey-20261002/pg-recovery-synthetic-face.jpg'));
    server = http.createServer((req, res) => {
      const chunks = []; req.on('data', chunk => chunks.push(chunk)); req.on('end', () => {
        if (req.url === '/snapshot') { provider.snapshots++; assert.ok(provider.snapshots <= 3); res.setHeader('content-type', 'image/jpeg'); res.end(jpeg); return; }
        res.setHeader('content-type', 'application/json');
        if (req.url === '/media') { provider.media++; assert.ok(provider.media <= 3); res.end(JSON.stringify({ id: `media-${provider.media}` })); return; }
        if (req.url === '/messages') {
          provider.messages++; const body = JSON.parse(Buffer.concat(chunks).toString());
          assert.ok([recipient, recipientB].includes(body.to)); assert.ok(provider.messages <= 3); assert.equal(body.template.name, 'veyviz_critical_alert_v2');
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
    const values = { ALERTS_WHATSAPP_PROVIDER: 'meta', ALERTS_EMAIL_ENABLED: 'false', META_WHATSAPP_TOKEN: providerToken, META_PHONE_NUMBER_ID: phoneId, ALERT_SNAPSHOT_ALLOWED_HOSTS: 'storage.googleapis.com', ATTACH_IMAGE: 'true' };
    const config = new ConfigService(); config.get = key => values[key];
    const notification = new NotificationService(config), adapter = notification.createMetaWhatsappAdapter();
    const submit = async (sourceId, scope = tenantId, sendRecipient = recipient) => {
      const queued = await outbox.enqueueAndSend({ tenantId: scope, sourceDomain: 'alerts', sourceId, recipient: sendRecipient, channel: 'whatsapp', provider: 'meta', idempotencyKey: `${scope}:${sourceId}`, payload: { destination: sendRecipient, snapshotUrl: snapshotFixture, eventType: 'Synthetic alert', cameraName: 'Owned camera', location: 'Owned floor', siteName: 'Owned site', timestamp: 'Fixture event time' } }, adapter);
      for (let i = 0; i < 120; i++) {
        const row = await jobs.findById(queued._id).lean();
        if (row.status === 'sent' && !outbox.draining && !outbox.drainRequested) return row;
        if (['retry_dead', 'failed'].includes(row.status)) throw new Error(`Native submission ${row.status}`);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Native submission settle deadline');
    };
    const first = await submit('forward-transitions'), second = await submit('failure-recovery', `${tenantId}-other`, recipientB);
    assert.equal(provider.messages, 2); assert.equal(first.providerAcceptanceState, 'accepted');
    process.env.META_WEBHOOK_ENABLED = 'true'; process.env.META_APP_SECRET = secret; process.env.META_PHONE_NUMBER_ID = phoneId; process.env.META_WEBHOOK_VERIFY_TOKEN = verifyToken;
    delete process.env.META_APP_SECRET_FILE; delete process.env.META_PHONE_NUMBER_ID_FILE; delete process.env.META_WEBHOOK_VERIFY_TOKEN_FILE;
    class OwnerModule {}
    Module({ controllers: [MetaDeliveryCallbackController], providers: [{ provide: DeliveryOutboxService, useValue: outbox }] })(OwnerModule);
    const probe = require('node:net').createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve)); const ownerPort = probe.address().port; await new Promise(resolve => probe.close(resolve));
    const ownerApp = await NestFactory.createMicroservice(OwnerModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port: ownerPort }, logger, abortOnError: false }); ownerApps.push(ownerApp);
    ownerApp.useGlobalFilters(new HttpRpcExceptionFilter()); await r.deadline(ownerApp.listen(), 'owner_listen'); const owner = { port: ownerPort };
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(owner.port); process.env.ALERTS_SERVICE_TLS_ENABLED = 'false';
    class GatewayModule {}
    Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: r.path.join(r.root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [] })], controllers: [MetaWebhookController], providers: [AppI18nService] })(GatewayModule);
    gateway = await NestFactory.create(GatewayModule, { logger, abortOnError: false, bodyParser: false });
    gateway.use('/api/alerts/meta-webhook', express.raw({ type: 'application/json', limit: '64kb' }));
    gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
    await gateway.listen(0, '127.0.0.1'); const gatewayPort = gateway.getHttpServer().address().port;
    assert.deepEqual(allPins(), beforePins);
    const baseSeconds = Math.floor(Date.now() / 1000) - 60;
    const body = (messageId, state, offset = 0, overrides = {}) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneId }, private_marker: bodyMarker, statuses: [{ id: messageId, recipient_id: recipient, status: state, timestamp: String(baseSeconds + offset), ...(state === 'failed' ? { errors: [{ code: 131026 }] } : {}), ...overrides }] } }] }] });
    const post = async (payload, options = {}) => {
      const signed = JSON.stringify(payload), raw = options.tamper ? `${signed} ` : signed;
      const signature = createHmac('sha256', secret).update(signed).digest('hex');
      const response = await nativeFetch(`http://127.0.0.1:${gatewayPort}/api/alerts/meta-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${options.badSignature ? '0'.repeat(64) : signature}` }, body: raw, signal: AbortSignal.timeout(15000) });
      await response.text(); return response.status;
    };
    const snapshot = async () => ({ jobs: await jobs.find().sort({ _id: 1 }).lean(), attempts: await attempts.find().sort({ _id: 1 }).lean() });
    await check('Bad signature, byte tamper and wrong phone refuse without either tenant changing',async()=>{
      const before=await snapshot(),wrong=body(first.providerMessageId,'delivered');wrong.entry[0].changes[0].value.metadata.phone_number_id='9999999999';
      const statuses=[await post(body(first.providerMessageId,'delivered'),{badSignature:true}),await post(body(first.providerMessageId,'delivered'),{tamper:true}),await post(wrong)];
      assert.deepEqual(statuses,[403,403,403]);assert.deepEqual(await snapshot(),before);return {statuses,allRowsUnchanged:digest(before),jobs:2,attempts:2};
    });
    await check('Cross-tenant provider-ID/recipient mixes and unknown identity refuse without durable change',async()=>{
      const before=await snapshot(),statuses=[await post(body(second.providerMessageId,'delivered')),await post(body(first.providerMessageId,'delivered',0,{recipient_id:recipientB})),await post(body('unknown-message','delivered')),await post(body(first.providerMessageId,'delivered',0,{recipient_id:'10000000001'}))];
      assert.deepEqual(statuses,[503,503,503,503]);assert.deepEqual(await snapshot(),before);return {statuses,association:'Stored global provider message ID plus stored recipient hash; no caller tenant authority',allRowsUnchanged:digest(before)};
    });
    await check('Raw-body door refuses absent bytes, signed malformed JSON and missing signature',async()=>{
      const before=await snapshot(),url='http://127.0.0.1:'+gatewayPort+'/api/alerts/meta-webhook';
      const raw='{invalid-json',sig=createHmac('sha256',secret).update(raw).digest('hex');
      const inputs=[{body:'',headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+'0'.repeat(64)}},{body:raw,headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+sig}},{body:JSON.stringify(body(first.providerMessageId,'delivered')),headers:{'content-type':'application/json'}}];
      const statuses=[];for(const input of inputs){const response=await nativeFetch(url,{method:'POST',...input,signal:AbortSignal.timeout(5000)});await response.text();statuses.push(response.status);}
      assert.deepEqual(statuses,[400,400,400]);assert.deepEqual(await snapshot(),before);return {statuses,allRowsUnchanged:digest(before)};
    });
    await check('Globally signed own-tenant B and A callbacks legitimately update only exact stored associations',async()=>{
      const before=await snapshot();assert.equal(await post(body(second.providerMessageId,'delivered',10,{recipient_id:recipientB})),200);
      const afterB=await snapshot();assert.deepEqual(afterB.jobs.find(x=>String(x._id)===String(first._id)),before.jobs.find(x=>String(x._id)===String(first._id)));
      assert.equal((await outbox.listForTenant({tenantId:tenantId+'-other',sourceId:second.sourceId}))[0].state,'delivered');
      assert.equal(await post(body(first.providerMessageId,'delivered',10)),200);const afterA=await snapshot();assert.deepEqual(afterA.jobs.find(x=>String(x._id)===String(second._id)),afterB.jobs.find(x=>String(x._id)===String(second._id)));
      assert.equal((await outbox.listForTenant({tenantId,sourceId:first.sourceId}))[0].state,'delivered');
      assert.equal(await post(body(first.providerMessageId,'delivered',10)),200);assert.deepEqual(await snapshot(),afterA);
      return {A:'delivered',B:'delivered',exactReplayUnchanged:digest(afterA),messages:provider.messages};
    });
    await check('Independent cold native owner retains exact two-tenant callback state and attempts',async()=>{
      const before=await snapshot();cold=await r.connection(dbName);const cj=cold.model('N05ColdJob',DeliveryJobSchema),ca=cold.model('N05ColdAttempt',DeliveryAttemptSchema),co=new DeliveryOutboxService(cj,ca);
      assert.deepEqual(await cj.find().sort({_id:1}).lean(),before.jobs);assert.deepEqual(await ca.find().sort({_id:1}).lean(),before.attempts);
      for(const [scope,source]of[[tenantId,first.sourceId],[tenantId+'-other',second.sourceId]])assert.equal((await co.listForTenant({tenantId:scope,sourceId:source}))[0].state,'delivered');
      await co.onModuleDestroy();assert.equal(provider.messages,2);return {jobs:2,attempts:2,physicalLoopbackSubmissions:2,coldExact:digest(before)};
    });
    await check('Native Gateway and Alerts logs contain no synthetic secrets, body marker or full private recipients',async()=>{
      const joined=logs.join('\n');logProof={records:logs.length,sha256:createHash('sha256').update(joined).digest('hex'),secretAbsent:!joined.includes(secret),verifyTokenAbsent:!joined.includes(verifyToken),providerTokenAbsent:!joined.includes(providerToken),bodyMarkerAbsent:!joined.includes(bodyMarker),recipientAAbsent:!joined.includes(recipient),recipientBAbsent:!joined.includes(recipientB),normalNativeLoggerEnabled:true};
      assert.ok(logProof.records>0);for(const key of ['secretAbsent','verifyTokenAbsent','providerTokenAbsent','bodyMarkerAbsent','recipientAAbsent','recipientBAbsent'])assert.equal(logProof[key],true,key);return logProof;
    });
    await check('Signed mixed batch with valid first status and malicious association refuses entire request without partial durable change',async()=>{
      const before=await snapshot(),payload=body(first.providerMessageId,'read',20);payload.entry[0].changes[0].value.statuses.push(body(second.providerMessageId,'read',20).entry[0].changes[0].value.statuses[0]);
      const status=await post(payload),after=await snapshot();const observation={status,beforeSha:digest(before),afterSha:digest(after),wholeRowsUnchanged:digest(before)===digest(after),AState:after.jobs.find(x=>String(x._id)===String(first._id)).providerCallbackState,BState:after.jobs.find(x=>String(x._id)===String(second._id)).providerCallbackState};
      checks.push({name:'Mixed batch raw observation before final oracle',status:'observed',actual:observation});assert.equal(status,503);assert.deepEqual(after,before);return observation;
    });
    await check('Supported retry clearing a later association aborts and retries the whole callback transaction',async()=>{
      const third=await submit('retry-race',tenantId+'-other',recipientB);
      assert.equal(await post(body(third.providerMessageId,'failed',11,{recipient_id:recipientB})),200);
      const failed=await jobs.findById(third._id).lean();assert.equal(failed.status,'failed');assert.ok(failed.payload);
      const cj=cold.model('N05RaceJob',DeliveryJobSchema),ca=cold.model('N05RaceAttempt',DeliveryAttemptSchema);
      retryOwner=new DeliveryOutboxService(cj,ca);
      let expectedRetryOnly,barrierRuns=0,nativeFirstWrites=0,retryMutation;
      const nativeFindOneAndUpdate=jobs.findOneAndUpdate;
      jobs.findOneAndUpdate=function(filter,update,options){
        const query=nativeFindOneAndUpdate.call(this,filter,update,options),nativeExec=query.exec;
        if(options?.session && String(filter._id)===String(first._id)) query.exec=async function(...args){
          const actual=await nativeExec.apply(this,args);nativeFirstWrites++;
          if(barrierRuns===0){barrierRuns++;
            retryMutation=await retryOwner.retryForTenant({tenantId:tenantId+'-other',sourceId:third.sourceId,deliveryJobId:String(third._id),retryAfter:new Date(Date.now()+60000)});
            assert.equal(retryMutation.modifiedCount,1);
            expectedRetryOnly={jobs:await cj.find().sort({_id:1}).lean(),attempts:await ca.find().sort({_id:1}).lean()};
            const queued=expectedRetryOnly.jobs.find(x=>String(x._id)===String(third._id));assert.equal(queued.status,'queued');assert.equal(queued.providerMessageId,undefined);
          }
          return actual;
        };
        return query;
      };
      try{
        const payload=body(first.providerMessageId,'read',20);payload.entry[0].changes[0].value.statuses.push(body(third.providerMessageId,'delivered',20,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
        const status=await post(payload),after=await snapshot();
        const observation={status,barrierRuns,nativeFirstWrites,retryModified:retryMutation?.modifiedCount,expectedSha:expectedRetryOnly&&digest(expectedRetryOnly),actualSha:digest(after),physicalSubmissions:provider.messages};
        checks.push({name:'Actual supported retry race observation',status:'observed',actual:observation});
        assert.equal(status,503);assert.equal(barrierRuns,1);assert.ok(nativeFirstWrites>=2,'Driver must retry actual write conflict');assert.deepEqual(after,expectedRetryOnly);assert.equal(provider.messages,3);return observation;
      }finally{jobs.findOneAndUpdate=nativeFindOneAndUpdate;await retryOwner.onModuleDestroy();}
    });
    await check('Valid global two-tenant batch commits together; replay and regressive batches remain exact',async()=>{
      const payload=body(first.providerMessageId,'read',20);payload.entry[0].changes[0].value.statuses.push(body(second.providerMessageId,'read',20,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
      assert.equal(await post(payload),200);const committed=await snapshot();
      for(const row of [first,second])assert.equal(committed.jobs.find(x=>String(x._id)===String(row._id)).providerCallbackState,'read');
      assert.equal(await post(payload),200);assert.deepEqual(await snapshot(),committed);
      const regressive=body(first.providerMessageId,'delivered',10);regressive.entry[0].changes[0].value.statuses.push(body(second.providerMessageId,'delivered',10,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
      assert.equal(await post(regressive),200);assert.deepEqual(await snapshot(),committed);
      const cj=cold.model('N05FinalJob',DeliveryJobSchema),ca=cold.model('N05FinalAttempt',DeliveryAttemptSchema);
      assert.deepEqual(await cj.find().sort({_id:1}).lean(),committed.jobs);assert.deepEqual(await ca.find().sort({_id:1}).lean(),committed.attempts);
      assert.equal(committed.jobs.length,3);assert.equal(committed.attempts.length,3);assert.equal(provider.messages,3);
      return {both:'read',jobs:3,attempts:3,exactReplayAndRegressiveColdSha:digest(committed),physicalSubmissions:3};
    });
    await check('Actual closed writer MongoClient refuses a batch safely without any durable fallback',async()=>{
      const before=await snapshot();await outbox.onModuleDestroy();await conn.getClient().close();
      const payload=body(first.providerMessageId,'read',30);payload.entry[0].changes[0].value.statuses.push(body(second.providerMessageId,'read',30,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
      const status=await post(payload),cj=cold.model('N05OutageJob',DeliveryJobSchema),ca=cold.model('N05OutageAttempt',DeliveryAttemptSchema);
      const after={jobs:await cj.find().sort({_id:1}).lean(),attempts:await ca.find().sort({_id:1}).lean()};
      checks.push({name:'Native transaction startup outage observation',status:'observed',actual:{status,beforeSha:digest(before),afterSha:digest(after)}});
      assert.equal(status,503);assert.deepEqual(after,before);assert.equal(provider.messages,3);return {status,wholeColdRowsUnchanged:digest(after),fault:'Only owned writer MongoClient was physically closed; no health or transaction-result stub'};
    });
    await check('Final transaction/race/outage logs retain no synthetic secret, body or private-recipient bytes',async()=>{
      const joined=logs.join('\n');logProof={records:logs.length,sha256:createHash('sha256').update(joined).digest('hex'),secretAbsent:!joined.includes(secret),verifyTokenAbsent:!joined.includes(verifyToken),providerTokenAbsent:!joined.includes(providerToken),bodyMarkerAbsent:!joined.includes(bodyMarker),recipientAAbsent:!joined.includes(recipient),recipientBAbsent:!joined.includes(recipientB),normalNativeLoggerEnabled:true};
      assert.ok(logProof.records>0);for(const key of ['secretAbsent','verifyTokenAbsent','providerTokenAbsent','bodyMarkerAbsent','recipientAAbsent','recipientBAbsent'])assert.equal(logProof[key],true,key);return logProof;
    });
    assert.deepEqual(allPins(), beforePins);
  } catch (error) { failure=r.safeError(error); failure.message='Native N05 oracle failed; inspect named check and sanitized observation'; process.exitCode=1; }
  finally {
    global.fetch = nativeFetch;
    if (gateway) await gateway.close(); for (const app of ownerApps.reverse()) await app.close(); if (outbox) {
      await outbox.onModuleDestroy();
      for (let i = 0; i < 200 && outbox.draining; i++) await new Promise(resolve => setTimeout(resolve, 25));
      if (outbox.draining) { failure ??= { name: 'CleanupDeadline', message: 'Native outbox drain did not settle' }; process.exitCode = 1; }
    }
    if (server) await new Promise(resolve => server.close(resolve)); if (cold) await cold.close(); if (conn) await conn.close();
    for (const name of ['META_APP_SECRET', 'META_PHONE_NUMBER_ID', 'META_WEBHOOK_VERIFY_TOKEN']) delete process.env[name];
    clearTimeout(timer);process.stdout.write=stdoutWrite;process.stderr.write=stderrWrite;
    const capturedAt = new Date().toISOString(), file = `N05-meta-callback-transaction-after-${capturedAt.replaceAll(':', '-')}-${run}.json`;
    const proof = { capturedAt, completed: !failure && checks.filter(c=>c.status==='pass').length===11 && checks.every(c=>['pass','observed'].includes(c.status)), masterSha, logProof, cleanupClosed:true, dbName, tenantId, checks, provider, failure, sourcePins: beforePins, finalPins: allPins(), runnerSha256: createHash('sha256').update(r.fs.readFileSync(__filename)).digest('hex'), fixturesRetained: true, limitations: ['Native Gateway HTTP/raw parser/command contracts -> native Alerts RPC/signature verifier/outbox and actual Mongo. Explicit external provider transport redirected to capped loopback sink; native Meta adapter validates image, uploads multipart, builds approved template and parses receipt.', 'Race hook delays only completion of actual native first CAS to invoke supported retry on independent connection; real Mongo write conflict/retry/rollback and cold rows are authoritative. Closed-owned-writer fault proves transaction startup refusal, not replica-set failover. Synthetic provider acceptance and callback inputs are protocol fixtures; no real WhatsApp/email or inbox/handset proof. No OIDC/mTLS/browser history. Global app-secret/phone authorization plus unique stored message/recipient association supplies tenant authority; no body tenant field is invented.'] };
    r.fs.writeFileSync(r.path.join(__dirname, file), JSON.stringify(proof, null, 2) + '\n'); console.log(JSON.stringify({ artifact: file, completed: proof.completed, checks, provider, failure }));
  }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
