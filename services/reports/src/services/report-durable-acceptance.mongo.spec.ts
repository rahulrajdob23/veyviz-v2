import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createConnection, type Connection } from 'mongoose';
import { from } from 'rxjs';
import { ReportsService } from './reports.service';
import { ReportSettingsService } from './report-settings.service';
import { ReportSnapshotsService } from './report-snapshots.service';
import { DeliveryOutboxService } from './delivery-outbox.service';
import { StorageService } from './storage.service';
import { ReportRunEntity, ReportRunSchema } from '../models/report-run.model';
import { ReportSettingsEntity, ReportSettingsSchema } from '../models/report-settings.model';
import { ScheduledReportTickEntity, ScheduledReportTickSchema } from '../models/scheduled-report-tick.model';
import { DeliveryJobSchema } from '../models/delivery-job.model';
import { DeliveryAttemptSchema } from '../models/delivery-attempt.model';
import { ReportDeliveryEventSchema } from '../models/report-delivery-event.model';
import { reportArtifactBinding, reportArtifactObjectKey } from './report-artifact';
import { renderReportPdf } from './report-pdf.renderer';
import { renderEnterpriseReportHtml } from './report-html.renderer';
import { renderDetectionForecast } from './report-forecast-renderer';
import { adaptDailyDetectionForecast, forecastHistoryWindow } from './report-forecast-owner-adapter';
import { ReportIncidentProjectionService } from './report-incident-projection.service';
import { AlertEntity, AlertSchema } from '../../../alerts/src/models/alert.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity,
  AlertsIncidentChangeCursorSchema } from '../../../alerts/src/models/alerts-incident-change.model';
import { AlertsIncidentChangesService } from '../../../alerts/src/services/alerts-incident-changes.service';

// Cloud-only approved substitutions. Production classes/models, job-owned temporary Mongo,
// native printer/GCS and loopback SMTP; captured input authority is not live Topology proof.
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const inputDir = '/workspace/durable-inputs', outputDir = '/workspace/results/durable-remaining';
const recipient = 'reports-delivery-20261020@fixture.invalid';
const input = (name: string) => JSON.parse(readFileSync(`${inputDir}/${name}`, 'utf8'));
const save = (name: string, value: unknown) => writeFileSync(`${outputDir}/${name}.json`, JSON.stringify(value, null, 2), { mode: 0o600 });
const tickMs = 60_000;
let connection: Connection, runs: any, ticks: any, settings: ReportSettingsService, storage: StorageService;
let tenant: string, site: string, cameras: string[], templates: Record<string, any>, dbName: string;
let winningRun: any;
let isolatedDatabaseVerified = false;
const evidence: any[] = [], createdObjects: any[] = [];
const oldEnv = { ...process.env };

