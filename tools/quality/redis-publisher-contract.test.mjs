import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const vendorBiblePath = 'docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md';
const redisAccessPath = 'docs/redis-external-publisher-access.md';
const redisEvidenceTemplatePath =
  'docs/operations/vevyiz-tenants-redis-publisher-evidence.template.json';
const webHandoffPath = 'apps/web/lib/redis-publishers.ts';
const publisherOwnerPath =
  'services/redis-publisher-lifecycle/src/services/redis-publisher-access.service.ts';
const publisherControllerPath =
  'services/redis-publisher-lifecycle/src/domain/redis-publisher-access.controller.ts';
const bridgeRuntimeRegistryClientPath =
  'services/redis-publisher-bridge/src/redis-publisher-runtime-registry-client.ts';
const internalCommandCatalogPath = 'libs/contracts/src/generated/internal-command-catalog.ts';

const vendorBible = readFileSync(vendorBiblePath, 'utf8');
const redisAccess = readFileSync(redisAccessPath, 'utf8');
const redisEvidenceTemplate = readFileSync(redisEvidenceTemplatePath, 'utf8');
const webHandoff = readFileSync(webHandoffPath, 'utf8');
const publisherOwner = readFileSync(publisherOwnerPath, 'utf8');
const publisherController = readFileSync(publisherControllerPath, 'utf8');
const bridgeRuntimeRegistryClient = readFileSync(bridgeRuntimeRegistryClientPath, 'utf8');
const internalCommandCatalog = readFileSync(internalCommandCatalogPath, 'utf8');

test('Redis publisher ACL source grants tenant-prefixed keys only', () => {
  assert.match(publisherOwner, /tenant:\$\{tenantId\}:\$\{stream\}/);
  assert.match(publisherOwner, /tenant:\$\{tenantId\}:publisher:\$\{username\}:\$\{stream\}/);
  assert.match(publisherOwner, /~\$\{this\.toPublisherStreamKey\(row, stream\)\}/);
  assert.doesNotMatch(publisherOwner, /`~\$\{stream\}`/);
});

