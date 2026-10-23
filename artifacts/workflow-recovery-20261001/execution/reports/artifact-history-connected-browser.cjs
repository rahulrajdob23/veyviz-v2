'use strict';
// Read-only actual Web BFF -> Gateway guards/proxy -> cold Reports TCP -> saved Mongo/native storage inspection.
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), net = require('node:net');
const {createHash, randomUUID} = require('node:crypto'), {spawn} = require('node:child_process');
const mongoose = require('mongoose');
const {Module, ForbiddenException} = require('@nestjs/common'), {NestFactory, Reflector} = require('@nestjs/core');
const {I18nModule, I18nJsonLoader} = require('nestjs-i18n');
const {freePort, tcpOwner, deadline, safeError} = require('../ai-sync/runtime.cjs');
const root = path.resolve(__dirname, '../../../..');
const load = (owner, file) => require(path.join(root, 'services', owner, 'dist', owner === 'reports' ? 'services/reports/src' : '', file));
const sha = value => createHash('sha256').update(Buffer.isBuffer(value) || typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const json = value => JSON.parse(JSON.stringify(value));
const runId = randomUUID(), stamp = new Date().toISOString().replaceAll(':', '-');
const prefix = path.join(__dirname, `artifact-history-browser-${stamp}-${runId}`);
const proof = {runId, capturedAt: new Date().toISOString(), completed: false, stage: 'preflight', checks: [], limits: [
  'Actual compiled Web/BFF, Gateway guards/permission-resolver call, Reports TCP, cold Mongo freeze and native StorageService generation/digest inspection.',
  'Human identity/IAM leaves use native local E2E sessions and explicitly controlled Gateway principal/camera grants; no Keycloak/IAM service or mTLS acceptance.',
  'Retained genuine native Analytics/Topology freeze and PDF bytes must come from a completed artifact-public-real-owner receipt; no available owner response or accessScope is manufactured.',
  'Storage SDK object transport is tenant/run/generation-bound retained Mongo data. No GCS signing/vendor proof, upload, renderer invocation or business writes.',
  'Arabic phone test proves localized access UI for the unchanged original English artifact, not translation or re-rendering of saved PDF bytes.',
  'Product forecast owner coverage remains unavailable. No external sends, deployment, object deletion or other-tenant mutations.',
]};
const cleanup = [], effects = {reads: 0, writes: 0, signs: 0, renders: 0};
let missing = false;
const mark = phase => {proof.stage = phase; console.log(`[artifact-history-browser] ${phase}`);};
async function assertFree(port) {
  const server = net.createServer();
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', resolve);});
  await new Promise(resolve => server.close(resolve));
}
function childExit(child) {
  return new Promise((resolve, reject) => {if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode); child.once('error', reject); child.once('exit', resolve);});
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = childExit(child); child.kill(); await deadline(exited, 'child_shutdown', 5000);
}
function trackChild(args, cwd, env, logFile) {
  const fd = fs.openSync(logFile, 'wx'); cleanup.push(() => fs.closeSync(fd));
  const child = spawn(process.execPath, args, {cwd, env, stdio: ['ignore', fd, fd], windowsHide: true});
  child.on('error', error => {child.fixtureSpawnError = safeError(error);});
  cleanup.push(() => stopChild(child)); return child;
}
async function main() {
  try {
    const name = process.env.REPORT_ARTIFACT_PUBLIC_RECEIPT ?? 'artifact-public-real-owner-2026-10-02T11-29-11.072Z-a68c6566-2136-4228-8411-1ef38f000d51.json';
    assert(name && path.basename(name) === name && /^artifact-public-real-owner-.*\.json$/.test(name), 'explicit immutable public-owner receipt filename required');
    const prior = JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
    assert.equal(prior.completed, true, 'native public proof must pass first');
    // Native Analytics admission deliberately uses its unmodified default database,
    // isolated by a UUID tenant. Verify both retained actual receipts, never rename it.
    assert.equal(prior.dbName, load('analytics', 'config/analytics-database').ANALYTICS_DEFAULT_DATABASE);
    assert.equal(path.basename(prior.sourceReceipt), prior.sourceReceipt);
    assert.match(prior.sourceReceipt, /^summary-admission-real-analytics-.*\.json$/);
    const admission = JSON.parse(fs.readFileSync(path.join(__dirname, prior.sourceReceipt), 'utf8'));
    assert.equal(admission.completed, true); assert.equal(prior.dbName, admission.dbName);
    assert.equal(prior.tenantId, admission.tenantId);
    assert.equal(prior.tenantId, `workflow-summary-admission-${admission.runId}`);
    assert(admission.runs.some(run => run.context.reportRunId === prior.reportId));
    const {tenantId, reportId} = prior;
    proof.sourceReceipt = name; proof.dbName = prior.dbName; proof.tenantId = tenantId; proof.reportId = reportId;
    proof.hashes = {runner: sha(fs.readFileSync(__filename)), spec: sha(fs.readFileSync(path.join(root, 'apps/web/tests/e2e/report-artifact-connected-owner.spec.ts')))};
    for (const [owner, file] of [['reports', 'services/reports.service'], ['reports', 'services/report-artifact-access'], ['reports', 'domains/reports/reports.controller'], ['api-gateway', 'services/reports.service'], ['api-gateway', 'api/reports/reports.controller']]) {
      const source = path.join(root, 'services', owner, 'src', `${file}.ts`);
      const compiled = require.resolve(path.join(root, 'services', owner, 'dist', owner === 'reports' ? 'services/reports/src' : '', file));
      assert(fs.statSync(compiled).mtimeMs >= fs.statSync(source).mtimeMs, `stale_owner:${owner}/${file}`);
      proof.hashes[`${owner}/${file}`] = {source: sha(fs.readFileSync(source)), compiled: sha(fs.readFileSync(compiled))};
    }
    const build = path.join(root, 'apps/web/.next/BUILD_ID');
    for (const source of ['apps/web/app/[locale]/reports/page.tsx', 'apps/web/i18n/messages/reports.ts'])
      assert(fs.statSync(build).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs, `stale_web:${source}`);
    proof.buildId = fs.readFileSync(build, 'utf8').trim();
    await assertFree(3001); await assertFree(3100);
    Object.assign(process.env, {NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: randomUUID(), INTERNAL_SERVICE_TLS_ENABLED: 'false', REPORTS_SERVICE_TLS_ENABLED: 'false', REPORT_SUMMARY_LLM_ENABLED: 'false'});
    for (const key of ['INTERNAL_SERVICE_TOKEN_FILE', 'REPORTS_GATEWAY_BASE_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'REPORT_SUMMARY_LLM_API_KEY']) delete process.env[key];
    mark('cold retained Mongo read');
    const conn = await deadline(mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', {dbName: prior.dbName, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000, autoCreate: false, autoIndex: false}).asPromise(), 'mongo');
    cleanup.push(() => conn.close());
    const {ReportRunSchema} = load('reports', 'models/report-run.model'), {ReportSnapshotsService} = load('reports', 'services/report-snapshots.service');
    const snapshots = new ReportSnapshotsService(conn.model('ArtifactBrowserRun', ReportRunSchema));
    const row = await snapshots.readRun(tenantId, reportId);
    assert(row.artifact); assert.equal(row.snapshot.template.sourceAvailability.scope, 'available');
    assert.equal(row.artifact.sha256, prior.checks.find(item => item.version)?.version, 'original committed receipt version');
    const key = load('reports', 'services/report-artifact').reportArtifactObjectKey(tenantId, reportId);
    assert.equal(row.artifact.objectKey, key);
    const objects = conn.collection('fixture_artifact_public_objects');
    const originalObject = await objects.findOne({tenantId, key, generation: row.artifact.generation});
    assert(originalObject, 'retained native object required');
    const originalBytes = Buffer.from(originalObject.bytes.buffer);
    assert.equal(sha(originalBytes), row.artifact.sha256);
    const authority = row.snapshot.template.siteFacts.scope.cameraIds;
    assert(authority.length > 0);
    const rowHash = sha(json(row)), objectHash = sha(json(originalObject));
    proof.original = {version: row.artifact.sha256, sizeBytes: row.artifact.sizeBytes};
    const {StorageService} = load('reports', 'services/storage.service');
    const storage = Object.create(StorageService.prototype);
    storage.storage = {bucket: bucket => {assert.equal(bucket, row.artifact.bucket); return {file: (objectKey, options) => {
      assert.equal(objectKey, key); assert.equal(options?.generation, row.artifact.generation);
      const read = async () => {effects.reads++; if (missing) throw Object.assign(new Error('Fixture object unavailable'), {code: 404}); const object = await objects.findOne({tenantId, key, generation: options.generation}); if (!object) throw Object.assign(new Error('Fixture object unavailable'), {code: 404}); return object;};
      return {getMetadata: async () => {const object = await read(); return [{generation: object.generation, size: String(object.bytes.length()), contentType: 'application/pdf', timeCreated: object.createdAt, metadata: object.metadata}];},
        download: async () => [Buffer.from((await read()).bytes.buffer)],
        save: async () => {effects.writes++; throw new Error('Writes forbidden in artifact read proof');},
        getSignedUrl: async () => {effects.signs++; throw new Error('Signing forbidden in artifact read proof');}};
    }};}};
    const {ReportsService} = load('reports', 'services/reports.service'), {ReportSettingsService} = load('reports', 'services/report-settings.service'), {ReportSettingsSchema} = load('reports', 'models/report-settings.model'), {ReportSummaryLlmService} = load('reports', 'services/report-summary-llm.service');
    const generic = name => conn.model(name, new mongoose.Schema({}, {strict: false, id: false, versionKey: false}), name);
    const settings = new ReportSettingsService(conn.model('ArtifactBrowserSettings', ReportSettingsSchema));
    const reports = new ReportsService(...['occupancy_counts', 'alerts', 'camera_live_states', 'recordings', 'agents', 'cameras', 'perimeters', 'perimeter_events', 'scheduled_report_ticks'].map(generic), storage, settings, new ReportSummaryLlmService(), snapshots);
    reports.renderBrandedPdf = async () => {effects.renders++; throw new Error('Rendering forbidden in artifact read proof');};
    cleanup.push(() => reports.onModuleDestroy());
    const {ReportsDomainService} = load('reports', 'domains/reports/reports.service'), {ReportsDomainController} = load('reports', 'domains/reports/reports.controller'), {ReportsTenantPurgeService} = load('reports', 'domains/reports/tenant-purge.service'), {HttpRpcExceptionFilter} = load('reports', 'http-rpc-exception.filter');
    mark('actual cold Reports TCP');
    const port = await freePort();
    const owner = await tcpOwner([ReportsDomainController], [{provide: ReportsDomainService, useValue: new ReportsDomainService(settings, reports, undefined)}, {provide: ReportsTenantPurgeService, useValue: {purgeTenant: () => {throw new ForbiddenException('Outside read proof');}}}], port, new HttpRpcExceptionFilter());
    cleanup.push(() => owner.close());
    Object.assign(process.env, {REPORTS_SERVICE_HOST: '127.0.0.1', REPORTS_SERVICE_PORT: String(port)});
    const {ReportsController} = load('api-gateway', 'api/reports/reports.controller'), {ReportsService: ReportsProxy} = load('api-gateway', 'services/reports.service'), {ReportSettingsService: SettingsProxy} = load('api-gateway', 'services/report-settings.service');
    const {PermissionsResolverService} = load('api-gateway', 'auth/permissions-resolver.service'), {RolesGuard} = load('api-gateway', 'auth/roles.guard'), {PermissionsGuard} = load('api-gateway', 'auth/permissions.guard');
    const {AppI18nService} = load('api-gateway', 'i18n/app-i18n.service'), {RequestLanguageResolver} = load('api-gateway', 'i18n/request-language.resolver');
    const {ProblemDetailsFilter} = load('api-gateway', 'common/problem.filter');
    const grants = {resolvePermissions: async (_tenant, _type, principals) => principals.includes('no-grant') ? [] : ['report.summary.read'],
      resolveAllowedCameraIds: async (_tenant, _type, principals) => principals.includes('local-admin') || principals.includes('foreign') ? authority : principals.includes('unknown') ? undefined : [],
      hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {}};
    class GatewayModule {}
    Module({imports: [I18nModule.forRoot({fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: {path: path.join(root, 'services/api-gateway/src/i18n'), watch: false}, resolvers: [RequestLanguageResolver]})], controllers: [ReportsController], providers: [ReportsProxy, SettingsProxy, AppI18nService, {provide: PermissionsResolverService, useValue: grants}]})(GatewayModule);
    mark('actual Gateway guards and scoped proxy');
    const gateway = await deadline(NestFactory.create(GatewayModule, {logger: false, abortOnError: false}), 'gateway_create'); cleanup.push(() => gateway.close());
    const proxy = gateway.get(ReportsProxy), settingsProxy = gateway.get(SettingsProxy);
    cleanup.push(() => proxy.alertsClient.close()); cleanup.push(() => settingsProxy.alertsClient?.close());
    gateway.use((req, _res, next) => {const match = /^Bearer local-e2e-access-token-(admin|viewer)$/.exec(req.headers.authorization ?? ''); const controlled = req.headers['x-qa-principal']; const principal = match ? `local-${match[1]}` : ['foreign','unknown','no-grant'].includes(controlled) ? controlled : undefined; if (principal) req.user = {sub: principal, tenantId: principal === 'foreign' ? `foreign-${runId}` : tenantId, principalType: 'user', principalIds: [principal], roles: [match?.[1] ?? 'viewer'], permissions: [], raw: {}}; next();});
    gateway.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), grants));
    gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
    const leafControl = randomUUID();
    gateway.use('/qa/artifact-leaf', (req, res, next) => {
      if (req.headers['x-qa-leaf-control'] !== leafControl) return res.status(403).end();
      if (req.method === 'GET') return res.json({missing, effects});
      if (req.method === 'POST' && ['true','false'].includes(req.query.missing)) {missing = req.query.missing === 'true'; return res.json({missing});}
      next();
    });
    await deadline(gateway.listen(3001, '127.0.0.1'), 'gateway_listen');
    const gatewayUrl = 'http://127.0.0.1:3001', webUrl = 'http://127.0.0.1:3100';
    // Native public routes must be ready before any browser launch.
    for (const route of ['/history', `/${encodeURIComponent(reportId)}/artifact`]) {
      const response = await fetch(`${gatewayUrl}/api/reports${route}`, {headers: {authorization: 'Bearer local-e2e-access-token-admin'}, signal: AbortSignal.timeout(10000)});
      assert.equal(response.status, 200, `public_preflight:${route}`);
      if (route === '/history') assert((await response.json()).data.some(item => item.reportId === reportId));
      else assert.equal(sha(Buffer.from(await response.arrayBuffer())), row.artifact.sha256);
    }
    const manifestFile = `${prefix}-manifest.json`;
    fs.writeFileSync(manifestFile, JSON.stringify({gatewayUrl, webUrl, tenantId, reportId, filename: row.artifact.filename, version: row.artifact.sha256, sizeBytes: row.artifact.sizeBytes, leafControl, evidencePrefix: prefix}, null, 2), {flag: 'wx'});
    const env = {...process.env, NODE_ENV: 'production', APP_HOST: '127.0.0.1', API_BASE_CORE: gatewayUrl, API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', API_BASE_REPORTS: 'http://api-gateway-core:3001', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: webUrl, E2E_WEB_BASE_URL: webUrl, E2E_WEB_NO_SERVER: '1', REPORT_ARTIFACT_CONNECTED_MANIFEST: manifestFile};
    mark('starting fresh compiled Web');
    const web = trackChild([require.resolve('next/dist/bin/next', {paths: [path.join(root, 'apps/web')]}), 'start', '-p', '3100', '-H', '127.0.0.1'], path.join(root, 'apps/web'), env, `${prefix}-web.log`);
    let ready = false;
    const until = Date.now() + 45000;
    while (Date.now() < until) {if (web.fixtureSpawnError) throw new Error('Owned Web spawn failed'); if (web.exitCode !== null || web.signalCode !== null) throw new Error('Owned Web exited before ready'); try {const response = await fetch(`${webUrl}/en/reports`, {signal: AbortSignal.timeout(1000)}); if (response.status < 500) {ready = true; break;}} catch {} await new Promise(resolve => setTimeout(resolve, 250));}
    assert(ready, 'compiled Web readiness deadline');
    mark('actual browser access journeys');
    const browser = trackChild([require.resolve('@playwright/test/cli', {paths: [path.join(root, 'apps/web')]}), 'test', 'tests/e2e/report-artifact-connected-owner.spec.ts', '--project=chromium', '--workers=1', '--retries=0', '--reporter=line', `--output=${prefix}-test-results`], path.join(root, 'apps/web'), env, `${prefix}-browser.log`);
    assert.equal(await deadline(childExit(browser), 'browser', 240000), 0, 'Retain failed browser trace/log; no product verdict before diagnosis');
    assert.equal(sha(json(await snapshots.readRun(tenantId, reportId))), rowHash);
    assert.equal(sha(json(await objects.findOne({tenantId, key, generation: row.artifact.generation}))), objectHash);
    assert.deepEqual({writes: effects.writes, signs: effects.signs, renders: effects.renders}, {writes: 0, signs: 0, renders: 0});
    proof.checks.push('Browser native BFF bytes match original version across reload/localized UI, current permission denials and missing-object read faults; owner/object unchanged');
    proof.completed = true; mark('complete');
  } catch (error) {proof.error = safeError(error); process.exitCode = 1;}
  finally {
    missing = false;
    for (const close of cleanup.reverse()) try {await deadline(Promise.resolve().then(close), 'cleanup', 10000);} catch (error) { (proof.cleanupErrors ??= []).push(safeError(error)); proof.completed = false; process.exitCode = 1; }
    proof.effects = effects;
    fs.writeFileSync(`${prefix}.json`, JSON.stringify(proof, null, 2), {flag: 'wx'});
    console.log(JSON.stringify({receipt: path.basename(`${prefix}.json`), completed: proof.completed, stage: proof.stage, error: proof.error}));
  }
}
main().catch(error => {console.error(safeError(error)); process.exitCode = 1;});