async function settled(outbox: any) {
  for (let i = 0; i < 200; i++) {
    if (!outbox.draining && !outbox.drainRequested) return;
    await new Promise(done => setTimeout(done, 25));
  }
  throw new Error('OUTBOX_DRAIN_DID_NOT_SETTLE');
}
async function queueModels(name: string) {
  const jobs = connection.model(`Jobs_${name}`, DeliveryJobSchema.clone(), `jobs_${name}`);
  const attempts = connection.model(`Attempts_${name}`, DeliveryAttemptSchema.clone(), `attempts_${name}`);
  const events = connection.model(`Events_${name}`, ReportDeliveryEventSchema.clone(), `events_${name}`);
  await Promise.all([jobs.init(), attempts.init(), events.init()]);
  return { jobs, attempts, events, consumer: new DeliveryOutboxService(jobs as any, attempts as any, events as any) };
}
function owner(outbox: DeliveryOutboxService) {
  const service: any = new (ReportsService as any)(null, null, null, null, null, null, null, null,
    ticks, storage, settings, null, new ReportSnapshotsService(runs), undefined, outbox);
  // Existing transport seam: replies come from persisted fixture input rows, never from a Jest mock.
  service.siteFactsClients.set('topology', { send: (pattern: any, payload: any) => from((async () => {
    assert.equal(payload.tenantId, tenant);
    if (pattern.cmd === 'sites.list') return { data: await connection.collection('fixture_sites').find({ tenantId: tenant }).toArray() };
    if (pattern.cmd === 'cameras.list') return { data: await connection.collection('fixture_cameras').find({ tenantId: tenant }).toArray(), meta: { page: 1, limit: 200 } };
    throw new Error('UNDECLARED_FIXTURE_OWNER_COMMAND');
  })()) });
  return service;
}
async function configure(mode = 'authorized') {
  return settings.setSettings(tenant, { emails: mode === 'missing' || mode === 'withdrawn' ? [] : mode === 'replaced' ? ['replacement@fixture.invalid'] : [recipient],
    locale: 'en', timezone: 'UTC', schedule: { enabled: true, cron: '* * * * *', timezone: 'UTC' },
    delivery: { email: { enabled: true, useConfiguredRecipients: true,
      recipients: mode === 'missing' || mode === 'withdrawn' ? [] : mode === 'replaced' ? ['replacement@fixture.invalid'] : [recipient],
      recipientSites: mode === 'missing' || mode === 'withdrawn' ? [] : [{ email: mode === 'replaced' ? 'replacement@fixture.invalid' : recipient,
        siteIds: [mode === 'wrong-site' ? 'fixture-other-site' : site] }] } } });
}
async function seedRun(service: any, at: number, locale = 'en', suffix?: string) {
  const context = service.buildExecutionContext({ windowMs: 7 * 86400000, site, tenantId: tenant,
    localeInput: { locale, timezone: 'UTC' }, now: at,
    ...(suffix ? { reportRunId: `RPT-durable-${process.env.BUILD_ID}-${suffix}` } : {}) });
  const data = structuredClone(templates[locale]);
  const from = Date.parse(context.from), to = Date.parse(context.to);
  Object.assign(data.meta, { reportId: context.reportRunId, dateFrom: context.from, dateTo: context.to,
    generatedAt: context.generatedAt, runContext: context, locale, direction: locale === 'ar' ? 'rtl' : 'ltr' });
  for (const scope of [data.siteFacts?.scope, data.incidentFacts?.reportSnapshot?.scope]) {
    assert(scope, 'CAPTURED_OWNER_SCOPE_REQUIRED'); Object.assign(scope, { tenantId: tenant, siteId: site, cameraIds: cameras, from, to });
  }
  data.sourceAvailability.scope = 'available';
  const scope = JSON.stringify({ site, windowMs: to - from, locale, timezone: 'UTC', from, to });
  await runs.create({ tenantId: tenant, reportRunId: context.reportRunId, scope, frozenAt: new Date(),
    summary: data.summary.text, snapshot: { template: data, summaryInput: null, summaryValidation: 'fact-id-v1',
      accessScope: { basis: 'topology_owner_v1', tenantId: tenant, siteId: site, cameraIds: cameras } } });
  return context;
}
async function receiver(name: string, refuseFirstMail = false) {
  const { startSmtp } = require(resolve('..', '..', 'docs/operations/reports-acceptance-20261020/controls/durable-remaining.smtp.cjs'));
  const smtp = await startSmtp({ allowedEmail: recipient, rawMimePath: `${outputDir}/${name}.raw.eml`, refuseFirstMail });
  process.env.SMTP_HOST = '127.0.0.1'; process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_USER = 'fixture'; process.env.SMTP_PASS = 'fixture-only';
  process.env.SMTP_FROM = 'sender@fixture.invalid'; process.env.SMTP_SECURE = 'false';
  return smtp;
}

