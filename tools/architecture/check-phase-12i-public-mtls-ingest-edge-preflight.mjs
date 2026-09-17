#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/phase-12i-public-mtls-ingest-edge-preflight.json';
const REPORT_PATH = 'docs/architecture/phase-12i-public-mtls-ingest-edge-preflight.md';
const QA_TFVARS_PATH = 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json';
const PUBLIC_SURFACE_PATH = 'deploy/k8s/base/ingress/public-https/ingress-surface.yaml';
const INGEST_SERVICE_PATH = 'deploy/k8s/base/external-ingest/ingest-api/service.yaml';
const RUNTIME_BUNDLE_PATH = 'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml';
const GLOBAL_EDGE_PATH = 'deploy/terraform/modules/global-edge/main.tf';

const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required file: ${path}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function readJson(path) {
  const source = readRequired(path);
  if (!source) return {};
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${path} is invalid JSON: ${error.message}`);
    return {};
  }
}

function exact(actual, expected, label) {
  if (actual !== expected) {
    errors.push(`${label} must be ${JSON.stringify(expected)}.`);
  }
}

function includes(source, fragment, label) {
  if (!source.includes(fragment)) {
    errors.push(`${label} must include ${JSON.stringify(fragment)}.`);
  }
}

function arrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual) || !actual.includes(expected)) {
    errors.push(`${label} must include ${JSON.stringify(expected)}.`);
  }
}

function forbidSecretFragments(path, source) {
  for (const fragment of ['BEGIN PRIVATE KEY', 'Bearer ', '.eyJ', 'password=', 'token=']) {
    if (source.includes(fragment)) {
      errors.push(`${path} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

const artifact = readJson(ARTIFACT_PATH);
const report = readRequired(REPORT_PATH);
const qaTfvars = readJson(QA_TFVARS_PATH);
const publicSurface = readRequired(PUBLIC_SURFACE_PATH);
const ingestService = readRequired(INGEST_SERVICE_PATH);
const runtimeBundle = readRequired(RUNTIME_BUNDLE_PATH);
const globalEdge = readRequired(GLOBAL_EDGE_PATH);

exact(artifact.statusClass, 'blocked', 'statusClass');
exact(artifact.liveProofPassed, false, 'liveProofPassed');
exact(artifact.terraformBacked, true, 'terraformBacked');
exact(artifact.helmBacked, false, 'helmBacked');
exact(artifact.manualDriftRemaining, true, 'manualDriftRemaining');
exact(artifact.durableBackportRequired, true, 'durableBackportRequired');
exact(artifact.phase, '12I', 'phase');
exact(artifact.objective, 'public-mtls-ingest-edge-preflight', 'objective');
// This artifact is dated observed evidence. Hostname migrations must not rewrite
// what the QA environment actually exposed when the proof was captured.
exact(artifact.domain, 'ingest.veyviz.com', 'domain');
exact(artifact.expectedPublicIp, '34.128.157.9', 'expectedPublicIp');
exact(artifact.reservedGlobalAddressName, 'veyviz-qa-ingest-ip', 'reservedGlobalAddressName');
exact(artifact.reservedGlobalAddressObserved, true, 'reservedGlobalAddressObserved');
exact(artifact.reservedGlobalAddressIp, '34.128.157.9', 'reservedGlobalAddressIp');
exact(artifact.dnsPointsToExpectedPublicIp, true, 'dnsPointsToExpectedPublicIp');
exact(artifact.dnsPropagationStatus, 'converged', 'dnsPropagationStatus');
exact(
  artifact.dnsPublicResolversObserved?.['8.8.8.8'],
  '34.128.157.9',
  'dnsPublicResolversObserved.8.8.8.8',
);
exact(
  artifact.dnsPublicResolversObserved?.['1.1.1.1'],
  '34.128.157.9',
  'dnsPublicResolversObserved.1.1.1.1',
);
exact(artifact.dnsLocalResolverObservedIp, '34.128.157.9', 'dnsLocalResolverObservedIp');
exact(artifact.dnsLocalResolverStale, false, 'dnsLocalResolverStale');
exact(artifact.dnsOnlyAcceptedForCompletion, false, 'dnsOnlyAcceptedForCompletion');
exact(
  artifact.tlsHandshakeOnlyAcceptedForCompletion,
  false,
  'tlsHandshakeOnlyAcceptedForCompletion',
);
exact(artifact.liveNamespace, 'veyviz-qa', 'liveNamespace');
exact(artifact.liveAppIngressObserved, true, 'liveAppIngressObserved');
exact(artifact.liveAppIngressIp, '8.233.159.30', 'liveAppIngressIp');
arrayIncludes(
  artifact.liveAppIngressHostsObserved,
  'app.veyviz.com',
  'liveAppIngressHostsObserved',
);
if (artifact.liveAppIngressHostsObserved?.includes('ingest.veyviz.com')) {
  errors.push('liveAppIngressHostsObserved must not include ingest.veyviz.com until proven.');
}
exact(artifact.liveAppIngressHasIngestHostRule, false, 'liveAppIngressHasIngestHostRule');
arrayIncludes(
  artifact.liveManagedCertificateDomainsObserved,
  'app.veyviz.com',
  'liveManagedCertificateDomainsObserved',
);
exact(
  artifact.liveManagedCertificateCoversIngestDomain,
  false,
  'liveManagedCertificateCoversIngestDomain',
);
exact(artifact.liveIngestApiServiceObserved, false, 'liveIngestApiServiceObserved');
exact(artifact.liveApiGatewayServiceObserved, true, 'liveApiGatewayServiceObserved');
exact(artifact.liveApiGatewayReceivesAppApiRoute, true, 'liveApiGatewayReceivesAppApiRoute');
exact(artifact.publicMtlsIngressRuntimeReady, false, 'publicMtlsIngressRuntimeReady');
exact(artifact.applicationIngestResponseValidated, false, 'applicationIngestResponseValidated');
exact(artifact.syntheticHarnessCanRunEndToEnd, false, 'syntheticHarnessCanRunEndToEnd');
exact(artifact.auditMetricsTraceEvidenceObserved, false, 'auditMetricsTraceEvidenceObserved');
exact(artifact.terraformGlobalEdgeSourcePresent, true, 'terraformGlobalEdgeSourcePresent');
exact(
  artifact.terraformGlobalEdgeCreatesSeparateIngestHttpsForwardingRule,
  true,
  'terraformGlobalEdgeCreatesSeparateIngestHttpsForwardingRule',
);
exact(
  artifact.terraformGlobalEdgeStrictMtlsPolicyPresent,
  true,
  'terraformGlobalEdgeStrictMtlsPolicyPresent',
);
exact(
  artifact.terraformGlobalEdgeIngestUrlMapPresent,
  true,
  'terraformGlobalEdgeIngestUrlMapPresent',
);
exact(
  artifact.terraformGlobalEdgeIngestBackendServicesPresent,
  true,
  'terraformGlobalEdgeIngestBackendServicesPresent',
);
exact(artifact.qaTerraformTfvarsPath, QA_TFVARS_PATH, 'qaTerraformTfvarsPath');
exact(artifact.qaTerraformCreateGlobalEdge, true, 'qaTerraformCreateGlobalEdge');
exact(artifact.qaTerraformBrowserAdminEdgeEnabled, false, 'qaTerraformBrowserAdminEdgeEnabled');
exact(artifact.qaTerraformIngestEdgeEnabled, true, 'qaTerraformIngestEdgeEnabled');
exact(
  artifact.terraformGlobalEdgeSupportsIngestOnly,
  true,
  'terraformGlobalEdgeSupportsIngestOnly',
);
exact(artifact.qaTerraformAddressBrowserAdmin, '8.233.159.30', 'qaTerraformAddressBrowserAdmin');
exact(artifact.qaTerraformAddressIngest, 'veyviz-qa-ingest-ip', 'qaTerraformAddressIngest');
exact(
  artifact.qaTerraformAddressIngestMatchesReservedAddress,
  true,
  'qaTerraformAddressIngestMatchesReservedAddress',
);
exact(
  artifact.qaTerraformAddressIngestMatchesAllPublicDnsResolvers,
  true,
  'qaTerraformAddressIngestMatchesAllPublicDnsResolvers',
);
exact(artifact.dedicatedIngestIpUsed, true, 'dedicatedIngestIpUsed');
exact(artifact.helmRuntimeBundleIngestIntentPresent, true, 'helmRuntimeBundleIngestIntentPresent');
exact(
  artifact.helmPublicMtlsIngestConcreteRoutePresent,
  false,
  'helmPublicMtlsIngestConcreteRoutePresent',
);
exact(artifact.k8sPublicHttpsSurfaceState, 'placeholder-only', 'k8sPublicHttpsSurfaceState');
exact(artifact.k8sIngestApiServiceType, 'ClusterIP', 'k8sIngestApiServiceType');
exact(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
exact(artifact.privateKeysCommitted, false, 'privateKeysCommitted');
exact(artifact.tokensPrinted, false, 'tokensPrinted');
exact(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
exact(artifact.authDisabled, false, 'authDisabled');
exact(artifact.tenantSemanticShortcutAdded, false, 'tenantSemanticShortcutAdded');
exact(artifact.productionReady, false, 'productionReady');

exact(qaTfvars.create_global_edge, true, `${QA_TFVARS_PATH}.create_global_edge`);
exact(
  qaTfvars.edge_enable_browser_admin_edge,
  false,
  `${QA_TFVARS_PATH}.edge_enable_browser_admin_edge`,
);
exact(qaTfvars.edge_enable_ingest_edge, true, `${QA_TFVARS_PATH}.edge_enable_ingest_edge`);
exact(qaTfvars.address_browser_admin, '8.233.159.30', `${QA_TFVARS_PATH}.address_browser_admin`);
exact(qaTfvars.address_ingest, 'veyviz-qa-ingest-ip', `${QA_TFVARS_PATH}.address_ingest`);

for (const fragment of [
  'implementationState: placeholder-only',
  '- ingest-mtls',
  '- machine-ingest-api-mtls-only',
]) {
  includes(publicSurface, fragment, PUBLIC_SURFACE_PATH);
}
for (const fragment of [
  'name: ingest-api',
  "connectivity.veyviz.com/public-browser-ingress: 'false'",
  'type: ClusterIP',
]) {
  includes(ingestService, fragment, INGEST_SERVICE_PATH);
}
// These three read the LIVE chart, not the frozen 12I artifact, so they carry the renamed edge
// hostname. Everything above that names a hostname is compared against
// artifacts/architecture/phase-12i-*.json, which records what actually ran before the rename and
// is exempt from it by design (tools/repo/check-hostname-rename.mjs). Do not unify the two.
for (const fragment of [
  'INGEST_API_BASE: {{ printf "https://%s/ingest-api" .Values.tenant.domains.ingest | quote }}',
  'INGEST_BOOTSTRAP_BASE: {{ printf "https://%s/ingest-bootstrap" .Values.tenant.domains.ingest | quote }}',
  'connectivity.veyviz.com/machine-routes: /ingest-api/api/lpr/recognitions-via-external-ingest',
]) {
  includes(runtimeBundle, fragment, RUNTIME_BUNDLE_PATH);
}
for (const fragment of [
  'resource "google_certificate_manager_certificate" "ingest"',
  'resource "google_network_security_server_tls_policy" "ingest"',
  'resource "google_compute_url_map" "ingest"',
  'resource "google_compute_target_https_proxy" "ingest"',
  'resource "google_compute_global_forwarding_rule" "ingest"',
  'port_range            = "443"',
  'client_validation_mode         = "REJECT_INVALID"',
]) {
  includes(globalEdge, fragment, GLOBAL_EDGE_PATH);
}

for (const fragment of [
  'Status: `blocked`',
  'DNS or TLS challenge behavior',
  '`create_global_edge=true`',
  '`edge_enable_browser_admin_edge=false`',
  '`edge_enable_ingest_edge=true`',
  '`veyviz-qa-ingest-ip` is now reserved as `34.128.157.9`',
  '`address_ingest` is `veyviz-qa-ingest-ip`',
  'ingest-only global edge',
  'separate ingest HTTPS forwarding rule on port `443`',
  '`productionReady=false`',
]) {
  includes(report, fragment, REPORT_PATH);
}

forbidSecretFragments(ARTIFACT_PATH, JSON.stringify(artifact));
forbidSecretFragments(REPORT_PATH, report);

if (errors.length > 0) {
  console.error('Phase 12I public mTLS ingest edge preflight check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12I public mTLS ingest edge preflight check passed.');
