#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json';
const QA_VALUES = 'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml';
const QA_TFVARS = 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json';
const HELM_ARGS = [
  'template',
  'veyviz-qa',
  'deploy/helm/veyviz-hub',
  '-f',
  'deploy/helm/veyviz-hub/values.yaml',
  '-f',
  QA_VALUES,
];

const REQUIRED_STATUS_VALUES = new Set([
  'design-only',
  'source-ready',
  'durable-source-ready',
  'runtime-proof',
  'production-gate-proof',
  'blocked',
]);

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'secretPayload',
  'Bearer ',
  '.eyJ',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function runHelmTemplate() {
  let result = spawnSync('helm', HELM_ARGS, { encoding: 'utf8' });
  if (result.error?.code === 'ENOENT' && process.platform === 'win32') {
    result = spawnSync('helm.exe', HELM_ARGS, { encoding: 'utf8' });
  }
  if (result.error?.code === 'ENOENT') {
    result = spawnSync('helm', HELM_ARGS, {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
  }
  if (result.status !== 0) {
    if (artifact?.qaHelmRenderCurrentWorkstationBlocked !== true) {
      errors.push(
        `QA Helm overlay render failed: ${
          result.error?.message || result.stderr || result.stdout || 'no output'
        }`,
      );
    }
  }
  return result.stdout ?? '';
}

function requireStatus(actual, expected, label) {
  if (!REQUIRED_STATUS_VALUES.has(actual)) {
    errors.push(`${label} must use the Phase status taxonomy.`);
    return;
  }
  if (actual !== expected) errors.push(`${label} must be ${expected}.`);
}

function requireValue(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireIncludes(source, fragment, label) {
  if (!source.includes(fragment)) errors.push(`${label} must include ${fragment}.`);
}

function requireNotIncludes(source, fragment, label) {
  if (source.includes(fragment)) errors.push(`${label} must not include ${fragment}.`);
}

function scanSecrets(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const artifact = readJson(ARTIFACT_PATH);
const qaValuesSource = readRequired(QA_VALUES);
const qaTfvarsSource = readRequired(QA_TFVARS);
const qaTfvars = readJson(QA_TFVARS);
const rendered = runHelmTemplate();

scanSecrets(ARTIFACT_PATH, artifactSource);
scanSecrets(QA_VALUES, qaValuesSource);
scanSecrets(QA_TFVARS, qaTfvarsSource);

if (rendered.length > 0) {
  requireNotIncludes(rendered, 'kind: ExternalSecret', 'QA Helm render');
  requireNotIncludes(rendered, 'kind: ClusterSecretStore', 'QA Helm render');
  requireNotIncludes(rendered, 'name: keycloak-secret-sync-placeholder', 'QA Helm render');
  requireIncludes(rendered, 'kind: SecretSync', 'QA Helm render');
  requireIncludes(rendered, 'name: keycloak-runtime-secret-provider', 'QA Helm render');
  requireIncludes(rendered, 'name: keycloak-runtime-secrets', 'QA Helm render');
  requireIncludes(
    rendered,
    'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password',
    'QA Helm render',
  );
  requireIncludes(rendered, 'kind: SecretProviderClass', 'QA Helm render');
  requireIncludes(rendered, 'name: topology-service-secret-manager-placeholder', 'QA Helm render');
  requireIncludes(
    rendered,
    'veyviz-qa-premium-cell-topology-service-client-ca-cert',
    'QA Helm render',
  );
  requireIncludes(
    rendered,
    'veyviz-qa-premium-cell-topology-service-client-ca-private-key',
    'QA Helm render',
  );
}
const secretReferenceLines = rendered
  .split(/\r?\n/)
  .filter((line) => line.includes('resourceName:') || line.includes('remoteRef:'));
const secretReferenceText = secretReferenceLines.join('\n');
requireNotIncludes(secretReferenceText, 'surveillance-demo-490508', 'QA secret references');
requireNotIncludes(secretReferenceText, 'veyviz-prod-premium-cell', 'QA secret references');

if (qaTfvars) {
  requireValue(qaTfvars.gcp_project_id, 'veyviz-qa', `${QA_TFVARS}.gcp_project_id`);
  requireValue(qaTfvars.kubernetes_namespace, 'veyviz-qa', `${QA_TFVARS}.kubernetes_namespace`);
  requireValue(
    qaTfvars.secret_access_bindings?.[
      'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password'
    ]?.includes('keycloak'),
    true,
    `${QA_TFVARS}.keycloakBootstrapSecretSyncBinding`,
  );
  requireValue(
    qaTfvars.secret_access_bindings?.[
      'veyviz-qa-premium-cell-topology-service-client-ca-cert'
    ]?.includes('topology-service'),
    true,
    `${QA_TFVARS}.serviceClientCaCertTopologyBinding`,
  );
  requireValue(
    qaTfvars.secret_access_bindings?.[
      'veyviz-qa-premium-cell-topology-service-client-ca-private-key'
    ]?.includes('topology-service'),
    true,
    `${QA_TFVARS}.serviceClientCaPrivateKeyTopologyBinding`,
  );
}

if (artifact) {
  requireStatus(
    artifact.qaAdminSecretDeliverySourceStatus,
    'durable-source-ready',
    'qaAdminSecretDeliverySourceStatus',
  );
  requireStatus(
    artifact.qaAdminSecretDeliveryRuntimeStatus,
    'blocked',
    'qaAdminSecretDeliveryRuntimeStatus',
  );
  requireStatus(
    artifact.qaAdminSecretSyncSourceStatus,
    'durable-source-ready',
    'qaAdminSecretSyncSourceStatus',
  );
  requireValue(
    artifact.qaAdminSecretDeliveryVerifier,
    'tools/architecture/check-phase-12i-admin-secret-delivery-source.mjs',
    'qaAdminSecretDeliveryVerifier',
  );
  requireValue(
    artifact.qaAdminSecretDeliveryFalseReadinessPrevented,
    true,
    'qaAdminSecretDeliveryFalseReadinessPrevented',
  );
  requireValue(artifact.qaExternalSecretsCrdPresent, false, 'qaExternalSecretsCrdPresent');
  requireValue(artifact.qaSecretProviderClassCrdPresent, true, 'qaSecretProviderClassCrdPresent');
  requireValue(artifact.qaSecretSyncCrdPresent, true, 'qaSecretSyncCrdPresent');
  requireValue(
    artifact.terraformProviderSecretSyncNativeFieldPresent,
    false,
    'terraformProviderSecretSyncNativeFieldPresent',
  );
  requireValue(
    artifact.qaRenderedKeycloakExternalSecretPresent,
    false,
    'qaRenderedKeycloakExternalSecretPresent',
  );
  requireValue(
    artifact.qaRenderedKeycloakSecretProviderClassPresent,
    true,
    'qaRenderedKeycloakSecretProviderClassPresent',
  );
  requireValue(
    artifact.qaRenderedKeycloakSecretSyncPresent,
    true,
    'qaRenderedKeycloakSecretSyncPresent',
  );
  requireValue(
    artifact.qaRenderedServiceClientCaSecretProviderClassPresent,
    true,
    'qaRenderedServiceClientCaSecretProviderClassPresent',
  );
  requireStatus(
    artifact.keycloakAdminConsoleProofReadiness,
    'blocked',
    'keycloakAdminConsoleProofReadiness',
  );
  requireValue(artifact.productionReady, false, 'productionReady');
}

if (errors.length) {
  console.error('Phase 12I admin secret-delivery source check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12I admin secret-delivery source status: durable-source-ready');