(process.env.REPORTS_DURABLE_ACCEPTANCE === '1' ? describe : describe.skip)('approved Cloud durable Reports cases', () => {
beforeAll(async () => {
  assert.equal(process.platform, 'linux'); assert.match(process.env.BUILD_ID ?? '', /^[a-f0-9-]{36}$/);
  assert.equal(process.env.REPORTS_DURABLE_ACCEPTANCE, '1', 'EXPLICIT_CLOUD_CASE_ADMISSION_REQUIRED');
  const proof = input('mongo-proof.json'), uri = readFileSync(`${inputDir}/mongo-uri`, 'utf8').trim();
  assert.equal(proof.kind, 'root-owned-cloud-temporary-mongo-v1'); assert.equal(proof.buildId, process.env.BUILD_ID);
  assert.equal(proof.temporary, true); assert.equal(proof.replicaSet, 'rs0'); assert.equal(proof.mongoUriSha256, sha(uri));
  assert.match(proof.containerId, /^[a-f0-9]{12,64}$/);
  const url = new URL(uri); assert.match(url.hostname, /^(127\.0\.0\.1|localhost|reports-durable-mongo-[a-z0-9-]+)$/);
  assert.equal(url.hostname, proof.hostname); assert.equal(url.username, ''); assert.equal(url.password, '');
  dbName = `reports_durable_${process.env.BUILD_ID!.replaceAll('-', '')}_${randomUUID().slice(0, 8)}`;
  connection = await createConnection(uri, { dbName, maxPoolSize: 8, serverSelectionTimeoutMS: 10000 }).asPromise();
  const hello = await connection.db!.admin().command({ hello: 1 }); assert.equal(hello.setName, 'rs0');
  assert.equal((await connection.db!.listCollections().toArray()).length, 0, 'REFUSE_EXISTING_DATABASE');
  isolatedDatabaseVerified = true;
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const manifest = input('manifest.json'); templates = {};
  for (const locale of ['en', 'ar']) {
    const bytes = readFileSync(`${inputDir}/${locale}.row.json`); assert.equal(sha(bytes), manifest.rows[locale]);
    const row = JSON.parse(bytes.toString()); assert(row.snapshot?.template && row.snapshot.summaryInput != null);
    templates[locale] = row.snapshot.template;
  }
  const capturedTenant = templates.en.meta.runContext.tenantId;
  tenant = `reports-durable-${process.env.BUILD_ID}`; site = templates.en.meta.runContext.site;
  cameras = templates.en.siteFacts.scope.cameraIds; assert(cameras.length > 0 && cameras.length <= 100);
  assert.equal(templates.ar.meta.runContext.tenantId, capturedTenant); assert.equal(templates.ar.meta.runContext.site, site);
  await connection.collection('fixture_sites').insertMany([
    { tenantId: tenant, id: site, name: 'Owned Cloud input site', status: 'active' },
    { tenantId: tenant, id: 'fixture-other-site', name: 'Owned negative site', status: 'active' },
  ]);
  await connection.collection('fixture_cameras').insertMany(cameras.map(id => ({ tenantId: tenant, id, cameraId: id, siteId: site })));
  runs = connection.model(ReportRunEntity.name, ReportRunSchema);
  ticks = connection.model(ScheduledReportTickEntity.name, ScheduledReportTickSchema);
  const settingsModel = connection.model(ReportSettingsEntity.name, ReportSettingsSchema);
  await Promise.all([runs.init(), ticks.init(), settingsModel.init()]); settings = new ReportSettingsService(settingsModel as any);
  assert.equal(process.env.GCS_PROJECT_ID, 'veyviz-staging'); assert.equal(process.env.GCS_REPORTS_BUCKET, manifest.gcsBucket);
  assert(manifest.gcsBucket && manifest.allowOwnedArtifactCreation === true);
  process.env.REPORT_RENDERER = 'playwright'; process.env.REPORT_WINDOW_MS = String(7 * 86400000); process.env.REPORT_SITE = site;
  process.env.REPORT_TENANT_CATALOG_JSON = JSON.stringify({ [tenant]: { siteScope: site, siteName: 'Owned Cloud input site', preparedFor: 'Isolated acceptance' } });
  storage = new StorageService(); assert(storage.isEnabled());
  save('admission', { buildId: process.env.BUILD_ID, dbName, replicaSet: hello.setName, temporaryMongoContainerId: proof.containerId,
    rows: manifest.rows, fixtureTenant: tenant, capturedTenant,
    fixtureInputAuthority: 'captured template with rebased job-owned tenant/run identity/time; persisted Topology protocol fixture',
    storage: 'native GCS conditional object creation/metadata/read/sign; no mocked methods', scopedSchedulerTenantCount: 1 });
}, 60000);

afterAll(async () => {
  try {
    if (runs && isolatedDatabaseVerified) {
      const ownedRows = await runs.find({ tenantId: tenant }).select({ _id: 0, tenantId: 1, reportRunId: 1, artifact: 1 }).lean();
      save('object-custody', { dbName, rows: ownedRows, expectedObjects: ownedRows.map((row: any) => ({
        tenantId: row.tenantId, reportRunId: row.reportRunId, bucket: row.artifact?.bucket ?? process.env.GCS_REPORTS_BUCKET,
        objectKey: reportArtifactObjectKey(row.tenantId, row.reportRunId), committedArtifact: row.artifact ?? null })),
      cleanup: 'Retained exact owned object keys/receipts before dropping temporary Mongo, including failed cases. Root owns GCS cleanup.' });
    }
    save('summary', { expectedCases: 10, evidence, createdObjects, dbName, familyAward: false,
    scope: 'approved isolated Cloud substitutions; R02 manual staging is reused separately; no deployed timer claim' }); }
  finally {
    if (connection) { assert(dbName.startsWith(`reports_durable_${process.env.BUILD_ID!.replaceAll('-', '')}_`));
      if (isolatedDatabaseVerified) await connection.dropDatabase(); await connection.close(); }
    for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key]; Object.assign(process.env, oldEnv);
  }
});

it('R12 actual two-instance scheduler commits one artifact and one captured email', async () => {
  const smtp = await receiver('r12-race'), q = await queueModels('r12_race');
  const a = owner(q.consumer), secondQueue = new DeliveryOutboxService(q.jobs as any, q.attempts as any, q.events as any), b = owner(secondQueue);
  const at = Math.floor(Date.now() / tickMs) * tickMs;
  const context = await seedRun(a, at); await configure(); const clock = jest.spyOn(Date, 'now').mockReturnValue(at);
  try {
    await Promise.all([a.runScheduled(), b.runScheduled()]); await settled(q.consumer); await settled(secondQueue);
    winningRun = await runs.findOne({ tenantId: tenant, reportRunId: context.reportRunId }).lean();
    assert(winningRun.artifact, 'NATIVE_SCHEDULER_DID_NOT_COMMIT_ARTIFACT');
    assert.equal(await ticks.countDocuments({ tenantId: tenant, completedAt: { $exists: true } }), 1);
    assert.equal(await q.jobs.countDocuments({ tenantId: tenant, sourceId: context.reportRunId }), 1);
    assert.equal((await q.jobs.findOne({ tenantId: tenant, sourceId: context.reportRunId }).lean())!.providerAcceptanceState, 'accepted');
    assert.equal(smtp.metrics.accepted, 1); assert.equal(smtp.metrics.messages, 1); assert.equal(smtp.metrics.pdfSha256, winningRun.artifact.sha256);
    const stored = await storage.inspectReportArtifact(winningRun.artifact.bucket, winningRun.artifact.objectKey,
      version => reportArtifactBinding(winningRun, version), winningRun.artifact); assert(stored);
    assert.equal(sha(stored.buffer), smtp.metrics.pdfSha256); createdObjects.push(winningRun.artifact);
    const record = { case: 'R12 race', reportRunId: context.reportRunId, artifact: winningRun.artifact, capture: smtp.metrics,
      jobs: await q.jobs.find({}).select({ payload: 0 }).lean(), completedTicks: await ticks.find({}).lean() };
    evidence.push(record); save('r12-race', record);
  } finally { clock.mockRestore(); await smtp.close(); }
}, 180000);

it('R12 short expired tick lease recovers the saved minute once without another effect', async () => {
  const smtp = await receiver('r12-recovery'), q = await queueModels('r12_recovery'); const a = owner(q.consumer);
  const at = Math.floor(Date.now() / tickMs) * tickMs - 120000; const context = await seedRun(a, at); await configure();
  const decision = a.shouldRunScheduledReport(tenant, await settings.getSettings(tenant), at); assert(decision.due);
  const claimToken = await a.claimScheduledTick(tenant, decision.tickKey, at, context); assert(claimToken);
  const abandoned: any = await ticks.findOne({ tenantId: tenant, tickKey: decision.tickKey }).lean();
  assert.equal(abandoned.claimToken, claimToken);
  try {
    const current = new Date(abandoned.claimExpiresAt).getTime() + 1;
    await a.recoverScheduledTicks(tenant, await settings.getSettings(tenant), site, 7 * 86400000, [recipient], current);
    await settled(q.consumer);
    await a.recoverScheduledTicks(tenant, await settings.getSettings(tenant), site, 7 * 86400000, [recipient], current + 1000);
    await settled(q.consumer);
    const row: any = await runs.findOne({ tenantId: tenant, reportRunId: context.reportRunId }).lean(); assert(row.artifact);
    assert.equal(smtp.metrics.accepted, 1); assert.equal(smtp.metrics.pdfSha256, row.artifact.sha256);
    assert.equal(await q.jobs.countDocuments({ sourceId: context.reportRunId }), 1); createdObjects.push(row.artifact);
    assert.equal((await q.jobs.findOne({ sourceId: context.reportRunId }).lean())!.providerAcceptanceState, 'accepted');
    const record = { case: 'R12 expired short claim recovery', reportRunId: context.reportRunId, artifact: row.artifact, capture: smtp.metrics,
      tick: await ticks.findOne({ tenantId: tenant, tickKey: decision.tickKey }).lean() };
    assert(record.tick.completedAt); evidence.push(record); save('r12-recovery', { ...record, abandonedNativeClaim: abandoned,
      recoveryClock: new Date(current).toISOString(), crashContract: 'abandon actual saved claim; recover after explicit lease clock, no pod kill' });
  } finally { await smtp.close(); }
}, 180000);

it.each(['authorized', 'missing', 'wrong-site', 'withdrawn', 'replaced', 'retry-withdrawn'])('R13 real saved queue %s rechecks current authority before SMTP', async mode => {
  assert(winningRun?.artifact, 'R12_COMMITTED_INPUT_REQUIRED'); const smtp = await receiver(`r13-${mode}`, mode === 'retry-withdrawn');
  const q = await queueModels(`r13_${mode.replaceAll('-', '_')}`), a = owner(q.consumer);
  const stored = await storage.inspectReportArtifact(winningRun.artifact.bucket, winningRun.artifact.objectKey,
    version => reportArtifactBinding(winningRun, version), winningRun.artifact); assert(stored);
  await configure(mode === 'missing' || mode === 'wrong-site' ? mode : 'authorized');
  const future = new Date(Date.now() + 3600000);
  try {
    const adapter = a.createReportEmailAdapter({ host: '127.0.0.1', user: 'fixture', pass: 'fixture-only', from: 'sender@fixture.invalid' });
    const row: any = await q.consumer.enqueueAndSend({ tenantId: tenant, sourceDomain: 'reports', sourceId: winningRun.reportRunId,
      recipient, channel: 'email', provider: 'smtp', idempotencyKey: `owned-${mode}`, payload: { tenantId: tenant, to: recipient,
        subject: 'Owned durable queue', text: 'Cloud isolated capture', attachments: [{ filename: winningRun.artifact.filename,
          contentType: 'application/pdf', contentBase64: stored.buffer.toString('base64') }] } }, adapter, future);
    await settled(q.consumer); assert.equal(smtp.metrics.connections, 0);
    assert.equal((await q.jobs.findById(row._id).lean())!.status, 'queued');
    await configure(mode === 'retry-withdrawn' ? 'authorized' : mode);
    await q.consumer.processDueJobs(future); await settled(q.consumer);
    if (mode === 'retry-withdrawn') {
      const first: any = await q.jobs.findById(row._id).lean();
      assert.equal(first.status, 'retry_scheduled', 'REAL_PROVIDER_PREACCEPT_REFUSAL_MUST_RETAIN_RETRY');
      assert.equal(smtp.metrics.connections, 1); assert.equal(smtp.metrics.accepted, 0);
      await configure('withdrawn'); await q.consumer.retryForTenant({ tenantId: tenant, deliveryJobId: String(row._id), retryAfter: future });
      await settled(q.consumer); await q.consumer.processDueJobs(new Date(future.getTime() + 1000)); await settled(q.consumer);
    }
    const job: any = await q.jobs.findById(row._id).lean();
    assert.equal(smtp.metrics.accepted, mode === 'authorized' ? 1 : 0);
    if (mode === 'authorized') {
      assert.equal(smtp.metrics.pdfSha256, winningRun.artifact.sha256);
      assert.equal(job.providerAcceptanceState, 'accepted');
    } else {
      assert.equal(smtp.metrics.connections, mode === 'retry-withdrawn' ? 1 : 0); assert.notEqual(job.providerAcceptanceState, 'accepted');
      assert(String(job.failureReason).includes('Report recipient is no longer authorized'));
    }
    assert.equal(await q.attempts.countDocuments({}), mode === 'retry-withdrawn' ? 2 : 1);
    const record = { case: `R13 ${mode}`, savedQueueId: String(row._id), initialQueuePersistedBeforeAuthorityChange: true,
      job: (await q.consumer.listForTenant({ tenantId: tenant, deliveryJobId: String(row._id) }))[0],
      attempts: await q.attempts.find({}).lean(), capture: smtp.metrics };
    if (mode === 'authorized') assert.equal(record.job.state, 'submitted', 'SMTP_ACCEPTANCE_IS_NOT_RECIPIENT_DELIVERY');
    evidence.push(record); save(`r13-${mode}`, record);
  } finally { await smtp.close(); }
}, 120000);

it.each(['en', 'ar'])('R17 actual new history checkpoint produces %s insufficient-history HTML and native PDF', async locale => {
  const historyTenant = `owned-history-${randomUUID()}`;
  const alerts = connection.models[AlertEntity.name] ?? connection.model(AlertEntity.name, AlertSchema);
  const changes = connection.models[AlertsIncidentChangeEntity.name] ?? connection.model(AlertsIncidentChangeEntity.name, AlertsIncidentChangeSchema);
  const cursors = connection.models[AlertsIncidentChangeCursorEntity.name] ?? connection.model(AlertsIncidentChangeCursorEntity.name, AlertsIncidentChangeCursorSchema);
  await Promise.all([alerts.init(), changes.init(), cursors.init()]);
  const history = new AlertsIncidentChangesService(changes as any, cursors as any, alerts as any), session = await connection.startSession();
  try {
    await session.withTransaction(async () => {
      await history.beginNewHistoryInSession(historyTenant, session);
      const id = randomUUID(), ts = Date.now();
      await history.appendInSession({ tenantId: historyTenant, sourceEventId: id, operation: 'create', before: null,
        after: { sourceEventId: id, incidentId: id, occurredAt: ts, cameraId: cameras[0], siteId: site, type: 'queue', severity: 'high' } }, session);
      await alerts.create([{ tenantId: historyTenant, id, dedupeKey: id, incidentId: id, ts, cameraId: cameras[0], siteId: site, type: 'queue', severity: 'high' }], { session });
    });
    const checkpoint: any = await cursors.findOne({ tenantId: historyTenant }).lean(); assert.equal(checkpoint.historyValid, true);
    const capturedAt = new Date().toISOString(), scope = { tenantId: historyTenant, siteId: site, cameraIds: [cameras[0]], timezone: 'UTC', ...forecastHistoryWindow(capturedAt, 'UTC') };
    const projection = new ReportIncidentProjectionService({} as any, {} as any, {} as any, {} as any, {} as any);
    const daily = await projection.readHistoryFacts({ ...scope, expectedRevision: checkpoint.revision }, { readDailyHistory: (request: any) => history.readDailyHistory(request) } as any);
    assert.equal((daily as any).reason, 'history_coverage_insufficient');
    const forecast = adaptDailyDetectionForecast({ ...scope, capturedAt: (daily as any).capturedAt, history: daily });
    assert.equal(forecast.status, 'unavailable'); assert.equal(forecast.reason, 'history_coverage_insufficient'); assert.deepEqual(forecast.forecast, []);
    const explanation = locale === 'ar' ? 'التوقع غير متاح' : 'Forecast unavailable';
    assert(renderDetectionForecast(forecast, locale).includes(explanation));
    const data = structuredClone(templates[locale]); data.forecast = forecast;
    data.meta.reportId = `RPT-durable-r17-${locale}`;
    Object.assign(data.meta.runContext, { tenantId: historyTenant, reportRunId: data.meta.reportId, site });
    for (const fixtureScope of [data.siteFacts?.scope, data.incidentFacts?.reportSnapshot?.scope])
      if (fixtureScope) Object.assign(fixtureScope, { tenantId: historyTenant, siteId: site, cameraIds: [cameras[0]] });
    const html = renderEnterpriseReportHtml({ data }); assert(html.includes(explanation));
    const pdf = await renderReportPdf({ data, localeInput: data.meta.runContext }); assert.equal(pdf.pdfBuffer.subarray(0, 5).toString(), '%PDF-');
    assert(pdf.pdfBuffer.length > 10000); writeFileSync(`${outputDir}/r17-${locale}.pdf`, pdf.pdfBuffer, { mode: 0o600 });
    writeFileSync(`${outputDir}/r17-${locale}.html`, html, { mode: 0o600 });
    const record = { case: `R17 ${locale}`, checkpoint, daily, forecast, explanation, htmlSha256: sha(html), pdfSha256: sha(pdf.pdfBuffer),
      actualOwnerInitialization: true, fabricatedCheckpoint: false, modelBacktests: 'reuse separately qualified existing suites', pdfTextFactsCompared: false };
    evidence.push(record); save(`r17-${locale}`, record);
  } finally { await session.endSession(); }
}, 120000);
});
