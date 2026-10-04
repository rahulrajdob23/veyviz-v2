// R13 settings-reader outage/compatibility proof. Actual Reports -> capped native SMTP leaf.
// Preparation only: the parent runs this serially against the retained local replica set.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const net = require('node:net');
const mongoose = require('mongoose'), { defer, throwError } = require('rxjs');
const root = process.cwd(), report = file => require(path.join(root, 'services/reports/dist/services/reports/src', file));
const alert = file => require(path.join(root, 'services/alerts/dist', file));
const { ReportsService } = report('services/reports.service');
const { ReportsDomainService } = report('domains/reports/reports.service');
const { ReportSettingsService } = report('services/report-settings.service');
const { ReportSnapshotsService } = report('services/report-snapshots.service');
const { ReportSummaryLlmService } = report('services/report-summary-llm.service');
const { DeliveryOutboxService } = report('services/delivery-outbox.service');
const { reportArtifactSchema } = report('services/report-artifact');
const { AppService } = alert('app.service');
const { AlertsDomainService } = alert('domains/alerts/alerts.service');
const { AlertTypesService } = alert('services/alert-types.service');
const { AlertsIncidentJournalService } = alert('services/alerts-incident-journal.service');
const sha = value => createHash('sha256').update(value).digest('hex');
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const requested = process.argv.find(value => value.startsWith('--case='))?.slice(7) ?? 'all';
const names = ['lookup-recovery', 'withdrawn-before-recovery', 'legacy-payload', 'payload-tenant-mismatch'];
assert.ok(requested === 'all' || names.includes(requested), 'Unknown --case');
const runNamespace = randomUUID(), dbName = `workflow_reports_lookup_${runNamespace.replaceAll('-', '')}`;
const proof = { status: 'running', runNamespace, dbName, capturedAt: new Date().toISOString(), fixturesRetained: true,
  cases: [], stages: [], sourceHashes: {}, limitations: [
    'Owner functions and auth validators execute in process; Gateway/browser/TCP admission is outside this proof.',
    'Fresh UUID tenants have genuinely empty Alerts journal and local input models; partial scope/Analytics/history stays explicit.',
    'PDFKit is the actual supported reduced-fidelity renderer; enterprise Chromium layout is outside this proof.',
    'The local Mongo conditional object leaf stores actual rendered PDF bytes; GCS generation/signing/network behavior is not proven.',
    'The capped loopback SMTP sink proves fixture provider acceptance only, never email/WhatsApp delivery.',
    'Restart seams recreate owners and Mongo connections; no physical process termination is claimed.',
    'Only the settings model connection is closed; no Mongo-wide failpoint, outbox outage, or network partition is simulated.',
    'Compatibility and mismatch inputs vary optional tenant metadata at supported enqueue, not actual historical rows or provenance.',
  ] };
