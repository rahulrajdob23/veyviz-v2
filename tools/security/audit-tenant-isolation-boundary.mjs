import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import yaml from 'js-yaml';

import {
  LPR_READ_SERVICE_PATH,
  describeLprReadTenantScopeFailure,
} from './lpr-read-tenant-scope.mjs';

const root = process.cwd();
const failures = [];
const warnings = [];

function read(path) {
  return readFileSync(resolve(root, path), 'utf8');
}

function has(path, pattern) {
  const content = read(path);
  return pattern instanceof RegExp ? pattern.test(content) : content.includes(pattern);
}

function requireContains(path, pattern, message) {
  if (!has(path, pattern)) {
    failures.push(`${path}: ${message}`);
  }
}

function requireNotContains(path, pattern, message) {
  if (has(path, pattern)) {
    failures.push(`${path}: ${message}`);
  }
}

function requirePathAbsent(path, message) {
  if (existsSync(resolve(root, path))) {
    failures.push(`${path}: ${message}`);
  }
}

function requireMatchCount(path, pattern, expected, message) {
  const content = read(path);
  const count = Array.from(content.matchAll(pattern)).length;
  if (count !== expected) {
    failures.push(`${path}: ${message} (expected ${expected}, found ${count})`);
  }
}

function warnContains(path, pattern, message) {
  if (has(path, pattern)) {
    warnings.push(`${path}: ${message}`);
  }
}

/**
 * Tenant-surface coherence for one cell's Helm values. The tenant set is derived from the cell's
 * own `tenantCatalog`, never a hardcoded list, so a newly provisioned tenant is covered by every
 * assertion here the moment it is added to the catalogue.
 */
