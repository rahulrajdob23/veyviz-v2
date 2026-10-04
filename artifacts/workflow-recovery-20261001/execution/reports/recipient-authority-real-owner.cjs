// R13 owner recipient proof. Actual Reports SMTP adapter -> capped loopback SMTP leaf.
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
const names = ['no-recipient', 'revoked-before-generation', 'changed-before-generation', 'revoked-queued', 'changed-queued', 'provider-retry', 'revoked-retry', 'cross-tenant', 'wrong-site'];
assert.ok(requested === 'all' || names.includes(requested), 'Unknown --case');
const runNamespace = randomUUID(), dbName = `workflow_reports_recipient_${runNamespace.replaceAll('-', '')}`;
const proof = { status: 'running', runNamespace, dbName, capturedAt: new Date().toISOString(), fixturesRetained: true,
  cases: [], stages: [], sourceHashes: {}, limitations: [
    'Owner functions and auth validators execute in process; Gateway/browser/TCP admission is outside this proof.',
    'Fresh UUID tenants have genuinely empty Alerts journal and local input models; partial scope/Analytics/history stays explicit.',
    'PDFKit is the actual supported reduced-fidelity renderer; enterprise Chromium layout is outside this proof.',
    'The local Mongo conditional object leaf stores actual rendered PDF bytes; GCS generation/signing/network behavior is not proven.',
    'The capped loopback SMTP sink proves fixture provider acceptance only, never email/WhatsApp delivery.',
    'Restart seams recreate owners and Mongo connections; no physical process termination is claimed.',
    'Site-specific recipient assignment has no supported owner schema and remains a contract blocker.',
  ] };
