'use strict';
// Actual Gateway HTTP -> Reports TCP -> native immutable artifact/storage inspection.
// Uses the genuine known-site freeze made by native Topology/Analytics admission.
require('reflect-metadata');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { Module } = require('@nestjs/common'), { NestFactory, Reflector } = require('@nestjs/core');
const { freePort, tcpOwner, deadline, safeError } = require('../ai-sync/runtime.cjs');
const root = path.resolve(__dirname, '../../../..');
const load = (owner, file) => require(path.join(root, 'services', owner, 'dist', owner === 'reports' ? 'services/reports/src' : '', file));
const sha = value => createHash('sha256').update(Buffer.isBuffer(value) || typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const serial = value => JSON.parse(JSON.stringify(value));
const sourceFile = 'summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json';
const source = JSON.parse(fs.readFileSync(path.join(__dirname, sourceFile), 'utf8'));
assert.equal(source.completed, true);
const tenantId = source.tenantId, reportId = source.runs.find(row => row.locale === 'en' && row.variant === 'accepted').context.reportRunId;
const receipt = { capturedAt: new Date().toISOString(), runId: randomUUID(), sourceReceipt: sourceFile, dbName: source.dbName, tenantId, reportId, completed: false, checks: [], stage: 'preflight', limits: [
  'Actual Gateway HTTP guards/pipes/proxy and Reports TCP/Mongo/native StorageService inspection; human identity and IAM resolver leaf are controlled fixture principals, not Keycloak/IAM service acceptance.',
  'Genuine known-site frozen report comes from actual native Topology/Analytics owner admission, not manufactured authorization metadata.',
  'Actual PDFKit renderer and immutable native conditional creation; SDK object transport uses a tenant/run-bounded Mongo leaf. No genuine GCS signer/vendor or enterprise Chromium PDF layout claim.',
  'Authenticated same-origin byte download/refresh is tested at Gateway HTTP. Web BFF/browser/native history UI remains separate until freshly built.',
  'No recipients, real messages, deployment, object deletion, other-tenant writes or source fact backfill. Missing-object fault is leaf-only; original history/bytes retained.',
] };
const cleanup = [], check = (name, details = {}) => receipt.checks.push({ name, passed: true, ...details });
let missing = false, writes = 0, renders = 0, reads = 0, signerCalls = 0;
async function main() {
  const products = [['reports', 'services/reports.service'], ['reports', 'services/report-artifact-access'], ['reports', 'domains/reports/reports.service'], ['reports', 'domains/reports/reports.controller'], ['api-gateway', 'services/reports.service'], ['api-gateway', 'api/reports/reports.controller']];
  try {
    receipt.hashes = {};
    for (const [owner, file] of products) {
      const src = path.join(root, 'services', owner, 'src', `${file}.ts`), dist = require.resolve(path.join(root, 'services', owner, 'dist', owner === 'reports' ? 'services/reports/src' : '', file));
      assert(fs.statSync(dist).mtimeMs >= fs.statSync(src).mtimeMs, `stale_owner:${owner}/${file}`);
      receipt.hashes[`${owner}/${file}:source`] = sha(fs.readFileSync(src)); receipt.hashes[`${owner}/${file}:compiled`] = sha(fs.readFileSync(dist));
    }
    Object.assign(process.env, { NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: randomUUID(), INTERNAL_SERVICE_TLS_ENABLED: 'false', REPORTS_SERVICE_TLS_ENABLED: 'false', REPORT_RENDERER: 'pdfkit', REPORT_SUMMARY_LLM_ENABLED: 'false', GCS_REPORTS_BUCKET: `fixture-artifact-access-${receipt.runId}` });
    for (const name of ['INTERNAL_SERVICE_TOKEN_FILE', 'REPORTS_GATEWAY_BASE_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']) delete process.env[name];
    const connect = async () => { const conn = await deadline(mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: source.dbName, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000 }).asPromise(), 'mongo'); cleanup.push(() => conn.close()); return conn; };
    const connection = await connect(), cold = await connect();
    const { ReportRunSchema } = load('reports', 'models/report-run.model'), { ReportSnapshotsService } = load('reports', 'services/report-snapshots.service');
    const snapshots = new ReportSnapshotsService(connection.model('PublicArtifactReportRun', ReportRunSchema));
    const coldSnapshots = new ReportSnapshotsService(cold.model('PublicArtifactReportRun', ReportRunSchema));
    let row = await snapshots.readRun(tenantId, reportId);
    const scope = JSON.parse(row.scope), context = row.snapshot.template.meta.runContext;
    const authority = row.snapshot.template.siteFacts.scope.cameraIds;
    assert(authority.length > 0); assert.equal(row.snapshot.template.sourceAvailability.scope, 'available');
    const keyAllowed = load('reports', 'services/report-artifact').reportArtifactObjectKey(tenantId, reportId);
    const objects = connection.collection('fixture_artifact_public_objects');
    const { StorageService } = load('reports', 'services/storage.service');
    const storage = Object.create(StorageService.prototype);
    storage.defaultSignedTtlSeconds = 1;
    storage.storage = { bucket: bucket => ({ file: (key, options) => {
      assert.equal(key, keyAllowed, 'SDK leaf bounded to original run');
      const read = async () => { reads++; if (missing) throw Object.assign(new Error('Committed report object is missing'), { code: 404 }); const object = await objects.findOne({ tenantId, key, ...(options?.generation ? { generation: options.generation } : {}) }); if (!object) throw Object.assign(new Error('Committed report object is missing'), { code: 404 }); return object; };
      return {
        save: async (bytes, input) => { assert.equal(input.preconditionOpts.ifGenerationMatch, 0); assert.equal(bytes.subarray(0, 5).toString(), '%PDF-'); writes++; const generation = randomUUID(); const result = await objects.updateOne({ tenantId, key }, { $setOnInsert: { tenantId, key, bucket, generation, bytes: Buffer.from(bytes), createdAt: new Date().toISOString(), metadata: input.metadata.metadata } }, { upsert: true }); if (!result.upsertedCount) throw Object.assign(new Error('Conditional generation exists'), { code: 412 }); },
        getMetadata: async () => { const object = await read(); return [{ generation: object.generation, size: String(object.bytes.length()), contentType: 'application/pdf', timeCreated: object.createdAt, metadata: object.metadata }]; },
        download: async () => { const object = await read(); return [Buffer.from(object.bytes.buffer)]; },
        getSignedUrl: async () => { signerCalls++; return ['http://127.0.0.1/unused-expired-original-report']; },
      };
    } }) };
    const { ReportsService } = load('reports', 'services/reports.service'), { ReportSettingsService } = load('reports', 'services/report-settings.service'), { ReportSettingsSchema } = load('reports', 'models/report-settings.model'), { ReportSummaryLlmService } = load('reports', 'services/report-summary-llm.service');
    const generic = (conn, name) => conn.models[name] ?? conn.model(name, new mongoose.Schema({}, { strict: false, id: false, versionKey: false }), name);
    const makeOwner = (conn, store) => { const settings = new ReportSettingsService(conn.model('PublicArtifactSettings', ReportSettingsSchema)); const owner = new ReportsService(...['occupancy_counts', 'alerts', 'camera_live_states', 'recordings', 'agents', 'cameras', 'perimeters', 'perimeter_events', 'scheduled_report_ticks'].map(name => generic(conn, name)), storage, settings, new ReportSummaryLlmService(), store); const render = owner.renderBrandedPdf.bind(owner); owner.renderBrandedPdf = async (...args) => { renders++; return render(...args); }; cleanup.push(() => owner.onModuleDestroy()); return { owner, settings }; };
    receipt.stage = 'native_original_frozen_pdf';
    const writer = makeOwner(connection, snapshots);
    await deadline(writer.owner.run(scope.windowMs, scope.site, false, tenantId, [], { locale: scope.locale, timezone: scope.timezone }, context), 'original_pdf', 60000);
    row = await snapshots.readRun(tenantId, reportId); assert(row.artifact); const rowHash = sha(serial(row)), objectHash = sha(serial(await objects.findOne({ tenantId, key: keyAllowed })));
    check('actual known-site frozen run creates one immutable native PDF artifact', { version: row.artifact.sha256, generation: row.artifact.generation, writes, renders });
    const readonly = makeOwner(cold, coldSnapshots);
    const { ReportsDomainService } = load('reports', 'domains/reports/reports.service'), { ReportsDomainController } = load('reports', 'domains/reports/reports.controller'), { ReportsTenantPurgeService } = load('reports', 'domains/reports/tenant-purge.service'), { HttpRpcExceptionFilter } = load('reports', 'http-rpc-exception.filter');
    const port = await freePort(); const ownerApp = await tcpOwner([ReportsDomainController], [{ provide: ReportsDomainService, useValue: new ReportsDomainService(readonly.settings, readonly.owner, undefined) }, { provide: ReportsTenantPurgeService, useValue: { purgeTenant: () => { throw new Error('Outside proof'); } } }], port, new HttpRpcExceptionFilter()); cleanup.push(() => ownerApp.close());
    Object.assign(process.env, { REPORTS_SERVICE_HOST: '127.0.0.1', REPORTS_SERVICE_PORT: String(port) });
    const { ReportsController } = load('api-gateway', 'api/reports/reports.controller'), { ReportsService: Proxy } = load('api-gateway', 'services/reports.service'), { ReportSettingsService: SettingsProxy } = load('api-gateway', 'services/report-settings.service');
    const { PermissionsResolverService } = load('api-gateway', 'auth/permissions-resolver.service'), { RolesGuard } = load('api-gateway', 'auth/roles.guard'), { PermissionsGuard } = load('api-gateway', 'auth/permissions.guard');
    const resolver = { resolvePermissions: async (_tenant, _type, principals) => principals.includes('no-grant') ? [] : ['report.summary.read'], resolveAllowedCameraIds: async (_tenant, _type, principals) => principals.includes('allowed') || principals.includes('foreign') ? authority : principals.includes('unknown') ? undefined : [], hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
    // Controlled human/IAM leaf; actual scope resolver, owner authorization and HTTP guards execute.
    const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
    const { AppI18nService } = load('api-gateway', 'i18n/app-i18n.service'), { RequestLanguageResolver } = load('api-gateway', 'i18n/request-language.resolver'), { ProblemDetailsFilter } = load('api-gateway', 'common/problem.filter');
    const settingsProxy = new SettingsProxy(); cleanup.push(() => settingsProxy.alertsClient.close());
    class GatewayModule {}
    Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })], controllers: [ReportsController], providers: [AppI18nService, { provide: Proxy, useFactory: i18n => new Proxy(i18n, resolver), inject: [AppI18nService] }, { provide: SettingsProxy, useValue: settingsProxy }, { provide: PermissionsResolverService, useValue: resolver }] })(GatewayModule);
    const app = await NestFactory.create(GatewayModule, { logger: false, abortOnError: false }); cleanup.push(() => app.close());
    cleanup.push(() => app.get(Proxy).alertsClient.close());
    app.use((req, _res, next) => { const principal = req.headers['x-qa-principal']; if (['allowed', 'denied', 'unknown', 'no-grant', 'foreign'].includes(principal)) req.user = { sub: principal, tenantId: principal === 'foreign' ? `foreign-${receipt.runId}` : tenantId, principalType: 'user', principalIds: [principal], roles: ['viewer'], permissions: [], raw: {} }; next(); });
    app.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), resolver));
    app.useGlobalFilters(new ProblemDetailsFilter(app.get(AppI18nService)));
    await app.listen(await freePort(), '127.0.0.1'); const base = await app.getUrl();
    const request = async (route, principal = 'allowed', method = 'GET', body) => { const response = await fetch(`${base}/api/reports${route}`, { method, headers: { ...(principal ? { 'x-qa-principal': principal } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000) }); return { status: response.status, headers: Object.fromEntries(response.headers), bytes: Buffer.from(await response.arrayBuffer()) }; };
    receipt.stage = 'actual_http_access_and_denials';
    const before = { writes, renders, signerCalls };
    const downloaded = await request(`/${reportId}/artifact`); assert.equal(downloaded.status, 200); assert.equal(sha(downloaded.bytes), row.artifact.sha256); assert.match(downloaded.headers['content-type'], /application\/pdf/); assert.match(downloaded.headers['cache-control'], /no-store/);
    const refreshed = await request(`/${reportId}/artifact/refresh`, 'allowed', 'POST', {}); assert([200, 201].includes(refreshed.status)); const metadata = JSON.parse(refreshed.bytes); assert.equal(metadata.version, row.artifact.sha256); assert.equal(metadata.href, `/web-api/reports/${encodeURIComponent(reportId)}/artifact`); assert(!refreshed.bytes.includes(Buffer.from(keyAllowed))); assert(!refreshed.bytes.includes(Buffer.from(row.artifact.bucket)));
    const history = await request('/history'); assert.equal(history.status, 200); assert(history.bytes.includes(Buffer.from(reportId))); assert(!history.bytes.includes(Buffer.from(keyAllowed)));
    check('actual authorized HTTP cold PDF/opaque refresh/history has original version and bytes');
    for (const principal of ['denied', 'unknown', 'no-grant', 'foreign', undefined]) {
      const beforeRead = reads; const download = await request(`/${reportId}/artifact`, principal ?? null), refresh = await request(`/${reportId}/artifact/refresh`, principal ?? null, 'POST', {});
      assert([401, 403, 404].includes(download.status), `${principal}:download:${download.status}`); assert([401, 403, 404].includes(refresh.status), `${principal}:refresh:${refresh.status}`); assert.equal(reads, beforeRead);
      check(`actual HTTP ${principal ?? 'anonymous'} download/refresh refuses before storage reads`);
    }
    const leakedSelector = await request(`/${reportId}/artifact?site=all`); assert.equal(leakedSelector.status, 400); check('strict HTTP query rejects supplied site authority');
    missing = true; const absent = await request(`/${reportId}/artifact`), absentRefresh = await request(`/${reportId}/artifact/refresh`, 'allowed', 'POST', {}); assert.equal(absent.status, 404); assert.equal(absentRefresh.status, 404); missing = false;
    check('actual HTTP missing stored object safely404 with no replacement generation');
    assert.deepEqual({ writes, renders, signerCalls }, before); assert.equal(sha(serial(await coldSnapshots.readRun(tenantId, reportId))), rowHash); assert.equal(sha(serial(await objects.findOne({ tenantId, key: keyAllowed }))), objectHash);
    check('all access/denial/missing variants preserve exact cold history/artifact and no renders/uploads/signs');
    receipt.completed = true; receipt.stage = 'complete';
  } catch (error) { receipt.error = safeError(error); process.exitCode = 1; }
  finally {
    for (const close of cleanup.reverse()) try { await deadline(Promise.resolve().then(close), 'cleanup', 10000); } catch (error) { receipt.cleanupError = safeError(error); receipt.completed = false; process.exitCode = 1; }
    receipt.effects = { writes, renders, reads, signerCalls }; receipt.hashes ??= {}; receipt.hashes.runner = sha(fs.readFileSync(__filename));
    const file = `artifact-public-real-owner-${new Date().toISOString().replaceAll(':', '-')}-${receipt.runId}.json`; fs.writeFileSync(path.join(__dirname, file), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify({ artifact: file, completed: receipt.completed, stage: receipt.stage, checks: receipt.checks, error: receipt.error }));
  }
}
main().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
