import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  LPR_READ_SERVICE_PATH,
  describeLprReadTenantScopeFailure,
} from './lpr-read-tenant-scope.mjs';
import { findAiIntegrationTenantScopeIssues } from './ai-integration-tenant-scope.mjs';
// NOTE, because it changes when this gate can run: this import makes the file depend on
// `typescript`, so it no longer runs on a checkout with no `node_modules`. See the header of
// `tenancy-guard-provenance.mjs` for why that property was given up.
import { findTenancyGuardCoverageIssues } from './tenancy-guard-provenance.mjs';

const root = process.cwd();
const issues = [];

function read(path) {
  return readFileSync(resolve(root, path), 'utf8');
}

function requireContains(path, pattern, message) {
  const content = read(path);
  const ok = pattern instanceof RegExp ? pattern.test(content) : content.includes(pattern);
  if (!ok) {
    issues.push(`${path}: ${message}`);
  }
}

function requireNotContains(path, pattern, message) {
  const content = read(path);
  const found = pattern instanceof RegExp ? pattern.test(content) : content.includes(pattern);
  if (found) {
    issues.push(`${path}: ${message}`);
  }
}

function requirePathAbsent(path, message) {
  if (existsSync(resolve(root, path))) {
    issues.push(`${path}: ${message}`);
  }
}

function requireMatchCount(path, pattern, expected, message) {
  const content = read(path);
  const count = Array.from(content.matchAll(pattern)).length;
  if (count !== expected) {
    issues.push(`${path}: ${message} (expected ${expected}, found ${count})`);
  }
}