function collectTenantCatalogSurfaceIssues(values) {
  const issues = [];
  const catalogEntries = Array.isArray(values?.tenantCatalog?.tenants)
    ? values.tenantCatalog.tenants
    : [];
  const catalogRealms = catalogEntries
    .map((entry) => entry?.realm)
    .filter((realm) => typeof realm === 'string' && realm.length > 0);

  // Guard against auditing nothing: an unreadable or empty catalogue must fail, not pass quietly.
  if (catalogRealms.length === 0 || catalogRealms.length !== catalogEntries.length) {
    issues.push('every tenantCatalog entry must declare a non-empty realm');
  }

  const requireSameTenantSet = (actual, label) => {
    const seen = Array.isArray(actual) ? actual.filter(Boolean) : [];
    const missing = catalogRealms.filter((realm) => !seen.includes(realm));
    const unknown = seen.filter((realm) => !catalogRealms.includes(realm));
    if (missing.length > 0) issues.push(`${label} omits catalogued tenants ${missing.join(', ')}`);
    if (unknown.length > 0) {
      issues.push(`${label} carries uncatalogued tenants ${unknown.join(', ')}`);
    }
  };

  // A catalogued tenant absent from the Keycloak allowlist cannot authenticate; an allowlisted
  // tenant absent from the catalogue can authenticate into a workspace nothing describes.
  requireSameTenantSet(
    String(values?.runtimePlaceholders?.['keycloak-allowed-tenants-overlay'] ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
    'runtimePlaceholders.keycloak-allowed-tenants-overlay',
  );

  // Realm provisioning: the primary realm plus every extra realm must be exactly the catalogue.
  requireSameTenantSet(
    [
      values?.runtimePlaceholders?.['tenant-realm-overlay'],
      ...(Array.isArray(values?.keycloakBootstrap?.extraRealms)
        ? values.keycloakBootstrap.extraRealms.map((entry) => entry?.realm)
        : []),
    ],
    'keycloakBootstrap realms',
  );

  // Mobile access is a tenant-scoped grant; it must not name a tenant the catalogue does not know.
  const mobileAllowedTenants = values?.mobileApi?.allowedTenants;
  requireSameTenantSet(mobileAllowedTenants, 'mobileApi.allowedTenants');
  for (const tenant of values?.mobileApi?.nativeCredentialLoginAllowedTenants ?? []) {
    if (!Array.isArray(mobileAllowedTenants) || !mobileAllowedTenants.includes(tenant)) {
      issues.push(
        `mobileApi.nativeCredentialLoginAllowedTenants grants ${tenant} credential sign-in without mobileApi.allowedTenants access`,
      );
    }
  }

  // Module exposure is decided per tenant, never inherited. An omitted flag is the failure mode
  // that silently hands a new tenant a module nobody chose to give it.
  for (const entry of catalogEntries) {
    for (const moduleName of ['operationsLedger', 'forensics']) {
      if (typeof entry?.modules?.[moduleName] !== 'boolean') {
        issues.push(
          `tenant ${entry?.realm ?? '(unnamed)'} must declare modules.${moduleName} explicitly as a boolean`,
        );
      }
    }
  }

  // The cell's TURN address must come from this cell's own Terraform output, never a literal IP.
  if (
    values?.runtimePlaceholders?.['turn-external-ip-overlay-only'] !== 'TERRAFORM_OUTPUT_REQUIRED'
  ) {
    issues.push(
      "runtimePlaceholders.turn-external-ip-overlay-only must be TERRAFORM_OUTPUT_REQUIRED so TURN advertises this cell's own address",
    );
  }

  return issues;
}

function selfTest() {
  const healthy = {
    tenantCatalog: {
      tenants: [
        { realm: 'tenant-a', modules: { operationsLedger: true, forensics: false } },
        { realm: 'tenant-b', modules: { operationsLedger: false, forensics: false } },
      ],
    },
    runtimePlaceholders: {
      'tenant-realm-overlay': 'tenant-a',
      'keycloak-allowed-tenants-overlay': 'tenant-a,tenant-b',
      'turn-external-ip-overlay-only': 'TERRAFORM_OUTPUT_REQUIRED',
    },
    keycloakBootstrap: { extraRealms: [{ realm: 'tenant-b' }] },
    mobileApi: {
      allowedTenants: ['tenant-a', 'tenant-b'],
      nativeCredentialLoginAllowedTenants: ['tenant-a'],
    },
  };
  assert.deepEqual(collectTenantCatalogSurfaceIssues(healthy), []);

  const mutate = (change) => {
    const copy = structuredClone(healthy);
    change(copy);
    return collectTenantCatalogSurfaceIssues(copy).join('\n');
  };

  // A newly provisioned tenant that only reached the catalogue must be reported everywhere else.
  const newTenant = mutate((values) => {
    values.tenantCatalog.tenants.push({
      realm: 'tenant-c',
      modules: { operationsLedger: false, forensics: false },
    });
  });
  assert.match(newTenant, /keycloak-allowed-tenants-overlay omits catalogued tenants tenant-c/);
  assert.match(newTenant, /keycloakBootstrap realms omits catalogued tenants tenant-c/);
  assert.match(newTenant, /mobileApi\.allowedTenants omits catalogued tenants tenant-c/);

  assert.match(
    mutate((values) => values.mobileApi.allowedTenants.push('retired-tenant')),
    /mobileApi\.allowedTenants carries uncatalogued tenants retired-tenant/,
  );
  assert.match(
    mutate((values) => values.mobileApi.nativeCredentialLoginAllowedTenants.push('tenant-c')),
    /nativeCredentialLoginAllowedTenants grants tenant-c credential sign-in/,
  );
  assert.match(
    mutate((values) => delete values.tenantCatalog.tenants[1].modules.forensics),
    /tenant tenant-b must declare modules\.forensics explicitly as a boolean/,
  );
  assert.match(
    mutate((values) => {
      values.runtimePlaceholders['turn-external-ip-overlay-only'] = '34.100.128.15';
    }),
    /turn-external-ip-overlay-only must be TERRAFORM_OUTPUT_REQUIRED/,
  );
  // An empty catalogue must fail rather than make every set comparison trivially true.
  assert.match(
    mutate((values) => {
      values.tenantCatalog.tenants = [];
    }),
    /every tenantCatalog entry must declare a non-empty realm/,
  );

  // The LPR read rule is shared with the source gate. What matters is that it catches a read
  // that forgot the tenant, which the fixed occurrence count it replaced could not do.
  const scopedEntrypoint = (name) =>
    `  async ${name}(payload: Msg) {\n    const tenantId = this.requireTenant(payload);\n    return this.model.find({ tenantId });\n  }\n`;
  const scopedService = scopedEntrypoint('getThings') + scopedEntrypoint('listThings');
  assert.equal(describeLprReadTenantScopeFailure(scopedService), null);

  // A new read that forgets the tenant, added beside reads that remember it.
  assert.match(
    describeLprReadTenantScopeFailure(
      `${scopedService}  async searchThings(payload: Msg) {\n    return this.model.find({});\n  }\n`,
    ),
    /unscoped: searchThings/,
  );

  // A private helper working on an already-normalised tenant is not an entrypoint, and must
  // not be reported — but it also must not lend its tenant check to the method above it.
  assert.equal(
    describeLprReadTenantScopeFailure(
      `${scopedService}  private async decorate(row: Row) {\n    return row;\n  }\n`,
    ),
    null,
  );
  assert.match(
    describeLprReadTenantScopeFailure(
      `  async searchThings(payload: Msg) {\n    return this.model.find({});\n  }\n  private async decorate(row: Row) {\n    const tenantId = this.requireTenant(payload);\n    return row;\n  }\n`,
    ),
    /unscoped: searchThings/,
  );

  // A file this rule can no longer find anything in is a broken gate, not a passing one.
  assert.match(describeLprReadTenantScopeFailure(''), /no async read entrypoints found/);
}

if (process.argv.includes('--self-test')) {
  selfTest();
  console.log('Tenant isolation boundary audit self-test passed.');
  process.exit(0);
}

// Active production surface. AGENTS.md names `veyviz-product` as the only approved production
// target, so the legacy `vevyiz-tenants` cell is deliberately not audited here.
const tenantOverlay = 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml';
const sharedValues = 'deploy/helm/veyviz-hub/values-shared.yaml';
const runtimeBundle = 'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml';
const runtimeConfigTypes = 'libs/runtime-config/src/types.ts';
const runtimeConfigRenderers = 'libs/runtime-config/src/renderers.ts';
const runtimeConfigRendererTests = 'libs/runtime-config/test/renderers.test.mjs';
const cloudProcessor = 'services/cloud-processor/main.py';
const cloudProcessorTests = 'services/cloud-processor/tests/test_main.py';
const mqttBridge = 'services/mqtt-bridge/src/index.ts';
const mqttTelemetry = 'services/mqtt-bridge/src/telemetry-forwarding.ts';
const agentsService = 'services/topology/src/services/agents.service.ts';
const topologyDomainService = 'services/topology/src/domains/topology/topology.service.ts';
const topologyDomainTests = 'services/topology/src/domains/topology/topology.service.spec.ts';
const deviceService = 'services/api-gateway/src/api/device/device.service.ts';
const deviceServiceTests = 'services/api-gateway/src/api/device/device.service.spec.ts';
const liveStateController = 'services/api-gateway/src/api/live/live-state.controller.ts';
const liveStateControllerTests = 'services/api-gateway/src/api/live/live-state.controller.spec.ts';
const liveService = 'services/api-gateway/src/api/live/live.service.ts';
const liveController = 'services/api-gateway/src/api/live/live.controller.ts';
const liveTranscoderInternalController =
  'services/api-gateway/src/api/internal/live-transcoder.controller.ts';
const liveTranscoderMain = 'services/live-transcoder/main.py';
const liveTranscoderTests = 'services/live-transcoder/tests/test_main.py';
const rtspAuthService = 'services/api-gateway/src/services/rtsp-auth.service.ts';
const oidcGuard = 'services/api-gateway/src/auth/oidc.guard.ts';
const oidcGuardTests = 'services/api-gateway/src/auth/oidc.guard.spec.ts';
const webStreamToken = 'apps/web/lib/stream-token.ts';
const webStreamTokenRoute = 'apps/web/app/web-api/live/stream-token/route.ts';
const webLiveClientAuth = 'apps/web/lib/auth/live-client-auth.ts';
const analyticsService = 'services/analytics/src/services/analytics.service.ts';
const analyticsQueriesService = 'services/analytics/src/services/analytics-queries.service.ts';
const analyticsQueriesTests = 'services/analytics/src/services/analytics-queries.service.spec.ts';
const analyticsRealtimeWs = 'services/analytics/src/ws/realtime-ws.service.ts';
const apiGatewayRealtimeWs = 'services/api-gateway/src/ws/realtime-ws.service.ts';
const iamService = 'services/iam/src/domain/iam.service.ts';
const iamBindingsTests = 'services/iam/src/domain/iam.bindings.spec.ts';
const lprWriteController = 'services/lpr/src/domains/lpr-write.controller.ts';
const lprWriteControllerTests = 'services/lpr/src/domains/lpr-write.controller.spec.ts';
const lprWorkflowStore = 'services/lpr/src/workflow/lpr-workflow.store.ts';
const lprWorkflowStoreTests = 'services/lpr/src/workflow/lpr-workflow.store.spec.ts';
const alertsOutboxStore = 'services/alerts/src/workflow/alerts-outbox.store.ts';
const alertsOutboxStoreTests = 'services/alerts/src/workflow/alerts-outbox.store.spec.ts';
const operationsLedgerOutboxModel =
  'services/operations-ledger/src/models/operations-ledger-outbox-event.model.ts';
const operationsLedgerDomain =
  'services/operations-ledger/src/domain/operations-ledger-domain.service.ts';
const operationsLedgerFoundationTests =
  'services/operations-ledger/src/operations-ledger-source-foundation.spec.mjs';
const integrationDispatcherMain = 'services/integration-dispatcher/src/main.mjs';
const integrationDispatcherLib = 'services/integration-dispatcher/src/lib.mjs';
const signalingService = 'services/signaling/src/index.ts';
const signalingTenantVerifier = 'services/signaling/src/keycloak-tenant-verifier.ts';
const signalingTenantVerifierTests = 'services/signaling/src/keycloak-tenant-verifier.spec.ts';

const productValues = yaml.load(read(tenantOverlay)) ?? {};
for (const issue of collectTenantCatalogSurfaceIssues(productValues)) {
  failures.push(`${tenantOverlay}: ${issue}`);
}

requireContains(
  tenantOverlay,
  /policyAuditService:[\s\S]*enabled:\s*true[\s\S]*trafficSwitched:\s*true/,
  'policy-audit must be deployed and active, not merely staged',
);
requireContains(
  tenantOverlay,
  /dayOneTopologyBootstrap:[\s\S]*enabled:\s*false/,
  'day-one topology bootstrap must stay disabled for production tenants',
);
requireContains(
  sharedValues,
  /dayOneTopologyBootstrap:[\s\S]*enabled:\s*false/,
  'shared production values must explicitly disable day-one topology bootstrap',
);
for (const staleTurnValue of ['34.14.194.77', '34.100.128.15', 'veyviz-veyviz-prod-turn-ip']) {
  requireNotContains(
    tenantOverlay,
    staleTurnValue,
    `tenant overlay must not carry the stale TURN value ${staleTurnValue}`,
  );
}

for (const path of [runtimeBundle]) {
  requireContains(path, "DEVICE_ID_REQUIRED: 'true'", 'device identity must be required');
  requireContains(path, 'DEVICE_MAPPING_MODE: enforce', 'device mapping must run in enforce mode');
  requireContains(
    path,
    "DEVICE_TRUST_USER_PROPERTY_ONLY: 'true'",
    'MQTT identity must use broker-sourced user properties, not JSON body trust',
  );
  requireContains(path, 'min-port=49152', 'TURN relay min port must match production range');
  requireContains(path, 'max-port=50175', 'TURN relay max port must match production range');
}

requireContains(
  runtimeConfigTypes,
  /export interface ProcessorCameraManifestItem \{[\s\S]*tenantId:\s*string;/,
  'processor camera manifests must carry tenantId before cloud-processor publishes MQTT state',
);
requireContains(
  runtimeConfigRenderers,
  /renderProcessorCameraManifest[\s\S]*clean\(camera\.tenantId\)[\s\S]*tenantId,/,
  'processor camera manifest renderer must reject tenantless topology cameras and emit tenantId',
);
requireContains(
  runtimeConfigRenderers,
  /tenantIds:\s*unique\(items\.map\(\(item\) => item\.tenantId\)\)\.length/,
  'processor camera manifest renderer summary must expose tenant coverage',
);
requireNotContains(
  runtimeConfigRenderers,
  'allowWildcardFallback',
  'runtime-config MQTT ACL renderer must not grant wildcard fallback ACLs when topology is empty',
);
requireMatchCount(
  runtimeConfigRenderers,
  /'tenants\/\+\/agents\/\+\/(?:heartbeats|cameras\/\+\/(?:state|proc\/state|sd\/frame))'/g,
  4,
  'central MQTT bridge baseline must contain exactly four tenant-prefixed reads',
);
requireNotContains(
  runtimeConfigRenderers,
  /access:\s*'write',\s*topic:\s*'tenants\/\+/,
  'runtime-config internal ACL must not grant wildcard writes across tenants',
);
requireContains(
  runtimeConfigRendererTests,
  /cam-no-tenant[\s\S]*assert\.equal\(result\.summary\.tenantIds,\s*2\)/,
  'runtime-config tests must prove tenantless processor cameras are filtered',
);
requireContains(
  runtimeConfigRendererTests,
  'renderMqttAclDocument emits only bridge baseline reads without scoped topology',
  'runtime-config tests must prove empty topology receives only the bridge baseline reads',
);
requireContains(
  runtimeConfigRendererTests,
  /assert\.doesNotMatch\(first\.text,\s*\/topic write tenants\\\/\\\+\//,
  'runtime-config tests must prove central wildcard grants are not write grants',
);
requireContains(
  cloudProcessor,
  /tenant_id\s*=\s*str\(entry\.get\("tenantId"\)\s*or\s*entry\.get\("tenant_id"\)\s*or\s*""\)\.strip\(\)/,
  'cloud-processor must fail closed on tenantless manifest entries instead of defaulting to a tenant',
);
requireContains(
  cloudProcessorTests,
  'test_load_camera_items_rejects_tenantless_manifest_entries',
  'cloud-processor tests must prove tenantless manifest entries are rejected',
);
requireContains(
  cloudProcessorTests,
  'test_camera_config_rejects_blank_tenant_id',
  'cloud-processor tests must prove CameraConfig cannot default tenantId',
);
requireContains(
  cloudProcessor,
  /def __post_init__\(self\):[\s\S]*self\.tenant_id = self\.tenant_id\.strip\(\)[\s\S]*if not self\.tenant_id:[\s\S]*raise ValueError\("tenant_id is required"\)/,
  'cloud-processor CameraConfig must reject missing tenant_id at construction time',
);
requireNotContains(
  cloudProcessor,
  /tenant_id:\s*str\s*=\s*"default"/,
  'cloud-processor CameraConfig must not default to a fake tenant',
);
requireContains(
  cloudProcessor,
  /vars_map = \{"tenantId": tenant_id, "agentId": agent_id, "cameraId": camera_id\}/,
  'cloud-processor RTSP path templates must expand tenantId into generated MediaMTX paths',
);
requireContains(
  cloudProcessor,
  /expand_template\(\s*self\.settings\.state_topic_template,[\s\S]*\{\s*"tenantId": self\.cam\.tenant_id,[\s\S]*"agentId": self\.cam\.agent_id,[\s\S]*"cameraId": self\.cam\.camera_id,/,
  'cloud-processor state MQTT topic template must expand tenantId from CameraConfig',
);
requireContains(
  cloudProcessor,
  /expand_template\(\s*self\.settings\.sd_frame_topic_template,[\s\S]*\{\s*"tenantId": self\.cam\.tenant_id,[\s\S]*"agentId": self\.cam\.agent_id,[\s\S]*"cameraId": self\.cam\.camera_id,/,
  'cloud-processor SD frame MQTT topic template must expand tenantId from CameraConfig',
);
requireContains(
  cloudProcessor,
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd',
  'cloud-processor default SD RTSP path must be tenant-qualified',
);
requireNotContains(
  cloudProcessor,
  /entry\.get\("tenantId"\)\s*or\s*entry\.get\("tenant_id"\)\s*or\s*settings\.tenant_id/,
  'cloud-processor manifest loader must not fall back to PROCESSOR_TENANT_ID for file/JSON manifest entries',
);
requireContains(
  runtimeConfigRenderers,
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source',
  'runtime-config live-transcoder source paths must be tenant-qualified',
);
requireContains(
  liveTranscoderMain,
  'def tenant_scoped_transcode_route',
  'live-transcoder manifest loader must enforce tenant-scoped stream paths before spawning workers',
);
requireContains(
  liveTranscoderTests,
  'test_load_manifest_rejects_tenantless_stream_paths',
  'live-transcoder tests must prove tenantless manifest paths are rejected',
);
requireContains(
  runtimeBundle,
  'playback.veyviz.com/path-template: tenants/{tenantId}/agents/{agentId}/{cameraId}/{variant}',
  'Helm MediaMTX path template must be tenant-qualified',
);
requireContains(
  liveService,
  /return `tenants\/\$\{tenantId\}\/agents\/\$\{agentId\}\/\$\{cameraId\}\/\$\{variant\}`;/,
  'API Gateway live media path resolution must include tenantId',
);
requireContains(
  analyticsService,
  /private resolveRegistryTenantId\(record: Record<string, unknown>, expectedTenantId = ''\)[\s\S]*if \(!recordTenantId\)[\s\S]*return '';[\s\S]*if \(expected && recordTenantId !== expected\)[\s\S]*return '';/,
  'analytics registry hydration must reject missing or mismatched topology tenantId',
);
requireContains(
  'services/analytics/src/services/analytics.service.spec.ts',
  'drops HTTP topology records without tenantId instead of assigning them to the request tenant',
  'analytics tests must prove HTTP topology records without tenantId are dropped',
);
requireContains(
  'services/analytics/src/services/analytics.service.spec.ts',
  'rejects AI-rule topology camera fallback when returned camera has no tenantId',
  'analytics tests must prove AI topology camera fallback rejects missing tenantId',
);
requireNotContains(
  analyticsService,
  /const candidateTenantId = this\.toOptionalString\(candidate\.tenantId\) \?\? tenantId;/,
  'analytics AI topology camera fallback must not assign missing tenantId to the request tenant',
);
requireContains(
  'services/alerts/src/app.service.ts',
  'candidateTenantId === tenantId',
  'alerts AI-rule topology fallback must require returned cameras to carry the request tenantId',
);
requireContains(
  'services/alerts/src/alert-idempotency.spec.ts',
  'rejects AI rule topology camera fallback records that do not carry tenant ownership',
  'alerts tests must prove tenantless topology camera fallback records are rejected',
);
requireNotContains(
  analyticsService,
  /\(typeof (agent|zone|cam)\.tenantId === 'string' && (agent|zone|cam)\.tenantId\.trim\(\)\) \|\| fallbackTenantId\.trim\(\)/,
  'analytics topology registry hydration must not assign missing tenantId records to fallback tenants',
);

requireContains(
  mqttTelemetry,
  'buildLiveStateThrottleKey',
  'MQTT bridge must have tenant-aware live-state throttle key helper',
);
requireContains(
  'services/mqtt-bridge/src/topic-routing.ts',
  "'tenants/+/agents/+/cameras/+/proc/state'",
  'MQTT bridge subscriptions must be tenant-prefixed before machine telemetry is accepted',
);
requireContains(
  'services/mqtt-bridge/src/topic-routing.ts',
  'return `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}/sd/fallback-demand`;',
  'MQTT bridge fallback-demand topics must include tenantId in the topic boundary',
);
requireNotContains(
  'services/mqtt-bridge/src/bridge-token.ts',
  'defaultRealm',
  'MQTT bridge service-token acquisition must not fall back to a default realm',
);
requireContains(
  'services/mqtt-bridge/src/bridge-token.spec.ts',
  'tenant realm is required',
  'MQTT bridge service-token tests must prove missing tenant realm fails closed',
);
requireNotContains(
  'services/mqtt-bridge/src/topic-routing.ts',
  "'agents/+/cameras/+/proc/state'",
  'MQTT bridge must not subscribe to tenantless processor state topics',
);
requireContains(
  signalingService,
  /function normalizeTenantId\(value\?: string\) \{\s*return value\?\.trim\(\)\.toLowerCase\(\) \|\| '';\s*\}/,
  'signaling tenant normalization must fail closed when tenantId is missing',
);
requireNotContains(
  signalingService,
  /KEYCLOAK_REALM\s*=\s*process\.env\.KEYCLOAK_REALM\s*\|\|\s*'demo'/,
  'signaling auth must not silently default to demo realm',
);
requirePathAbsent(
  'index.ts',
  'root-level legacy signaling entrypoint must not exist; service entrypoints live under services/*/src and tenant auth must not be duplicated',
);
requireContains(
  signalingTenantVerifier,
  /export function resolveTenantId\(payload: ClaimsSource\): string \{[\s\S]*return '';\s*\}/,
  'signaling bearer token tenant resolution must not invent a default tenant',
);
requireContains(
  signalingTenantVerifierTests,
  'resolveTenantId never invents a fallback tenant',
  'signaling verifier tests must prove missing tenant context fails closed',
);
requireContains(
  signalingService,
  /const cachedTenantId = normalizeTenantId\(data\.tenantId\);[\s\S]*if \(!cachedTenantId \|\| cachedTenantId !== tenantId\) \{[\s\S]*return null;[\s\S]*tenantId: cachedTenantId,/,
  'signaling Redis session recovery must reject missing or cross-tenant cached sessions',
);
requireContains(
  signalingService,
  /const tenantId = normalizeTenantId\(user\.tenantId\);[\s\S]*if \(!tenantId\) \{[\s\S]*throw new Error\('tenant_required'\);[\s\S]*tenantId,/,
  'signaling websocket ticket issuance must reject missing user tenantId',
);
requireContains(
  signalingService,
  /const tenantId =[\s\S]*normalizeTenantId\(payload\.tenantId\)[\s\S]*if \(!tenantId\) \{[\s\S]*throw new Error\('tenant_required'\);[\s\S]*return \{[\s\S]*tenantId,/,
  'signaling websocket ticket verification must reject missing ticket tenantId',
);
requireContains(
  signalingService,
  /const tenantId = normalizeTenantId\(verifiedUser\.tenantId\);[\s\S]*if \(!tenantId\) \{[\s\S]*return res\.status\(403\)\.json\(\{ error: 'tenant required' \}\);[\s\S]*\}/,
  'signaling offer endpoint must reject bearer tokens without tenant context',
);
requireNotContains(
  signalingService,
  /tenantId:\s*data\.tenantId\s*\|\|\s*'default'|return 'default';|normalizeTenantId\(value\?: string\) \{[\s\S]*'default'|:\s*'default',/,
  'signaling must not use default tenant fallbacks for tenant-scoped operations',
);
requireContains(
  mqttTelemetry,
  'buildTenantMqttUserProperties',
  'MQTT bridge must have a shared helper for tenant MQTT user properties',
);
requireContains(
  mqttBridge,
  /shouldPostLiveState\(\s*tenantId,\s*agentId,\s*camId,\s*'frame'\s*\)/,
  'frame-derived live-state throttling must include tenantId',
);
requireContains(
  mqttBridge,
  /shouldPostLiveState\(\s*tenantId,\s*agentId,\s*camId,\s*'state'\s*\)/,
  'state-derived live-state throttling must include tenantId',
);
requireNotContains(
  mqttBridge,
  /function liveStateKey\(agentId: string, camId: string, kind:/,
  'legacy tenant-blind liveStateKey must not exist',
);
requireContains(
  mqttBridge,
  /publishFallbackDemand[\s\S]*buildTenantMqttUserProperties\(payload\.tenantId\)/,
  'fallback demand MQTT publish must carry tenantId in MQTT v5 user properties',
);
requireContains(
  cloudProcessor,
  'FALLBACK_DEMAND_TOPIC = "tenants/+/agents/+/cameras/+/sd/fallback-demand"',
  'cloud-processor fallback-demand subscription must be tenant-prefixed',
);
requireContains(
  cloudProcessor,
  'topicTenantId={topic_tenant_id} metadataTenantId={metadata_tenant_id}',
  'cloud-processor must log and drop fallback-demand tenant mismatches',
);
requireNotContains(
  cloudProcessor,
  /FALLBACK_DEMAND_TOPIC\s*=\s*"agents\/\+\/cameras\/\+\/sd\/fallback-demand"/,
  'cloud-processor must not retain tenantless fallback-demand subscriptions',
);
requireContains(
  runtimeBundle,
  'PROCESSOR_SD_FRAME_TOPIC_TEMPLATE: tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/sd/frame',
  'Helm cloud-processor SD frame topic template must be tenant-prefixed',
);
requireContains(
  runtimeBundle,
  'PROCESSOR_STATE_TOPIC_TEMPLATE: tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/proc/state',
  'Helm cloud-processor state topic template must be tenant-prefixed',
);
requireContains(
  runtimeBundle,
  "MQTT_ACL_INTERNAL_STRICT\n              value: 'true'",
  'Helm runtime-config-controller must keep internal MQTT ACL fallback disabled',
);
requireContains(
  runtimeBundle,
  'INGEST_API_BASE: {{ printf "https://%s/ingest-api" .Values.tenant.domains.ingest | quote }}',
  'Helm runtime bundle must derive alerts ingest from the tenant domain',
);
requireNotContains(
  runtimeBundle,
  'PROCESSOR_SD_FRAME_TOPIC_TEMPLATE: agents/{agentId}/cameras/{cameraId}/sd/frame',
  'Helm cloud-processor SD frame topic template must not be tenantless',
);
requireNotContains(
  runtimeBundle,
  'PROCESSOR_STATE_TOPIC_TEMPLATE: agents/{agentId}/cameras/{cameraId}/proc/state',
  'Helm cloud-processor state topic template must not be tenantless',
);
requireContains(
  mqttBridge,
  /\/bridge\/ptz[\s\S]*buildTenantMqttUserProperties\(tenantKey\)/,
  'PTZ MQTT publish must carry tenantId in MQTT v5 user properties',
);
requireMatchCount(
  mqttBridge,
  /url\.pathname === '\/bridge\/live-hd'/g,
  1,
  'MQTT bridge must have exactly one live HD control handler',
);
requireContains(
  mqttTelemetry,
  'buildLiveHdControlPublish',
  'MQTT bridge live HD control publish must be built by the shared tenant-aware helper',
);
requireContains(
  liveStateController,
  /if \(sourceTenantId !== requestTenantId\) \{[\s\S]*throw new UnauthorizedException\('machine live-state tenant mismatch'\)/,
  'API Gateway live-state ingest must reject body/request tenant mismatch',
);
requireContains(
  liveStateControllerTests,
  'rejects machine live-state when source tenant does not match request tenant',
  'API Gateway live-state tests must cover body/request tenant mismatch rejection',
);

requireContains(
  integrationDispatcherLib,
  /function deliveryStateIdentity\(subscription\)[\s\S]*tenantId[\s\S]*clientId[\s\S]*domain[\s\S]*throw new Error\('delivery state identity requires tenantId, clientId, and domain'\)/,
  'integration dispatcher delivery-state writes must require tenantId, clientId, and domain',
);
requireContains(
  integrationDispatcherLib,
  /states\.updateOne\(\s*deliveryStateIdentity\(subscription\)/,
  'integration dispatcher cursor writes must repeat the tenant-qualified delivery identity',
);
requireNotContains(
  integrationDispatcherLib,
  /updateOne\(\s*\{\s*_id:/,
  'integration dispatcher must not update delivery state by _id alone',
);
requireContains(
  integrationDispatcherLib,
  /pull\(\{\s*tenantId: subscription\.tenantId,/,
  'integration dispatcher topology pulls must be scoped to the subscription tenant',
);

requireContains(
  agentsService,
  'assertAgentIdGloballyUniqueForTenant',
  'topology must prevent duplicate agent IDs across tenants while media/MQTT paths are agent-scoped',
);
requireContains(
  agentsService,
  /tenantId:\s*\{\s*\$ne:\s*tenantId\s*\}/,
  'agent global uniqueness guard must look for same id in other tenants',
);
requireContains(
  agentsService,
  /MQTT\/RTSP runtime paths use agent-scoped topics/,
  'agent uniqueness rejection must document the runtime isolation reason',
);
requireContains(
  topologyDomainService,
  /private requireTenant\(payload: InternalMessage\): string \{[\s\S]*const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
  'topology domain service must trim and reject blank tenantId at the shared boundary',
);
requireNotContains(
  topologyDomainService,
  /async (?:agentsHealth|liveHd)\(/,
  'Topology must not regain extracted agent-health or live-HD ownership',
);
// Both the GET and POST rtsp-access routes must hand the request to LiveService
// with the @Tenant()-resolved tenantId first. The fourth argument is the request
// target and is deliberately not pinned by name: the controller derives it from
// the query/body plus the caller's resolved read protocol, and that shape is free
// to change without weakening the tenant boundary.
requireMatchCount(
  liveController,
  /this\.liveService\.issueRtspReadAccess\(\s*tenantId,\s*req\.user,\s*sourceIp,/g,
  2,
  'browser RTSP read tickets must be issued through tenant-aware LiveService authorization',
);
requireMatchCount(
  liveController,
  /issueRtspReadAccess\(/g,
  2,
  'rtsp read access must not be issued from any call site other than the two tenant-scoped routes',
);
requireContains(
  liveService,
  /const access = await this\.authorizeStreamAccess\(tenantId,\s*user,\s*sourceIp,\s*\{[\s\S]*agentId,[\s\S]*cameraId,/,
  'RTSP read access must authorize the requested agent/camera in the caller tenant before issuing MediaMTX credentials',
);
requireContains(
  liveService,
  /this\.rtspAuth\.issueReadTicket\(\{[\s\S]*tenantId:\s*access\.tenantId,[\s\S]*subject:\s*access\.subject,[\s\S]*agentId,[\s\S]*cameraId,[\s\S]*path,/,
  'RTSP read tickets must preserve authorized tenant and subject in the issued grant',
);
requireContains(
  liveService,
  /const cameras = \(await this\.listAuthorizedCameras\(\s*resolvedTenantId,\s*user,\s*sourceIp,?\s*\)\)/,
  'stream authorization must check camera membership through tenant-scoped live camera listing',
);
requireContains(
  liveService,
  // The allowed set is built from the tenant-resolved camera ids and the camera must be a
  // member of it, either by its own id or by its agent-qualified form. Written against the
  // membership test rather than a bare `!allowed`, which is the shape this had before the
  // check was tightened from a boolean to a set.
  /const allowed = new Set\(\s*allowedCameraIds[\s\S]*if \(!allowed\.has\([\s\S]*throw new ForbiddenException\('camera access denied'\)/,
  'stream authorization must deny cameras outside the tenant-visible camera set',
);
requireContains(
  liveTranscoderInternalController,
  /tenantId:\s*body\.tenantId,[\s\S]*subject:\s*'veyviz-live-transcoder'/,
  'live-transcoder internal tickets must preserve manifest tenantId in MediaMTX grants',
);
requireContains(
  'services/device-identity/src/domain/device-identity-authority.service.ts',
  /stream\.tenantId !== tenantId[\s\S]*topology publish grant path tenant mismatch/,
  'Device Identity must reject publish grants outside the authenticated tenant',
);
requireContains(
  'services/device-identity/src/domain/device-identity-authority.service.spec.ts',
  'issues tenant-scoped publish tickets through the signaling owner',
  'Device Identity tests must prove tenant-scoped publish grants',
);
requireContains(
  liveTranscoderInternalController,
  /sourcePath === cameraStreamPath\(body, 'sd'\)[\s\S]*targetPath === cameraStreamPath\(body, 'sd_h264'\)/,
  'live-transcoder SD H264 routes must bind source/target paths to the same agent and camera',
);
requireContains(
  liveTranscoderInternalController,
  /sourcePath === cameraStreamPath\(body, 'hd_source'\)[\s\S]*targetPath === cameraStreamPath\(body, 'hd_hevc'\)/,
  'live-transcoder HD routes must bind source/target paths to the same agent and camera',
);
requireContains(
  rtspAuthService,
  /const path = requireTenantStreamPath\(grant\);[\s\S]*const claims: MediaMtxTokenClaims = \{[\s\S]*tenant:\s*grant\.tenantId,[\s\S]*mediamtx_permissions:\s*\[\{ action: 'read', path \}\]/,
  'MediaMTX read JWTs must carry tenant and exact path permissions',
);
requireContains(
  rtspAuthService,
  /const path = requireTenantStreamPath\(grant\);[\s\S]*const claims: MediaMtxTokenClaims = \{[\s\S]*tenant:\s*grant\.tenantId,[\s\S]*mediamtx_permissions:\s*\[\{ action: 'publish', path \}\]/,
  'MediaMTX publish JWTs must carry tenant and exact path permissions',
);
requireContains(
  rtspAuthService,
  'RTSP grant path must match the authenticated tenant stream identity',
  'MediaMTX tickets must reject tenantless and cross-tenant stream paths before signing',
);
requireContains(
  oidcGuard,
  /if \(!this\.isTrustedIngestEdge\(req\.headers\)\) \{[\s\S]*untrusted_device_mtls_ingress/,
  'device mTLS headers must only be trusted when the configured ingest host also carries the LB edge proof',
);
requireContains(
  oidcGuard,
  /return \(\s*this\.isTrustedIngestEdge\(headers\) &&\s*this\.hasVerifiedServiceClientMtlsHeaders\(headers\)\s*\);/,
  'service-client mTLS must require trusted ingest edge proof plus verified certificate headers',
);
requireContains(
  oidcGuard,
  /const INGEST_EDGE_PROOF_HEADER = 'x-veyviz-ingest-edge-proof';[\s\S]*private isTrustedIngestEdge\(headers: IncomingHttpHeaders\): boolean/,
  'API Gateway must require a Terraform LB-injected proof before trusting forwarded mTLS headers',
);
requireContains(
  oidcGuardTests,
  'does not trust a spoofed service-client ingress marker on the browser host',
  'OIDC guard tests must prove browser-host service-client header spoofing is rejected',
);
requireContains(
  oidcGuardTests,
  'does not trust spoofed device mTLS headers on the browser host',
  'OIDC guard tests must prove browser-host device mTLS header spoofing is rejected',
);
for (const header of [
  'x-machine-ingress-kind',
  'x-client-cert-verified',
  'x-client-cert-der-base64',
  'x-client-cert-fingerprint',
  'x-client-cert-subject',
  'x-client-cert-issuer',
  'x-client-cert-uri-sans',
  'x-client-cert-dnsname-sans',
  'x-veyviz-ingest-edge-proof',
]) {
  requireContains(
    'deploy/terraform/modules/global-edge/main.tf',
    `"${header}"`,
    `Terraform ingest edge must inject or replace verified ${header} before API Gateway trusts mTLS identity`,
  );
}
for (const header of ['x-client-cert-pem', 'x-client-cert-tenant']) {
  requireContains(
    'deploy/terraform/modules/global-edge/main.tf',
    `"${header}"`,
    `Terraform ingest edge must strip legacy caller-supplied ${header}`,
  );
}
requireContains(
  rtspAuthService,
  /normalizePath\(permission\.path\) === requestedPath/,
  'MediaMTX authorization must compare the requested path to the exact signed permission path',
);
requireContains(
  rtspAuthService,
  /MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED is not allowed in production/,
  'production MediaMTX reads must not allow static viewer credentials',
);
requireContains(
  rtspAuthService,
  /MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED is not allowed in production/,
  'production MediaMTX reads must not allow internal IP bypass',
);
requireContains(
  webStreamToken,
  /tenant:\s*input\.tenant/,
  'browser stream tokens must carry tenant',
);
requireContains(
  webStreamToken,
  /typeof payload\.tenant !== 'string'/,
  'browser stream token verification must reject tokens without tenant',
);
requireContains(
  webStreamTokenRoute,
  /if \(!auth\.subject \|\| !auth\.tenant\)/,
  'browser stream token route must reject tenantless sessions',
);
requireContains(
  webStreamTokenRoute,
  /tenant:\s*auth\.tenant/,
  'browser stream token route must sign the authenticated tenant into the playback token',
);
requireContains(
  webLiveClientAuth,
  /const tenant = normalizeString\(payload\.data\?\.tenantId\)/,
  'live client authorization must read tenantId from API Gateway stream-access response',
);
requireContains(
  webLiveClientAuth,
  /if \(!subject \|\| !tenant \|\| !principalType\)/,
  'live client authorization must fail closed when stream-access response has no tenant',
);

requireContains(
  analyticsService,
  'analyticsStateKey(tenantId',
  'analytics in-memory counters/history must be keyed by tenantId plus metric id',
);
requireContains(
  analyticsService,
  'registryTenantKey(tenantId',
  'analytics agent/zone registry cache must be keyed by tenantId plus registry id',
);
requireContains(
  analyticsService,
  'broadcastAnalyticsUpdatesByTenant',
  'analytics realtime updates must be grouped and broadcast by tenant',
);
requireContains(
  analyticsService,
  'this.broadcastAnalyticsUpdatesByTenant(wsItems);',
  'analytics flush must not fan out metric updates to every tenant websocket',
);
requireContains(
  analyticsService,
  "this.realtimeWs.broadcast({ kind: 'analytics_update', items: [item] }, event.tenantId);",
  'analytics AI-rule updates must broadcast only to the event tenant',
);
requireNotContains(
  analyticsService,
  /this\.realtimeWs\.broadcast\(\s*\{\s*kind:\s*['"]analytics_update['"],\s*items:\s*wsItems,\s*\}\s*\);/,
  'analytics flush must not use the legacy tenant-blind wsItems broadcast',
);
requireNotContains(
  analyticsService,
  /this\.realtimeWs\.broadcast\(\s*\{\s*kind:\s*['"]analytics_update['"],\s*items:\s*\[item\]\s*\}\s*\);/,
  'analytics AI-rule updates must not use the legacy tenant-blind item broadcast',
);
requireContains(
  analyticsRealtimeWs,
  'if (!resolvedTenantId) {',
  'analytics websocket fanout must fail closed when caller gives no tenant',
);
requireContains(
  analyticsRealtimeWs,
  'if (client.tenantId !== tenantId) return;',
  'analytics websocket local broadcast must send only to the exact tenant channel',
);
requireNotContains(
  analyticsRealtimeWs,
  /if \(tenantId && client\.tenantId && client\.tenantId !== tenantId\) return;/,
  'analytics websocket local broadcast must not fall back to sending tenantless events to all clients',
);
requireContains(
  apiGatewayRealtimeWs,
  'const tenantId = target.tenantId?.trim();',
  'API gateway websocket fanout must derive an explicit tenant target before broadcasting',
);
requireContains(
  apiGatewayRealtimeWs,
  'if (!tenantId) {',
  'API gateway websocket fanout must fail closed when target tenant is missing',
);
requireContains(
  apiGatewayRealtimeWs,
  'if (client.tenantId !== tenantId) return;',
  'API gateway websocket clients must exactly match the event tenant before scope/session checks',
);
requireNotContains(
  apiGatewayRealtimeWs,
  /target\.tenantId\s*&&\s*client\.tenantId\s*&&\s*client\.tenantId\s*!==\s*target\.tenantId/,
  'API gateway websocket fanout must not use optional tenant filtering',
);

requireContains(
  iamService,
  /duplicateNaturalFilters[\s\S]*tenantId:\s*binding\.tenantId[\s\S]*id:\s*binding\.id[\s\S]*deleteMany\(\{\s*\$or:\s*duplicateNaturalFilters\s*\}\)/,
  'IAM duplicate legacy binding cleanup must delete natural-id duplicates with tenant-qualified filters',
);
requireNotContains(
  iamService,
  /deleteMany\(\{\s*id:\s*\{\s*\$in:\s*duplicateNaturalIds/,
  'IAM duplicate legacy binding cleanup must not delete by binding id without tenantId',
);
requireContains(
  iamBindingsTests,
  'dedupes legacy binding rows without deleting the same id from another tenant',
  'IAM binding tests must cover cross-tenant duplicate-id cleanup',
);
requireContains(
  iamService,
  /deleteMany\(\{\s*tenantId,\s*_id:\s*\{\s*\$in:\s*ids\s*\}\s*\}\)/,
  'IAM duplicate object-id cleanup must repeat tenantId in final delete filters',
);
// Trailing comma is optional: prettier adds one when the filter is wrapped over
// several lines, and that formatting choice must not decide whether the tenant
// boundary is considered enforced.
requireContains(
  iamService,
  /deleteMany\(\{\s*tenantId:\s*binding\.tenantId,\s*_id:\s*\{\s*\$in:\s*objectIds\s*\},?\s*\}\)/,
  'IAM equivalent binding delete must repeat tenantId in final object-id delete filter',
);
requireNotContains(
  iamService,
  /deleteMany\(\{\s*_id:\s*\{\s*\$in:\s*objectIds/,
  'IAM equivalent binding delete must not delete by object id without tenantId',
);
requireContains(
  iamService,
  /private bindingUpdateIdentity\(binding: IamPrincipalBindingEntity & \{ _id\?: unknown \}\) \{[\s\S]*throw new Error\('tenantId is required for IAM binding update'\)[\s\S]*\? \{ tenantId, _id: binding\._id \}/,
  'IAM binding maintenance updates must repeat tenantId when updating tenant-owned rows by object id',
);
requireNotContains(
  iamService,
  /return binding\._id != null\s*\?\s*\{\s*_id:\s*binding\._id\s*\}/,
  'IAM binding maintenance updates must not update tenant-owned rows by _id alone',
);
requireContains(
  iamBindingsTests,
  "_id: { $in: ['oid-0', 'oid-1'] }",
  'IAM binding tests must prove object-id deletes are tenant-qualified',
);
requireContains(
  iamBindingsTests,
  "{ tenantId: 'tenant-a', _id: 'oid-0' }",
  'IAM binding tests must prove maintenance backfill updates are tenant-qualified',
);
requireMatchCount(
  analyticsQueriesService,
  /findOne\(\{\s*_id:\s*session\._id,\s*tenantId\s*\}\)\.lean\(\)/g,
  3,
  'analytics LPR visit read-after-write reloads must be tenant-qualified',
);
requireNotContains(
  analyticsQueriesService,
  /findById\(session\._id\)/,
  'analytics LPR visit read-after-write reloads must not use tenant-blind findById',
);
requireContains(
  analyticsQueriesTests,
  'reloads visit-decision updates with the tenant boundary intact',
  'analytics tests must cover tenant-qualified visit-decision reloads',
);
requireContains(
  analyticsQueriesTests,
  'reloads visitor-log updates with the tenant boundary intact',
  'analytics tests must cover tenant-qualified visitor-log reloads',
);
requireContains(
  analyticsQueriesTests,
  'reloads authority-flag updates with the tenant boundary intact',
  'analytics tests must cover tenant-qualified authority-flag reloads',
);
requireContains(
  analyticsService,
  /if \(options\?\.clearExisting && !tenantId\) \{[\s\S]*throw new BadRequestException\('clearExisting rebuild requires tenantId'\)/,
  'analytics destructive LPR session rebuilds must require tenantId even when another scope is supplied',
);
requireContains(
  'services/analytics/src/domains/analytics/analytics.service.ts',
  /private requireTenant\(payload: InternalMessage\): string \{[\s\S]*const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
  'analytics domain service must trim and reject blank tenantId at the shared boundary',
);
requireNotContains(
  'services/analytics/src/domains/analytics/analytics.service.ts',
  /!payload\?\.tenantId/,
  'analytics domain methods must not bypass the shared tenant normalization helper',
);
requireContains(
  'services/analytics/src/domains/analytics/analytics.service.spec.ts',
  'rejects blank tenant ids before analytics reads and writes',
  'analytics tests must cover blank tenant rejection before data access',
);
requireContains(
  analyticsService,
  /const TENANT_OWNED_ANALYTICS_FILTER = \{\s*tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\},?\s*\}/,
  'analytics global reset must define a tenant-owned row filter',
);
requireContains(
  analyticsService,
  /this\.perimeterModel\.updateMany\(\s*TENANT_OWNED_ANALYTICS_FILTER,/,
  'analytics global reset must not update tenantless perimeter rows',
);
requireContains(
  analyticsService,
  /this\.perimeterModel\.find\(TENANT_OWNED_ANALYTICS_FILTER\)\.lean\(\)/,
  'analytics global reset broadcast fetch must ignore tenantless perimeter rows',
);
requireContains(
  'services/analytics/src/services/analytics.service.spec.ts',
  'rejects clearExisting rebuilds without tenant even when another scope is supplied',
  'analytics tests must cover tenantless destructive rebuild rejection',
);
requireContains(
  'services/analytics/src/services/analytics.service.spec.ts',
  "{ tenantId: { $type: 'string', $ne: '' } }",
  'analytics tests must cover tenant-owned reset filtering',
);
requireContains(
  lprWriteController,
  /private requireTenant\(payload: LprWritePayload\)[\s\S]*throw new BadRequestException\('tenantId is required'\)/,
  'LPR native write commands must require tenantId before appending workflow outbox records',
);
requireContains(
  lprWriteController,
  /const payloadWithoutToken = \{[\s\S]*this\.omitInternalToken\(payload\),[\s\S]*tenantId,[\s\S]*\};[\s\S]*this\.outbox\.append\(\{[\s\S]*tenantId,/,
  'LPR native write commands must persist the normalized tenant into outbox payloads and rows',
);
requireContains(
  lprWriteControllerTests,
  'rejects native write commands without tenant before outbox append',
  'LPR write tests must cover tenantless command rejection',
);
requireContains(
  'services/lpr/src/domains/lpr-read.service.ts',
  /private requireTenant\(payload: \{ tenantId\?: string \| null \}\)[\s\S]*const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
  'LPR native read service must trim and reject blank tenantId before DB reads',
);
{
  const lprReadFailure = describeLprReadTenantScopeFailure(read(LPR_READ_SERVICE_PATH));
  if (lprReadFailure) {
    failures.push(`${LPR_READ_SERVICE_PATH}: ${lprReadFailure}`);
  }
}
requireContains(
  'services/lpr/src/domains/lpr-read.service.spec.ts',
  'rejects blank tenant ids before querying native LPR read models',
  'LPR read tests must cover blank tenant rejection before DB reads',
);
requireContains(
  lprWorkflowStore,
  /\{\s*_id:\s*event\._id,\s*tenantId,\s*status:\s*'claimed'\s*\}/,
  'LPR outbox publish/fail transitions must be tenant-qualified',
);
requireContains(
  lprWorkflowStore,
  /tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\}/,
  'LPR outbox claim queries must only claim tenant-scoped rows',
);
requireNotContains(
  lprWorkflowStore,
  /\{\s*_id:\s*eventId,\s*status:\s*'claimed'\s*\}/,
  'LPR outbox state transitions must not update by id without tenantId',
);
requireContains(
  lprWorkflowStoreTests,
  'marks claimed LPR workflow events as published with tenant-qualified identity',
  'LPR tests must cover tenant-qualified publish transitions',
);
requireContains(
  lprWorkflowStoreTests,
  'requeues failed LPR workflow events with tenant-qualified identity',
  'LPR tests must cover tenant-qualified fail transitions',
);
// Both transitions must be tenant-qualified. The filter is allowed to carry more
// than the three required keys — alerts additionally fences on claimToken, which
// is strictly stronger — so the assertion ends at `'claimed'` followed by either
// the closing brace or a further key.
requireMatchCount(
  alertsOutboxStore,
  /\{\s*_id:\s*event\._id,\s*tenantId,\s*status:\s*'claimed'\s*[,}]/g,
  2,
  'alerts outbox publish/fail transitions must be tenant-qualified',
);
requireContains(
  'services/alerts/src/domains/alerts/alerts.service.ts',
  /private requireTenant\(payload: InternalMessage\): string \{[\s\S]*const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
  'alerts domain service must trim and reject blank tenantId at the shared boundary',
);
requireContains(
  'services/alerts/src/domains/alerts/alerts.service.ts',
  /async backfillAlertTaxonomy\(payload: InternalMessage & \{ dryRun\?: boolean \}\)[\s\S]*const tenantId = this\.requireTenant\(payload\);[\s\S]*this\.taxonomyMaintenance\.backfillTenant\(tenantId,/,
  'alerts taxonomy runtime backfill must require an explicit tenant',
);
requireNotContains(
  'services/alerts/src/domains/alerts/alerts.service.ts',
  'backfillAllTenants',
  'alerts runtime domain service must not expose all-tenant taxonomy backfill',
);
requireContains(
  alertsOutboxStore,
  /tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\}/,
  'alerts outbox claim queries must only claim tenant-scoped rows',
);
requireNotContains(
  alertsOutboxStore,
  /\{\s*_id:\s*eventId,\s*status:\s*'claimed'\s*\}/,
  'alerts outbox state transitions must not update by id without tenantId',
);
requireContains(
  alertsOutboxStoreTests,
  'marks claimed events as published with tenant-qualified identity',
  'alerts tests must cover tenant-qualified publish transitions',
);
requireContains(
  alertsOutboxStoreTests,
  'requeues failed claimed events with tenant-qualified identity',
  'alerts tests must cover tenant-qualified fail transitions',
);
requireContains(
  operationsLedgerOutboxModel,
  /OperationsLedgerOutboxEventSchema\.index\(\s*\{ tenantId: 1, idempotencyKey: 1 \},\s*\{ unique: true/,
  'operations-ledger outbox idempotency must be tenant-scoped',
);
requireContains(
  operationsLedgerDomain,
  /const tenantId = String\(row\.tenantId \?\? ''\)\.trim\(\);[\s\S]*if \(!tenantId \|\| !id\)[\s\S]*\{ tenantId, id \}/,
  'operations-ledger replay must reject tenantless rows and tenant-qualify transitions',
);
requireContains(
  operationsLedgerFoundationTests,
  'owner service is local authority and has no Analytics compatibility client',
  'operations-ledger tests must prove extracted local authority',
);

for (const path of [
  'services/api-gateway/src/common/security-audit.interceptor.ts',
  'services/api-gateway/src/api/forensics/client-principal.guard.ts',
  'services/api-gateway/src/auth/oidc.guard.ts',
]) {
  requireNotContains(
    path,
    /tenantId:\s*[^,\n]*(?:\?\?|:)\s*['"]global['"]|tenantId\s*=\s*[^;\n]*(?:\?\?|\|\|)\s*['"]global['"]/,
    'request/audit tenant fallback must not write events into a fake global tenant',
  );
}

for (const path of [
  'apps/web/app/web-api/request-guards.ts',
  'apps/web/app/web-api/polygons/route.ts',
  'apps/web/app/web-api/reports/recipients/route.ts',
  'services/api-gateway/src/auth/oidc.guard.ts',
]) {
  warnContains(
    path,
    /tenantId\s*:\s*[^,\n]*(?:\?\?|:)\s*['"]global['"]|tenantId\s*=\s*[^;\n]*(?:\?\?|\|\|)\s*['"]global['"]/,
    'review required: tenant context should fail closed for protected CRUD paths, not silently become global',
  );
}

if (warnings.length) {
  console.warn('Tenant isolation boundary audit warnings:');
  for (const warning of warnings) {
    console.warn(`- ${warning}`);
  }
}

if (failures.length) {
  console.error('Tenant isolation boundary audit failed:');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log('Tenant isolation boundary audit passed.');
