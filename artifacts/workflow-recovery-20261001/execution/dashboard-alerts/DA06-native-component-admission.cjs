'use strict';
// Finite read-only admission. Missing local runtime composition is not product failure proof.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
require('reflect-metadata');
const root = path.resolve(__dirname, '../../../..');
const relative = file => path.join(root, file);
const read = file => fs.readFileSync(relative(file), 'utf8');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const secure = require('dotenv').parse(fs.readFileSync('E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm'));
for (const name of ['WS_TICKET_SECRET', 'INTERNAL_SERVICE_TOKEN']) {
  assert(secure[name]?.length >= 32, 'existing_secret_required:' + name);
  process.env[name] = secure[name];
}
const specifications = {
  WsTicketService: ['api-gateway', 'api/ws/ws-ticket.service', ['RevocationsResolverService', 'PermissionsResolverService', 'LiveService']],
  WsTicketController: ['api-gateway', 'api/ws/ws-ticket.controller', ['WsTicketService']],
  OidcGuard: ['api-gateway', 'auth/oidc.guard', ['RevocationsResolverService', 'PermissionsResolverService', 'JwtAssertionVerifierService', 'MtlsCertificateStatusService']],
  RealtimeWsService: ['api-gateway', 'ws/realtime-ws.service', []],
  AppService: ['alerts', 'app.service', ['Model', 'Model', 'Model', 'Model', 'AlertTypesService', 'StorageService', 'NotificationService', 'WatchlistEventsService', 'AlertsOutboxStore', 'Model', 'AlertsIncidentJournalService', 'AlertsIncidentChangesService']],
  AlertsOutboxStore: ['alerts', 'workflow/alerts-outbox.store', ['Function']],
};
const result = {
  family: 'DA06', at: new Date().toISOString(), runtimeExecuted: false,
  zeroEffects: true, codeFlows: 0, businessWrites: 0, ownersStarted: 0,
  sourceChanged: false, indexRebuilt: false, checks: [], failures: [],
  missingNativeRuntimeComposition: [], sourcePins: {}, constructors: {}, lifecycle: {},
};
for (const [name, [owner, moduleName, expected]] of Object.entries(specifications)) {
  try {
    const source = `services/${owner}/src/${moduleName}.ts`;
    const dist = `services/${owner}/dist/${moduleName}.js`;
    const type = require(relative(dist))[name];
    assert.equal(typeof type, 'function');
    const actual = (Reflect.getMetadata('design:paramtypes', type) || []).map(value => value.name);
    result.constructors[name] = actual;
    assert.deepEqual(actual, expected, name + ':native_constructor_metadata_drift');
    result.lifecycle[name] = Object.fromEntries(['onModuleInit', 'onModuleDestroy', 'setServer', 'create', 'list', 'listIncidents', 'getIncidentDetail', 'getAlertDetail'].filter(key => typeof type.prototype[key] === 'function').map(key => [key, true]));
    result.sourcePins[source] = { sourceSHA: sha(read(source)), distSHA: sha(fs.readFileSync(relative(dist))) };
    result.checks.push(name + ':metadata_and_supported_native_lifecycle');
  } catch (error) { result.failures.push({ check: name, error: error.message }); }
}
const files = {
  currentGenuineGateway: 'artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A02-checkpoint-http-20261005.cjs',
  actualNativeBootstrap: 'services/api-gateway/src/main.ts',
  webStore: 'apps/web/store/alertsStream.ts',
  webPage: 'apps/web/app/[locale]/alerts/page.tsx',
  webLoader: 'apps/web/hooks/use-mock-data.ts',
  webOfflineMarker: 'apps/web/components/pwa/pwa-status.tsx',
  webOfflineEvents: 'apps/web/components/providers/pwa-provider.tsx',
  webConfig: 'apps/web/next.config.mjs',
  compiledStore: 'apps/web/.next/static/chunks/1906-6840b838bdd9429d.js',
  compiledRoutes: 'apps/web/.next/routes-manifest.json',
  observedSessionVerifier: 'artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A02-ready-native-code-bridge-20261005.cjs',
};
const sources = Object.fromEntries(Object.entries(files).map(([name, file]) => {
  const value = read(file);
  result.sourcePins[file] = { sha: sha(value) };
  return [name, value];
}));
const hasGatewayTickets = sources.currentGenuineGateway.includes('WsTicketController');
const hasGatewayRelay = sources.currentGenuineGateway.includes('RealtimeWsService');
const hasGatewayUpgrade = sources.currentGenuineGateway.includes('WebSocketServer') || sources.currentGenuineGateway.includes('handleUpgrade');
if (!hasGatewayTickets || !hasGatewayRelay || !hasGatewayUpgrade) {
  result.missingNativeRuntimeComposition.push({
    component: 'Genuine local Gateway WS composition',
    actualGenuineGateway: files.currentGenuineGateway,
    missing: { ticketController: !hasGatewayTickets, nativeRelay: !hasGatewayRelay, nativeUpgradeBootstrap: !hasGatewayUpgrade },
    supportedNativeOwner: files.actualNativeBootstrap,
    exactNativeBootstrapSections: { featureGate: 185, ticketAuthorization: 253, relaySetServer: 402 },
    needed: 'Include native WsTicketController/WsTicketService/RealtimeWsService with genuine OidcGuard, and use the unchanged compiled main WS bootstrap. The old DA07 fixture middleware assigns req.user and is unsuitable for this human proof.',
  });
}
const routes = JSON.parse(sources.compiledRoutes);
const rewrites = Array.isArray(routes.rewrites) ? routes.rewrites : Object.values(routes.rewrites).flat();
const hasWebWsRewrite = rewrites.some(row => row.source?.includes('/ws/alerts'));
assert(sources.compiledStore.includes('NEXT_PUBLIC_ALERTS_WS,"/ws/alerts"'));
if (!hasWebWsRewrite && !sources.webConfig.includes('/ws/alerts')) {
  result.missingNativeRuntimeComposition.push({
    component: 'Actual browser-origin WS upgrade transport',
    compiledStore: files.compiledStore,
    fallbackPath: '/ws/alerts', browserOrigin: 'http://127.0.0.1:54275', nativeGatewayOrigin: 'http://127.0.0.1:3443',
    compiledWebRewrites: routes.rewrites,
    needed: 'A bounded transparent local edge must forward browser-origin /ws/alerts to the native Gateway upgrade. Preserve genuine cookies, ticket subprotocol, Origin, tenant and revocation checks; do not replace browser WebSocket or synthesize frames.',
  });
}
const selectors = [
  ['owned-row', files.webPage, 'data-testid={`alert-row-${alert.id}`}'],
  ['stable-selection', files.webPage, 'selectedAlertTenantRef'],
  ['offline-marker', files.webOfflineMarker, 'data-testid="pwa-offline-indicator"'],
  ['filter-change', files.webPage, 'filtersState.update({ query: event.target.value })'],
  ['filter-remove', files.webPage, 'onClick={filtersState.reset}'],
  ['native-ticket', files.webStore, 'fetchWsTicket(\'alerts\')'],
  ['real-reconnect', files.webStore, 'new WebSocket(WS_URL'],
  ['real-offline-event', files.webOfflineEvents, "window.addEventListener('offline', handleOffline)"],
];
for (const [name, file, token] of selectors) {
  const text = read(file);
  const index = text.indexOf(token);
  if (index < 0) result.failures.push({ check: name, error: 'native_selector_or_effect_missing' });
  else result.checks.push({ name, file, line: text.slice(0, index).split('\n').length });
}
result.transportAdmission = {
  actualCurrentLocalGraph: 'http/ws loopback; no claimed deployed ingress or TLS proof',
  externalNetwork: false, certificateIssuance: 0,
  TLSRequirement: 'If a future caller uses https/wss, verify the actual leaf/SAN against its configured issuing CA with verification enabled; never reuse unrelated machine/server CAs.',
};
result.consumerSemantics = {
  socketReconnectDelayMs: 5000,
  automaticOwnerCatchupOnSocketOpen: false,
  reconnectHandler: 'ws.onopen only updates connected:true',
  supportedOwnerCatchup: 'Permitted native filter modification/removal changes useAlerts query and performs actual API read; no synthetic update or UI reload should stand in for stream delivery.',
  offlineMarker: 'Actual PWA navigator offline state; a socket-only disconnection currently has no Alerts-specific last-updated/stale marker.',
  selectedRecord: 'Keep existing alertId and one dialog through actual disconnect/reconnect; verify exact native owner memberships/counts before and after filter catch-up.',
};
result.coldRequirement = 'Fresh process reads SAME main alert/incident IDs through native Alerts list/detail/journal owner and whole-graph custody; no alert creation, replay, human session fabrication or new grants in cold.';
const lint = new (require('eslint').Linter)().verify(fs.readFileSync(__filename, 'utf8'), { parserOptions: { ecmaVersion: 2022, sourceType: 'script' }, env: { node: true, es2022: true }, rules: { 'no-undef': 'error' } });
result.noUndefErrors = lint;
result.failures.push(...lint.map(error => ({ check: 'no-undef', error: error.message, line: error.line })));
result.preparationCompleted = result.failures.length === 0;
result.runtimeAdmitted = result.preparationCompleted && result.missingNativeRuntimeComposition.length === 0;
result.helperSHA = sha(fs.readFileSync(__filename));
fs.writeFileSync(path.join(__dirname, 'DA06-native-component-admission-20261006.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ preparationCompleted: result.preparationCompleted, runtimeAdmitted: result.runtimeAdmitted, zeroEffects: true, checks: result.checks.length, failures: result.failures, missing: result.missingNativeRuntimeComposition.map(row => row.component) }));
process.exitCode = result.preparationCompleted ? 0 : 1;