requireContains(
  'services/mqtt-bridge/src/telemetry-forwarding.ts',
  /function requireTelemetryTenantId|export function requireTelemetryTenantId/,
  'machine telemetry must have a source-tenant fail-closed helper',
);
requireContains(
  'services/mqtt-bridge/src/telemetry-forwarding.ts',
  /throw new Error\(`\$\{context\} tenantId is required`\)/,
  'missing machine telemetry tenantId must throw',
);
requireContains(
  'services/mqtt-bridge/src/index.ts',
  'buildHeartbeatForwardPayload',
  'heartbeat forwarding must use tenant-aware payload builder',
);
requireContains(
  'services/mqtt-bridge/src/telemetry-forwarding.ts',
  'buildLiveHdControlPublish',
  'HD command publishing must use a shared tenant-aware helper',
);
requireContains(
  'services/mqtt-bridge/src/topic-routing.ts',
  "'tenants/+/agents/+/cameras/+/proc/state'",
  'MQTT bridge subscriptions must be tenant-prefixed before machine telemetry can be persisted',
);
requireContains(
  'services/mqtt-bridge/src/topic-routing.ts',
  'return `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}/sd/fallback-demand`;',
  'MQTT bridge fallback-demand publishes must be tenant-prefixed',
);
requireNotContains(
  'services/mqtt-bridge/src/topic-routing.ts',
  "'agents/+/cameras/+/proc/state'",
  'MQTT bridge must not subscribe to tenantless processor state topics',
);
requireMatchCount(
  'services/mqtt-bridge/src/index.ts',
  /url\.pathname === '\/bridge\/live-hd'/g,
  1,
  'MQTT bridge must have one live HD command handler',
);
requireContains(
  'services/mqtt-bridge/src/index.ts',
  /postLiveState\(tenantId,\s*agentId,\s*camId,/,
  'live-state forwarding must pass source tenantId into durable API writes',
);
requireContains(
  'services/mqtt-bridge/src/index.ts',
  'machine_telemetry_missing_tenant',
  'MQTT telemetry without tenant must be observable and dropped',
);
requireNotContains(
  'services/mqtt-bridge/src/index.ts',
  /return normalizeTenantId\(firstString\(record\.tenantId\).*firstString\(record\.tenant_id\)\)/s,
  'MQTT durable telemetry must not fall back to default tenant when source tenant is missing',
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

requireContains(
  'services/mqtt-bridge/src/index.ts',
  /throw new Error\('tenantId is required'\)/,
  'MQTT PTZ bridge must reject tenantless control requests instead of using default tenant',
);
requireNotContains(
  'services/mqtt-bridge/src/index.ts',
  /tenantId[^\n]*\?[^\n]*tenantId\.trim\(\)[^\n]*:[^\n]*'default'/,
  'MQTT bridge must not use default tenant for tenant-scoped runtime keys',
);
requireContains(
  'services/api-gateway/src/main.ts',
  'websocket ticket tenantId is required',
  'websocket ticket authentication must fail closed when tenantId is missing',
);
requireNotContains(
  'services/api-gateway/src/main.ts',
  /__tenantId\s*=\s*[^;]+\?\?\s*'default'|ws\.tenantId\s*=\s*[^;]+\?\?\s*'default'/,
  'websocket sessions must not fall back to default tenant',
);
requireContains(
  'services/signaling/src/index.ts',
  /function normalizeTenantId\(value\?: string\) \{\s*return value\?\.trim\(\)\.toLowerCase\(\) \|\| '';\s*\}/,
  'signaling tenant normalization must fail closed when tenantId is missing',
);
requireNotContains(
  'services/signaling/src/index.ts',
  /KEYCLOAK_REALM\s*=\s*process\.env\.KEYCLOAK_REALM\s*\|\|\s*'demo'/,
  'signaling auth must not silently default to demo realm',
);
requirePathAbsent(
  'index.ts',
  'root-level legacy signaling entrypoint must not exist; service entrypoints live under services/*/src and tenant auth must not be duplicated',
);
requireContains(
  'services/signaling/src/keycloak-tenant-verifier.ts',
  /export function resolveTenantId\(payload: ClaimsSource\): string \{[\s\S]*return '';\s*\}/,
  'signaling bearer token tenant resolution must not invent a default tenant',
);
requireContains(
  'services/signaling/src/keycloak-tenant-verifier.spec.ts',
  'resolveTenantId never invents a fallback tenant',
  'signaling verifier tests must prove missing tenant context fails closed',
);
requireContains(
  'services/signaling/src/index.ts',
  /const cachedTenantId = normalizeTenantId\(data\.tenantId\);[\s\S]*if \(!cachedTenantId \|\| cachedTenantId !== tenantId\) \{[\s\S]*return null;[\s\S]*tenantId: cachedTenantId,/,
  'signaling Redis session recovery must reject missing or cross-tenant cached sessions',
);
requireContains(
  'services/signaling/src/index.ts',
  /const tenantId = normalizeTenantId\(user\.tenantId\);[\s\S]*if \(!tenantId\) \{[\s\S]*throw new Error\('tenant_required'\);[\s\S]*tenantId,/,
  'signaling websocket ticket issuance must reject missing user tenantId',
);
requireContains(
  'services/signaling/src/index.ts',
  /const tenantId =[\s\S]*normalizeTenantId\(payload\.tenantId\)[\s\S]*if \(!tenantId\) \{[\s\S]*throw new Error\('tenant_required'\);[\s\S]*return \{[\s\S]*tenantId,/,
  'signaling websocket ticket verification must reject missing ticket tenantId',
);
requireContains(
  'services/signaling/src/index.ts',
  /const tenantId = normalizeTenantId\(verifiedUser\.tenantId\);[\s\S]*if \(!tenantId\) \{[\s\S]*return res\.status\(403\)\.json\(\{ error: 'tenant required' \}\);[\s\S]*\}/,
  'signaling offer endpoint must reject bearer tokens without tenant context',
);
requireNotContains(
  'services/signaling/src/index.ts',
  /tenantId:\s*data\.tenantId\s*\|\|\s*'default'|return 'default';|normalizeTenantId\(value\?: string\) \{[\s\S]*'default'|:\s*'default',/,
  'signaling must not use default tenant fallbacks for tenant-scoped operations',
);
for (const path of [
  'services/topology/src/services/features.service.ts',
  'services/topology/src/services/polygons.service.ts',
]) {
  requireContains(
    path,
    /throw new BadRequestException\('tenantId is required'\)/,
    'Redis tenant keys must reject missing tenantId',
  );
  requireNotContains(
    path,
    /tenantId\.trim\(\)\s*\|\|\s*'default'/,
    'Redis tenant keys must not fall back to default tenant',
  );
}
requireContains(
  'services/analytics/src/services/operational-telemetry.service.ts',
  /getDashboardSnapshot\(payload:[\s\S]*this\.requireTenant\(payload\.tenantId\)/,
  'analytics-owned occupancy snapshots must require explicit tenant context',
);
requireNotContains(
  'services/analytics/src/services/operational-telemetry.service.ts',
  /getDashboardSnapshot\([^)]*tenantId = 'default'|getDashboardHistory\([^)]*tenantId = 'default'/,
  'analytics-owned occupancy snapshots must not fall back to a default tenant',
);
requireContains(
  'libs/shared/src/domain/heartbeat.ts',
  /tenantId:\s*z\.string\(\)\.trim\(\)\.min\(1\)\.optional\(\)/,
  'heartbeat schema must preserve source tenantId',
);
requireContains(
  'libs/runtime-config/src/types.ts',
  /export interface ProcessorCameraManifestItem \{[\s\S]*tenantId:\s*string;/,
  'processor camera manifest items must carry tenantId',
);
requireContains(
  'libs/runtime-config/src/renderers.ts',
  /renderProcessorCameraManifest[\s\S]*clean\(camera\.tenantId\)[\s\S]*tenantId,/,
  'processor camera manifest renderer must reject tenantless cameras and emit tenantId',
);
requireContains(
  'libs/runtime-config/src/renderers.ts',
  'duplicate MQTT device principal',
  'runtime-config MQTT ACL renderer must reject duplicate device principals across tenants',
);
requireNotContains(
  'libs/runtime-config/src/renderers.ts',
  'allowWildcardFallback',
  'runtime-config MQTT ACL renderer must not grant wildcard fallbacks when topology is missing',
);
requireMatchCount(
  'libs/runtime-config/src/renderers.ts',
  /'tenants\/\+\/agents\/\+\/(?:heartbeats|cameras\/\+\/(?:state|proc\/state|sd\/frame))'/g,
  4,
  'MQTT bridge baseline must contain exactly four tenant-prefixed wildcard reads',
);
requireNotContains(
  'libs/runtime-config/src/renderers.ts',
  /access:\s*'write',\s*topic:\s*'tenants\/\+/,
  'runtime-config internal ACL must not grant wildcard writes across tenants',
);
requireNotContains(
  'libs/runtime-config/src/renderers.ts',
  /topic:\s*'tenants\/\+\/agents\/#'/,
  'runtime-config legacy internal ACL must not grant broad tenant agent wildcards',
);
requireContains(
  'libs/runtime-config/src/renderers.ts',
  'function hasTenantCameraPlaceholders',
  'runtime-config path templates must require tenantId, agentId, and cameraId placeholders',
);
requireContains(
  'libs/runtime-config/test/renderers.test.mjs',
  /cam-no-tenant[\s\S]*tenantId:\s*'tenant-a'[\s\S]*tenantId:\s*'tenant-b'[\s\S]*summary\.tenantIds,\s*2/,
  'processor manifest tests must prove tenantless cameras are filtered and tenants are preserved',
);
requireContains(
  'libs/runtime-config/test/renderers.test.mjs',
  'renderMqttAclDocument rejects duplicate device principals across tenants',
  'runtime-config tests must prove duplicate MQTT principals fail closed',
);
requireContains(
  'libs/runtime-config/test/renderers.test.mjs',
  'renderMqttAclDocument emits only bridge baseline reads without scoped topology',
  'runtime-config tests must prove empty topology receives only the bridge baseline reads',
);
requireContains(
  'libs/runtime-config/test/renderers.test.mjs',
  /assert\.doesNotMatch\(first\.text,\s*\/topic write tenants\\\/\\\+\//,
  'runtime-config tests must prove central wildcard grants are not write grants',
);
requireContains(
  'libs/runtime-config/test/renderers.test.mjs',
  'falls back from tenantless path templates',
  'runtime-config tests must prove tenantless MediaMTX path templates are rejected',
);
requireContains(
  'services/cloud-processor/main.py',
  /tenant_id\s*=\s*str\(entry\.get\("tenantId"\)\s*or\s*entry\.get\("tenant_id"\)\s*or\s*""\)\.strip\(\)/,
  'cloud-processor must reject tenantless manifest entries instead of falling back to a default tenant',
);
requireContains(
  'services/cloud-processor/tests/test_main.py',
  'test_load_camera_items_rejects_tenantless_manifest_entries',
  'cloud-processor tests must cover tenantless manifest rejection',
);
requireContains(
  'services/cloud-processor/tests/test_main.py',
  'test_camera_config_rejects_blank_tenant_id',
  'cloud-processor tests must prove CameraConfig cannot default tenantId',
);
requireContains(
  'services/cloud-processor/tests/test_main.py',
  'test_load_settings_does_not_invent_default_tenant',
  'cloud-processor tests must prove settings do not invent default tenant',
);
requireContains(
  'services/cloud-processor/main.py',
  /def __post_init__\(self\):[\s\S]*self\.tenant_id = self\.tenant_id\.strip\(\)[\s\S]*if not self\.tenant_id:[\s\S]*raise ValueError\("tenant_id is required"\)/,
  'cloud-processor CameraConfig must reject missing tenant_id at construction time',
);
requireNotContains(
  'services/cloud-processor/main.py',
  /tenant_id:\s*str\s*=\s*"default"/,
  'cloud-processor CameraConfig must not default to a fake tenant',
);
requireNotContains(
  'services/cloud-processor/main.py',
  /or "default"\s*\)\.strip\(\),/,
  'cloud-processor settings must not invent a default tenant for single-camera mode',
);
requireContains(
  'services/cloud-processor/main.py',
  /vars_map = \{"tenantId": tenant_id, "agentId": agent_id, "cameraId": camera_id\}/,
  'cloud-processor RTSP path templates must expand tenantId, agentId, and cameraId together',
);
requireContains(
  'services/cloud-processor/main.py',
  /expand_template\(\s*self\.settings\.state_topic_template,[\s\S]*\{\s*"tenantId": self\.cam\.tenant_id,[\s\S]*"agentId": self\.cam\.agent_id,[\s\S]*"cameraId": self\.cam\.camera_id,/,
  'cloud-processor state MQTT topic template must expand tenantId from CameraConfig',
);
requireContains(
  'services/cloud-processor/main.py',
  /expand_template\(\s*self\.settings\.sd_frame_topic_template,[\s\S]*\{\s*"tenantId": self\.cam\.tenant_id,[\s\S]*"agentId": self\.cam\.agent_id,[\s\S]*"cameraId": self\.cam\.camera_id,/,
  'cloud-processor SD frame MQTT topic template must expand tenantId from CameraConfig',
);
requireContains(
  'services/cloud-processor/main.py',
  'FALLBACK_DEMAND_TOPIC = "tenants/+/agents/+/cameras/+/sd/fallback-demand"',
  'cloud-processor fallback-demand subscription must be tenant-prefixed',
);
requireContains(
  'services/cloud-processor/main.py',
  'topicTenantId={topic_tenant_id} metadataTenantId={metadata_tenant_id}',
  'cloud-processor must log and drop fallback-demand tenant mismatches',
);
requireNotContains(
  'services/cloud-processor/main.py',
  /FALLBACK_DEMAND_TOPIC\s*=\s*"agents\/\+\/cameras\/\+\/sd\/fallback-demand"/,
  'cloud-processor must not retain tenantless fallback-demand subscriptions',
);
requireContains(
  'services/cloud-processor/main.py',
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd',
  'cloud-processor default SD RTSP path must be tenant-qualified',
);
requireNotContains(
  'services/cloud-processor/main.py',
  /entry\.get\("tenantId"\)\s*or\s*entry\.get\("tenant_id"\)\s*or\s*settings\.tenant_id/,
  'cloud-processor manifest loading must not silently fall back to PROCESSOR_TENANT_ID',
);
requireContains(
  'libs/runtime-config/src/renderers.ts',
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source',
  'runtime-config generated live-transcoder source paths must be tenant-qualified',
);
requireContains(
  'services/runtime-config-refresher/src/renderers.mjs',
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source',
  'runtime-config refresher generated live-transcoder source paths must be tenant-qualified',
);
requireNotContains(
  'services/runtime-config-refresher/src/renderers.mjs',
  'allowWildcardFallback',
  'runtime-config refresher must not grant wildcard fallbacks when topology is missing',
);
requireNotContains(
  'services/runtime-config-refresher/src/renderers.mjs',
  /access:\s*'write',\s*topic:\s*'tenants\/\+/,
  'runtime-config refresher internal ACL must not grant wildcard writes across tenants',
);
requireContains(
  'services/live-transcoder/main.py',
  'def tenant_scoped_transcode_route',
  'live-transcoder manifest loader must enforce tenant-scoped stream paths before spawning workers',
);
requireContains(
  'services/live-transcoder/tests/test_main.py',
  'test_load_manifest_rejects_tenantless_stream_paths',
  'live-transcoder tests must prove tenantless manifest paths are rejected',
);
requireContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'playback.veyviz.com/path-template: tenants/{tenantId}/agents/{agentId}/{cameraId}/{variant}',
  'Helm MediaMTX path template must be tenant-qualified',
);
requireContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'PROCESSOR_SD_FRAME_TOPIC_TEMPLATE: tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/sd/frame',
  'Helm cloud-processor SD frame topic template must be tenant-prefixed',
);
requireContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'PROCESSOR_STATE_TOPIC_TEMPLATE: tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/proc/state',
  'Helm cloud-processor state topic template must be tenant-prefixed',
);
requireNotContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'PROCESSOR_SD_FRAME_TOPIC_TEMPLATE: agents/{agentId}/cameras/{cameraId}/sd/frame',
  'Helm cloud-processor SD frame topic template must not be tenantless',
);
requireNotContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'PROCESSOR_STATE_TOPIC_TEMPLATE: agents/{agentId}/cameras/{cameraId}/proc/state',
  'Helm cloud-processor state topic template must not be tenantless',
);
requireContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  "MQTT_ACL_INTERNAL_STRICT\n              value: 'true'",
  'Helm runtime-config-controller must keep internal MQTT ACL fallback disabled',
);
requireContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  "MQTT_ACL_INTERNAL_STRICT\n              value: 'true'",
  'cost-cell Helm runtime-config-controller must keep internal MQTT ACL fallback disabled',
);
requireMatchCount(
  'deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml',
  /topic read tenants\/\+\/agents\/\+\/(?:heartbeats|cameras\/\+\/(?:state|proc\/state|sd\/frame))/g,
  4,
  'bootstrap runtime-config MQTT ACL skeleton must grant exactly four tenant-prefixed reads',
);
requireNotContains(
  'deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml',
  /topic write tenants\/\+/,
  'bootstrap runtime-config MQTT ACL skeleton must not grant wildcard writes',
);
requireNotContains(
  'deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml',
  /topic (?:read|write) agents\//,
  'bootstrap runtime-config MQTT ACL skeleton must not grant tenantless topics',
);
requireContains(
  'deploy/k8s/base/alerts/api-gateway-alerts/configmap.yaml',
  'INGEST_API_BASE: https://hubingest.veyviz.com/ingest-api',
  'alerts gateway must know the ingest external base so service-client mTLS host checks pass',
);
requireContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'INGEST_API_BASE: {{ printf "https://%s/ingest-api" .Values.tenant.domains.ingest | quote }}',
  'Helm runtime bundle must derive alerts ingest from the tenant domain',
);
requireContains(
  'services/api-gateway/src/api/live/live.service.ts',
  /return `tenants\/\$\{tenantId\}\/agents\/\$\{agentId\}\/\$\{cameraId\}\/\$\{variant\}`;/,
  'API Gateway RTSP/WHEP path resolution must include tenantId',
);
requireContains(
  'services/api-gateway/src/auth/service-client-mtls-identity.ts',
  'function expandSanCandidates',
  'service-client mTLS identity parsing must support forwarded decoded, encoded, and RFC9440 SAN headers',
);
requireContains(
  'services/api-gateway/src/auth/service-client-mtls-identity.spec.ts',
  'derives tenant and client id from URL-encoded forwarded URI SAN headers',
  'service-client mTLS tests must prove URL-encoded SAN headers keep tenant context',
);
requireContains(
  'services/api-gateway/src/auth/oidc.guard.ts',
  /if \(!this\.isTrustedIngestEdge\(req\.headers\)\) \{[\s\S]*untrusted_device_mtls_ingress/,
  'device mTLS headers must only be trusted when the configured ingest host also carries the LB edge proof',
);
requireContains(
  'services/api-gateway/src/auth/oidc.guard.ts',
  /return \(\s*this\.isTrustedIngestEdge\(headers\) &&\s*this\.hasVerifiedServiceClientMtlsHeaders\(headers\)\s*\);/,
  'service-client mTLS must require trusted ingest edge proof plus verified certificate headers',
);
requireContains(
  'services/api-gateway/src/auth/oidc.guard.ts',
  /const INGEST_EDGE_PROOF_HEADER = 'x-veyviz-ingest-edge-proof';[\s\S]*private isTrustedIngestEdge\(headers: IncomingHttpHeaders\): boolean/,
  'API Gateway must require a Terraform LB-injected proof before trusting forwarded mTLS headers',
);
requireContains(
  'services/api-gateway/src/auth/oidc.guard.spec.ts',
  'does not trust a spoofed service-client ingress marker on the browser host',
  'OIDC guard tests must prove browser-host service-client header spoofing is rejected',
);
requireContains(
  'services/api-gateway/src/auth/oidc.guard.spec.ts',
  'does not trust spoofed device mTLS headers on the browser host',
  'OIDC guard tests must prove browser-host device mTLS header spoofing is rejected',
);
requireContains(
  'services/api-gateway/src/auth/oidc.guard.spec.ts',
  'rejects device mTLS headers from the ingest host when the edge proof is absent',
  'OIDC guard tests must prove ingest-host device mTLS headers still need the LB edge proof',
);
for (const header of [
  'x-veyviz-ingest-edge-proof',
  'x-machine-ingress-kind',
  'x-client-cert-verified',
  'x-client-cert-der-base64',
  'x-client-cert-fingerprint',
  'x-client-cert-subject',
  'x-client-cert-issuer',
  'x-client-cert-uri-sans',
  'x-client-cert-dnsname-sans',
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
  'deploy/terraform/modules/global-edge/main.tf',
  /name\s*=\s*"x-veyviz-ingest-edge-proof"[\s\S]*value\s*=\s*var\.ingest_edge_proof[\s\S]*request_headers_to_add/,
  'Terraform ingest edge must inject the secret LB proof header at the URL-map route level',
);
requireContains(
  'deploy/terraform/modules/global-edge/main.tf',
  /custom_request_headers\s*=\s*\[\]/,
  'Terraform ingest edge must not rely on backend-service custom headers for forwarded mTLS identity',
);
requireContains(
  'deploy/terraform/envs/prod/main.tf',
  // Whitespace-insensitive on the `=` column, because terraform fmt realigns it whenever a
  // longer argument name is added to this module block and that must not read as a lost
  // proof. Anchored to the start of a line so a comment or a differently-named argument
  // (`legacy_ingest_edge_proof = ...`) cannot satisfy it.
  /^[ \t]*ingest_edge_proof[ \t]*=[ \t]*module\.tenant_cell\.ingest_edge_proof/m,
  'prod Terraform must pass the tenant-cell generated ingest proof into the global ingest edge',
);
requireContains(
  'deploy/terraform/modules/tenant-cell/main.tf',
  '"${local.secret_prefix}-ingest-edge-proof"',
  'tenant-cell Terraform must create a Secret Manager secret for the ingest edge proof',
);
requireContains(
  'deploy/terraform/modules/tenant-cell/main.tf',
  'external_ingest_edge_proof_secret_values',
  'tenant-cell Terraform must generate the ingest edge proof even for externally managed secret-material profiles',
);
for (const [path, prefix] of [
  ['deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json', 'veyviz-prod-premium-cell'],
  ['deploy/config/tenants/veyviz-prod.shared.tfvars.json', 'veyviz-prod-shared'],
  ['deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json', 'veyviz-qa-premium-cell'],
  [
    'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
    'vevyiz-tenants-premium-cell',
  ],
]) {
  requireContains(
    path,
    `${prefix}-ingest-edge-proof`,
    `${path} must declare the ingest edge proof secret shell`,
  );
  requireContains(
    path,
    new RegExp(`"${prefix}-ingest-edge-proof": \\["api-gateway-core", "api-gateway-alerts"\\]`),
    `${path} must grant ingest edge proof access only to both API gateways`,
  );
}
for (const path of [
  'deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml',
  'deploy/k8s/base/alerts/api-gateway-alerts/deployment.yaml',
]) {
  requireContains(
    path,
    'INGEST_EDGE_PROOF_FILE',
    'API Gateway deployments must mount the ingest edge proof through a file-backed secret',
  );
}
for (const path of [
  'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
  'deploy/k8s/base/alerts/secret-provider-class-placeholders.yaml',
]) {
  requireContains(
    path,
    '<secret-prefix>-ingest-edge-proof',
    'API Gateway SecretProviderClasses must include the ingest edge proof Secret Manager reference',
  );
}
requireContains(
  'services/api-gateway/src/services/rtsp-auth.service.ts',
  'RTSP grant path must match the authenticated tenant stream identity',
  'RTSP publish/read tickets must reject tenantless and cross-tenant stream paths',
);
requireContains(
  'services/api-gateway/src/services/rtsp-auth.service.spec.ts',
  'rejects tenantless publish ticket paths',
  'RTSP auth tests must prove tenantless publish paths fail closed',
);
requireContains(
  'services/api-gateway/src/services/rtsp-auth.service.spec.ts',
  'rejects tenantless and cross-tenant read ticket paths',
  'RTSP auth tests must prove tenantless and cross-tenant read paths fail closed',
);
requireContains(
  'services/device-identity/src/domain/device-identity-authority.service.ts',
  'topology publish grant path tenant mismatch',
  'device publish-ticket must verify topology grant paths are tenant-qualified before signing',
);
requireContains(
  'services/device-identity/src/domain/device-identity-authority.service.spec.ts',
  'issues tenant-scoped publish tickets through the signaling owner',
  'device publish-ticket tests must prove tenant-qualified grants are sent to Signaling',
);
requireContains(
  'services/topology/src/services/ai-camera-registry.service.ts',
  'registryKey(tenantId, camera.id)',
  'AI camera registry must store tenant-qualified Redis keys and set members',
);
requireContains(
  'services/topology/src/services/ai-camera-registry.service.spec.ts',
  'writes tenant-qualified Redis keys, set members, and events',
  'AI camera registry tests must prove Redis writes are tenant-qualified',
);
requireContains(
  'services/reports/src/domains/reports/reports.service.ts',
  /return configuredRecipients\.length > 0 \? configuredRecipients : \[\];/,
  'report delivery must not fall back to global recipients when tenant settings are empty',
);
requireContains(
  'services/reports/src/domains/reports/reports.service.spec.ts',
  'rejects email delivery when tenant settings have no configured recipients',
  'reports tests must prove empty tenant recipients do not use global fallback',
);
requireContains(
  'services/alerts/src/app.service.ts',
  'object key is outside tenant scope',
  'alerts media signing must skip object keys outside tenant scope',
);
requireContains(
  'services/alerts/src/alert-idempotency.spec.ts',
  'refuses to sign snapshot media outside the alert tenant scope',
  'alerts tests must prove cross-tenant media object keys are not signed',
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
requireContains(
  'services/analytics/src/services/analytics.service.ts',
  "reason: 'missing_tenant'",
  'analytics LNPR stream ingestion must reject tenantless events before tenant inference',
);
requireContains(
  'services/analytics/src/services/analytics.service.spec.ts',
  'rejects LNPR stream detections without explicit tenant context',
  'analytics tests must prove LNPR events without tenant_id are dropped',
);
requireContains(
  'services/redis-publisher-lifecycle/src/services/redis-publisher-access.service.ts',
  'tenant:${tenantId}:${stream}',
  'Redis publisher v1 ACLs must grant tenant-scoped stream keys only',
);
requireContains(
  'services/redis-publisher-lifecycle/src/services/redis-publisher-access.service.ts',
  'tenant:${tenantId}:publisher:${username}:${stream}',
  'Redis publisher v2 ACLs must grant publisher-scoped stream keys inside the tenant',
);
requireContains(
  'services/redis-publisher-lifecycle/src/services/redis-publisher-access.service.spec.ts',
  '~tenant:demo:img:stream',
  'Redis publisher ACL tests must prove v1 stream grants are tenant-scoped',
);
requireContains(
  'services/redis-publisher-lifecycle/src/services/redis-publisher-access.service.spec.ts',
  '~tenant:demo:publisher:redis_demo_vendor_ai_writer:img:stream',
  'Redis publisher ACL tests must prove v2 stream grants are scoped to one publisher',
);
requireContains(
  'services/redis-publisher-bridge/src/redis-publisher-bridge.ts',
  "this.publishersByUsername.get(parsedStream.publisherUsername ?? '')",
  'the bridge must take v2 publisher identity from the stream key, not from the payload',
);
requireContains(
  'services/redis-publisher-bridge/src/redis-publisher-bridge.spec.ts',
  'attributes a v2 message to the publisher that owns the key prefix, not the claimed username',
  'bridge tests must prove a forged publisher_username cannot re-attribute a v2 message',
);
requireContains(
  'services/redis-publisher-bridge/src/redis-publisher-acl-sync.ts',
  'if (keyOwner && keyOwner !== username)',
  'the ACL validator must refuse a line granting one user another publisher key prefix',
);
requireContains(
  'services/redis-publisher-bridge/src/redis-publisher-acl-sync.spec.ts',
  '~tenant:demo:publisher:redis_b:img:stream',
  'ACL tests must prove user redis_a cannot be granted redis_b publisher key prefix',
);
requireContains(
  'services/redis-publisher-bridge/src/redis-publisher-acl-sync.ts',
  "return ['ACL', 'SETUSER', username, 'reset', state, passwordHash, ...keyRules, ...commandRules];",
  'ACL reconciliation must reset each managed user in the same command that rebuilds it, so a v1 to v2 cutover cannot leave the old grant live',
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
requireContains(
  'services/analytics/src/services/analytics.service.ts',
  /private resolveRegistryTenantId\(record: Record<string, unknown>, expectedTenantId = ''\)[\s\S]*if \(!recordTenantId\)[\s\S]*return '';[\s\S]*if \(expected && recordTenantId !== expected\)[\s\S]*return '';/,
  'analytics registry hydration must reject missing or mismatched topology tenantId',
);
requireNotContains(
  'services/analytics/src/services/analytics.service.ts',
  /const candidateTenantId = this\.toOptionalString\(candidate\.tenantId\) \?\? tenantId;/,
  'analytics AI topology camera fallback must not assign missing tenantId to the request tenant',
);
requireNotContains(
  'services/analytics/src/services/analytics.service.ts',
  /\(typeof (agent|zone|cam)\.tenantId === 'string' && (agent|zone|cam)\.tenantId\.trim\(\)\) \|\| fallbackTenantId\.trim\(\)/,
  'analytics topology registry hydration must not assign missing tenantId records to fallback tenants',
);
requireContains(
  'apps/web/app/web-api/live/whep/[...path]/route.ts',
  'Path must include tenants/{tenantId}/agents/{agentId}/{cameraId}',
  'browser WHEP proxy must require tenant-qualified media paths',
);
requireContains(
  'apps/web/app/web-api/live/client/whep/[...path]/route.ts',
  'Path must include tenants/{tenantId}/agents/{agentId}/{cameraId}',
  'machine WHEP proxy must require tenant-qualified media paths',
);
requireContains(
  'services/api-gateway/src/api/heartbeats/heartbeats.service.ts',
  /const sourceTenantId\s*=\s*typeof body\.tenantId === 'string'\s*\?\s*body\.tenantId\.trim\(\)\s*:\s*'';/,
  'API Gateway heartbeat ingest must derive durable tenant from body tenantId',
);
requireContains(
  'services/api-gateway/src/api/heartbeats/heartbeats.service.ts',
  /throw new UnauthorizedException\('machine telemetry tenantId is required'\)/,
  'API Gateway heartbeat ingest must reject missing machine source tenantId',
);
requireContains(
  'services/api-gateway/src/api/heartbeats/heartbeats.service.ts',
  /tenantId: sourceTenantId/,
  'API Gateway heartbeat ingest must forward source tenantId to topology',
);
requireContains(
  'services/api-gateway/src/api/live/live-state.controller.ts',
  /const sourceTenantId\s*=\s*body\.tenantId\?\.trim\(\);/,
  'API Gateway live-state ingest must derive durable tenant from body tenantId',
);
requireContains(
  'services/api-gateway/src/api/live/live-state.controller.ts',
  /throw new UnauthorizedException\(\s*'machine live-state tenantId is required'\s*,?\s*\)/,
  'API Gateway live-state ingest must reject missing machine source tenantId',
);
requireContains(
  'services/api-gateway/src/api/live/live-state.controller.ts',
  /if \(sourceTenantId !== requestTenantId\) \{[\s\S]*throw new UnauthorizedException\('machine live-state tenant mismatch'\)/,
  'API Gateway live-state ingest must reject body/request tenant mismatch',
);
requireContains(
  'services/api-gateway/src/api/live/live-state.controller.spec.ts',
  'rejects machine live-state when source tenant does not match request tenant',
  'API Gateway live-state tests must cover body/request tenant mismatch rejection',
);
requireContains(
  'services/api-gateway/src/api/live/live-state.controller.ts',
  /tenantId: sourceTenantId/,
  'API Gateway live-state ingest must forward source tenantId to topology',
);
requireContains(
  'services/device-identity/src/domain/device-identity-authority.service.ts',
  /stream\.tenantId !== tenantId[\s\S]*topology publish grant path tenant mismatch/,
  'Device Identity must reject publish grants whose tenantId differs from the device mTLS tenant',
);
requireContains(
  'services/device-identity/src/domain/device-identity-authority.service.spec.ts',
  "tenantId: 'tenant-a'",
  'Device Identity tests must cover tenant-bound publish grants',
);
requireContains(
  'services/device-identity/src/domain/device-identity-authority.service.ts',
  /requireActiveCertificate\(tenantId, 'device', deviceId\)[\s\S]*requirePublishGrantPath\(tenantId, deviceId, stream\)/,
  'device identity must bind publish grants to tenant, device certificate, and path',
);
requireContains(
  'services/analytics/src/services/operational-telemetry.service.ts',
  /private requireTenant\(value\?: string\)[\s\S]*throw new BadRequestException\('tenantId is required'\)/,
  'analytics live-state owner must reject missing tenantId',
);
requireContains(
  'services/integration-dispatcher/src/lib.mjs',
  /function deliveryStateIdentity\(subscription\)[\s\S]*tenantId[\s\S]*clientId[\s\S]*domain[\s\S]*throw new Error\('delivery state identity requires tenantId, clientId, and domain'\)/,
  'integration dispatcher delivery-state writes must require tenantId, clientId, and domain',
);
requireContains(
  'services/integration-dispatcher/src/lib.mjs',
  /states\.updateOne\(\s*deliveryStateIdentity\(subscription\)/,
  'integration dispatcher cursor writes must repeat the tenant-qualified delivery identity',
);
requireNotContains(
  'services/integration-dispatcher/src/lib.mjs',
  /updateOne\(\s*\{\s*_id:/,
  'integration dispatcher must not update delivery state by _id alone',
);
requireContains(
  'services/integration-dispatcher/src/lib.mjs',
  /pull\(\{\s*tenantId: subscription\.tenantId,/,
  'integration dispatcher topology pulls must be scoped to the subscription tenant',
);
requireContains(
  'services/analytics/src/services/tenant-index-maintenance.service.ts',
  /dropIndex\(indexName\)/,
  'analytics live-state startup must remove legacy camera-only indexes',
);
requireContains(
  'services/topology/src/domains/topology/topology.service.ts',
  /private requireTenant\(payload: InternalMessage\): string \{[\s\S]*const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
  'topology domain service must trim and reject blank tenantId at the shared boundary',
);
requireNotContains(
  'services/topology/src/domains/topology/topology.service.ts',
  /async (?:agentsHealth|liveHd)\(/,
  'Topology must not regain extracted agent-health or live-HD ownership',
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
  'services/lpr/src/domains/lpr-write.controller.ts',
  /private requireTenant\(payload: LprWritePayload\)[\s\S]*throw new BadRequestException\('tenantId is required'\)/,
  'LPR native write commands must require tenantId before appending workflow outbox records',
);
requireContains(
  'services/lpr/src/domains/lpr-read.service.ts',
  /private requireTenant\(payload: \{ tenantId\?: string \| null \}\)[\s\S]*const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
  'LPR native read service must trim and reject blank tenantId before DB reads',
);
{
  const lprReadFailure = describeLprReadTenantScopeFailure(read(LPR_READ_SERVICE_PATH));
  if (lprReadFailure) {
    issues.push(`${LPR_READ_SERVICE_PATH}: ${lprReadFailure}`);
  }
}
requireContains(
  'services/lpr/src/domains/lpr-read.service.spec.ts',
  'rejects blank tenant ids before querying native LPR read models',
  'LPR read tests must cover blank tenant rejection before DB reads',
);
requireContains(
  'services/lpr/src/domains/lpr-write.controller.ts',
  /const payloadWithoutToken = \{[\s\S]*this\.omitInternalToken\(payload\),[\s\S]*tenantId,[\s\S]*\};[\s\S]*this\.outbox\.append\(\{[\s\S]*tenantId,/,
  'LPR native write commands must persist the normalized tenant into outbox payloads and rows',
);
requireContains(
  'services/lpr/src/domains/lpr-write.controller.spec.ts',
  'rejects native write commands without tenant before outbox append',
  'LPR write tests must cover tenantless command rejection',
);
requireContains(
  'services/lpr/src/workflow/lpr-workflow.store.ts',
  /\{\s*_id:\s*event\._id,\s*tenantId,\s*status:\s*'claimed'\s*\}/,
  'LPR outbox publish/fail transitions must be tenant-qualified',
);
requireContains(
  'services/lpr/src/workflow/lpr-workflow.store.ts',
  /tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\}/,
  'LPR outbox claim queries must only claim tenant-scoped rows',
);
requireContains(
  'services/lpr/src/workflow/lpr-workflow.store.spec.ts',
  'marks claimed LPR workflow events as published with tenant-qualified identity',
  'LPR tests must cover tenant-qualified publish transitions',
);
requireContains(
  'services/lpr/src/workflow/lpr-workflow.store.spec.ts',
  'requeues failed LPR workflow events with tenant-qualified identity',
  'LPR tests must cover tenant-qualified fail transitions',
);
// Both transitions must be tenant-qualified. The filter is allowed to carry more
// than the three required keys — alerts additionally fences on claimToken, which
// is strictly stronger — so the assertion ends at `'claimed'` followed by either
// the closing brace or a further key.
requireMatchCount(
  'services/alerts/src/workflow/alerts-outbox.store.ts',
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
  'services/alerts/src/workflow/alerts-outbox.store.ts',
  /tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\}/,
  'alerts outbox claim queries must only claim tenant-scoped rows',
);
requireContains(
  'services/alerts/src/workflow/alerts-outbox.store.spec.ts',
  'marks claimed events as published with tenant-qualified identity',
  'alerts tests must cover tenant-qualified publish transitions',
);
requireContains(
  'services/alerts/src/workflow/alerts-outbox.store.spec.ts',
  'requeues failed claimed events with tenant-qualified identity',
  'alerts tests must cover tenant-qualified fail transitions',
);
requireContains(
  'services/operations-ledger/src/models/operations-ledger-outbox-event.model.ts',
  /OperationsLedgerOutboxEventSchema\.index\(\s*\{ tenantId: 1, idempotencyKey: 1 \},\s*\{ unique: true/,
  'operations-ledger outbox idempotency must be tenant-scoped',
);
requireContains(
  'services/operations-ledger/src/domain/operations-ledger-domain.service.ts',
  /const tenantId = String\(row\.tenantId \?\? ''\)\.trim\(\);[\s\S]*if \(!tenantId \|\| !id\)[\s\S]*\{ tenantId, id \}/,
  'operations-ledger replay must reject tenantless rows and tenant-qualify transitions',
);
requireContains(
  'services/operations-ledger/src/operations-ledger-audit-source.spec.mjs',
  'keeps outbox replay and dead letters tenant-idempotent',
  'operations-ledger tests must cover tenant-scoped outbox replay and dead letters',
);
requireNotContains(
  'services/operations-ledger/src/operations-ledger.service.ts',
  /analyticsCompatibilityClient/,
  'operations-ledger owner service must not delegate authority to Analytics',
);
requireContains(
  'services/operations-ledger/src/operations-ledger.service.ts',
  /INTERNAL_SERVICE_TOKEN_FILE[\s\S]*INTERNAL_SERVICE_TOKEN/,
  'operations-ledger owner service must read internal service token from CSI file before env fallback',
);
requireContains(
  'services/operations-ledger/src/operations-ledger.service.ts',
  /TENANT_REQUIRED[\s\S]*INVALID_INTERNAL_TOKEN/,
  'operations-ledger owner service must fail closed for missing tenant and invalid internal token',
);
requireContains(
  'services/operations-ledger/src/operations-ledger-source-foundation.spec.mjs',
  'owner service is local authority and has no Analytics compatibility client',
  'operations-ledger tests must cover local authority and removed Analytics delegation',
);
requireContains(
  'services/policy-audit/src/policy-audit.controller.spec.ts',
  'rejects blank tenant before policy-audit list delegation',
  'policy-audit tests must reject blank tenant before read delegation',
);
requireContains(
  'services/policy-audit/src/policy-audit.controller.spec.ts',
  'preserves tenant scoping for policy-audit list-by-action delegation',
  'policy-audit tests must cover tenant-scoped list-by-action reads',
);
requireContains(
  'services/policy-audit/src/policy-audit.controller.spec.ts',
  'preserves tenant scoping for policy-audit list-by-actions delegation',
  'policy-audit tests must cover tenant-scoped multi-action reads',
);
requireContains(
  'services/policy-audit/src/policy-audit.controller.ts',
  /requireInternalServiceToken\(payload\);[\s\S]*tenantId: requireString\(payload\.tenantId, 'tenantId'\)/,
  'policy-audit controller reads must require internal token and tenantId',
);
requireContains(
  'services/policy-audit/src/policy-audit-runtime.service.ts',
  /where tenant_id = \$1\s+order by created_at desc, id desc/,
  'policy-audit list query must be tenant-qualified',
);
requireContains(
  'services/policy-audit/src/policy-audit-runtime.service.ts',
  /where tenant_id = \$1 and action like \$2/,
  'policy-audit list-by-action query must be tenant-qualified',
);
requireContains(
  'services/policy-audit/src/policy-audit-runtime.service.ts',
  /where tenant_id = \$1 and \(\$\{conditions\}\)\$\{actorClause\}/,
  'policy-audit multi-action query must keep tenant filter before action and actor filters',
);
requireNotContains(
  'services/analytics/src/models/live-state.model.ts',
  /@Prop\(\{\s*required:\s*true,\s*unique:\s*true\s*\}\)\s*\r?\n\s*cameraId!:/,
  'live_states cameraId must not be globally unique across tenants',
);
requireContains(
  'services/analytics/src/models/live-state.model.ts',
  /LiveStateSchema\.index\(\s*\{\s*tenantId:\s*1,\s*cameraId:\s*1\s*\}[\s\S]*unique:\s*true/,
  'live_states must have tenant-scoped unique index on tenantId + cameraId',
);
requireContains(
  'services/iam/src/domain/iam.service.ts',
  /duplicateNaturalFilters[\s\S]*tenantId:\s*binding\.tenantId[\s\S]*id:\s*binding\.id[\s\S]*deleteMany\(\{\s*\$or:\s*duplicateNaturalFilters\s*\}\)/,
  'IAM duplicate legacy binding cleanup must delete natural-id duplicates with tenant-qualified filters',
);
requireNotContains(
  'services/iam/src/domain/iam.service.ts',
  /deleteMany\(\{\s*id:\s*\{\s*\$in:\s*duplicateNaturalIds/,
  'IAM duplicate legacy binding cleanup must not delete by binding id without tenantId',
);
requireContains(
  'services/iam/src/domain/iam.bindings.spec.ts',
  'dedupes legacy binding rows without deleting the same id from another tenant',
  'IAM binding tests must cover cross-tenant duplicate-id cleanup',
);
requireContains(
  'services/iam/src/domain/iam.service.ts',
  /deleteMany\(\{\s*tenantId,\s*_id:\s*\{\s*\$in:\s*ids\s*\},?\s*\}\)/,
  'IAM duplicate object-id cleanup must repeat tenantId in final delete filters',
);
requireContains(
  'services/iam/src/domain/iam.service.ts',
  // Trailing comma optional: prettier adds one as soon as the filter wraps onto its own lines.
  /deleteMany\(\{\s*tenantId:\s*binding\.tenantId,\s*_id:\s*\{\s*\$in:\s*objectIds\s*\},?\s*\}\)/,
  'IAM equivalent binding delete must repeat tenantId in final object-id delete filter',
);
requireContains(
  'services/iam/src/domain/iam.service.ts',
  /private bindingUpdateIdentity\(binding: IamPrincipalBindingEntity & \{ _id\?: unknown \}\) \{[\s\S]*throw new Error\('tenantId is required for IAM binding update'\)[\s\S]*\? \{ tenantId, _id: binding\._id \}/,
  'IAM binding maintenance updates must repeat tenantId when updating tenant-owned rows by object id',
);
requireNotContains(
  'services/iam/src/domain/iam.service.ts',
  /return binding\._id != null\s*\?\s*\{\s*_id:\s*binding\._id\s*\}/,
  'IAM binding maintenance updates must not update tenant-owned rows by _id alone',
);
requireContains(
  'services/iam/src/domain/iam.bindings.spec.ts',
  "_id: { $in: ['oid-0', 'oid-1'] }",
  'IAM binding tests must prove object-id deletes are tenant-qualified',
);
requireContains(
  'services/iam/src/domain/iam.bindings.spec.ts',
  "{ tenantId: 'tenant-a', _id: 'oid-0' }",
  'IAM binding tests must prove maintenance backfill updates are tenant-qualified',
);
requireMatchCount(
  'services/analytics/src/services/analytics-queries.service.ts',
  /findOne\(\{\s*_id:\s*session\._id,\s*tenantId\s*\}\)\.lean\(\)/g,
  3,
  'analytics LPR visit read-after-write reloads must be tenant-qualified',
);
requireNotContains(
  'services/analytics/src/services/analytics-queries.service.ts',
  /findById\(session\._id\)/,
  'analytics LPR visit read-after-write reloads must not use tenant-blind findById',
);
requireContains(
  'services/analytics/src/services/analytics-queries.service.spec.ts',
  'reloads visit-decision updates with the tenant boundary intact',
  'analytics tests must cover tenant-qualified visit-decision reloads',
);
requireContains(
  'services/analytics/src/services/analytics-queries.service.spec.ts',
  'reloads visitor-log updates with the tenant boundary intact',
  'analytics tests must cover tenant-qualified visitor-log reloads',
);
requireContains(
  'services/analytics/src/services/analytics-queries.service.spec.ts',
  'reloads authority-flag updates with the tenant boundary intact',
  'analytics tests must cover tenant-qualified authority-flag reloads',
);
requireContains(
  'services/analytics/src/services/analytics.service.ts',
  /if \(options\?\.clearExisting && !tenantId\) \{[\s\S]*throw new BadRequestException\('clearExisting rebuild requires tenantId'\)/,
  'analytics destructive LPR session rebuilds must require tenantId even when another scope is supplied',
);
requireContains(
  'services/analytics/src/services/analytics.service.ts',
  /const TENANT_OWNED_ANALYTICS_FILTER = \{\s*tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\},?\s*\}/,
  'analytics global reset must define a tenant-owned row filter',
);
requireContains(
  'services/analytics/src/services/analytics.service.ts',
  /this\.perimeterModel\.updateMany\(\s*TENANT_OWNED_ANALYTICS_FILTER,/,
  'analytics global reset must not update tenantless perimeter rows',
);
requireContains(
  'services/analytics/src/services/analytics.service.ts',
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

for (const path of [
  'services/watchlist/src/domains/watchlist/watchlist.service.ts',
  'services/recordings/src/domains/recordings/recordings.service.ts',
  'services/reports/src/domains/reports/reports.service.ts',
]) {
  requireContains(
    path,
    /const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*if \(!tenantId\) \{[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
    'tenant-scoped domain commands must trim and reject blank tenantId',
  );
}

requireMatchCount(
  'services/watchlist/src/domains/watchlist/watchlist.service.ts',
  /requireInternalServiceToken\(payload\);\s*\r?\n\s*const tenantId = this\.requireTenant\(payload\);/g,
  11,
  'every watchlist RPC method must require internal token and tenantId',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /return `tenant:\$\{tenantId\}:\$\{key\}`;/,
  'watchlist Redis keys must be tenant-prefixed',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /findOne\(\{\s*tenantId,\s*personId: id\s*\}\)/,
  'watchlist person reads must use tenantId + personId',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /updateOne\(\s*\{\s*tenantId,\s*personId: person\.id\s*\}/,
  'watchlist person authority upserts must be tenant-qualified',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /deleteOne\(\{\s*tenantId,\s*personId\s*\}\)/,
  'watchlist person authority deletes must be tenant-qualified',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /deleteMany\(\{\s*tenantId,\s*personId\s*\}\)/,
  'watchlist match pruning must be tenant-qualified',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /updateOne\(\s*\{\s*tenantId,\s*matchId: match\.id\s*\}/,
  'watchlist match authority upserts must be tenant-qualified',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /findOne\(\{\s*tenantId,\s*policyKey: 'watchlist_match'\s*\}\)/,
  'watchlist policy reads must be tenant/policy-scoped',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /findOneAndUpdate\(\s*\{\s*tenantId,\s*policyKey: 'watchlist_match'\s*\}/,
  'watchlist policy writes must be tenant/policy-scoped',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /findOne\(\{\s*tenantId,\s*clientId\s*\}\)/,
  'watchlist sync config reads must be tenant/client-scoped',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /updateOne\(\s*\{\s*tenantId,\s*clientId\s*\}/,
  'watchlist sync config writes must be tenant/client-scoped',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /objectKey\.startsWith\(`tenant\/\$\{tenantSegment\}\/watchlist\/\$\{personSegment\}\/`\)/,
  'watchlist durable GCS references must stay under tenant/person prefix',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /listSubscribers\(tenantId: string\)[\s\S]*\.find\(\{ tenantId \}\)/,
  'watchlist subscriber reads must be tenant-qualified',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /addSubscriber\(tenantId: string[\s\S]*updateOne\(\s*\{\s*tenantId,\s*subscriberId: this\.subscriberId\(subscriber\)\s*\}/,
  'watchlist subscriber upserts must be tenant-qualified',
);
requireContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /private subscriberKey\(tenantId: string\)[\s\S]*return this\.tenantKey\(tenantId, SUBSCRIBER_KEY\);/,
  'watchlist Redis subscriber fallback must use tenant-prefixed keys',
);
requireContains(
  'services/watchlist/src/services/watchlist.service.ts',
  /private async withSignedAttachments\(\s*people: WatchlistPerson\[\],\s*tenantId: string,?\s*\)/,
  'watchlist read-time attachment signing must require the caller tenantId',
);
requireContains(
  'services/watchlist/src/services/watchlist.service.ts',
  /signingBucket !== bucket[\s\S]*!this\.isAllowedWatchlistObjectKey\(key, tenantId, personId\)/,
  'watchlist read-time attachment signing must reject unexpected buckets and cross-tenant object keys',
);
requireContains(
  'services/watchlist/src/services/watchlist.service.ts',
  /await this\.withSignedAttachments\(rawPeople, tenantId\)/,
  'watchlist list responses must sign attachments under the requested tenant only',
);
requireContains(
  'services/watchlist/src/services/watchlist.service.spec.ts',
  'does not sign persisted attachments outside the requested tenant and person scope',
  'watchlist tests must prove persisted cross-tenant attachment keys are not signed on read',
);
requireNotContains(
  'services/watchlist/src/services/watchlist.store.ts',
  /findById\(|findOne\(\{\s*personId|updateOne\(\{\s*personId|deleteOne\(\{\s*personId|deleteMany\(\{\s*personId/,
  'watchlist store must not access tenant-owned rows by natural id alone',
);
for (const [path, idField] of [
  ['services/watchlist/src/models/watchlist-person.model.ts', 'personId'],
  ['services/watchlist/src/models/watchlist-match.model.ts', 'matchId'],
  ['services/watchlist/src/models/watchlist-policy.model.ts', 'policyKey'],
  ['services/watchlist/src/models/watchlist-subscriber.model.ts', 'subscriberId'],
  ['services/watchlist/src/models/watchlist-sync-config.model.ts', 'clientId'],
]) {
  requireContains(
    path,
    new RegExp(
      `\\.index\\(\\s*\\{\\s*tenantId:\\s*1,\\s*${idField}:\\s*1\\s*\\}[\\s\\S]*unique:\\s*true`,
    ),
    'watchlist authority rows must have tenant-scoped unique indexes',
  );
}

requireContains(
  'services/recordings/src/services/recordings.service.ts',
  /const normalizedTenantId = this\.requireTenantId\([\s\S]*recording ingest/,
  'recording ingest must normalize and require tenantId',
);
requireContains(
  'services/recordings/src/services/recordings.service.ts',
  /const tenantScopedObjectKey = this\.requireTenantScopedObjectKey\(/,
  'recording ingest must require tenant-scoped media object keys',
);
requireContains(
  'services/recordings/src/services/recordings.service.ts',
  /this\.assertPublicUrlMatchesObject\(/,
  'recording public URLs must be checked against the same tenant-scoped object',
);
requireContains(
  'services/recordings/src/services/recordings.service.ts',
  /cleaned\.startsWith\(`tenants\/\$\{normalizedTenantId\}\/`\)/,
  'recording media keys must allow canonical tenants/<tenantId>/ prefix',
);
requireContains(
  'services/recordings/src/services/recordings.service.ts',
  /cleaned\.startsWith\(`\$\{normalizedTenantId\}\/`\)/,
  'recording media keys must allow tenant cell prefix only for the authenticated tenant',
);
requireContains(
  'services/recordings/src/services/recordings.service.spec.ts',
  'rejects recording ingest when the object key belongs outside the tenant scope',
  'recordings tests must cover cross-tenant object key rejection',
);
requireContains(
  'services/recordings/src/services/recordings.service.spec.ts',
  'rejects recording ingest when publicUrl points at another object',
  'recordings tests must cover cross-tenant publicUrl rejection',
);
requireContains(
  'services/recordings/src/services/recordings.service.spec.ts',
  'rejects signing when storage resolution returns an object outside tenant scope',
  'recordings tests must cover storage resolver cross-tenant key rejection',
);
requireContains(
  'services/recordings/src/services/recordings.service.spec.ts',
  'rejects deletion when storage resolution returns an object outside tenant scope',
  'recordings tests must cover storage resolver cross-tenant key rejection before delete',
);
requireContains(
  'services/recordings/src/services/recordings.service.spec.ts',
  'redacts historical list/get media metadata when the stored key is outside tenant scope',
  'recordings tests must prove list/get responses do not leak cross-tenant media keys',
);
requireMatchCount(
  'services/recordings/src/services/recordings.service.ts',
  /await this\.resolveTenantScopedStorageObjectKey\(/g,
  4,
  'recording sign, media metadata, thumbnail metadata, and delete paths must use tenant-scoped storage key resolution',
);
requireContains(
  'services/recordings/src/services/recordings.service.ts',
  /const resolvedObjectKey = await this\.storage\.resolveObjectKey\(bucket, objectKey\);[\s\S]*return this\.requireTenantScopedObjectKey\(tenantId, bucket, resolvedObjectKey, label\);/,
  'recording storage-resolved object keys must be tenant-scoped before signing or deleting',
);
requireNotContains(
  'services/recordings/src/services/recordings.service.ts',
  /publicUrl\s*=\s*dto\.media\.publicUrl\s*\?\?/,
  'recording ingest must not blindly persist caller-supplied publicUrl',
);
requireNotContains(
  'services/recordings/src/services/recordings.service.ts',
  /if \(!signed && record\.publicUrl\) \{\s*signed =/s,
  'recording signed URL fallback must not return persisted publicUrl without tenant object validation',
);

// Scheduled tenant enumeration moved off the agent collection onto the deploy-validated
// REPORT_TENANT_CATALOG_JSON. These three rules keep the same guarantee at the new source:
// the list is the catalog, nothing rediscovers tenants from data, and blank ids never enter it.
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const tenants = this\.resolveTenantIdsFromReportCatalog\(\);/,
  'scheduled reports must enumerate tenants only from the deployed report catalog',
);
requireNotContains(
  'services/reports/src/services/reports.service.ts',
  /\.distinct\(\s*'tenantId'/,
  'scheduled reports must not rediscover tenants by sweeping the agent collection',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const normalizedTenant = normalizeReportIdentityField\(tenantId\);[\s\S]{0,240}?if \(!normalizedTenant[\s\S]{0,240}?continue;/,
  'scheduled reports must enumerate only non-empty tenant ids',
);
requireNotContains(
  'services/reports/src/services/reports.service.ts',
  /const recipients = legacyFallback\s*\?\s*undefined\s*:/,
  'scheduled reports must not re-enable global recipient fallback for tenant delivery',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /if \(!tenantId\.trim\(\)\) \{[\s\S]*throw new Error\('tenantId is required for report generation'\)/,
  'report generation must reject blank tenantId',
);
requireContains(
  'services/reports/src/services/report-settings.service.ts',
  /findOneAndUpdate\(\s*\{\s*tenantId\s*\}/,
  'report settings writes must be tenant-qualified',
);
requireContains(
  'services/reports/src/services/storage.service.ts',
  /return `\$\{cleanedPrefix\}\/\$\{sanitizeSegment\(tenantId, 'tenant'\)\}\//,
  'report storage object keys must include tenant segment',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const tenantFilter = \{ tenantId \};[\s\S]*this\.occupancyModel[\s\S]*\.find\(\{ \.\.\.tenantFilter, \.\.\.occupancyMatch/,
  'report template occupancy reads must apply tenantFilter',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const alerts = await this\.alertModel[\s\S]*\.find\(\{ \.\.\.tenantFilter, \.\.\.alertMatch/,
  'report template alert reads must apply tenantFilter',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const liveStates = await this\.liveStateModel[\s\S]*\.find\(site === 'all' \? \{ tenantId \} : \{ tenantId, cameraId: \{ \$in: cameraIds \} \}\)/,
  'report template live-state reads must be tenant-qualified',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const footfallEvents = await this\.perimeterEventModel[\s\S]*\.find\(\{[\s\S]*tenantId,[\s\S]*type: 'footfall'/,
  'report analytics footfall event reads must be tenant-qualified',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const perimeterEvents = await this\.perimeterEventModel[\s\S]*\.find\(\{[\s\S]*tenantId,[\s\S]*type: 'perimeter'/,
  'report analytics perimeter event reads must be tenant-qualified',
);
requireContains(
  'services/reports/src/services/reports.service.ts',
  /const recordingMatch =[\s\S]*\? \{ tenantId, tStart: \{ \$gte: from \}, tEnd: \{ \$lte: to \} \}/,
  'report aggregate recording reads must be tenant-qualified',
);

// Forensics rules: every span is tempered to stop at the method's closing brace
// (`\n  }`) so a clause cannot be satisfied from a sibling method under repo
// formatting — the pre-2026-08-05 greedy [\s\S]* spans passed startSearch by
// bleeding into bindVerifiedContext's own body, pinning nothing (fail-open,
// RCA class 3). The temper is lexical, not an AST boundary: deliberately
// crafted code (clause inside a nested arrow or template literal) can still
// slip it — full closure is the AST-gate rewrite tracked in
// logs/2026-08-05-l10-tenant-isolation-gate-repair.md.
requireContains(
  'services/forensics/src/domains/forensics/forensics.service.ts',
  /async startSearch\(\s*payload: StartSearchMessage,?\s*\)(?:(?!\n  \})[\s\S])*expectedPurpose: 'forensics\.searches\.start'(?:(?!\n  \})[\s\S])*const \{ tenantId, principal \} = this\.bindVerifiedContext\(payload, claims\)/,
  'forensics search start must authenticate purpose and tenant',
);
requireContains(
  'services/forensics/src/domains/forensics/forensics.service.ts',
  /async getSearch\(\s*payload: SearchLookupMessage,?\s*\)(?:(?!\n  \})[\s\S])*expectedPurpose: 'forensics\.searches\.get'(?:(?!\n  \})[\s\S])*const \{ tenantId, principal \} = this\.bindVerifiedContext\(payload, claims\)(?:(?!\n  \})[\s\S])*this\.store\.getSearch\(tenantId, searchId\)/,
  'forensics search reads must use authenticated tenant',
);
requireContains(
  'services/forensics/src/domains/forensics/forensics.service.ts',
  /async ingestCallback\(\s*payload: CallbackMessage,?\s*\)(?:(?!\n  \})[\s\S])*expectedPurpose: 'forensics\.callbacks\.ingest'(?:(?!\n  \})[\s\S])*const \{ tenantId, principal \} = this\.bindVerifiedContext\(payload, claims\)(?:(?!\n  \})[\s\S])*this\.store\.getSearch\(tenantId, body\.searchId\)/,
  'forensics callbacks must load searches by authenticated tenant',
);
requireContains(
  'services/forensics/src/services/forensics.store.ts',
  /WHERE forensics_searches\.tenant_id = EXCLUDED\.tenant_id\s*RETURNING tenant_id/,
  'forensics search upsert must fail closed on cross-tenant id collision',
);
requireContains(
  'services/forensics/src/services/forensics.store.ts',
  /DELETE FROM forensics_results WHERE tenant_id = \$1 AND search_id = \$2/,
  'forensics result replacement must be tenant-qualified',
);
requireContains(
  'services/forensics/src/services/forensics.store.ts',
  /WHERE forensics_callback_events\.tenant_id = EXCLUDED\.tenant_id\s*RETURNING event_id/,
  'forensics callback dedupe must be tenant-qualified',
);
requireContains(
  'services/forensics/src/orchestrator/forensics-outbox.store.ts',
  /WHERE outbox_id = \$1\s+AND tenant_id = \$3\s+AND search_id = \$4\s+AND task_id = \$5/,
  'forensics dispatch accepted transitions must be tenant/search/task-qualified',
);
requireContains(
  'services/forensics/src/orchestrator/forensics-outbox.store.ts',
  /WHERE outbox_id = \$1\s+AND tenant_id = \$4\s+AND search_id = \$5\s+AND task_id = \$6/,
  'forensics dispatch retry/dead transitions must be tenant/search/task-qualified',
);
requireContains(
  'services/forensics/src/domains/forensics/forensics.service.ts',
  /const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*if \(!tenantId\)/,
  'forensics domain service must trim and reject blank tenantId at the boundary',
);
requireContains(
  'services/forensics/src/services/forensics.service.spec.ts',
  'rejects blank tenant ids before forensics search start persistence',
  'forensics tests must prove blank tenant ids are rejected before persistence',
);
requirePathAbsent(
  'services/forensics/src/persistence/forensics-repository.ts',
  'inactive forensics repository contains tenant-blind legacy SQL and must not remain build-visible',
);

const tenantOwnedProjectionFiles = [
  'services/alerts/src/models/agent.model.ts',
  'services/alerts/src/models/camera.model.ts',
  'services/alerts/src/models/zone.model.ts',
  'services/analytics/src/models/agent.model.ts',
  'services/analytics/src/models/camera.model.ts',
  'services/analytics/src/models/zone.model.ts',
  'services/reports/src/models/agent.model.ts',
];
for (const path of tenantOwnedProjectionFiles) {
  requireNotContains(
    path,
    /@Prop\(\{\s*required:\s*true,\s*unique:\s*true\s*\}\)\s*\r?\n\s*id!:/,
    'tenant-owned projection id must not be globally unique across tenants',
  );
  requireContains(
    path,
    /\.index\(\s*\{\s*tenantId:\s*1,\s*id:\s*1\s*\}[\s\S]*unique:\s*true/,
    'tenant-owned projection id must have tenant-scoped unique index on tenantId + id',
  );
}

for (const path of [
  'services/alerts/src/services/tenant-index-maintenance.service.ts',
  'services/analytics/src/services/tenant-index-maintenance.service.ts',
  'services/reports/src/services/tenant-index-maintenance.service.ts',
]) {
  requireContains(
    path,
    /dropIndex\(indexName\)/,
    'service startup must remove legacy one-field global indexes',
  );
  requireContains(path, /createIndex\(/, 'service startup must create replacement indexes');
  requireContains(path, /tenantId_1_/, 'replacement indexes must be tenant-scoped');
}

requireNotContains(
  'services/operations-ledger/src/models/operations-ingestion-checkpoint.model.ts',
  /@Prop\(\{\s*required:\s*true,\s*unique:\s*true\s*\}\)\s*\r?\n\s*idempotencyKey!:/,
  'analytics idempotencyKey must not be globally unique across tenants',
);
requireContains(
  'services/operations-ledger/src/models/operations-ingestion-checkpoint.model.ts',
  /OperationsIngestionCheckpointSchema\.index\(\s*\{\s*tenantId:\s*1,\s*idempotencyKey:\s*1\s*\}[\s\S]*unique:\s*true/,
  'analytics idempotencyKey must have tenant-scoped unique index on tenantId + idempotencyKey',
);
requireNotContains(
  'services/reports/src/models/livestate.model.ts',
  /@Prop\(\{\s*required:\s*true,\s*unique:\s*true\s*\}\)\s*\r?\n\s*cameraId!:/,
  'reports live_states cameraId must not be globally unique across tenants',
);
requireContains(
  'services/reports/src/models/livestate.model.ts',
  /LiveStateSchema\.index\(\s*\{\s*tenantId:\s*1,\s*cameraId:\s*1\s*\}[\s\S]*unique:\s*true/,
  'reports live_states must have tenant-scoped unique index on tenantId + cameraId',
);
for (const path of [
  'deploy/k8s/base/platform-core/topology-service/configmap.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
]) {
  requireContains(
    path,
    'DEVICE_MAPPING_MODE: enforce',
    'topology must run device mapping in enforce mode',
  );
  requireContains(path, "DEVICE_ID_REQUIRED: 'true'", 'topology must require device identity');
  requireContains(
    path,
    "DEVICE_TRUST_USER_PROPERTY_ONLY: 'true'",
    'topology must trust broker-sourced MQTT user properties over JSON body deviceId',
  );
}

for (const path of [
  'deploy/k8s/base/live-video/vernemq/workload.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
]) {
  requireContains(
    path,
    "connectivity.veyviz.com/raw-mqtt-public: 'false'",
    'MQTT broker must not expose raw public MQTT',
  );
  requireContains(
    path,
    'DOCKER_VERNEMQ_LISTENER__TCP__DEFAULT: 127.0.0.1:0',
    'VerneMQ unauthenticated TCP listener must be disabled',
  );
  requireContains(
    path,
    "DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__REQUIRE_CERTIFICATE: 'on'",
    'VerneMQ public MQTT listener must require client certificates',
  );
  requireContains(
    path,
    "DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__USE_IDENTITY_AS_USERNAME: 'on'",
    'VerneMQ public MQTT listener must derive username from client certificate identity',
  );
  requireContains(
    path,
    "DOCKER_VERNEMQ_PLUGINS__VMQ_ACL: 'on'",
    'VerneMQ ACL plugin must remain enabled',
  );
  requireContains(
    path,
    'DOCKER_VERNEMQ_VMQ_ACL__ACL_FILE: /vernemq/etc/runtime-config/vmq.acl',
    'VerneMQ must use generated tenant ACL file',
  );
}

requireContains(
  'deploy/k8s/base/live-video/mediamtx/workload.yaml',
  "connectivity.veyviz.com/raw-rtsp-public: 'false'",
  'MediaMTX raw RTSP/API service must remain private',
);
requireContains(
  'deploy/k8s/base/live-video/mediamtx/workload.yaml',
  /kind: Service[\s\S]*name: mediamtx[\s\S]*type: ClusterIP[\s\S]*name: control-api[\s\S]*port: 9997/,
  'MediaMTX control API must remain ClusterIP-only',
);
requireNotContains(
  'deploy/k8s/base/live-video/mediamtx/workload.yaml',
  /cloud\.google\.com\/neg|type: LoadBalancer/,
  'MediaMTX must not be exposed through GKE NEG or LoadBalancer',
);

// Tenancy is the platform control plane: one store holds every tenant, and every command on it
// is platform-scope. An unguarded handler or a raw provisioning payload here is a cross-tenant
// breach, not a service-local bug, so the structure is pinned rather than reviewed by eye.
//
// Codex round 2: this used to pin `tenancy-command.controller.ts` by name, so the
// `tenancy.tenant.create` WI-3 will add could land in a NEW controller file with no guard and
// pass. The scan is over every `.ts` under `services/tenancy/src`.
//
// Codex round 7: the guard half of that scan LEFT THIS FILE. It is now
// `tools/security/tenancy-guard-provenance.mjs`, which decides guard provenance with the
// TypeScript checker instead of with string matching, and `tenancy-command.controller.spec.ts`
// calls the same module rather than carrying a hand-copy of it. Five rounds produced five ways to
// satisfy the string rule with a guard that verifies nothing — the fifth being
// `const TenantScopedCommandGuard = class { canActivate() { return true; } }` in a nested scope,
// which the round-6 named-class refusal could not see. That module's header is the record of all
// five and of what the replacement costs.
issues.push(...findTenancyGuardCoverageIssues({ root }));

// ---------------------------------------------------------------------------------------------
// A deliberately small TypeScript reader, used by the tenant-operation field allowlist below:
// which class encloses a decorator, and which fields a class body declares.
//
// IT NO LONGER DECIDES GUARD PROVENANCE — that moved to the checker (see above). What is left is
// the `@Prop` field allowlist on `tenant-operation.model.ts`, one file with no imports to follow
// and no identifier to resolve, where "which names does this class body declare" is the whole
// question and a lexer answers it exactly.
//
// Codex round 3: the previous versions parsed raw lines and attributed each declaration to the
// NEAREST PRECEDING `class` keyword, so a block-commented decoy class captured everything after
// it. Comment and literal bodies are blanked in place instead, and every boundary is found by
// brace/paren balance rather than by proximity.
// ---------------------------------------------------------------------------------------------

// THREAT MODEL of the reader below, written down once so the next round does not re-litigate it.
//
// It defends against ACCIDENTAL regression and CASUAL mistakes in ONE file: a decoy class left
// inside a block comment, a brace inside a string, a regex character class full of braces. It is
// not a TypeScript parser. That was a real limit while it also decided guard provenance — the
// question there was "which declaration does this identifier bind to", which no lexer can answer,
// and five rounds of bypasses proved it; that question now goes to the checker in
// `tenancy-guard-provenance.mjs`. The question LEFT here is "which names does this class body
// declare in `tenant-operation.model.ts`", which is lexical, has no imports to follow and no
// identifier to resolve, so a lexer answers it exactly.
//
// The backstop for a determined committer is unchanged and is not this file: `PlatformCommandGuard`
// refuses a non-platform caller on the wire, and `tenant.model.spec.ts` asserts the COMPILED schema
// paths mongo actually sees. This gate's job is to name the offending line at gate time.

/**
 * `/` opens a regex literal only where a value may start, never after one has ended. The decision
 * is made on the previous significant TOKEN, not the previous character: `return /[{]/` is a regex
 * and `count / 2` is a division, and both are preceded by a letter.
 */
const REGEX_AFTER_KEYWORD = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
]);
const REGEX_AFTER_PUNCTUATION = new Set([
  '',
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '<',
  // NOT '>' alone: after a generic close or comparison (`Box<number> / scale(...)`) a `/` is
  // division, and reading it as a regex swallowed a real `{` and ended the class early - a false
  // RED on legitimate code (Codex round 5). The arrow `=>` is tracked as its own two-char token
  // below and DOES permit a regex (`x => /re/.test(x)`).
  '=>',
  '~',
  '^',
]);
const IDENTIFIER_START = /[A-Za-z_$]/;
const IDENTIFIER_PART = /[\w$]/;

function regexMayFollow(token) {
  return IDENTIFIER_START.test(token)
    ? REGEX_AFTER_KEYWORD.has(token)
    : REGEX_AFTER_PUNCTUATION.has(token);
}

/**
 * Two views of one file, code unit for code unit the same length so an offset found in either is
 * valid in both. `code` blanks comment bodies. `structure` additionally blanks string, template
 * and regex bodies, so a brace or paren inside a literal cannot move a class or decorator
 * boundary.
 *
 * Indexing is by UTF-16 code unit throughout - `source[i]` and `source.split('')`. `[...source]`
 * iterates CODE POINTS, so a single astral character anywhere in the file (one emoji in one
 * string) made every blank after it land a position early and left real braces visible.
 */
function blankLiterals(source) {
  const code = source.split('');
  const structure = source.split('');
  const blankBoth = (index) => {
    if (source[index] !== '\n') {
      code[index] = ' ';
      structure[index] = ' ';
    }
  };
  const blankStructure = (index) => {
    if (source[index] !== '\n') structure[index] = ' ';
  };
  const blankEscape = (index) => {
    blankStructure(index);
    if (index + 1 < source.length) blankStructure(index + 1);
  };

  let previousToken = '';

  /**
   * A `'` or `"` literal cannot span a line, so an unterminated one - the shape a quote inside an
   * unrecognised regex would produce - resets at the newline instead of eating the rest of the
   * file. Returns the index of whichever ended it.
   */
  function scanQuoted(open, quote) {
    let index = open + 1;
    for (; index < source.length; index += 1) {
      const char = source[index];
      if (char === '\\') {
        blankEscape(index);
        index += 1;
        continue;
      }
      if (char === quote || char === '\n') return index;
      blankStructure(index);
    }
    return index;
  }

  /** A regex literal body, character-class aware. Cannot span a line either. */
  function scanRegex(open) {
    let inClass = false;
    let index = open + 1;
    for (; index < source.length; index += 1) {
      const char = source[index];
      if (char === '\\') {
        blankEscape(index);
        index += 1;
        continue;
      }
      if (char === '\n') return index;
      if (char === '[') inClass = true;
      else if (char === ']') inClass = false;
      else if (char === '/' && !inClass) return index;
      blankStructure(index);
    }
    return index;
  }

  /**
   * A template literal, `${}` aware. Inside an interpolation you are back in CODE - where a
   * backtick opens another template, to any depth - so the interpolation is handed back to
   * `scanCode`. Its braces are left visible because an interpolation's braces are balanced; only
   * the literal text between them is blanked. Returns the index of the closing backtick.
   */
  function scanTemplate(open) {
    let index = open + 1;
    for (; index < source.length; index += 1) {
      const char = source[index];
      if (char === '\\') {
        blankEscape(index);
        index += 1;
        continue;
      }
      if (char === '`') return index;
      if (char === '$' && source[index + 1] === '{') {
        index = scanCode(index + 2, true);
        continue;
      }
      blankStructure(index);
    }
    return index;
  }

  /**
   * Code from `from`. With `untilCloseBrace` set, stops at the `}` closing the `${` we are inside
   * and returns its index; otherwise it runs to the end of the source.
   */
  function scanCode(from, untilCloseBrace) {
    let depth = 0;
    let index = from;
    for (; index < source.length; index += 1) {
      const char = source[index];
      const next = source[index + 1];

      if (char === '/' && next === '/') {
        while (index < source.length && source[index] !== '\n') blankBoth(index++);
        continue;
      }
      if (char === '/' && next === '*') {
        const end = source.indexOf('*/', index + 2);
        const stop = end === -1 ? source.length : end + 2;
        for (; index < stop; index += 1) blankBoth(index);
        index -= 1;
        continue;
      }
      if (char === "'" || char === '"') {
        index = scanQuoted(index, char);
        previousToken = char;
        continue;
      }
      if (char === '`') {
        index = scanTemplate(index);
        previousToken = '`';
        continue;
      }
      if (char === '/' && regexMayFollow(previousToken)) {
        index = scanRegex(index);
        previousToken = '/';
        continue;
      }
      if (IDENTIFIER_START.test(char)) {
        let end = index + 1;
        while (end < source.length && IDENTIFIER_PART.test(source[end])) end += 1;
        previousToken = source.slice(index, end);
        index = end - 1;
        continue;
      }
      if (char === '{') depth += 1;
      else if (char === '}') {
        if (untilCloseBrace && depth === 0) return index;
        depth -= 1;
      }
      if (!/\s/.test(char)) {
        // `=>` is one token: the arrow permits a following regex, a bare `>` (generic close,
        // comparison) does not.
        previousToken = char === '>' && previousToken === '=' ? '=>' : char;
      }
    }
    return index;
  }

  scanCode(0, false);
  return { code: code.join(''), structure: structure.join('') };
}

/** Index of the delimiter closing the one at `openIndex`, or -1. */
function balancedEnd(text, openIndex, open, close) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === open) depth += 1;
    else if (text[index] === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

const CLASS_DECLARATION =
  /\b(?:(?:export|default|abstract|declare)\s+)*class\s+([A-Za-z_$][\w$]*)/g;

/**
 * Every class body in one file, found by brace balance over the literal-blanked view.
 *
 * Codex round 8, LOW: this used to ALSO scan decorators and attribute each one to the class it
 * preceded, and return that attribution. Nothing read it. The attribution existed to decide guard
 * provenance, that question moved to the TypeScript checker in round 7 (see
 * `tenancy-guard-provenance.mjs`), and the code was left behind — where the next reader would
 * reasonably take it for enforced behaviour and reason about a rule that is not running. It is
 * deleted rather than commented, and the ONE thing it still contributed, an `unbalanced
 * @Decorator( ... )` report, is covered where it is actually consumed: `stripLeadingDecorators`
 * returns `null` on an unbalanced decorator inside a class body, and its caller reports it.
 *
 * The sole consumer is the `@Prop` field allowlist on `tenant-operation.model.ts`, which asks only
 * "which names does this class body declare".
 */
function readClasses(path, source) {
  const { code, structure } = blankLiterals(source);
  const problems = [];

  const classes = [];
  for (const match of structure.matchAll(CLASS_DECLARATION)) {
    const index = match.index ?? 0;
    const brace = structure.indexOf('{', index + match[0].length);
    const close = brace === -1 ? -1 : balancedEnd(structure, brace, '{', '}');
    if (close === -1) {
      problems.push(`${path}: could not read the body of class ${match[1]}`);
      continue;
    }
    classes.push({ name: match[1], body: code.slice(brace + 1, close) });
  }

  return { classes, problems };
}

requireContains(
  'services/tenancy/src/platform-command.guard.ts',
  /requireInternalServiceToken\([\s\S]*?requirePlatformScope\(/,
  'the tenancy controller guard must check the internal token before the platform scope',
);
// The same pin on the OTHER accepted class-level guard, which had none. These two pins are what
// the provenance check CANNOT replace: it proves the decorator resolves to the class declared in
// this file, and that class's body could still be emptied with every other gate green. Provenance
// answers "is this the real guard"; these answer "does the real guard still check anything".
requireContains(
  'services/tenancy/src/tenant-scoped-command.guard.ts',
  /requireInternalServiceToken\([\s\S]*?refusePlatformScope\(/,
  'the tenant-scoped controller guard must check the internal token before refusing platform scope',
);
requireContains(
  'services/tenancy/src/tenancy.service.ts',
  "platformScopeRequired: 'tenancy_platform_scope_required'",
  'tenancy must keep a stable platform-scope refusal code that callers branch on',
);
requireContains(
  'services/tenancy/src/config/mongo.module.ts',
  "export const TENANCY_DATABASE = 'veyviz_tenancy'",
  'tenancy must name veyviz_tenancy as the only database it is the authority for',
);
requireContains(
  'services/tenancy/src/config/mongo.module.ts',
  /authority\.dbName !== TENANCY_DATABASE/,
  'tenancy must refuse to start against any database but its own authority',
);
requireContains(
  'services/tenancy/src/models/tenant.model.ts',
  /match: TENANT_ID_PATTERN/,
  'tenant aggregate id must be validated as a UUID before it becomes canonical identity',
);
requireContains(
  'services/tenancy/src/models/tenant.model.ts',
  /match: TENANT_SLUG_PATTERN/,
  'tenant slug must be validated to a DNS/realm-safe form before it becomes a realm string',
);
requireContains(
  'services/tenancy/src/models/tenant-operation.model.ts',
  /TenantOperationSchema\.index\(\s*\{\s*tenantId:\s*1,\s*operationType:\s*1,\s*idempotencyKey:\s*1\s*\}[\s\S]*unique:\s*true/,
  'tenant operations must be keyed uniquely per tenant, not globally by idempotency key',
);
// A field allowlist, not a keyword blocklist: the cross-tenant operation store may carry only
// the reviewed WI-3 timeline fields. A new property - a provisioning payload, a credential, a
// copy of tenant data - turns this red and has to be argued for here.
//
// Codex round 2: the previous version was one line-shaped regex keyed on a two-space indent and a
// bare identifier, so `public provisioningPayload!: unknown`, `readonly provisioningPayload: X`,
// `'provisioning-payload': X` and a second declaration on an already-matched line all slipped
// past it. Class bodies are now parsed: decorators are removed by balanced parens, declarations
// are split on `;`, and every property name found - modifier-prefixed, quoted or computed - has
// to be on the list. A fragment this parser cannot read is reported rather than skipped.
//
// Codex round 3: source text is the WEAKER of the two layers and is no longer the only one. A
// valid semicolonless declaration hides the field on the next line from the `;` split (and
// `// prettier-ignore` keeps that form through formatting), so the authority is now the RUNTIME
// schema - `tenant.model.spec.ts` asserts `Object.keys(TenantOperationSchema.paths)` against this
// same reviewed list, which is what Mongo actually sees and is immune to source formatting. This
// source scan stays because it names the offending field at gate time rather than at test time.
const TENANT_OPERATION_FIELDS = new Set([
  'schemaVersion',
  'operationId',
  'tenantId',
  'idempotencyKey',
  'operationType',
  // A one-way digest of the create request's identity-bearing fields, not the fields. It is what
  // makes "same idempotency key" checkable instead of merely asserted by the caller; the values
  // are not recoverable from it, which is why it may live in the cross-tenant store.
  'requestFingerprint',
  'desiredRevision',
  'state',
  'currentStep',
  'stepResults',
  'attemptCount',
  'nextAttemptAt',
  'failureCode',
  'failureDetailSafe',
  'compensationState',
  'claimOwner',
  'claimExpiresAt',
  'actorId',
  // The retry audit, argued for here as this list requires. `retriedBy` is a platform OPERATOR's
  // subject claim, taken from a verified operator assertion and never from a payload — the same
  // provenance and the same privacy class as `actorId`, which has been on this list since WI-3. It
  // is added BESIDE `actorId` rather than reusing it because overwriting `actorId` on a retry would
  // erase the only durable record of who authorised the operation in the first place. `retryCount`
  // is an integer and `retriedAt` is a timestamp: no payload, no credential, no customer data.
  'retriedBy',
  'retriedAt',
  'retryCount',
  // The operator's own sentence about the re-drive. Same class as `reason` one line down, which this
  // list has always carried: a bounded free-text OPERATOR string, never a customer's words. It is a
  // separate field because overwriting `reason` on a retry would erase why the operation was opened.
  'retryReason',
  // The acceptance audit for a verification that could not be completed, argued for here as this list
  // requires. `verificationAcceptedBy` is a platform OPERATOR's subject claim out of a verified
  // assertion — the same provenance as `actorId` and `retriedBy` — `...At` is a timestamp, and
  // `...Reason` is that operator's own bounded sentence. No payload, no credential, no customer data.
  'verificationAcceptedBy',
  'verificationAcceptedAt',
  'verificationAcceptedReason',
  'reason',
  'traceId',
  'evidenceRefs',
  'step',
  'startedAt',
  'completedAt',
  'detailSafe',
]);

const PROPERTY_DECLARATION =
  /^(?:(?:public|private|protected|readonly|static|declare|override|abstract|accessor)\s+)*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`|[A-Za-z_$][\w$]*|\d+)\s*[!?]?\s*[:=]/;

/** Strips `@Decorator(...)` prefixes, counting parens, so a decorator argument cannot hide a field. */
function stripLeadingDecorators(fragment) {
  let text = fragment.trim();
  while (text.startsWith('@')) {
    const open = text.indexOf('(');
    const firstBreak = text.search(/\s/);
    if (open === -1 || (firstBreak !== -1 && firstBreak < open)) {
      // Bare decorator, e.g. `@Injectable`.
      text = firstBreak === -1 ? '' : text.slice(firstBreak).trim();
      continue;
    }
    let depth = 0;
    let index = open;
    for (; index < text.length; index += 1) {
      if (text[index] === '(') depth += 1;
      else if (text[index] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (index >= text.length) return null;
    text = text.slice(index + 1).trim();
  }
  return text;
}

function checkTenantOperationFieldAllowlist() {
  const path = 'services/tenancy/src/models/tenant-operation.model.ts';
  const { classes, problems } = readClasses(path, read(path));
  issues.push(...problems);

  const classesSeen = new Set();
  const fieldsSeen = new Set();
  for (const declared of classes) {
    classesSeen.add(declared.name);
    for (const rawFragment of declared.body.split(';')) {
      const fragment = stripLeadingDecorators(rawFragment);
      if (fragment === null) {
        issues.push(`${path}: unbalanced decorator near ${rawFragment.trim().slice(0, 40)}`);
        continue;
      }
      if (!fragment) continue;
      const match = PROPERTY_DECLARATION.exec(fragment);
      if (!match) {
        issues.push(`${path}: unparsed class member '${fragment.slice(0, 60)}'`);
        continue;
      }
      const name = match[1].replace(/^['"`]|['"`]$/g, '');
      fieldsSeen.add(name);
      if (!TENANT_OPERATION_FIELDS.has(name)) {
        issues.push(
          `${path}: the cross-tenant operation store gained a field outside the reviewed WI-3 allowlist: ${name}`,
        );
      }
    }
  }

  // Liveness, not a count: a parser that silently found nothing would report a clean allowlist
  // for an empty scan. Both entity classes have to have been reached, with a field from each.
  for (const declared of ['TenantOperationStepResultEntity', 'TenantOperationEntity']) {
    if (!classesSeen.has(declared)) issues.push(`${path}: never parsed class ${declared}`);
  }
  for (const field of ['detailSafe', 'tenantId', 'stepResults', 'claimOwner']) {
    if (!fieldsSeen.has(field)) issues.push(`${path}: never parsed the ${field} field`);
  }
}

checkTenantOperationFieldAllowlist();
// `Schema.add({ ... })` puts a path on the collection without ever appearing in a class body, so
// it bypasses the scan above entirely. The channel is refused outright rather than parsed: every
// field on the cross-tenant operation store is declared as a `@Prop` on the reviewed entity, and
// a field that needs adding at runtime needs arguing for here first. Deliberately ANY `.add(` in
// this file rather than one keyed to the two schema names, because a cast - which is what it
// takes to get past mongoose's own typing - can spell the receiver however it likes.
requireNotContains(
  'services/tenancy/src/models/tenant-operation.model.ts',
  /\.\s*add\s*\(/,
  'the operation store must not gain paths through Schema.add() - declare them as reviewed @Props',
);
// `Schema.discriminator(...)` is the same channel by another name: the child's paths land in the
// SAME collection under the same model, and the parent schema's `paths` never mentions them - so
// both the source allowlist above and the runtime paths assertion in `tenant.model.spec.ts` stay
// green while the cross-tenant store grows fields nobody reviewed. Refused outright, spelled the
// same way as the `.add(` refusal and for the same reason: a cast can name the receiver anything.
requireNotContains(
  'services/tenancy/src/models/tenant-operation.model.ts',
  /\.\s*discriminator\s*\(/,
  'the operation store must not gain paths through Schema.discriminator() - declare them as reviewed @Props',
);

// --- Pack 07 WI-1: the AiIntegration aggregate (L4) -------------------------------------------
//
// Unlike `tenants` and `tenant_operations`, `ai_integrations` holds tenant BUSINESS data: which
// cameras a customer bought AI for, and which vendor identity is engaged for them. So the rule for
// this file is the strong one - every single round trip to the store is tenant-scoped.
//
// The rule PARSES the module rather than counting strings in one named file. The first version of
// this block compared `.exec()` occurrences against raw-text occurrences of
// `requireCustomerTenant(tenantId)`; an adversarial review defeated it by adding an unscoped query
// plus that same string in a COMMENT, which moved both counts together and kept the gate green. It
// was also blind to a query with no `.exec()`, to an aggregate pipeline, and to any new file in the
// directory. A threshold rule where a structural one is possible is the class-3 offense, committed
// inside the gate meant to prevent it. See `ai-integration-tenant-scope.mjs`, which is covered by
// its own mutation tests in `ai-integration-tenant-scope.test.mjs`.
const AI_INTEGRATION_SERVICE =
  'services/tenancy/src/modules/ai-integration/ai-integration.service.ts';
const AI_INTEGRATION_DIR = 'services/tenancy/src/modules/ai-integration';
{
  const directory = resolve(root, AI_INTEGRATION_DIR);
  const sources = new Map();
  if (existsSync(directory)) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) continue;
      sources.set(
        `${AI_INTEGRATION_DIR}/${entry.name}`,
        read(`${AI_INTEGRATION_DIR}/${entry.name}`),
      );
    }
  }
  issues.push(...findAiIntegrationTenantScopeIssues(sources));
}
requireContains(
  AI_INTEGRATION_SERVICE,
  'requireCustomerTenant(input?.tenantId)',
  'the AI integration create path must resolve its tenant through requireCustomerTenant',
);
requireContains(
  AI_INTEGRATION_SERVICE,
  /value === PLATFORM_TENANT_ID/,
  'the reserved platform scope must never be usable as an AI integration tenant',
);
requireNotContains(
  'services/tenancy/src/modules/ai-integration/ai-integration.model.ts',
  /\.\s*(add|discriminator)\s*\(/,
  'the AI integration store must not gain paths through Schema.add()/discriminator() - declare them as reviewed @Props',
);

if (issues.length) {
  console.error('Tenant isolation source gate failed:');
  for (const issue of issues) {
    console.error(`- ${issue}`);
  }
  process.exit(1);
}

console.log('Tenant isolation source gate passed.');