test('web handoff teaches tenant-scoped Redis publisher streams only', () => {
  assert.match(webHandoff, /Allowed tenant-scoped streams/);
  assert.match(webHandoff, /tenant:\$\{tenantId\}:\$\{stream\}/);
  assert.match(webHandoff, /tenant:\$\{tenantId\}:publisher:\$\{handoff\.username\}:\$\{stream\}/);
  assert.match(
    webHandoff,
    /Do not write to raw shared streams such as analytics:lnpr or img:stream/,
  );
  assert.match(webHandoff, /Every XADD must include publisher_username/);
  assert.match(webHandoff, /"publisher_username": "\$\{handoff\.username\}"/);
  assert.match(webHandoff, /A publisher_username field in the payload is ignored/);
  assert.doesNotMatch(webHandoff, /Allowed streams: \$\{handoff\.allowedStreams\.join/);
});

test('vendor bible blocks raw Redis stream publishing for vendors', () => {
  assert.match(vendorBible, /Redis publisher access is a separate production contract/i);
  assert.match(vendorBible, /tenant:<tenantId>:analytics:lnpr/);
  assert.match(vendorBible, /Do not write to raw shared streams/i);
  assert.match(vendorBible, /analytics:lnpr/i);
  assert.match(vendorBible, /img:stream/i);
});

test('Redis external publisher runbook documents gateway and bridge as required before production', () => {
  assert.match(redisAccess, /tenant-prefixed streams/i);
  assert.match(redisAccess, /redis-publisher-bridge/i);
  assert.match(redisAccess, /Redis ACL/i);
  assert.match(redisAccess, /not production-active/i);
  assert.match(redisAccess, /tenant:<tenantId>:img:stream/);
  assert.match(redisAccess, /tenant:<tenantId>:analytics:lnpr/);
  assert.doesNotMatch(redisAccess, /client\.xadd\("analytics:footfall"/);
  assert.doesNotMatch(redisAccess, /XADD img:stream/);
});

test('Redis external publisher runbook preserves the external-ingress performance boundary', () => {
  assert.match(redisAccess, /external\/untrusted Redis publishers/i);
  assert.match(redisAccess, /not every internal Redis stream event/i);
  assert.match(redisAccess, /trusted in-cluster services/i);
  assert.match(redisAccess, /must not be routed through the external publisher gateway/i);
  assert.match(redisAccess, /high-rate occupancy/i);
  assert.match(redisAccess, /load proof/i);
  assert.match(redisAccess, /micro-batch/i);
  assert.match(redisAccess, /consumer group/i);
  assert.match(redisAccess, /per-millisecond/i);
  assert.match(redisAccess, /Protocol decision for high-rate occupancy/i);
  assert.match(redisAccess, /HTTP ingest/i);
  assert.match(redisAccess, /gRPC streaming/i);
  assert.match(redisAccess, /Redis Streams are still the internal realtime bus/i);
  assert.match(redisAccess, /authenticate once per stream/i);
  assert.match(redisAccess, /backpressure/i);
  assert.match(redisAccess, /external vendor insists on Redis protocol/i);
  assert.match(redisAccess, /gRPC compatibility/i);
  assert.match(redisAccess, /HTTP\/2/i);
  assert.match(redisAccess, /protobuf/i);
  assert.match(redisAccess, /DTU/i);
  assert.match(redisAccess, /throughput cost per event/i);
  assert.match(redisAccess, /does not automatically reduce MongoDB writes/i);
  assert.match(redisAccess, /does not replace Redis Streams by itself/i);
  assert.match(redisAccess, /replace every Redis consumer/i);
  assert.match(redisAccess, /Current occupancy persistence behavior/i);
  assert.match(redisAccess, /OCCUPANCY_PERSIST_RAW_EVENTS=false/);
  assert.match(redisAccess, /latest\s+pending update per tenant and camera/i);
  assert.match(redisAccess, /occupancy_camera_rollups/);
  assert.match(redisAccess, /one rollup per tenant,\s+camera, bucketMs, and bucketTs/i);
  assert.match(redisAccess, /500 ms/i);
  assert.match(redisAccess, /1000 ms/i);
});

test('Redis external publisher runbook gates vendor release on external load proof', () => {
  assert.match(redisAccess, /check:redis-publisher-external-connectivity-proof/);
  assert.match(redisAccess, /external connectivity proof result is\s+missing or did not pass/i);
  assert.match(redisAccess, /external connectivity proof artifact/i);
  assert.match(redisAccess, /check:redis-publisher-single-tenant-external-proof/);
  assert.match(redisAccess, /--wrong-tenant-id/);
  assert.match(redisAccess, /single-tenant external proof helper/);
  assert.match(redisAccess, /per-tenant building block/);
  assert.match(redisAccess, /VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL/);
  assert.match(redisAccess, /normal Tailnet client/i);
  assert.match(redisAccess, /not from a Kubernetes\s+`kubectl port-forward`/i);
  assert.match(redisAccess, /TailscaleProxyReady=True.*does not by itself prove/s);
  assert.match(redisAccess, /--external-load-proof-evidence/);
  assert.match(redisAccess, /externalLoadProofSummary/);
  assert.match(redisAccess, /LOAD_PROOF/);
  assert.match(redisAccess, /external publisher load proof recorded for high-rate occupancy path/);
  assert.match(redisAccess, /check:redis-publisher-live-canary/);
  assert.match(redisAccess, /check:redis-publisher-evidence-workflow/);
  assert.match(redisAccess, /redis-publisher-evidence-workflow\.mjs/);
  assert.match(redisAccess, /top-level evidence workflow is generic/);
  assert.match(redisAccess, /same tenant matrix to the workflow/);
  assert.match(redisAccess, /metadata-only/);
  assert.match(redisAccess, /activation preflight with `--evidence-file`/);
  assert.match(redisAccess, /check:redis-publisher-load-proof/);
  assert.match(redisAccess, /check:redis-publisher-dashboard-visibility-proof/);
  assert.match(redisAccess, /redis-publisher-dashboard-visibility-proof\.mjs/);
  assert.match(redisAccess, /check:redis-publisher-evidence-finalize/);
  assert.match(redisAccess, /redis-publisher-evidence-finalize\.mjs/);
  assert.match(redisAccess, /tenantIsolationCanaryRequirements/);
  assert.match(redisAccess, /preflight validates the matrix tenant ids/);
  assert.match(
    redisAccess,
    /checked-in template shows the current\s+KGF\/Pukalakkatt release defaults/i,
  );
  assert.match(
    redisAccess,
    /tenant-matrix run should carry its own\s+`tenantIsolationCanaryRequirements`/i,
  );
  assert.match(
    redisAccess,
    /future tenant matrices use tenant-specific IDs generated from their matrix/i,
  );
  assert.match(redisAccess, /configured accepted writes/i);
  assert.doesNotMatch(redisAccess, /must match one of the six stable IDs/u);
  assert.match(redisAccess, /--external-connectivity-proof-result/);
  assert.match(redisAccess, /--external-connectivity-proof-artifact/);
  assert.match(redisAccess, /workflow rejects unsafe refs before printing the finalizer command/);
  assert.match(redisAccess, /--dashboard-proof-result/);
  assert.match(redisAccess, /redis-publisher-dashboard-proof-result\.json/);
  assert.match(redisAccess, /--kgf-response/);
  assert.match(redisAccess, /--pukalakkatt-response/);
  assert.match(redisAccess, /--tenant-response/);
  assert.match(redisAccess, /--live-canary-result/);
  assert.match(redisAccess, /dashboardProofTokens/);
  assert.match(redisAccess, /dashboard response matrix/);
  assert.match(
    redisAccess,
    /Manual\s+`--kgf-canary-token` and `--pukalakkatt-canary-token` values remain a fallback/,
  );
  assert.match(redisAccess, /VEYVIZ_REDIS_PUBLISHER_KGF_URL/);
  assert.match(redisAccess, /VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL/);
  assert.match(redisAccess, /VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL/);
  assert.match(redisAccess, /publisher_username/);
  assert.match(redisAccess, /tenant dead-letter\s+stream/i);
  assert.match(redisAccess, /publish-to-visibility latency/i);
  assert.match(redisAccess, /error-rate thresholds/i);
  assert.match(redisAccess, /record external publisher load proof/);
  assert.match(redisAccess, /dashboard-api-tenant-visibility-proof/);
  assert.match(redisAccess, /current release evidence sample for the two\s+live tenant publishers/);
  assert.match(redisAccess, /architecture boundary is generic/);
  assert.match(redisAccess, /expand to a tenant matrix/);
  assert.match(redisAccess, /--tenant-matrix-file/);
  assert.match(redisAccess, /tenantIsolationCanaryRequirements/);
  assert.match(redisAccess, /KGF and Pukalakkatt defaults/);
  assert.match(redisAccess, /3\/11/);
});

test('Redis publisher evidence template pins the finalizer connectivity proof input', () => {
  const parsed = JSON.parse(redisEvidenceTemplate);
  assert.match(redisEvidenceTemplate, /externalConnectivityProof/);
  assert.match(redisEvidenceTemplate, /check:redis-publisher-external-connectivity-proof/);
  assert.match(redisEvidenceTemplate, /VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL/);
  assert.match(redisEvidenceTemplate, /VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE/);
  assert.match(redisEvidenceTemplate, /check:redis-publisher-evidence-finalize/);
  assert.match(redisEvidenceTemplate, /--external-connectivity-proof-result/);
  assert.match(redisEvidenceTemplate, /redis-publisher-external-connectivity-proof\.json/);
  assert.match(redisEvidenceTemplate, /Current release default dashboard proof/);
  assert.match(redisEvidenceTemplate, /Tenant-matrix dashboard proof/);
  assert.match(redisEvidenceTemplate, /--tenant-response <matrixKey=response\.json>/);
  assert.match(redisEvidenceTemplate, /keys match dashboardProofTokens/);
  assert.match(redisEvidenceTemplate, /current-release fallback-only/);
  assert.equal(parsed.externalConnectivityProof.status, 'pending');
});

test('Redis external publisher runbook explains Redis gateway secret material modes', () => {
  assert.match(redisAccess, /Terraform-generated Redis gateway secret material/i);
  assert.match(redisAccess, /manage_secret_material/i);
  assert.match(redisAccess, /random_password\.runtime_secret/i);
  assert.match(redisAccess, /operator-supplied Redis gateway secret material/i);
  assert.match(redisAccess, /runtime_secret_value_overrides/i);
  assert.match(redisAccess, /same two enabled Secret Manager versions/i);
  assert.match(redisAccess, /not a technical limitation/i);
  assert.match(redisAccess, /Do not create those two versions independently/i);
});

test('Redis external publisher runbook explains per-tenant URL handoff ownership', () => {
  assert.match(redisAccess, /Veyviz provides the Redis publisher URLs/i);
  assert.match(redisAccess, /one Redis publisher URL per tenant/i);
  assert.match(redisAccess, /same gateway\s+hostname/i);
  assert.match(redisAccess, /different username and password/i);
  assert.match(redisAccess, /KGF AI service/i);
  assert.match(redisAccess, /Pukalakkatt AI service/i);
  assert.match(redisAccess, /not blocked because Veyviz cannot create URLs/i);
  assert.match(
    redisAccess,
    /blocked\s+because the real live handoff URLs are secret operator inputs/i,
  );
  assert.match(redisAccess, /do not\s+paste Redis URLs into chat/i);
  assert.match(redisAccess, /rotate-password/i);
});

test('Redis external publisher runbook pins the approved activation sequence and blockers', () => {
  assert.match(redisAccess, /Activation Sequence/i);
  assert.match(redisAccess, /vevyiz-tenants\.premium-shared-cost\.tfvars\.json/);
  assert.match(redisAccess, /terraform/i);
  assert.match(redisAccess, /run-terraform-vevyiz-tenants-redis-publisher-repair\.ps1/);
  assert.match(redisAccess, /Redis publisher targets only/i);
  assert.match(redisAccess, /run-terraform-vevyiz-tenants-redis-publisher-secrets\.ps1/);
  assert.match(redisAccess, /generate-wif-secret-manager-commands\.mjs/);
  assert.match(redisAccess, /--mode plan/);
  assert.match(redisAccess, /redis-publisher-bridge/);
  assert.match(redisAccess, /redis-publisher-gateway/);
  assert.match(redisAccess, /vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password/);
  assert.match(redisAccess, /vevyiz-tenants-premium-cell-redis-publisher-gateway-url/);
  assert.match(redisAccess, /internal-http-pki/);
  assert.match(redisAccess, /redis-publisher-gateway\.crt/);
  assert.match(redisAccess, /redis-publisher-gateway\.key/);
  assert.match(redisAccess, /check:redis-publisher-activation-preflight/);
  assert.match(redisAccess, /redisPublisherBridge\.enabled=true/);
  assert.match(redisAccess, /redisPublisherGateway\.enabled=true/);
  assert.match(redisAccess, /redisPublisherGateway\.tailscale\.enabled=true/);
  assert.match(redisAccess, /--atomic/);
  assert.match(redisAccess, /Rollback/i);
  assert.match(redisAccess, /redisPublisherBridge\.enabled=false/);
  assert.match(redisAccess, /redisPublisherGateway\.enabled=false/);
  assert.match(redisAccess, /redisPublisherGateway\.tailscale\.enabled=false/);
  assert.match(redisAccess, /KGF/i);
  assert.match(redisAccess, /Pukalakkatt/i);
  assert.match(redisAccess, /wrong-tenant/i);
  assert.match(redisAccess, /Do not enable/i);
});

test('Redis external publisher runbook pins Tailnet tag-permission recovery steps', () => {
  assert.match(redisAccess, /Tailnet tag permission checklist/i);
  assert.match(redisAccess, /tag:veyviz-redis-publisher-prod/);
  assert.match(redisAccess, /OAuth client/);
  assert.match(redisAccess, /tag-owner permissions/);
  assert.match(redisAccess, /direct OAuth-client tag permission/);
  assert.match(redisAccess, /delegated tag ownership/);
  assert.match(redisAccess, /"tagOwners"/);
  assert.match(redisAccess, /tag:veyviz-k8s-operator-prod/);
  assert.match(redisAccess, /real tag used by this cluster's/);
  assert.match(
    redisAccess,
    /https:\/\/tailscale\.com\/docs\/kubernetes-operator\/install-operator/,
  );
  assert.match(redisAccess, /https:\/\/tailscale\.com\/docs\/kubernetes-operator\/reference\/rbac/);
  assert.match(redisAccess, /https:\/\/tailscale\.com\/docs\/features\/tags/);
  assert.match(redisAccess, /https:\/\/tailscale\.com\/docs\/features\/oauth-clients/);
  assert.match(redisAccess, /tag:veyviz-machine-ingress-prod/);
  assert.match(redisAccess, /security-owner approval/);
  assert.match(redisAccess, /kubectl -n vevyiz-tenants get svc redis-publisher-gateway-tailnet/);
  assert.match(redisAccess, /TailscaleProxyReady=True/);
  assert.match(redisAccess, /TailscaleProxyReady=False/);
  assert.match(redisAccess, /requested tags \[tag:veyviz-redis-publisher-prod\]/);
  assert.match(redisAccess, /wrong Tailnet/);
  assert.match(redisAccess, /wrong OAuth client/);
  assert.match(redisAccess, /operator has not reconciled yet/);
  assert.match(redisAccess, /vevyiz-tenants-redis-publisher-activation\.yaml/);
  assert.match(redisAccess, /check:redis-publisher-activation-preflight/);
});

test('Redis external publisher runbook documents machine-readable activation summaries', () => {
  assert.match(redisAccess, /readinessSummary/);
  assert.match(redisAccess, /readinessPhaseSummary/);
  assert.match(redisAccess, /activationDependencySummary/);
  assert.match(redisAccess, /tailnetTagPermissionSummary/);
  assert.match(redisAccess, /rejected requested tags/);
  assert.match(redisAccess, /tag-permission rejection/);
  assert.match(redisAccess, /blockerResolutionSummary/);
  assert.match(redisAccess, /activationPlanSummary/);
  assert.match(redisAccess, /activationSafetySummary/);
  assert.match(redisAccess, /vendorCredentialReleaseSummary/);
  assert.match(redisAccess, /tenantIsolationCanarySummary/);
  assert.match(redisAccess, /missing live material/i);
  assert.match(redisAccess, /canary evidence/i);
  assert.match(redisAccess, /canary evidence reference/i);
  assert.match(redisAccess, /--canary-evidence/);
  assert.match(redisAccess, /unsafe evidence reference/i);
  assert.match(redisAccess, /Redis URLs/i);
  assert.match(redisAccess, /URL userinfo/i);
  assert.match(redisAccess, /empty approved-scheme/i);
  assert.match(redisAccess, /control characters/i);
  assert.match(redisAccess, /unencoded whitespace/i);
  assert.match(redisAccess, /auth-bearing/i);
  assert.match(redisAccess, /authorization-bearing/i);
  assert.match(redisAccess, /JWT-bearing/i);
  assert.match(redisAccess, /access-key/i);
  assert.match(redisAccess, /private-key/i);
  assert.match(redisAccess, /authorization-code/i);
  assert.match(redisAccess, /SAML/i);
  assert.match(redisAccess, /SAMLRequest/);
  assert.match(redisAccess, /assertion/i);
  assert.match(redisAccess, /session-bearing/i);
  assert.match(redisAccess, /cookie-bearing/i);
  assert.match(redisAccess, /CSRF-bearing/i);
  assert.match(redisAccess, /Basic-bearing/i);
  assert.match(redisAccess, /signature-bearing/i);
  assert.match(redisAccess, /secret-like path segments/i);
  assert.match(redisAccess, /percent-encoded/i);
  assert.match(redisAccess, /malformed percent/i);
  assert.match(redisAccess, /redacted unsafe evidence reference/i);
  assert.match(redisAccess, /unknown canary/i);
  assert.match(redisAccess, /unknownEvidenceRefs/);
  assert.match(redisAccess, /canaryEvidenceInputErrors/);
  assert.match(redisAccess, /--canary-evidence must use/);
  assert.match(redisAccess, /duplicate --canary-evidence id/);
  assert.match(redisAccess, /duplicate VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON id/);
  assert.match(redisAccess, /ids must be non-empty after trimming/);
  assert.match(redisAccess, /values must be non-empty strings/);
  assert.match(redisAccess, /CANARY_MISSING/);
  assert.match(redisAccess, /CANARY_UNKNOWN/);
  assert.match(redisAccess, /CANARY_INPUT_ERROR/);
  assert.match(redisAccess, /TAILNET_TAG/);
  assert.match(redisAccess, /permissionRejected=true/);
  assert.match(redisAccess, /next action/i);
  assert.match(redisAccess, /required evidence/i);
  assert.match(redisAccess, /safety controls/i);
  assert.match(redisAccess, /source evidence/i);
  assert.match(redisAccess, /external dependencies/i);
  assert.match(redisAccess, /runtime activation/i);
  assert.match(redisAccess, /unexpected blockers/i);
  assert.match(redisAccess, /27\/36/);
  assert.match(redisAccess, /75%/);
  assert.match(redisAccess, /3\/11/);
});

test('Redis external publisher runbook pins safe gateway PKI recovery steps', () => {
  assert.match(redisAccess, /PKI Recovery/i);
  assert.match(redisAccess, /kubectl -n vevyiz-tenants get secret internal-http-pki/i);
  assert.match(redisAccess, /jsonpath/i);
  assert.match(redisAccess, /redis-publisher-gateway\.crt/);
  assert.match(redisAccess, /redis-publisher-gateway\.key/);
  assert.match(redisAccess, /sealed backup/i);
  assert.match(redisAccess, /do not print secret data/i);
  assert.match(redisAccess, /--dry-run=server/);
  assert.match(redisAccess, /rotate or recreate/i);
  assert.match(redisAccess, /helm upgrade/i);
  assert.match(redisAccess, /check:redis-publisher-activation-preflight/);
});

test('Redis publisher runtime RPC commands are cataloged for source-contract review', () => {
  const runtimeCommands = [
    'redis-publisher-access.delete',
    'redis-publisher-access.runtime-status',
    'redis-publisher-access.canary',
    'redis-publisher-access.runtime-registry',
  ];

  for (const command of runtimeCommands) {
    assert.match(publisherController, new RegExp(`cmd: '${command}'`));
    assert.match(internalCommandCatalog, new RegExp(`'${command}'`));
  }

  assert.match(bridgeRuntimeRegistryClient, /redis-publisher-access\.runtime-registry/);
});

test('Redis publisher lifecycle authority cannot recur in Topology', () => {
  const forbiddenTopologyPaths = [
    'services/topology/src/services/redis-publisher-access.service.ts',
    'services/topology/src/domains/topology/redis-publisher-access.controller.ts',
    'services/topology/src/models/redis-publisher-access.model.ts',
  ];
  for (const path of forbiddenTopologyPaths) assert.equal(existsSync(path), false, path);

  const topologyModule = readFileSync('services/topology/src/modules/topology.module.ts', 'utf8');
  const topologyModels = readFileSync(
    'services/topology/src/modules/shared-domain-imports.ts',
    'utf8',
  );
  assert.doesNotMatch(topologyModule, /RedisPublisherAccess|redis-publisher-access/);
  assert.doesNotMatch(topologyModels, /RedisPublisherAccess|redis-publisher-access/);
  assert.match(
    internalCommandCatalog,
    /services\/redis-publisher-lifecycle\/src\/domain\/redis-publisher-access\.controller\.ts/,
  );
  assert.doesNotMatch(
    internalCommandCatalog,
    /services\/topology\/src\/domains\/topology\/redis-publisher-access\.controller\.ts/,
  );
});
