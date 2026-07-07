import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
requireNotContains(
  'services/topology/src/services/occupancy.service.ts',
  /getSnapshot\(tenantId = 'default'\)|getSnapshotStream\(tenantId = 'default'\)|createEmptySnapshot\(tenantId = 'default'\)/,
  'occupancy snapshots must require explicit tenant context',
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
requireContains(
  'libs/runtime-config/src/renderers.ts',
  /if \(!scopedAgentTopics\.length \|\| !scopedCameraTopics\.length\) \{\s*return \[\];\s*\}/,
  'MQTT bridge internal ACL must fail closed when scoped topology is unavailable',
);
requireContains(
  'libs/runtime-config/src/renderers.ts',
  /topic: 'tenants\/\+\/agents\/\+\/cameras\/\+\/proc\/state'/,
  'MQTT bridge may keep tenant-prefixed wildcard reads only for central subscriptions',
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
  'renderMqttAclDocument fails closed for internal users without scoped topology',
  'runtime-config tests must prove internal users do not receive wildcard fallback ACLs before topology exists',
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
requireNotContains(
  'deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml',
  /tenants\/\+/,
  'bootstrap runtime-config MQTT ACL skeleton must not start with broad tenant wildcards',
);
requireContains(
  'deploy/k8s/base/alerts/api-gateway-alerts/configmap.yaml',
  'INGEST_API_BASE: https://ingest.veyviz.com/ingest-api',
  'alerts gateway must know the ingest external base so service-client mTLS host checks pass',
);
requireContains(
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'INGEST_API_BASE: https://ingest.veyviz.com/ingest-api',
  'rendered Helm runtime bundle must carry alerts ingest external base',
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
  'ingest_edge_proof                         = module.tenant_cell.ingest_edge_proof',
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
  'services/api-gateway/src/api/device/device.service.ts',
  'topology publish grant path tenant mismatch',
  'device publish-ticket must verify topology grant paths are tenant-qualified before signing',
);
requireContains(
  'services/api-gateway/src/api/device/device.service.spec.ts',
  'rejects publish-ticket grants whose path is tenantless before signing',
  'device publish-ticket tests must prove tenantless topology grants are rejected',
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
  'does not fall back to global report recipients when tenant settings are empty',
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
  'services/topology/src/services/redis-publisher-access.service.ts',
  'tenant:${this.requireTenant(tenantId)}:${stream}',
  'Redis publisher ACLs must grant tenant-scoped stream keys only',
);
requireContains(
  'services/topology/src/services/redis-publisher-access.service.spec.ts',
  '~tenant:demo:img:stream',
  'Redis publisher ACL tests must prove stream grants are tenant-scoped',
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
  'services/api-gateway/src/api/device/device.service.ts',
  /item\.tenantId && item\.tenantId !== tenantId[\s\S]*topology publish grant tenant mismatch/,
  'API Gateway must reject topology publish grants whose tenantId differs from the device mTLS tenant',
);
requireContains(
  'services/api-gateway/src/api/device/device.service.spec.ts',
  'rejects publish-ticket grants whose topology tenant does not match the mTLS tenant',
  'API Gateway device tests must cover topology publish grant tenant mismatch rejection',
);
requireContains(
  'services/topology/src/services/devices.service.ts',
  /if \(trustUserPropertyOnly && !userPropertyDeviceId\)[\s\S]*reason: 'untrusted_payload_device_id'/,
  'topology must reject payload-only device identity before mapping inference',
);
requireContains(
  'services/topology/src/services/live-state.service.ts',
  /throw new BadRequestException\('tenantId is required'\)/,
  'topology live-state upsert must reject missing tenantId',
);
requireContains(
  'services/integration-dispatcher/src/lib.mjs',
  /function subscriptionUpdateIdentity\(subscription\)[\s\S]*tenantId[\s\S]*clientId[\s\S]*domain[\s\S]*throw new Error\('subscription update identity requires _id, tenantId, clientId, and domain'\)/,
  'integration dispatcher subscription cursor writes must require tenantId, clientId, and domain',
);
requireContains(
  'services/integration-dispatcher/src/lib.mjs',
  /subscriptions\.updateOne\(\s*subscriptionUpdateIdentity\(subscription\)/,
  'integration dispatcher cursor writes must repeat the tenant-qualified subscription identity',
);
requireNotContains(
  'services/integration-dispatcher/src/lib.mjs',
  /subscriptions\.updateOne\(\{\s*_id:\s*subscription\._id\s*\}/,
  'integration dispatcher must not update subscription cursor state by _id alone',
);
requireContains(
  'services/topology/src/services/live-state.service.ts',
  /dropIndex\(indexName\)/,
  'topology live-state startup must remove legacy camera-only indexes',
);
requireContains(
  'services/topology/src/domains/topology/topology.service.ts',
  /async agentsHealth\(payload: AgentsCommandMessage\)[\s\S]*const tenantId = this\.requireTenant\(payload\);[\s\S]*this\.agents\.health\(Number\(payload\?\.thresholdMs \?\? 15000\), tenantId\)/,
  'topology internal agents.health RPC must require tenant before reading agent inventory',
);
requireContains(
  'services/topology/src/domains/topology/topology.service.ts',
  /private requireTenant\(payload: InternalMessage\): string \{[\s\S]*const tenantId = payload\?\.tenantId\?\.trim\(\);[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*return tenantId;/,
  'topology domain service must trim and reject blank tenantId at the shared boundary',
);
requireContains(
  'services/topology/src/domains/topology/topology.service.ts',
  /async liveHd\(payload: LiveHdMessage\)[\s\S]*const tenantId = this\.requireTenant\(payload\);[\s\S]*tenantId,/,
  'topology live HD command path must use normalized tenantId',
);
requireContains(
  'services/topology/src/services/agents.service.ts',
  /async health\(thresholdMs: number, tenantId: string\)[\s\S]*throw new BadRequestException\('tenantId is required'\)[\s\S]*\.find\(\{ tenantId: normalizedTenantId \}\)/,
  'topology agent health service must fail closed and query by explicit tenant',
);
requireNotContains(
  'services/topology/src/services/agents.service.ts',
  /\.find\(tenantId \? \{ tenantId \} : \{\}\)/,
  'topology agent health must not fall back to all-tenant inventory when tenantId is missing',
);
requireContains(
  'services/topology/src/domains/topology/topology.service.spec.ts',
  'rejects tenantless internal agent health checks before reading agent inventory',
  'topology tests must cover tenantless internal agent health rejection',
);
requireContains(
  'services/topology/src/domains/topology/topology.service.spec.ts',
  'normalizes tenant ids before forwarding live HD commands',
  'topology tests must prove live HD commands use normalized tenantId',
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
requireMatchCount(
  'services/lpr/src/domains/lpr-read.service.ts',
  /const tenantId = this\.requireTenant\(payload\);/g,
  7,
  'every LPR native read method must normalize tenantId through the shared helper',
);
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
requireContains(
  'services/alerts/src/workflow/alerts-outbox.store.ts',
  /\{\s*_id:\s*event\._id,\s*tenantId,\s*status:\s*'claimed'\s*\}/,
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
  'services/operations-ledger/src/outbox/operations-ledger-outbox.store.ts',
  /tenantId:\s*this\.requireTenant\(input\.tenantId\)/,
  'operations-ledger outbox enqueue must reject tenantless writes before DB insert',
);
requireContains(
  'services/operations-ledger/src/outbox/operations-ledger-outbox.store.ts',
  /\{\s*_id:\s*event\._id,\s*tenantId:\s*event\.tenantId,\s*status:\s*'publishing'\s*\}/,
  'operations-ledger outbox publish/fail transitions must be tenant-qualified',
);
requireContains(
  'services/operations-ledger/src/outbox/operations-ledger-outbox.store.ts',
  /const TENANT_SCOPED_OUTBOX_FILTER = \{\s*tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\},?\s*\}/,
  'operations-ledger outbox must define a tenant-present filter for worker claims and replay',
);
requireContains(
  'services/operations-ledger/src/outbox/operations-ledger-outbox.store.ts',
  /findOneAndUpdate\(\s*\{\s*\.\.\.TENANT_SCOPED_OUTBOX_FILTER,[\s\S]*status:\s*\{\s*\$in:\s*\['pending',\s*'failed'\]\s*\}/,
  'operations-ledger outbox claim queries must only claim tenant-scoped rows',
);
requireContains(
  'services/operations-ledger/src/outbox/operations-ledger-outbox.store.ts',
  /return \{\s*\.\.\.TENANT_SCOPED_OUTBOX_FILTER,[\s\S]*status:\s*\{\s*\$in:\s*\['pending',\s*'failed'\]\s*\}/,
  'operations-ledger outbox replay filters must only select tenant-scoped rows',
);
requireContains(
  'services/operations-ledger/src/operations-ledger-source-foundation.spec.mjs',
  'owner service outbox enqueue rejects tenantless writes before DB insert',
  'operations-ledger tests must cover tenantless outbox enqueue rejection',
);
requireContains(
  'services/operations-ledger/src/operations-ledger-source-foundation.spec.mjs',
  'owner service outbox publish/fail transitions are tenant-qualified',
  'operations-ledger tests must cover tenant-qualified outbox state transitions',
);
requireContains(
  'services/operations-ledger/src/operations-ledger-source-foundation.spec.mjs',
  'owner service outbox claims and replay filters skip tenantless rows',
  'operations-ledger tests must cover tenant-present claim and replay filtering',
);
requireContains(
  'services/operations-ledger/src/operations-ledger.service.ts',
  /const authorizedPayload = this\.requireAuthorizedPayload\(payload\);[\s\S]*this\.analyticsCompatibilityClient\.send\(\{ cmd: command \}, authorizedPayload\)/,
  'operations-ledger owner service must authorize tenant/token before analytics compatibility delegation',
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
  'owner service requires internal token and tenant before forwarding commands',
  'operations-ledger tests must cover owner command authorization before delegation',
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
  'services/topology/src/models/livestate.model.ts',
  /@Prop\(\{\s*required:\s*true,\s*unique:\s*true\s*\}\)\s*\r?\n\s*cameraId!:/,
  'live_states cameraId must not be globally unique across tenants',
);
requireContains(
  'services/topology/src/models/livestate.model.ts',
  /LiveStateSchema\.index\(\s*\{\s*tenantId:\s*1,\s*cameraId:\s*1\s*\}[\s\S]*unique:\s*true/,
  'live_states must have tenant-scoped unique index on tenantId + cameraId',
);
requireContains(
  'services/topology/src/services/iam.service.ts',
  /duplicateNaturalFilters[\s\S]*tenantId:\s*binding\.tenantId[\s\S]*id:\s*binding\.id[\s\S]*deleteMany\(\{\s*\$or:\s*duplicateNaturalFilters\s*\}\)/,
  'IAM duplicate legacy binding cleanup must delete natural-id duplicates with tenant-qualified filters',
);
requireNotContains(
  'services/topology/src/services/iam.service.ts',
  /deleteMany\(\{\s*id:\s*\{\s*\$in:\s*duplicateNaturalIds/,
  'IAM duplicate legacy binding cleanup must not delete by binding id without tenantId',
);
requireContains(
  'services/topology/src/services/iam.bindings.spec.ts',
  'dedupes legacy binding rows without deleting the same id from another tenant',
  'IAM binding tests must cover cross-tenant duplicate-id cleanup',
);
requireContains(
  'services/topology/src/services/iam.service.ts',
  /deleteMany\(\{\s*tenantId,\s*_id:\s*\{\s*\$in:\s*ids\s*\}\s*\}\)/,
  'IAM duplicate object-id cleanup must repeat tenantId in final delete filters',
);
requireContains(
  'services/topology/src/services/iam.service.ts',
  /deleteMany\(\{\s*tenantId:\s*binding\.tenantId,\s*_id:\s*\{\s*\$in:\s*objectIds\s*\}\s*\}\)/,
  'IAM equivalent binding delete must repeat tenantId in final object-id delete filter',
);
requireContains(
  'services/topology/src/services/iam.service.ts',
  /private bindingUpdateIdentity\(binding: IamPrincipalBindingEntity & \{ _id\?: unknown \}\) \{[\s\S]*throw new Error\('tenantId is required for IAM binding update'\)[\s\S]*\? \{ tenantId, _id: binding\._id \}/,
  'IAM binding maintenance updates must repeat tenantId when updating tenant-owned rows by object id',
);
requireNotContains(
  'services/topology/src/services/iam.service.ts',
  /return binding\._id != null\s*\?\s*\{\s*_id:\s*binding\._id\s*\}/,
  'IAM binding maintenance updates must not update tenant-owned rows by _id alone',
);
requireContains(
  'services/topology/src/services/iam.bindings.spec.ts',
  "_id: { $in: ['oid-0', 'oid-1'] }",
  'IAM binding tests must prove object-id deletes are tenant-qualified',
);
requireContains(
  'services/topology/src/services/iam.bindings.spec.ts',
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
  /updateOne\(\s*\{\s*tenantId,\s*policyKey: 'watchlist_match'\s*\}/,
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
  /private async withSignedAttachments\(people: any\[\], tenantId: string\)/,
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
  3,
  'recording sign, metadata, and delete paths must use tenant-scoped storage key resolution',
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

requireContains(
  'services/reports/src/services/reports.service.ts',
  /\.distinct\('tenantId',\s*\{\s*tenantId:\s*\{\s*\$exists:\s*true,\s*\$ne:\s*''\s*\}\s*\}\)/,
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

requireContains(
  'services/forensics/src/domains/forensics/forensics.service.ts',
  /async startSearch\(payload: StartSearchMessage\)[\s\S]*expectedPurpose: 'forensics\.searches\.start'[\s\S]*const tenantId = this\.requireTenant\(payload\)/,
  'forensics search start must authenticate purpose and tenant',
);
requireContains(
  'services/forensics/src/domains/forensics/forensics.service.ts',
  /async getSearch\(payload: SearchLookupMessage\)[\s\S]*expectedPurpose: 'forensics\.searches\.get'[\s\S]*this\.store\.getSearch\(tenantId, searchId\)/,
  'forensics search reads must use authenticated tenant',
);
requireContains(
  'services/forensics/src/domains/forensics/forensics.service.ts',
  /async ingestCallback\(payload: CallbackMessage\)[\s\S]*expectedPurpose: 'forensics\.callbacks\.ingest'[\s\S]*this\.store\.getSearch\(tenantId, body\.searchId\)/,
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
  'services/analytics/src/models/operations-ingestion-checkpoint.model.ts',
  /@Prop\(\{\s*required:\s*true,\s*unique:\s*true\s*\}\)\s*\r?\n\s*idempotencyKey!:/,
  'analytics idempotencyKey must not be globally unique across tenants',
);
requireContains(
  'services/analytics/src/models/operations-ingestion-checkpoint.model.ts',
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

if (issues.length) {
  console.error('Tenant isolation source gate failed:');
  for (const issue of issues) {
    console.error(`- ${issue}`);
  }
  process.exit(1);
}

console.log('Tenant isolation source gate passed.');
