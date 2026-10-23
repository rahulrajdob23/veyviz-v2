// R12 owner persistence proof. Local object/provider leaves are explicit; no external sends.
// Preparation only: the parent runs this serially against the retained local replica set.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose'), { defer, throwError } = require('rxjs');
const localRuntime = require('../lpr-effects/runtime.cjs');
const root = process.cwd(), report = file => require(path.join(root, 'services/reports/dist/services/reports/src', file));
const alert = file => require(path.join(root, 'services/alerts/dist', file));
const topology = file => require(path.join(root, 'services/topology/dist', file));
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
const names = ['concurrent', 'manual', 'crash-claim', 'send-idempotent', 'send-uncertain'];
assert.ok(requested === 'all' || names.includes(requested), 'Unknown --case');
const runNamespace = randomUUID(), dbName = `workflow_reports_scheduler_${runNamespace.replaceAll('-', '')}`;
const proof = { status: 'running', runNamespace, dbName, capturedAt: new Date().toISOString(), fixturesRetained: true,
  cases: [], stages: [], sourceHashes: {}, limitations: [
    'Owner functions and auth validators execute in process; Gateway/browser/TCP admission is outside this proof.',
    'Fresh UUID tenants use actual assigned-site Topology records and an empty Alerts journal; partial Analytics/history stays explicit.',
    'PDFKit is the actual supported reduced-fidelity renderer; enterprise Chromium layout is outside this proof.',
    'The local Mongo conditional object leaf stores actual rendered PDF bytes; GCS generation/signing/network behavior is not proven.',
    'The local persisted recipient sink proves fixture effects only, never email/WhatsApp delivery.',
    'Restart seams recreate owners and Mongo connections; no physical process termination is claimed.',
    'Internal old-tick replay is recorded separately from automatic runScheduled recovery; it cannot repair the automatic oracle.',
  ] };