const connections = [], owners = [];
const actualNow = Date.now.bind(Date);
function mark(stage) { proof.stages.push({ stage, at: new Date().toISOString() }); console.log(`[recipient-authority] ${stage}`); }
async function bounded(stage, action, ms = 30000) {
  let timer; mark(stage);
  try { return await Promise.race([Promise.resolve().then(action), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${stage} deadline ${ms}ms`)), ms); })]); }
  finally { clearTimeout(timer); }
}
async function atClock(now, action) { Date.now = () => now; try { return await action(); } finally { Date.now = actualNow; } }
async function connect(database = dbName) {
  const connection = await mongoose.createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000 }).asPromise();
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
  const settings = new ReportSettingsService(m.settings), snapshots = new ReportSnapshotsService(m.runs);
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
  const instance = { connection, m, settings, snapshots, outbox, reports, domain, alerts };
  owners.push(instance); return instance;
}
async function closeOwner(instance) {
  instance.outbox.onModuleDestroy(); instance.reports.onModuleDestroy(); await instance.alerts.topologyClient.close();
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
function withdrawalStatus(facts, submissionCheckpoint, refusal) {
  if (facts.counts.effects || smtp.metrics.submissions.length > submissionCheckpoint) return 'reproduced_gap';
  const explicitRefusal = [400, 403].includes(refusal?.status) || (facts.jobs.length > 0 && facts.jobs.every(job =>
    job.providerAcceptanceState === 'rejected' && /(?:recipient|destination).*(?:revok|authoriz|allow|configur|permitt|scope|valid)/i.test(job.failureReason ?? '')));
  assert.ok(explicitRefusal, 'No effect alone is insufficient: actual recipient-authority refusal must be retained, not a provider/network failure');
  return 'passed';
}
async function noRecipient(tenantId) {
  const current = await owner(tenantId); await configure(current, tenantId);
  const refusal = await denied(() => current.domain.run(request(tenantId, 'no-recipient')), 400);
  const rejected = await coldFacts(tenantId); assert.equal(rejected.counts.runs, 0); assert.equal(rejected.counts.jobs, 0); assert.equal(rejected.counts.effects, 0);
  const generated = await current.domain.run(request(tenantId, 'generation-only', { email: false }));
  await current.outbox.processDueJobs(); const facts = await coldFacts(tenantId);
  assert.deepEqual([facts.counts.runs, facts.counts.artifacts, facts.counts.objects, facts.counts.jobs, facts.counts.effects], [1, 1, 1, 0, 0]);
  assert.equal(generated.delivery.email.status, 'not_requested');
  return { refusal, rejected, facts, generationResponse: { reportId: generated.reportId, delivery: generated.delivery },
    assertion: 'Actual email-request denial has no report/delivery writes; generation without delivery still creates a real immutable PDF.' };
}
async function beforeGeneration(tenantId, changed) {
  const current = await owner(tenantId), old = `old-${tenantId}@fixture.invalid`, replacement = `new-${tenantId}@fixture.invalid`;
  await configure(current, tenantId, [old]);
  let arrive, release;
  const arrived = new Promise(resolve => { arrive = resolve; }), released = new Promise(resolve => { release = resolve; });
  const nativeRun = current.reports.run.bind(current.reports);
  current.reports.run = async (...args) => { arrive(); await released; return nativeRun(...args); };
  // Timing seam only: the genuine domain resolves recipients, then the genuine report run resumes.
  const result = current.domain.run(request(tenantId, changed ? 'changed-generation' : 'revoked-generation', { recipients: [old] }))
    .then(value => ({ value }), error => ({ error }));
  await Promise.race([arrived, result.then(outcome => { throw outcome.error ?? new Error('Owner completed before the generation barrier'); })]);
  const atBarrier = await coldFacts(tenantId); assert.equal(atBarrier.counts.runs, 0); assert.equal(atBarrier.counts.jobs, 0);
  const submissionCheckpoint = smtp.metrics.submissions.length;
  await configure(current, tenantId, changed ? [replacement] : []); release();
  const outcome = await result; current.reports.run = nativeRun;
  if (outcome.error) assert.ok([400, 403].includes(errorReceipt(outcome.error).status));
  await current.outbox.processDueJobs(); assert.equal(smtp.metrics.failures.length, 0, 'Loopback sink validation must pass independently');
  const facts = await coldFacts(tenantId), currentSettings = await current.settings.getSettings(tenantId);
  const status = withdrawalStatus(facts, submissionCheckpoint, outcome.error ? errorReceipt(outcome.error) : undefined);
  return { status, atBarrier, currentSettings, facts,
    ownerRefusal: outcome.error ? errorReceipt(outcome.error) : undefined,
    expected: 'Recipient withdrawn after resolution and before generation cannot receive any effect; do not redirect the original request to its replacement.',
    observed: status === 'passed' ? 'Actual recipient-authority refusal; no SMTP destination submission or effect.' : 'Actual SMTP adapter submitted to the withdrawn original destination.' };
}
async function queuedWithdrawal(tenantId, changed) {
  let current = await owner(tenantId); const old = `old-${tenantId}@fixture.invalid`, replacement = `new-${tenantId}@fixture.invalid`;
  await configure(current, tenantId, [old]);
  const generated = await current.domain.run(request(tenantId, 'queued-withdrawal', { recipients: [old] }));
  const queued = await coldFacts(tenantId); assert.equal(queued.counts.effects, 0); assert.equal(queued.jobs[0].queuedDestination, old);
  assert.equal(generated.delivery.email.status, 'queued');
  const submissionCheckpoint = smtp.metrics.submissions.length;
  await configure(current, tenantId, changed ? [replacement] : []);
  // Existing pre-resolution validation must also remain effective after the mutation.
  const denial = await denied(() => current.domain.run(request(tenantId, 'now-unauthorized', { recipients: [old] })), 403);
  await closeOwner(current); current = await owner(tenantId);
  await current.outbox.processDueJobs(); assert.equal(smtp.metrics.failures.length, 0);
  const facts = await coldFacts(tenantId), currentSettings = await current.settings.getSettings(tenantId);
  assert.deepEqual(facts.runs, queued.runs, 'Recipient mutation cannot rewrite generated history or the saved PDF');
  assert.equal(facts.counts.jobs, 1);
  return { status: withdrawalStatus(facts, submissionCheckpoint), queued, denial, currentSettings, facts,
    expected: 'Actual cold dispatcher rechecks recipient authority before provider submission; original destination stays fixed and replacement receives nothing.' };
}
async function retryRecipient(tenantId, revoked) {
  let current = await owner(tenantId); const destination = `retry-${tenantId}@fixture.invalid`;
  await configure(current, tenantId, [destination]); smtp.rejectOnce.add(destination);
  const generated = await current.domain.run(request(tenantId, 'retry-snapshot', { recipients: [destination] }));
  await current.outbox.processDueJobs(); assert.equal(smtp.metrics.failures.length, 0);
  const failed = await coldFacts(tenantId); assert.equal(failed.counts.effects, 0); assert.equal(failed.jobs[0].status, 'retry_scheduled');
  assert.equal(failed.jobs[0].providerAcceptanceState, 'rejected'); assert.equal(failed.jobs[0].attemptCount, 1);
  const submissionCheckpoint = smtp.metrics.submissions.length;
  await configure(current, tenantId, revoked ? [] : [destination], 'ar');
  await closeOwner(current); current = await owner(tenantId);
  await current.outbox.processDueJobs(new Date(new Date(failed.jobs[0].retryAfter).getTime() + 1));
  assert.equal(smtp.metrics.failures.length, 0);
  const facts = await coldFacts(tenantId), currentSettings = await current.settings.getSettings(tenantId);
  assert.deepEqual(facts.runs, failed.runs, 'Provider retry keeps the frozen context, summary, source audit and PDF unchanged');
  assert.equal(facts.jobs[0].id, failed.jobs[0].id); assert.equal(facts.jobs[0].provider, failed.jobs[0].provider);
  assert.equal(facts.jobs[0].recipientHash, failed.jobs[0].recipientHash); assert.equal(facts.counts.jobs, 1);
  if (!revoked) {
    assert.equal(facts.counts.effects, 1); assert.equal(facts.effects[0].destination, destination);
    assert.equal(facts.jobs[0].attemptCount, 2); assert.equal(facts.jobs[0].providerAcceptanceState, 'accepted');
    assert.equal(facts.effects[0].providerMessageId, facts.jobs[0].providerMessageId);
  }
  return { status: revoked ? withdrawalStatus(facts, submissionCheckpoint) : 'passed', failed, currentSettings, facts,
    generationResponse: { reportId: generated.reportId, delivery: generated.delivery },
    expected: revoked ? 'Revocation before a cold provider retry blocks the original destination without redirecting or rewriting report history.'
      : 'Still-authorized retry preserves original recipient/provider/run/PDF and accepts exactly one local effect after one rejected attempt.' };
}
async function crossTenant(tenantId) {
  const otherTenant = `recipient-${randomUUID()}`, current = await owner(tenantId);
  const first = `${tenantId}@fixture.invalid`, other = `${otherTenant}@fixture.invalid`;
  await configure(current, otherTenant, [other]); await configure(current, tenantId, [first]);
  const firstDenial = await denied(() => current.domain.run(request(tenantId, 'foreign-recipient-a', { recipients: [other] })), 403);
  const secondDenial = await denied(() => current.domain.run(request(otherTenant, 'foreign-recipient-b', { recipients: [first] })), 403);
  const facts = await coldFacts(tenantId), otherFacts = await coldFacts(otherTenant);
  assert.deepEqual([facts.counts.runs, facts.counts.jobs, facts.counts.effects, otherFacts.counts.runs, otherFacts.counts.jobs, otherFacts.counts.effects], [0, 0, 0, 0, 0, 0]);
  return { otherTenant, firstDenial, secondDenial, facts, otherFacts,
    assertion: 'Actual tenant recipient allowlists reject another tenant destination before any generation/delivery write; Gateway human admission remains separate.' };
}
async function wrongSite(tenantId) {
  const current = await owner(tenantId), paths = Object.keys(current.m.settings.schema.paths);
  assert.equal(paths.some(name => /site/i.test(name)), false);
  return { status: 'blocked_contract', schemaPaths: paths,
    reason: 'Supported report-settings owner has one tenant allowlist and no recipient-to-site assignment. No wrong-site identity is manufactured; current APIs cannot express this negative fixture.',
    prerequisite: 'An approved owner recipient-site authorization contract and legitimate assignment API are needed before a wrong-site oracle can run.' };
}
async function main() {
  process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
  process.env.REPORTS_INCIDENT_SOURCE_MODE = 'legacy'; process.env.REPORT_SUMMARY_LLM_ENABLED = 'false'; process.env.REPORT_RENDERER = 'pdfkit';
  process.env.REPORT_SITE = 'all'; process.env.GCS_REPORTS_BUCKET = `fixture-recipient-${runNamespace}`;
  for (const key of ['INTERNAL_SERVICE_TOKEN_FILE', 'REDIS_URL', 'REDIS_URL_FILE', 'REPORT_TENANT_CATALOG_SOURCE', 'REPORTS_GATEWAY_BASE_URL', 'SMTP_USER_FILE', 'SMTP_PASS_FILE']) delete process.env[key];
  // Fixture credentials exist only in this process; no user/device identity or real SMTP provider is used.
  smtp = await bounded('capped loopback SMTP startup', startSmtp);
  process.env.SMTP_HOST = '127.0.0.1'; process.env.SMTP_PORT = String(smtp.port); process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = `fixture-${randomUUID()}`; process.env.SMTP_PASS = randomUUID(); process.env.SMTP_FROM = 'sender@fixture.invalid';
  const tracked = ['services/reports/src/domains/reports/reports.service.ts', 'services/reports/src/services/reports.service.ts',
    'services/reports/src/services/delivery-outbox.service.ts', 'services/reports/src/services/report-settings.service.ts',
    'services/reports/src/models/report-settings.model.ts', 'services/reports/src/models/delivery-job.model.ts',
    'services/reports/src/services/report-snapshots.service.ts', 'services/reports/src/services/report-artifact.ts',
    'services/reports/dist/services/reports/src/domains/reports/reports.service.js', 'services/reports/dist/services/reports/src/services/reports.service.js',
    'services/reports/dist/services/reports/src/services/delivery-outbox.service.js', 'services/reports/dist/services/reports/src/services/report-settings.service.js'];
  for (const file of tracked) proof.sourceHashes[file] = sha(fs.readFileSync(path.join(root, file)));
  proof.harnessSha256 = sha(fs.readFileSync(__filename));
  proof.reusedFixtureSource = { file: 'scheduler-recovery-real-mongo.cjs', sha256: sha(fs.readFileSync(path.join(__dirname, 'scheduler-recovery-real-mongo.cjs'))),
    copiedOwnerSetupOnly: true, completedRowsCopied: false };
  for (const name of names.filter(name => requested === 'all' || requested === name)) {
    const tenantId = `recipient-${randomUUID()}`, entry = { name, tenantId, status: 'running' }; proof.cases.push(entry);
    try { Object.assign(entry, await bounded(name, () => name === 'no-recipient' ? noRecipient(tenantId) : name.includes('before-generation') ? beforeGeneration(tenantId, name.startsWith('changed')) :
      name.endsWith('-queued') ? queuedWithdrawal(tenantId, name.startsWith('changed')) : name === 'provider-retry' || name === 'revoked-retry' ? retryRecipient(tenantId, name.startsWith('revoked')) :
      name === 'cross-tenant' ? crossTenant(tenantId) : wrongSite(tenantId), 60000));
      if (entry.status === 'running') entry.status = 'passed';
    } catch (error) { entry.status = 'failed'; entry.error = { ...errorReceipt(error), frames: String(error.stack).split('\n').slice(1, 4) };
      try { entry.coldFailure = await coldFacts(tenantId); } catch (readError) { entry.coldFailureError = String(readError.message).slice(0, 300); }
    }
    for (const instance of owners) if (instance.connection.readyState) await closeOwner(instance);
  }
  proof.status = proof.cases.every(entry => entry.status === 'passed') ? 'passed_with_controlled_boundaries' : 'observed_gaps_or_blockers';
}
main().catch(error => { proof.status = 'failed_setup'; proof.error = errorReceipt(error); }).finally(async () => {
  Date.now = actualNow;
  for (const instance of owners) if (instance.connection.readyState) { try { await closeOwner(instance); } catch (error) { (proof.cleanupErrors ??= []).push(String(error.message).slice(0, 200)); } }
  if (smtp) { proof.smtp = smtp.metrics; try { await smtp.close(); } catch (error) { (proof.cleanupErrors ??= []).push(String(error.message).slice(0, 200)); } }
  for (const connection of connections) if (connection.readyState) { try { await connection.close(); } catch {} }
  proof.finishedAt = new Date().toISOString();
  const filename = `recipient-authority-real-owner-${proof.finishedAt.replaceAll(':', '-')}-${runNamespace}.json`;
  fs.writeFileSync(path.join(__dirname, filename), JSON.stringify(proof, null, 2));
  console.log(JSON.stringify({ status: proof.status, dbName, receipt: filename, cases: proof.cases.map(({ name, status }) => ({ name, status })) }));
  if (proof.status !== 'passed_with_controlled_boundaries' || proof.cleanupErrors?.length) process.exitCode = 1;
});
