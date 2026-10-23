'use strict';
// R14 retained real PDF/native owner subset. Public artifact admission is an explicit gap.
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict'), { randomUUID, createHash, createHmac, timingSafeEqual } = require('node:crypto');
const mongoose = require('mongoose');
const root = path.resolve(__dirname, '../../../..');
const product = file => require(path.join(root, 'services/reports/dist/services/reports/src', file));
const gateway = file => require(path.join(root, 'services/api-gateway/dist', file));
const sha = value => createHash('sha256').update(Buffer.isBuffer(value) || typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const serial = value => JSON.parse(JSON.stringify(value));
const bounded = async (work, label, ms = 15_000) => { let timer; try { return await Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline:${label}`)), ms); })]); } finally { clearTimeout(timer); } };
const safeError = error => ({ name: error?.name ?? 'Error', code: error?.code ?? error?.getStatus?.(), message: String(error?.message ?? error).replace(/https?:\/\/\S+/g, '[url]').slice(0, 180) });
const baselineFile = 'scheduler-recovery-real-mongo-2026-10-02T10-26-34.660Z-09fae908-812c-4d5f-844e-0d51a1a2405d.json';
async function main() {
  const runId = randomUUID(), checks = [], access = [], originalDate = Date;
  const source = JSON.parse(fs.readFileSync(path.join(__dirname, baselineFile), 'utf8'));
  const fixture = source.cases.find(item => item.name === 'crash-claim');
  assert.ok(fixture?.explicitReplay?.runs?.length === 1, 'immutable scheduler receipt prerequisite missing');
  const expected = fixture.explicitReplay.runs[0], tenantId = fixture.tenantId;
  assert.match(source.dbName, /^workflow_reports_scheduler_[a-f0-9]{32}$/);
  let writer, cold, server, stage = 'retained_authority', missing = false, signerCalls = 0, writes = 0, renders = 0, reportOwner, coldOwner, sourceUnchanged = false;
  const secret = randomUUID(), now = Date.now(), uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
  const withClock = async (instant, work) => { global.Date = class extends originalDate { constructor(...args) { super(...(args.length ? args : [instant])); } static now() { return instant; } }; try { return await work(); } finally { global.Date = originalDate; } };
  const connect = () => bounded(mongoose.createConnection(uri, { dbName: source.dbName, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000 }).asPromise(), 'mongo');
  const { ReportRunSchema } = product('models/report-run.model'), { ReportSnapshotsService } = product('services/report-snapshots.service');
  const { reportArtifactSchema, reportArtifactBinding, reportArtifactObjectKey } = product('services/report-artifact');
  const { ReportsService } = product('services/reports.service'), { StorageService } = product('services/storage.service');
  const { ReportSettingsSchema } = product('models/report-settings.model'), { ReportSettingsService } = product('services/report-settings.service');
  const { ReportSummaryLlmService } = product('services/report-summary-llm.service');
  const check = (name, details) => checks.push({ name, passed: true, ...details });
  const hashes = () => Object.fromEntries([
    ...['artifact-access-real-owner.cjs', 'ARTIFACT-ACCESS-PREPARED.md', baselineFile].map(file => [file, sha(fs.readFileSync(path.join(__dirname, file)))]),
    ...['services/reports.service', 'services/storage.service', 'services/report-snapshots.service', 'services/report-artifact'].map(file => [`compiled:${file}`, sha(fs.readFileSync(require.resolve(path.join(root, 'services/reports/dist/services/reports/src', file))))]),
    ['compiled:GatewayReportsController', sha(fs.readFileSync(require.resolve(path.join(root, 'services/api-gateway/dist/api/reports/reports.controller'))))],
  ]);
  const record = extra => {
    const file = `artifact-access-real-owner-${new originalDate().toISOString().replaceAll(':', '-')}-${runId}.json`;
    const receipt = { capturedAt: new originalDate().toISOString(), runId, stage, sourceReceipt: baselineFile, dbName: source.dbName, tenantId, reportRunId: expected.reportRunId, originalArtifact: expected.artifact, checks, access, signerCalls, writes, renders, hashes: hashes(), sourceUnchanged, fixturesRetained: true,
      limits: ['Actual scheduler-produced PDF/receipt and native StorageService verification/signing logic against retained Mongo bytes; SDK object/signing transport is controlled loopback only, not GCS signing.', 'Actual ReportsService public run method with original absolute owner context reuses committed artifact. This is internal owner replay, not a public artifact refresh API.', 'Native tenant/snapshot scope refusal is not Gateway principal/camera authorization; public artifact/history door and UI are absent and remain unproven.', 'No business fixture writes, physical object deletion, storage upload, rendering, recipients, notification, deployment or external network. Missing-object SDK fault is a controlled leaf fault; original object/history stays retained.'], ...extra };
    fs.writeFileSync(path.join(__dirname, file), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ artifact: file, status: receipt.status, completed: receipt.completed, stage, checks, publicAccessGap: receipt.publicAccessGap, error: receipt.error }, null, 2));
  };
  try {
    process.env.NODE_ENV = 'test'; process.env.REPORT_SUMMARY_LLM_ENABLED = 'false';
    writer = await connect(); cold = await connect();
    const snapshots = new ReportSnapshotsService(writer.model('ArtifactAccessReportRun', ReportRunSchema));
    const coldSnapshots = new ReportSnapshotsService(cold.model('ArtifactAccessReportRun', ReportRunSchema));
    const row = await snapshots.readRun(tenantId, expected.reportRunId), artifact = reportArtifactSchema.parse(row.artifact);
    const originalRowHash = sha(serial(row));
    assert.deepEqual(artifact, expected.artifact); assert.equal(sha(row.snapshot), expected.snapshotSha256); assert.equal(reportArtifactBinding(row, artifact.rendererVersion), artifact.reportBinding);
    assert.equal(reportArtifactObjectKey(tenantId, row.reportRunId), artifact.objectKey);
    const key = `${artifact.bucket}/${artifact.objectKey}`;
    const stored = await writer.collection('fixture_local_objects').findOne({ key }); assert.ok(stored);
    const originalObjectHash = sha(serial(stored));
    const bytes = Buffer.isBuffer(stored.bytes) ? stored.bytes : Buffer.from(stored.bytes.buffer ?? stored.bytes);
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-'); assert.equal(bytes.length, artifact.sizeBytes); assert.equal(sha(bytes), artifact.sha256);
    check('actual retained scheduler PDF/version/tenant binding and immutable receipt', { originalRowHash, originalObjectHash, pdfSha256: sha(bytes), sizeBytes: bytes.length });
    const signature = (generation, expires) => createHmac('sha256', secret).update(JSON.stringify({ key, generation, expires })).digest('hex');
    server = http.createServer(async (request, response) => {
      if (request.socket.remoteAddress !== '127.0.0.1' || request.method !== 'GET') { response.writeHead(403).end(); return; }
      const url = new URL(request.url, 'http://127.0.0.1'), generation = url.searchParams.get('generation'), expires = Number(url.searchParams.get('expires'));
      const supplied = url.searchParams.get('signature') ?? '', wanted = signature(generation, expires);
      if (url.pathname !== '/owned-report' || generation !== artifact.generation || !Number.isSafeInteger(expires) || Date.now() >= expires || supplied.length !== wanted.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(wanted))) { response.writeHead(403).end(); return; }
      const object = await cold.collection('fixture_local_objects').findOne({ key, 'artifact.generation': generation });
      if (!object || missing) { response.writeHead(404).end(); return; }
      const buffer = Buffer.isBuffer(object.bytes) ? object.bytes : Buffer.from(object.bytes.buffer ?? object.bytes);
      response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buffer.length }).end(buffer);
    });
    await bounded(new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); }), 'loopback_listen');
    const origin = `http://127.0.0.1:${server.address().port}`; assert.equal(new URL(origin).hostname, '127.0.0.1');
    const localClient = { bucket: bucket => ({ file: (objectKey, options) => {
      const requestedKey = `${bucket}/${objectKey}`;
      const read = async () => { assert.equal(requestedKey, key, 'fixture leaf permits only retained owned object'); assert.equal(options?.generation, artifact.generation, 'native read must bind committed generation'); if (missing) throw Object.assign(new Error('Committed report object is missing'), { code: 404 }); const object = await cold.collection('fixture_local_objects').findOne({ key: requestedKey, 'artifact.generation': options.generation }); if (!object) throw Object.assign(new Error('Committed report object is missing'), { code: 404 }); return object; };
      return {
        getMetadata: async () => { const object = await read(), a = reportArtifactSchema.parse(object.artifact); access.push({ operation: 'metadata', generation: options.generation }); return [{ generation: a.generation, size: String(a.sizeBytes), contentType: a.contentType, timeCreated: a.createdAt, metadata: { reportSha256: a.sha256, reportFilename: a.filename, reportBinding: a.reportBinding, reportRendererVersion: a.rendererVersion } }]; },
        download: async () => { const object = await read(); access.push({ operation: 'download', generation: options.generation }); return [Buffer.isBuffer(object.bytes) ? object.bytes : Buffer.from(object.bytes.buffer ?? object.bytes)]; },
        getSignedUrl: async input => { assert.equal(requestedKey, key); assert.equal(options?.generation, artifact.generation); assert.equal(input.queryParams.generation, artifact.generation); assert.equal(input.action, 'read'); signerCalls++; const url = new URL('/owned-report', origin); url.searchParams.set('generation', artifact.generation); url.searchParams.set('expires', String(input.expires)); url.searchParams.set('signature', signature(artifact.generation, input.expires)); return [url.href]; },
        save: async () => { writes++; throw new Error('Artifact access must never write object bytes'); },
      };
    } }) };
    const storage = Object.create(StorageService.prototype); Object.assign(storage, { storage: localClient, defaultSignedTtlSeconds: 1 });
    const verified = await storage.inspectReportArtifact(artifact.bucket, artifact.objectKey, version => reportArtifactBinding(row, version), artifact);
    assert.equal(sha(verified.buffer), artifact.sha256); assert.deepEqual(verified.artifact, artifact);
    check('native StorageService verifies actual bytes and generation on cold object read');
    const makeOwner = (connection, store) => { const generic = collection => connection.models[collection] ?? connection.model(collection, new mongoose.Schema({}, { strict: false, id: false, versionKey: false }), collection); const settings = connection.model('ArtifactAccessSettings', ReportSettingsSchema); const owner = new ReportsService(generic('occupancy_counts'), generic('alerts'), generic('camera_live_states'), generic('recordings'), generic('agents'), generic('cameras'), generic('perimeters'), generic('perimeter_events'), generic('scheduled_report_ticks'), storage, new ReportSettingsService(settings), new ReportSummaryLlmService(), store); const render = owner.renderBrandedPdf.bind(owner); owner.renderBrandedPdf = async (...args) => { renders++; return render(...args); }; return owner; };
    reportOwner = makeOwner(writer, snapshots); coldOwner = makeOwner(cold, coldSnapshots);
    const scope = JSON.parse(row.scope), context = { ...row.snapshot.template.meta.runContext, tenantId, site: scope.site, reportRunId: row.reportRunId, from: new originalDate(scope.from).toISOString(), to: new originalDate(scope.to).toISOString(), locale: scope.locale, timezone: scope.timezone };
    const invoke = (owner, at, changedSite = scope.site) => withClock(at, () => bounded(owner.run(scope.windowMs, changedSite, false, tenantId, [], { locale: scope.locale, timezone: scope.timezone }, { ...context, site: changedSite }), 'owner_original_run'));
    const readUrl = async (url, at) => { assert.equal(new URL(url).hostname, '127.0.0.1'); return withClock(at, async () => { const response = await bounded(fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' }), 'loopback_read'); return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) }; }); };
    stage = 'native_original_run_renewal';
    const first = await invoke(reportOwner, now); assert.equal(first.reportId, row.reportRunId); assert.equal(first.filename, artifact.filename); assert.equal(first.delivery.email.requested, false);
    assert.equal((await readUrl(first.link, now + 2000)).status, 403);
    check('controlled local URL expires while original ReportRun/artifact remain persisted');
    const refreshed = await invoke(coldOwner, now + 2000), downloaded = await readUrl(refreshed.link, now + 2001);
    assert.equal(downloaded.status, 200); assert.equal(sha(downloaded.bytes), artifact.sha256); assert.equal(downloaded.bytes.length, artifact.sizeBytes); assert.notEqual(first.link, refreshed.link); assert.equal(renders, 0); assert.equal(writes, 0);
    check('cold native run replay renews local signing expiry and serves original committed version without rerender', { pdfSha256: sha(downloaded.bytes), rendererVersion: artifact.rendererVersion, generation: artifact.generation });
    stage = 'native_refusals_and_missing_object';
    let beforeSign = signerCalls;
    await assert.rejects(coldSnapshots.readRun(`foreign-${runId}`, row.reportRunId), /does not exist/); assert.equal(signerCalls, beforeSign);
    check('actual tenant-keyed owner cold read refuses foreign tenant without signer call', { boundary: 'owner snapshot identity, not public IAM authorization' });
    await assert.rejects(invoke(coldOwner, now + 3000, 'scope-not-owned'), /different report scope/); assert.equal(signerCalls, beforeSign); assert.equal(renders, 0);
    check('actual frozen scope mismatch refuses original run before signer/object write');
    missing = true;
    let error; try { await invoke(coldOwner, now + 4000); } catch (failure) { error = failure; }
    assert.equal(error?.code, 404); assert.ok(!String(error.message).includes(artifact.objectKey)); assert.equal(signerCalls, beforeSign); assert.equal(renders, 0); assert.equal(writes, 0); missing = false;
    check('native committed missing-object error is safe and cannot recreate or sign replacement bytes', { error: safeError(error) });
    assert.equal(sha(serial(await snapshots.readRun(tenantId, row.reportRunId))), originalRowHash);
    assert.equal(sha(serial(await writer.collection('fixture_local_objects').findOne({ key }))), originalObjectHash);
    sourceUnchanged = true;
    check('cold history, saved summary/template and original conditional object are unchanged after all access/fault variants');
    stage = 'public_access_boundary_gap';
    const { ReportsController, RunReportSchema } = gateway('api/reports/reports.controller');
    const { PATH_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');
    const routes = Object.getOwnPropertyNames(ReportsController.prototype).filter(method => method !== 'constructor' && Reflect.hasMetadata(PATH_METADATA, ReportsController.prototype[method])).map(method => ({ method, path: Reflect.getMetadata(PATH_METADATA, ReportsController.prototype[method]), verb: Reflect.getMetadata(METHOD_METADATA, ReportsController.prototype[method]) }));
    assert.throws(() => RunReportSchema.parse({ email: false, reportRunId: row.reportRunId, from: context.from, to: context.to }), 'public run schema must not accept arbitrary saved run selectors');
    const publicAccessGap = { tested: false, source: 'Gateway ReportsController/Reports proxy; owner ReportsDomainController; Web reports page', routes, missingContract: 'Tenant/principal/scope-authorized original report artifact/history read and URL refresh; no such route or owner command in traced source', originalRunSelection: 'Public /run derives new relative identities and cannot select this original absolute scheduler run', pending: ['Actual public authorized refresh', 'Public denied principal/camera scope before signing', 'Public cross-tenant artifact download denial', 'Cold UI old-version/history opening'], nativeSubsetOnly: true };
    record({ completed: false, status: 'native_owner_subset_passed_public_access_missing', publicAccessGap });
    // Deliberate acceptance failure: native subset cannot turn missing public R14 into Pass.
    process.exitCode = 1;
  } catch (error) { record({ completed: false, status: 'failed', error: safeError(error) }); process.exitCode = 1; }
  finally {
    global.Date = originalDate; reportOwner?.onModuleDestroy(); coldOwner?.onModuleDestroy();
    if (server) { server.closeAllConnections(); await bounded(new Promise(resolve => server.close(resolve)), 'loopback_close', 5000); }
    for (const connection of [cold, writer]) if (connection) await bounded(connection.close(), 'mongo_close', 5000);
  }
}
main().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