const connections = [], owners = [], apps = [];
let topologyModels;
const trackedPairs = [
  ['services/reports/src/services/reports.service.ts', 'services/reports/dist/services/reports/src/services/reports.service.js'],
  ['services/reports/src/services/delivery-outbox.service.ts', 'services/reports/dist/services/reports/src/services/delivery-outbox.service.js'],
  ['services/reports/src/domains/reports/reports.service.ts', 'services/reports/dist/services/reports/src/domains/reports/reports.service.js'],
  ['services/alerts/src/app.service.ts', 'services/alerts/dist/app.service.js'],
  ['services/topology/src/models/site.model.ts', 'services/topology/dist/models/site.model.js'],
  ['services/topology/src/models/camera.model.ts', 'services/topology/dist/models/camera.model.js'],
  ['services/topology/src/domains/topology/topology.controller.ts', 'services/topology/dist/domains/topology/topology.controller.js'],
  ['services/topology/src/domains/topology/topology.service.ts', 'services/topology/dist/domains/topology/topology.service.js'],
  ['services/topology/src/services/sites.service.ts', 'services/topology/dist/services/sites.service.js'],
  ['services/topology/src/services/cameras.service.ts', 'services/topology/dist/services/cameras.service.js'],
];
const actualNow = Date.now.bind(Date);
function mark(stage) { proof.stages.push({ stage, at: new Date().toISOString() }); console.log(`[scheduler-recovery] ${stage}`); }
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
  const effectSchema = new mongoose.Schema({ key: { type: String, unique: true }, tenantId: String, sourceId: String, pdfSha256: String, providerMessageId: String }, { versionKey: false, timestamps: true });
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
function localProvider(m, idempotent) {
  async function send(payload, providerKey) {
    assert.match(payload.to, /@fixture\.invalid$/); assert.equal(payload.attachments.length, 1);
    const bytes = Buffer.from(payload.attachments[0].contentBase64, 'base64'), pdfSha256 = sha(bytes);
    const runs = await m.runs.find({ 'artifact.sha256': pdfSha256 }).lean().exec();
    assert.equal(runs.length, 1, 'Provider receives the committed PDF bytes of one actual run');
    const row = runs[0], key = idempotent ? providerKey : randomUUID();
    assert.ok(key, 'Provider key is required for an idempotent leaf');
    const receipt = { tenantId: row.tenantId, sourceId: row.reportRunId, pdfSha256, providerMessageId: `local-${randomUUID()}` };
    try { await m.effects.updateOne({ key }, { $setOnInsert: receipt }, { upsert: true }).exec(); }
    catch (error) { if (error.code !== 11000) throw error; }
    const persisted = await m.effects.findOne({ key }).lean().exec();
    assert.equal(persisted.sourceId, row.reportRunId); assert.equal(persisted.pdfSha256, pdfSha256);
    return { providerMessageId: persisted.providerMessageId };
  }
  return { channel: 'email', provider: 'smtp', supportsProviderIdempotency: idempotent,
    send: payload => send(payload), ...(idempotent ? { sendWithIdempotencyKey: send } : {}) };
}
async function owner(tenantId, idempotent = true) {
  const connection = await connect(), m = models(connection);
  await Promise.all([m.settings, m.ticks, m.runs, m.jobs, m.attempts, m.events, m.objects, m.effects, m.journal, m.cursor].map(model => model.createIndexes()));
  const settings = new ReportSettingsService(m.settings), snapshots = new ReportSnapshotsService(m.runs);
  const outbox = new DeliveryOutboxService(m.jobs, m.attempts, m.events);
  // Timer scheduling is the explicit crash/claim barrier; all enqueue/claim/send/CAS/receipt logic remains actual.
  outbox.requestDrain = () => {};
  const alertTypes = new AlertTypesService(m.types);
  const alerts = new AppService(m.alertModel, m.input('cameras'), m.input('zones'), m.input('agents'), alertTypes,
    { isEnabled: () => false }, { notify: async () => { throw new Error('Notifications outside scheduler input proof'); } }, {}, undefined, undefined,
    new AlertsIncidentJournalService(m.journal, m.cursor));
  const alertsDomain = new AlertsDomainService(alerts, alertTypes);
  const reports = new ReportsService(m.input('occupancy_counts'), m.alertModel, m.input('camera_live_states'), m.input('recordings'),
    m.input('report_agents'), m.input('report_cameras'), m.input('perimeters'), m.input('perimeter_events'), m.ticks,
    localStorage(m), settings, new ReportSummaryLlmService(), snapshots, undefined, outbox);
  // Direct genuine Alerts owner call; no invented response body or completeness/cursor values.
  reports.alertsFactsClient = { send: (command, payload) => defer(() => {
    assert.equal(command.cmd, 'alerts.incidents.journal.page.v1'); return alertsDomain.incidentJournalPage(payload);
  }), close: () => {} };
  reports.analyticsFactsClient = { send: () => throwError(() => new Error('Analytics unavailable in scheduler fixture')), close: () => {} };
  // Reports creates/registers SMTP adapters per send. Replace only that provider leaf, so SMTP is never reached.
  reports.createReportEmailAdapter = () => localProvider(m, idempotent);
  // Each cold/competing dispatcher needs the same controlled leaf, even if it did not generate.
  outbox.registerAdapter(reports.createReportEmailAdapter());
  const domain = new ReportsDomainService(settings, reports, outbox);
  const instance = { connection, m, settings, snapshots, outbox, reports, domain, alerts, idempotent };
  owners.push(instance); return instance;
}
async function closeOwner(instance) {
  instance.outbox.onModuleDestroy(); instance.reports.onModuleDestroy(); await instance.alerts.topologyClient.close();
  await instance.connection.close();
}
async function startTopologyOwner() {
  const connection = await connect();
  const sites = connection.model('AssignedSiteSites', topology('models/site.model').SiteSchema);
  const cameras = connection.model('AssignedSiteCameras', topology('models/camera.model').CameraSchema);
  await Promise.all([sites.createIndexes(), cameras.createIndexes()]);
  topologyModels = { sites, cameras };
  const { TopologyDomainController } = topology('domains/topology/topology.controller');
  const { TopologyDomainService } = topology('domains/topology/topology.service');
  const { SitesService } = topology('services/sites.service');
  const { CamerasService } = topology('services/cameras.service');
  const domain = new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites));
  const server = await localRuntime.serve(TopologyDomainController, TopologyDomainService, domain);
  apps.push(server.app);
  process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1';
  process.env.TOPOLOGY_SERVICE_PORT = String(server.port);
  process.env.TOPOLOGY_SERVICE_TLS_ENABLED = 'false';
}
async function configure(instance, tenantId, cron = '* * * * *') {
  await topologyModels.sites.create([
    { tenantId, id: 'siteA', name: 'Synthetic assigned scheduler site' },
    { tenantId, id: 'siteB', name: 'Synthetic unassigned scheduler site' },
  ]);
  await topologyModels.cameras.create([
    { tenantId, id: 'cameraA', cameraId: 'cameraA', siteId: 'siteA', agentId: 'fixture', name: 'Synthetic assigned camera', rtspUrl: 'rtsp://example.invalid/unused' },
  ]);
  process.env.REPORT_TENANT_CATALOG_JSON = JSON.stringify({ [tenantId]: { siteName: 'Synthetic scheduler fixture', preparedFor: 'Local workflow proof', siteScope: 'siteA' } });
  const saved = await instance.domain.reportSettingsSet({ tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN,
    emails: ['recipient@fixture.invalid'], locale: 'en', timezone: 'UTC', schedule: { enabled: true, cron, timezone: 'UTC' },
    delivery: { email: { enabled: true, recipients: ['recipient@fixture.invalid'], useConfiguredRecipients: true,
      recipientSites: [{ email: 'recipient@fixture.invalid', siteIds: ['siteA'] }] } } });
  assert.deepEqual(saved.delivery.email.recipientSites, [{ email: 'recipient@fixture.invalid', siteIds: ['siteA'] }],
    'Settings admission preserves the actual assigned-site recipient row');
  return saved;
}
async function coldFacts(tenantId) {
  const connection = await connect(), m = models(connection);
  const [runs, ticks, jobs, attempts, effects, events] = await Promise.all([
    m.runs.find({ tenantId }).sort({ reportRunId: 1 }).lean(), m.ticks.find({ tenantId }).lean(), m.jobs.find({ tenantId }).lean(),
    m.attempts.find({ tenantId }).lean(), m.effects.find({ tenantId }).lean(), m.events.find({ tenantId }).lean() ]);
  const objects = await m.objects.find({ 'artifact.objectKey': { $in: runs.map(row => row.artifact?.objectKey).filter(Boolean) } }).lean();
  await connection.close();
  for (const row of runs) {
    const scope = JSON.parse(row.scope);
    assert.equal(scope.site, 'siteA', 'Frozen run must use the selected assigned site');
    assert.equal(row.snapshot?.accessScope?.siteId, 'siteA', 'Frozen access scope must come from the Topology owner');
    assert.deepEqual(row.snapshot?.accessScope?.cameraIds, ['cameraA'], 'Frozen access scope must contain only the site-owned camera');
  }
  return { counts: { runs: runs.length, artifacts: runs.filter(row => row.artifact).length, objects: objects.length,
    ticks: ticks.length, jobs: jobs.length, attempts: attempts.length, effects: effects.length, lifecycleEvents: events.length },
    runs: runs.map(row => ({ reportRunId: row.reportRunId, scope: JSON.parse(row.scope), snapshotSha256: sha(JSON.stringify(row.snapshot)),
      accessScope: row.snapshot?.accessScope, context: row.snapshot?.template?.meta?.runContext,
      frozenWindow: { from: row.snapshot.template.meta.runContext.from, to: row.snapshot.template.meta.runContext.to },
      sourceAudit: row.snapshot.template?.incidentFacts?.sourceAudit, sourceAvailability: row.snapshot.template?.sourceAvailability,
      artifact: row.artifact, summarySaved: typeof row.summary === 'string' })),
    ticks: ticks.map(row => ({ tickKey: row.tickKey, completedAt: row.completedAt, claimExpiresAt: row.claimExpiresAt, claimToken: row.claimToken })),
    jobs: jobs.map(row => ({ id: String(row._id), sourceId: row.sourceId, status: row.status, attemptCount: row.attemptCount,
      providerAcceptanceState: row.providerAcceptanceState, providerMessageId: row.providerMessageId, claimExpiresAt: row.claimExpiresAt })),
    effects: effects.map(row => ({ sourceId: row.sourceId, pdfSha256: row.pdfSha256, providerMessageId: row.providerMessageId })) };
}
async function concurrent(tenantId, now) {
  const first = await owner(tenantId), second = await owner(tenantId); await configure(first, tenantId);
  await atClock(now, () => Promise.all([first.reports.runScheduled(), second.reports.runScheduled()]));
  await Promise.all([first.outbox.processDueJobs(), second.outbox.processDueJobs()]);
  const facts = await coldFacts(tenantId);
  assert.deepEqual([facts.counts.runs, facts.counts.artifacts, facts.counts.objects, facts.counts.jobs, facts.counts.effects], [1, 1, 1, 1, 1]);
  assert.equal(facts.ticks.filter(row => row.completedAt).length, 1); assert.equal(facts.jobs[0].providerAcceptanceState, 'accepted');
  return { facts, assertions: 'Two actual scheduler/outbox owners: one completed tick, frozen run, actual PDF object, natural delivery job and local sink effect.' };
}
async function manual(tenantId, now) {
  const first = await owner(tenantId), second = await owner(tenantId); await configure(first, tenantId);
  const request = { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, windowMs: 3600000, site: 'siteA', email: true,
    locale: 'en', timezone: 'UTC', idempotencyKey: `manual-${runNamespace}` };
  const [, one, two] = await atClock(now, () => Promise.all([first.reports.runScheduled(), first.domain.run(request), second.domain.run(request)]));
  assert.equal(one.reportId, two.reportId);
  await Promise.all([first.outbox.processDueJobs(), second.outbox.processDueJobs()]);
  const before = await coldFacts(tenantId); await closeOwner(first); await closeOwner(second);
  const restarted = await owner(tenantId); const replay = await atClock(now + 120000, () => restarted.domain.run(request));
  assert.equal(replay.reportId, one.reportId); assert.deepEqual(replay.window, one.window);
  await restarted.outbox.processDueJobs(); const facts = await coldFacts(tenantId);
  assert.deepEqual([facts.counts.runs, facts.counts.artifacts, facts.counts.objects, facts.counts.jobs, facts.counts.effects], [2, 2, 2, 2, 2]);
  assert.deepEqual(facts.runs, before.runs);
  assert.equal(new Set(facts.runs.map(row => JSON.stringify(row.frozenWindow))).size, 1, 'Same actual frozen period, distinct supported run identities');
  return { facts, manualWindow: one.window, distinction: 'Manual and scheduled same interval are distinct intended run identities; same manual key replays one frozen run after clock advance.' };
}
async function crashTick(tenantId, now, generated) {
  let current = await owner(tenantId); await configure(current, tenantId, '0 * * * *');
  const settings = await current.settings.getSettings(tenantId), decision = current.reports.shouldRunScheduledReport(tenantId, settings, now);
  assert.equal(decision.due, true); const originalToken = await current.reports.claimScheduledTick(tenantId, decision.tickKey, now); assert.ok(originalToken);
  const context = current.reports.buildExecutionContext({ tenantId, site: 'siteA', windowMs: 3600000, localeInput: { locale: 'en', timezone: 'UTC' }, now });
  if (generated) await current.reports.run(3600000, 'siteA', true, tenantId, settings.emails, { locale: 'en', timezone: 'UTC' }, context);
  await closeOwner(current); current = await owner(tenantId);
  assert.equal(await current.reports.claimScheduledTick(tenantId, decision.tickKey, now + 60000), undefined, 'Active old lease remains exclusive');
  await atClock(now + 360000, () => current.reports.runScheduled());
  const automatic = await coldFacts(tenantId);
  const automaticRecovered = automatic.ticks.some(row => row.tickKey === decision.tickKey && row.completedAt);
  if (automaticRecovered) {
    await current.outbox.processDueJobs();
    const completed = await coldFacts(tenantId);
    assert.deepEqual([completed.counts.runs, completed.counts.artifacts, completed.counts.objects, completed.counts.jobs, completed.counts.effects], [1, 1, 1, 1, 1]);
    assert.equal(completed.runs[0].reportRunId, context.reportRunId);
    assert.deepEqual([Date.parse(completed.runs[0].frozenWindow.from), Date.parse(completed.runs[0].frozenWindow.to)], [now - 3600000, now]);
    assert.equal(await current.reports.claimScheduledTick(tenantId, decision.tickKey, now + 360000), undefined, 'Completed old tick cannot be reclaimed');
    await current.reports.completeScheduledTick(tenantId, decision.tickKey, originalToken);
    await current.reports.releaseScheduledTick(tenantId, decision.tickKey, originalToken);
    assert.deepEqual(await coldFacts(tenantId), completed, 'Old claim writers cannot change completed recovery');
    return { status: 'passed', automatic: completed, expectation: 'Supported scheduler resumes the expired original due tick after a cold restart.', observed: 'Original tick completed automatically with one unchanged firing interval, artifact, job and local effect.', generatedBeforeRestart: generated, originalReportRunId: context.reportRunId };
  }
  // Capability proof only: explicit old-tick replay is NOT the scheduled recovery oracle.
  const replacementToken = await current.reports.claimScheduledTick(tenantId, decision.tickKey, now + 360000); assert.ok(replacementToken);
  assert.notEqual(replacementToken, originalToken);
  await current.reports.completeScheduledTick(tenantId, decision.tickKey, originalToken);
  await current.reports.releaseScheduledTick(tenantId, decision.tickKey, originalToken);
  const fenced = await coldFacts(tenantId); assert.equal(fenced.ticks[0].claimToken, replacementToken); assert.equal(fenced.ticks[0].completedAt, undefined);
  await current.reports.run(3600000, 'siteA', true, tenantId, settings.emails, { locale: 'en', timezone: 'UTC' }, context);
  await current.reports.completeScheduledTick(tenantId, decision.tickKey, replacementToken); await current.outbox.processDueJobs();
  const explicitReplay = await coldFacts(tenantId);
  assert.deepEqual([explicitReplay.counts.runs, explicitReplay.counts.artifacts, explicitReplay.counts.objects, explicitReplay.counts.jobs, explicitReplay.counts.effects], [1, 1, 1, 1, 1]);
  return { status: automaticRecovered ? 'passed' : 'reproduced_gap', automatic, explicitReplay,
    expectation: 'Supported scheduler resumes the expired original due tick after a cold restart.',
    observed: automaticRecovered ? 'Original tick completed automatically.' : 'Cold runScheduled at +6 minutes does not enumerate the old hourly firing; only explicit internal replay completes it.',
    generatedBeforeRestart: generated, originalReportRunId: context.reportRunId };
}
async function sendCrash(tenantId, now, idempotent) {
  let current = await owner(tenantId, idempotent); await configure(current, tenantId);
  await atClock(now, () => current.reports.runScheduled());
  const originalUpdate = current.m.jobs.updateOne.bind(current.m.jobs); let faulted = false;
  current.m.jobs.updateOne = (filter, update, options) => {
    if (!faulted && update.$set?.providerAcceptanceState === 'accepted') {
      faulted = true; return { exec: async () => { throw new Error('Fixture crash seam after local provider acceptance before job ACK persistence'); } };
    }
    return originalUpdate(filter, update, options);
  };
  try { await current.outbox.processDueJobs(new Date()); } finally { current.m.jobs.updateOne = originalUpdate; }
  assert.equal(faulted, true); const before = await coldFacts(tenantId);
  assert.equal(before.counts.effects, 1); assert.equal(before.jobs[0].status, 'sending'); assert.equal(before.jobs[0].providerAcceptanceState, 'pending');
  await closeOwner(current); current = await owner(tenantId, idempotent);
  current.outbox.registerAdapter(localProvider(current.m, idempotent));
  await current.outbox.processDueJobs(new Date(new Date(before.jobs[0].claimExpiresAt).getTime() + 1));
  const facts = await coldFacts(tenantId); assert.equal(facts.counts.effects, 1); assert.equal(facts.counts.jobs, 1);
  assert.equal(facts.jobs[0].status, idempotent ? 'sent' : 'retry_dead');
  assert.equal(facts.jobs[0].providerAcceptanceState, idempotent ? 'accepted' : 'indeterminate');
  assert.equal(facts.jobs[0].attemptCount, idempotent ? 2 : 1);
  return { before, facts, semantics: idempotent ? 'Controlled provider key replay returns the one persisted local effect receipt.' : 'Non-idempotent SMTP semantics hold uncertain acceptance without blind resend; final recipient outcome remains unproven.' };
}
async function main() {
  process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
  process.env.REPORTS_INCIDENT_SOURCE_MODE = 'legacy'; process.env.REPORT_SUMMARY_LLM_ENABLED = 'false'; process.env.REPORT_RENDERER = 'pdfkit';
  process.env.REPORT_WINDOW_MS = '3600000'; process.env.REPORT_SITE = 'siteA'; process.env.GCS_REPORTS_BUCKET = `fixture-scheduler-${runNamespace}`;
  for (const key of ['INTERNAL_SERVICE_TOKEN_FILE', 'REDIS_URL', 'REDIS_URL_FILE', 'REPORT_TENANT_CATALOG_SOURCE', 'REPORTS_GATEWAY_BASE_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'SMTP_USER_FILE', 'SMTP_PASS_FILE']) delete process.env[key];
  const tracked = ['services/reports/src/services/reports.service.ts', 'services/reports/src/services/delivery-outbox.service.ts',
    'services/reports/src/domains/reports/reports.service.ts', 'services/reports/src/services/report-snapshots.service.ts',
    'services/reports/src/services/report-artifact.ts', 'services/reports/src/services/report-pdf.renderer.ts',
    'services/reports/src/models/scheduled-report-tick.model.ts', 'services/reports/src/models/delivery-job.model.ts',
    'services/alerts/src/app.service.ts', 'services/alerts/src/services/alerts-incident-journal.service.ts',
    'services/reports/dist/services/reports/src/services/reports.service.js', 'services/reports/dist/services/reports/src/services/delivery-outbox.service.js',
    'services/reports/dist/services/reports/src/domains/reports/reports.service.js', 'services/alerts/dist/app.service.js',
    'services/topology/src/models/site.model.ts', 'services/topology/src/models/camera.model.ts',
    'services/topology/src/domains/topology/topology.controller.ts', 'services/topology/src/domains/topology/topology.service.ts',
    'services/topology/src/services/sites.service.ts', 'services/topology/src/services/cameras.service.ts',
    'services/topology/dist/models/site.model.js', 'services/topology/dist/models/camera.model.js',
    'services/topology/dist/domains/topology/topology.controller.js', 'services/topology/dist/domains/topology/topology.service.js',
    'services/topology/dist/services/sites.service.js', 'services/topology/dist/services/cameras.service.js'];
  for (const [source, dist] of trackedPairs) {
    assert.ok(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs,
      `Stale compiled owner: ${source}`);
  }
  for (const file of tracked) proof.sourceHashes[file] = sha(fs.readFileSync(path.join(root, file)));
  proof.harnessSha256 = sha(fs.readFileSync(__filename));
  const retained = JSON.parse(fs.readFileSync(path.join(__dirname, 'r3-r4-real-owner.json'), 'utf8'));
  assert.equal(retained.status, 'passed'); assert.match(retained.dbName, /^workflow_reports_forecast_[a-f0-9]{32}$/);
  const priorConnection = await bounded('retained source audit cold read', () => connect(retained.dbName));
  const priorRun = await priorConnection.db.collection('reportRuns').findOne({ tenantId: retained.scope.tenantId, reportRunId: retained.runId });
  assert.ok(priorRun?.snapshot?.template, 'Actual retained R3/R4 run is a required fixture provenance check, not a fabricated template');
  proof.retainedSource = { dbName: retained.dbName, reportRunId: retained.runId, snapshotSha256: sha(JSON.stringify(priorRun.snapshot)),
    sourceAudit: priorRun.snapshot.template.incidentFacts?.sourceAudit, copiedIntoNewTenant: false };
  await priorConnection.close();
  await bounded('start actual assigned-site Topology TCP owner', startTopologyOwner);
  const base = Math.floor(actualNow() / 3600000) * 3600000 + 3600000;
  for (const name of names.filter(name => requested === 'all' || requested === name)) {
    const tenantId = `scheduler-${randomUUID()}`, entry = { name, tenantId, status: 'running', fixtureClock: new Date(base).toISOString() }; proof.cases.push(entry);
    try { Object.assign(entry, await bounded(name, () => name === 'concurrent' ? concurrent(tenantId, base) : name === 'manual' ? manual(tenantId, base) :
      name.startsWith('crash-') ? crashTick(tenantId, base, name === 'crash-generation') : sendCrash(tenantId, base, name === 'send-idempotent'), 90000));
      if (entry.status === 'running') entry.status = 'passed';
    } catch (error) { entry.status = 'failed'; entry.error = { name: error.name, message: String(error.message).slice(0, 600), frames: String(error.stack).split('\n').slice(1, 4) };
      try { entry.coldFailure = await coldFacts(tenantId); } catch (readError) { entry.coldFailureError = String(readError.message).slice(0, 300); }
    }
    for (const instance of owners) if (instance.connection.readyState) await closeOwner(instance);
  }
  proof.sourcePinVerification = Object.fromEntries(Object.entries(proof.sourceHashes).map(([file, expected]) =>
    [file, { expected, current: sha(fs.readFileSync(path.join(root, file))), unchanged: sha(fs.readFileSync(path.join(root, file))) === expected }]));
  assert.ok(Object.values(proof.sourcePinVerification).every(row => row.unchanged), 'A loaded source/dist pin changed during this run');
  proof.status = proof.cases.every(entry => entry.status === 'passed') ? 'passed_with_controlled_boundaries' : 'failed_or_reproduced_gap';
}
main().catch(error => { proof.status = 'failed_setup'; proof.error = { name: error.name, message: String(error.message).slice(0, 600), frames: String(error.stack).split('\n').slice(1, 4) }; }).finally(async () => {
  Date.now = actualNow;
  for (const instance of owners) if (instance.connection.readyState) { try { await closeOwner(instance); } catch (error) { (proof.cleanupErrors ??= []).push(String(error.message).slice(0, 200)); } }
  for (const app of apps.reverse()) { try { await app.close(); } catch (error) { (proof.cleanupErrors ??= []).push(String(error.message).slice(0, 200)); } }
  for (const connection of connections) if (connection.readyState) { try { await connection.close(); } catch {} }
  proof.finishedAt = new Date().toISOString();
  const filename = `scheduler-recovery-assigned-site-five-${proof.finishedAt.replaceAll(':', '-')}-${runNamespace}.json`;
  fs.writeFileSync(path.join(__dirname, filename), JSON.stringify(proof, null, 2));
  console.log(JSON.stringify({ status: proof.status, dbName, receipt: filename, cases: proof.cases.map(({ name, status }) => ({ name, status })) }));
  if (proof.status !== 'passed_with_controlled_boundaries' || proof.cleanupErrors?.length) process.exitCode = 1;
});