const connections = [], owners = [];
const actualNow = Date.now.bind(Date);
function mark(stage) { proof.stages.push({ stage, at: new Date().toISOString() }); console.log(`[recipient-lookup] ${stage}`); }
async function bounded(stage, action, ms = 30000) {
  let timer; mark(stage);
  try { return await Promise.race([Promise.resolve().then(action), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${stage} deadline ${ms}ms`)), ms); })]); }
  finally { clearTimeout(timer); }
}
async function atClock(now, action) { Date.now = () => now; try { return await action(); } finally { Date.now = actualNow; } }
async function connect(database = dbName, options = {}) {
  const connection = await mongoose.createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000, ...options }).asPromise();
  connections.push(connection); return connection;
}
function models(connection) {
  const actual = (name, file, exported) => connection.model(name, report(file)[exported]);
  const input = collection => connection.model(collection, new mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), collection);
  const alertModel = connection.model('Alerts', alert('models/alert.model').AlertSchema);
  const types = connection.model('AlertTypes', alert('models/alert-type.model').AlertTypeSchema);
  const journal = connection.model('Journal', alert('models/alerts-incident-journal.model').AlertsIncidentJournalSchema);
  const cursor = connection.model('JournalCursor', alert('models/alerts-incident-journal.model').AlertsIncidentJournalCursorSchema);
  const objectSchema = new mongoose.Schema({ key: { type: String, unique: true }, artifact: Object, bytes: Buffer }, { versionKey: false });
  const effectSchema = new mongoose.Schema({ key: { type: String, unique: true }, tenantId: String, sourceId: String, pdfSha256: String, providerMessageId: String, destination: String, mimeSha256: String }, { versionKey: false, timestamps: true });
  return { alertModel, types, journal, cursor, input,
    settings: actual('Settings', 'models/report-settings.model', 'ReportSettingsSchema'),
    runs: actual('Runs', 'models/report-run.model', 'ReportRunSchema'),
    ticks: actual('Ticks', 'models/scheduled-report-tick.model', 'ScheduledReportTickSchema'),
    jobs: actual('Jobs', 'models/delivery-job.model', 'DeliveryJobSchema'),
    attempts: actual('Attempts', 'models/delivery-attempt.model', 'DeliveryAttemptSchema'),
    events: actual('Events', 'models/report-delivery-event.model', 'ReportDeliveryEventSchema'),
    objects: connection.model('LocalObjects', objectSchema, 'fixture_local_objects'),
    effects: connection.model('LocalEffects', effectSchema, 'fixture_local_effects') };
}
function localStorage(m) {
  async function inspect(bucket, objectKey, binding, expected) {
    const row = await m.objects.findOne({ key: `${bucket}/${objectKey}` }).lean().exec();
    if (!row) return null;
    const artifact = reportArtifactSchema.parse(row.artifact);
    const bytes = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes.buffer ?? row.bytes);
    assert.equal(sha(bytes), artifact.sha256); assert.equal(bytes.length, artifact.sizeBytes);
    assert.equal(binding(artifact.rendererVersion), artifact.reportBinding);
    if (expected) assert.deepEqual(artifact, reportArtifactSchema.parse(expected));
    return { artifact, buffer: bytes };
  }
  return { isEnabled: () => true, inspectReportArtifact: inspect,
    createReportArtifact: async ({ bucket, objectKey, buffer, filename, rendererVersion, binding }) => {
      assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');
      const artifact = reportArtifactSchema.parse({ bucket, objectKey, filename, rendererVersion,
        generation: randomUUID(), sha256: sha(buffer), sizeBytes: buffer.length, contentType: 'application/pdf',
        createdAt: new Date().toISOString(), reportBinding: binding(rendererVersion) });
      try { await m.objects.updateOne({ key: `${bucket}/${objectKey}` }, { $setOnInsert: { artifact, bytes: buffer } }, { upsert: true }).exec(); }
      catch (error) { if (error.code !== 11000) throw error; }
      return inspect(bucket, objectKey, binding);
    },
    // Deliberately unserved loopback label, not a claim of accessible media or a signed GCS URL.
    signReportArtifact: async artifact => `http://127.0.0.1:1/fixture-only/${artifact.sha256}` };
}
async function owner(tenantId) {
  const connection = await connect(), m = models(connection);
  await Promise.all([m.settings, m.ticks, m.runs, m.jobs, m.attempts, m.events, m.objects, m.effects, m.journal, m.cursor].map(model => model.createIndexes()));
  const settingsConnection = await connect(dbName, { bufferCommands: false });
  const settingsModel = settingsConnection.model('Settings', report('models/report-settings.model').ReportSettingsSchema);
  const settings = new ReportSettingsService(settingsModel), snapshots = new ReportSnapshotsService(m.runs);
  const outbox = new DeliveryOutboxService(m.jobs, m.attempts, m.events);
  // Timer scheduling is the explicit crash/claim barrier; all enqueue/claim/send/CAS/receipt logic remains actual.
  outbox.requestDrain = () => {};
  const alertTypes = new AlertTypesService(m.types);
  const alerts = new AppService(m.alertModel, m.input('cameras'), m.input('zones'), m.input('agents'), alertTypes,
    { isEnabled: () => false }, { notify: async () => { throw new Error('Notifications outside recipient input proof'); } }, {}, undefined, undefined,
    new AlertsIncidentJournalService(m.journal, m.cursor));
  const alertsDomain = new AlertsDomainService(alerts, alertTypes);
  const reports = new ReportsService(m.input('occupancy_counts'), m.alertModel, m.input('camera_live_states'), m.input('recordings'),
    m.input('report_agents'), m.input('report_cameras'), m.input('perimeters'), m.input('perimeter_events'), m.ticks,
    localStorage(m), settings, new ReportSummaryLlmService(), snapshots, undefined, outbox);
  // Direct genuine Alerts owner call; no invented response body or completeness/cursor values.
  reports.alertsFactsClient = { send: (command, payload) => defer(() => {
    assert.equal(command.cmd, 'alerts.incidents.journal.page.v1'); return alertsDomain.incidentJournalPage(payload);
  }), close: () => {} };
  reports.analyticsFactsClient = { send: () => throwError(() => new Error('Analytics unavailable in recipient fixture')), close: () => {} };
  // The real Reports constructor registers the real SMTP adapter on every owner.
  assert.equal(process.env.SMTP_HOST, '127.0.0.1', 'SMTP must remain loopback-only');
  const domain = new ReportsDomainService(settings, reports, outbox);
  const instance = { connection, settingsConnection, m, settings, snapshots, outbox, reports, domain, alerts };
  owners.push(instance); return instance;
}
async function closeOwner(instance) {
  instance.outbox.onModuleDestroy(); instance.reports.onModuleDestroy(); await instance.alerts.topologyClient.close();
  if (instance.settingsConnection.readyState) await instance.settingsConnection.close();
  await instance.connection.close();
}
async function configure(instance, tenantId, recipients = [], locale = 'en') {
  process.env.REPORT_TENANT_CATALOG_JSON = JSON.stringify({ [tenantId]: { siteName: 'Synthetic recipient fixture', preparedFor: 'Local workflow proof', siteScope: 'all' } });
  await instance.domain.reportSettingsSet({ tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN,
    emails: recipients, locale, timezone: 'UTC', schedule: { enabled: false },
    delivery: { email: { enabled: recipients.length > 0, recipients, useConfiguredRecipients: true } } });
}
async function coldFacts(tenantId) {
  const connection = await connect(), m = models(connection);
    const [runs, ticks, jobs, attempts, effects, events] = await Promise.all([
    m.runs.find({ tenantId }).sort({ reportRunId: 1 }).lean(), m.ticks.find({ tenantId }).lean(), m.jobs.find({ tenantId }).lean(),
    m.attempts.find({ tenantId }).lean(), m.effects.find({ tenantId }).lean(), m.events.find({ tenantId }).lean() ]);
  const objects = await m.objects.find({ 'artifact.objectKey': { $in: runs.map(row => row.artifact?.objectKey).filter(Boolean) } }).lean();
  await connection.close();
  return { counts: { runs: runs.length, artifacts: runs.filter(row => row.artifact).length, objects: objects.length,
    ticks: ticks.length, jobs: jobs.length, attempts: attempts.length, effects: effects.length, lifecycleEvents: events.length },
    runs: runs.map(row => ({ reportRunId: row.reportRunId, scope: JSON.parse(row.scope), snapshotSha256: sha(JSON.stringify(row.snapshot)),
      frozenWindow: { from: row.snapshot.template.meta.runContext.from, to: row.snapshot.template.meta.runContext.to },
      sourceAudit: row.snapshot.template?.incidentFacts?.sourceAudit, sourceAvailability: row.snapshot.template?.sourceAvailability,
      artifact: row.artifact, summarySaved: typeof row.summary === 'string' })),
    ticks: ticks.map(row => ({ tickKey: row.tickKey, completedAt: row.completedAt, claimExpiresAt: row.claimExpiresAt, claimToken: row.claimToken })),
    jobs: jobs.map(row => ({ id: String(row._id), sourceId: row.sourceId, status: row.status, attemptCount: row.attemptCount,
      maxAttempts: row.maxAttempts, payloadTenantId: row.payload?.tenantId,
      provider: row.provider, channel: row.channel, recipientHash: row.recipientHash, recipientResolvedAt: row.recipientResolvedAt,
      queuedDestination: row.payload?.to, payloadSha256: row.payload ? sha(JSON.stringify(row.payload)) : undefined,
      retryAfter: row.retryAfter, failureReason: row.failureReason,
      providerAcceptanceState: row.providerAcceptanceState, providerMessageId: row.providerMessageId, claimExpiresAt: row.claimExpiresAt })),
    effects: effects.map(row => ({ sourceId: row.sourceId, pdfSha256: row.pdfSha256, providerMessageId: row.providerMessageId,
      destination: row.destination, mimeSha256: row.mimeSha256 })) };
}

let smtp;
async function startSmtp() {
  const connection = await connect(), m = models(connection), sockets = new Set(), rejectOnce = new Set();
  await m.effects.createIndexes();
  const metrics = { connections: 0, messages: 0, accepted: 0, rejected: 0, cap: 16, submissions: [], failures: [] };
  const server = net.createServer(socket => {
    if (++metrics.connections > 24 || sockets.size >= 4) return socket.end('421 fixture connection cap\r\n');
    sockets.add(socket); socket.once('close', () => sockets.delete(socket)); socket.on('error', () => {});
    socket.setTimeout(15000, () => socket.destroy()); socket.write('220 localhost recipient fixture\r\n');
    let buffer = '', data = false, busy = false, recipients = [];
    async function accept(message) {
      assert.equal(recipients.length, 1); const destination = recipients[0];
      assert.match(destination, /@fixture\.invalid$/);
      assert.ok(++metrics.messages <= metrics.cap, 'SMTP message cap exceeded');
      const part = message.split(/\r\n--[^\r\n]+\r\n/).find(value => /Content-Type:\s*application\/pdf/i.test(value));
      assert.ok(part, 'Real SMTP MIME must contain the actual report PDF attachment');
      const encoded = part.slice(part.indexOf('\r\n\r\n') + 4).split(/\r\n--/)[0].replace(/\s/g, '');
      const bytes = Buffer.from(encoded, 'base64'), pdfSha256 = sha(bytes);
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      const rows = await m.runs.find({ 'artifact.sha256': pdfSha256 }).lean().exec();
      assert.equal(rows.length, 1, 'SMTP receives the committed actual owner PDF, not a fabricated attachment');
      metrics.submissions.push({ destination, tenantId: rows[0].tenantId, sourceId: rows[0].reportRunId, pdfSha256 });
      if (rejectOnce.delete(destination)) { metrics.rejected++; socket.write('451 fixture temporary outage before acceptance\r\n'); return; }
      const providerMessageId = /^Message-ID:\s*([^\r\n]+)/im.exec(message)?.[1]; assert.ok(providerMessageId);
      await m.effects.create({ key: randomUUID(), tenantId: rows[0].tenantId, sourceId: rows[0].reportRunId,
        pdfSha256, providerMessageId, destination, mimeSha256: sha(message) });
      metrics.accepted++; socket.write('250 accepted-loopback-fixture\r\n');
    }
    function pump() {
      if (busy) return;
      if (Buffer.byteLength(buffer) > 512 * 1024) { metrics.failures.push('SMTP input byte cap exceeded'); return socket.destroy(); }
      if (data) {
        const end = buffer.indexOf('\r\n.\r\n'); if (end < 0) return;
        const message = buffer.slice(0, end).replace(/\r\n\.\./g, '\r\n.'); buffer = buffer.slice(end + 5); data = false; busy = true;
        accept(message).catch(error => { metrics.failures.push(String(error.message).slice(0, 300)); socket.end('550 fixture validation failed\r\n'); })
          .finally(() => { recipients = []; busy = false; pump(); }); return;
      }
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n'), line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (/^EHLO/i.test(line)) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN/i.test(line)) socket.write('235 authenticated-local-fixture\r\n'); // Never log AUTH data.
        else if (/^MAIL FROM:/i.test(line)) { recipients = []; socket.write('250 ok\r\n'); }
        else if (/^RCPT TO:/i.test(line)) {
          const destination = /^RCPT TO:<([^>]+)>/i.exec(line)?.[1]?.toLowerCase();
          if (!destination || !/@fixture\.invalid$/.test(destination) || recipients.length) socket.write('550 fixture destination refused\r\n');
          else { recipients.push(destination); socket.write('250 ok\r\n'); }
        } else if (/^DATA$/i.test(line)) { data = true; socket.write('354 end with dot\r\n'); pump(); return; }
        else if (/^QUIT$/i.test(line)) { socket.end('221 goodbye\r\n'); return; }
        else if (/^RSET$/i.test(line)) { recipients = []; socket.write('250 ok\r\n'); }
        else socket.write('250 ok\r\n');
      }
    }
    socket.on('data', chunk => { buffer += chunk.toString(); pump(); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { metrics, rejectOnce, port: server.address().port,
    close: async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); await connection.close(); } };
}
function request(tenantId, name, overrides = {}) {
  return { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, site: 'all', windowMs: 3600000,
    locale: 'en', timezone: 'UTC', email: true, idempotencyKey: `${name}-${runNamespace}`, ...overrides };
}
function errorReceipt(error) {
  return { name: error.name, status: typeof error.getStatus === 'function' ? error.getStatus() : undefined,
    message: String(error.message).slice(0, 500) };
}
async function denied(action, status) {
  let receipt; try { await action(); } catch (error) { receipt = errorReceipt(error); }
  assert.ok(receipt, 'Actual owner must reject this request'); assert.equal(receipt.status, status); return receipt;
}

function assertFrozen(before, after) {
  assert.deepEqual(after.runs, before.runs, 'Frozen snapshot, scope, artifact and reporting period must remain unchanged');
  assert.equal(after.counts.objects, before.counts.objects);
  assert.equal(after.counts.runs, 1); assert.equal(after.counts.artifacts, 1); assert.equal(after.counts.jobs, 1);
  assert.equal(after.jobs[0].id, before.jobs[0].id);
  for (const field of ['sourceId', 'provider', 'channel', 'recipientHash', 'recipientResolvedAt', 'maxAttempts'])
    assert.deepEqual(after.jobs[0][field], before.jobs[0][field], 'Queued routing audit must not change: '+field);
}
function assertNoSmtp(checkpoint) {
  assert.equal(smtp.metrics.submissions.length, checkpoint.submissions, 'No DATA submission during recipient-authority refusal');
  assert.equal(smtp.metrics.connections, checkpoint.connections, 'Authorization refuses before even connecting to SMTP');
  assert.equal(smtp.metrics.failures.length, 0);
}
function checkpoint() { return { submissions: smtp.metrics.submissions.length, connections: smtp.metrics.connections }; }
async function queue(tenantId, mode) {
  const current=await owner(tenantId), destination='old-'+tenantId+'@fixture.invalid';
  await configure(current, tenantId, [destination]);
  let enqueueInput;
  if(mode) {
    const native=current.outbox.enqueueAndSend.bind(current.outbox);
    current.outbox.enqueueAndSend=async(input,adapter,...rest)=>{
      const payload={...input.payload}, originalPayloadSha256=sha(JSON.stringify(payload));
      if(mode==='legacy-payload') delete payload.tenantId;
      else payload.tenantId='foreign-'+randomUUID();
      enqueueInput={mode, originalPayloadSha256, suppliedPayloadSha256:sha(JSON.stringify(payload)),
        ownerTenantId:input.tenantId, payloadTenantId:payload.tenantId, sourceId:input.sourceId,
        changedFields:['payload.tenantId'], actualEnqueueApi:'DeliveryOutboxService.enqueueAndSend'};
      // Only this internal input shape is varied; native enqueue return values are forwarded unchanged.
      return native({...input,payload},adapter,...rest);
    };
  }
  const generated=await current.domain.run(request(tenantId,mode??'lookup-recovery',{recipients:[destination]}));
  const queued=await coldFacts(tenantId);
  assert.deepEqual([queued.counts.runs,queued.counts.artifacts,queued.counts.objects,queued.counts.jobs,queued.counts.attempts,queued.counts.effects],
    [1,1,1,1,0,0]);
  assert.equal(queued.jobs[0].status,'queued'); assert.equal(queued.jobs[0].queuedDestination,destination);
  assert.equal(queued.jobs[0].sourceId,generated.reportId);
  return {current,destination,queued,enqueueInput};
}
async function lookupRecovery(tenantId, withdrawn) {
  const fixture=await queue(tenantId), {destination,queued}=fixture;
  let current=fixture.current;
  const smtpBefore=checkpoint();
  assert.notEqual(current.connection,current.settingsConnection);
  assert.equal(current.connection.readyState,1); assert.equal(current.settingsConnection.readyState,1);
  assert.equal(current.settingsConnection.config.bufferCommands,false);
  const admittedSettings=await current.settings.getSettings(tenantId);
  assert.ok(admittedSettings.delivery.email.enabled && admittedSettings.emails.includes(destination));
  await current.settingsConnection.close();
  assert.equal(current.settingsConnection.readyState,0);
  assert.equal(current.connection.readyState,1, 'Only authority read connection closes, not the durable outbox connection');
  const firstDrain=await current.outbox.processDueJobs();
  const unavailable=await coldFacts(tenantId);
  assert.equal(firstDrain.processed,1); assertFrozen(queued,unavailable);
  assert.equal(unavailable.counts.attempts,1); assert.equal(unavailable.counts.effects,0);
  assert.equal(unavailable.jobs[0].status,'retry_scheduled');
  assert.equal(unavailable.jobs[0].providerAcceptanceState,'rejected');
  assert.equal(unavailable.jobs[0].failureReason,'Report recipient authorization lookup unavailable');
  assert.equal(unavailable.jobs[0].attemptCount,1);
  assert.ok(unavailable.jobs[0].attemptCount<unavailable.jobs[0].maxAttempts);
  const due=new Date(new Date(unavailable.jobs[0].retryAfter).getTime()+1);
  assert.ok(Number.isFinite(due.getTime())); assertNoSmtp(smtpBefore);
  const notDue=await current.outbox.processDueJobs(new Date(new Date(unavailable.jobs[0].retryAfter).getTime()-1));
  assert.equal(notDue.processed,0); assert.equal((await coldFacts(tenantId)).counts.attempts,1); assertNoSmtp(smtpBefore);
  await closeOwner(current);
  current=await owner(tenantId);
  let freshDenial, settings;
  if(withdrawn) {
    await configure(current,tenantId,[]);
    freshDenial=await denied(()=>current.domain.run(request(tenantId,'withdrawn-fresh',{recipients:[destination]})),403);
  }
  settings=await current.settings.getSettings(tenantId);
  const resumed=await current.outbox.processDueJobs(due), final=await coldFacts(tenantId);
  assert.equal(resumed.processed,1); assertFrozen(queued,final); assert.equal(final.counts.attempts,2);
  assert.equal(final.jobs[0].attemptCount,2);
  if(withdrawn) {
    assert.equal(final.jobs[0].status,'retry_dead'); assert.equal(final.jobs[0].providerAcceptanceState,'rejected');
    assert.equal(final.jobs[0].failureReason,'Report recipient is no longer authorized');
    assert.equal(final.counts.effects,0); assertNoSmtp(smtpBefore);
  } else {
    assert.equal(final.jobs[0].status,'sent'); assert.equal(final.jobs[0].providerAcceptanceState,'accepted');
    assert.equal(final.counts.effects,1);
    assert.equal(smtp.metrics.submissions.length,smtpBefore.submissions+1);
    assert.equal(final.effects[0].destination,destination);
    assert.equal(final.effects[0].pdfSha256,queued.runs[0].artifact.sha256);
  }
  assert.equal((await current.outbox.processDueJobs(new Date(due.getTime()+24*3600000))).processed,0);
  const replay=await coldFacts(tenantId);
  assert.deepEqual(replay.counts,final.counts); assertFrozen(queued,replay);
  return {queued,unavailable,final,replay,admittedSettings,settings,freshDenial,drains:{firstDrain,notDue,resumed},
    fault:{closedConnection:'settings reader only',settingsBufferCommands:false,primaryOutboxConnected:true},
    assertion:withdrawn?'Lookup outage schedules bounded retry; supported withdrawal before restored lookup prevents every SMTP effect.'
      :'Lookup outage schedules bounded retry without SMTP; fresh actual settings owner authorizes original job/PDF exactly once.'};
}
async function payloadCase(tenantId, mode) {
  const fixture=await queue(tenantId,mode), {queued,destination,enqueueInput}=fixture;
  let current=fixture.current;
  await closeOwner(current); current=await owner(tenantId);
  const smtpBefore=checkpoint(), drain=await current.outbox.processDueJobs(), final=await coldFacts(tenantId);
  assert.equal(drain.processed,1); assertFrozen(queued,final); assert.equal(final.counts.attempts,1);
  if(mode==='legacy-payload') {
    assert.equal(queued.jobs[0].payloadTenantId,undefined);
    assert.equal(final.jobs[0].status,'sent'); assert.equal(final.jobs[0].providerAcceptanceState,'accepted');
    assert.equal(final.counts.effects,1); assert.equal(final.effects[0].destination,destination);
    assert.equal(final.effects[0].pdfSha256,queued.runs[0].artifact.sha256);
    assert.equal(smtp.metrics.submissions.length,smtpBefore.submissions+1);
  } else {
    assert.notEqual(queued.jobs[0].payloadTenantId,tenantId);
    assert.equal(final.jobs[0].status,'retry_dead'); assert.equal(final.jobs[0].providerAcceptanceState,'rejected');
    assert.equal(final.jobs[0].failureReason,'Report recipient authorization tenant mismatch');
    assert.equal(final.counts.effects,0); assertNoSmtp(smtpBefore);
  }
  assert.equal((await current.outbox.processDueJobs(new Date(Date.now()+24*3600000))).processed,0);
  const replay=await coldFacts(tenantId);
  assert.deepEqual(replay.counts,final.counts); assertFrozen(queued,replay);
  return {queued,final,replay,drain,enqueueInput,
    assertion:mode==='legacy-payload'?'Native rendered message lacking optional payload tenant is authorized from stored job tenant.'
      :'Payload tenant disagreement with actual stored job tenant is refused before SMTP.',
    provenanceLimit:'Current supported internal enqueue input simulation; no claim that an actual historical row was migrated or independently authenticated.'};
}
async function main() {
  process.env.NODE_ENV='test'; process.env.INTERNAL_SERVICE_TOKEN=randomUUID(); process.env.INTERNAL_SERVICE_TLS_ENABLED='false';
  process.env.REPORTS_INCIDENT_SOURCE_MODE='legacy'; process.env.REPORT_SUMMARY_LLM_ENABLED='false'; process.env.REPORT_RENDERER='pdfkit';
  process.env.REPORT_SITE='all'; process.env.GCS_REPORTS_BUCKET='fixture-recipient-lookup-'+runNamespace;
  for(const key of ['INTERNAL_SERVICE_TOKEN_FILE','REDIS_URL','REDIS_URL_FILE','REPORT_TENANT_CATALOG_SOURCE','REPORTS_GATEWAY_BASE_URL','SMTP_USER_FILE','SMTP_PASS_FILE']) delete process.env[key];
  smtp=await bounded('capped loopback SMTP startup',startSmtp);
  process.env.SMTP_HOST='127.0.0.1'; process.env.SMTP_PORT=String(smtp.port); process.env.SMTP_SECURE='false';
  process.env.SMTP_USER='fixture-'+randomUUID(); process.env.SMTP_PASS=randomUUID(); process.env.SMTP_FROM='sender@fixture.invalid';
  const tracked=['services/reports/src/domains/reports/reports.service.ts','services/reports/src/services/reports.service.ts',
    'services/reports/src/services/delivery-outbox.service.ts','services/reports/src/services/report-settings.service.ts',
    'services/reports/src/models/report-settings.model.ts','services/reports/src/models/delivery-job.model.ts',
    'services/reports/src/services/report-snapshots.service.ts','services/reports/src/services/report-artifact.ts',
    'services/reports/dist/services/reports/src/domains/reports/reports.service.js','services/reports/dist/services/reports/src/services/reports.service.js',
    'services/reports/dist/services/reports/src/services/delivery-outbox.service.js','services/reports/dist/services/reports/src/services/report-settings.service.js'];
  for(const file of tracked) proof.sourceHashes[file]=sha(fs.readFileSync(path.join(root,file)));
  proof.harnessSha256=sha(fs.readFileSync(__filename));
  proof.reusedFixtureSource={file:'recipient-authority-real-owner.cjs',sha256:sha(fs.readFileSync(path.join(__dirname,'recipient-authority-real-owner.cjs'))),
    copiedOwnerAndNativeSmtpSetupOnly:true,completedRowsCopied:false};
  for(const name of names.filter(name=>requested==='all'||requested===name)) {
    const tenantId='recipient-lookup-'+randomUUID(), entry={name,tenantId,status:'running'}; proof.cases.push(entry);
    try {Object.assign(entry,await bounded(name,()=>name.includes('payload')?payloadCase(tenantId,name):
      lookupRecovery(tenantId,name==='withdrawn-before-recovery'),60000));entry.status='passed';}
    catch(error){entry.status='failed';entry.error={...errorReceipt(error),frames:String(error.stack).split('\n').slice(1,4)};
      try{entry.coldFailure=await coldFacts(tenantId);}catch(readError){entry.coldFailureError=String(readError.message).slice(0,300);}}
    for(const instance of owners)if(instance.connection.readyState)await closeOwner(instance);
  }
  proof.status=proof.cases.every(entry=>entry.status==='passed')?'passed_with_controlled_boundaries':'observed_gaps_or_blockers';
}
main().catch(error=>{proof.status='failed_setup';proof.error=errorReceipt(error);}).finally(async()=>{
  Date.now=actualNow;
  for(const instance of owners)if(instance.connection.readyState){try{await closeOwner(instance);}catch(error){(proof.cleanupErrors??=[]).push(String(error.message).slice(0,200));}}
  if(smtp){proof.smtp=smtp.metrics;try{await smtp.close();}catch(error){(proof.cleanupErrors??=[]).push(String(error.message).slice(0,200));}}
  for(const connection of connections)if(connection.readyState){try{await connection.close();}catch{}}
  proof.finishedAt=new Date().toISOString();
  const filename='recipient-lookup-recovery-real-owner-'+proof.finishedAt.replaceAll(':','-')+'-'+runNamespace+'.json';
  fs.writeFileSync(path.join(__dirname,filename),JSON.stringify(proof,null,2));
  console.log(JSON.stringify({status:proof.status,dbName,receipt:filename,cases:proof.cases.map(({name,status})=>({name,status}))}));
  if(proof.status!=='passed_with_controlled_boundaries'||proof.cleanupErrors?.length)process.exitCode=1;
});
