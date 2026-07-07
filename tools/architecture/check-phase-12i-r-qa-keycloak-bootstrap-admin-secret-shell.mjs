#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.md';
const QA_TFVARS = 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json';

const REQUIRED_VALUES = {
  statusClass: 'blocked',
  liveProofPassed: false,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'durable-desired-state-change-required',
  phase: '12I-R',
  objective: 'qa-keycloak-bootstrap-admin-secret-shell-runtime-repair',
  stream: 'A',
  streamBranch: 'codex/stream-b-admin-secret-recovery',
  liveMutationPerformed: true,
  secretManagerMutationPerformed: true,
  secretValueAdded: true,
  secretValuesPrinted: false,
  secretValuesDecoded: false,
  privateKeysCommitted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  qaProjectId: 'veyviz-qa',
  qaSecretName: 'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password',
  qaSecretMetadataPresent: true,
  qaSecretResourceName:
    'projects/283484529137/secrets/veyviz-qa-premium-cell-keycloak-bootstrap-admin-password',
  qaSecretEnabledVersionPresent: true,
  qaSecretVersionListResult: 'enabled-version-present',
  qaTerraformTfvarsDeclareSecret: true,
  qaTerraformTfvarsDeclareSecretAccessBindings: true,
  qaTerraformBackendConfigured: false,
  qaTerraformApplyPerformed: false,
  qaTerraformPlanSafeToApply: false,
  qaTerraformBackendBlockerCarriedForward: true,
  qaHelmReleasePresent: true,
  qaHelmReleaseRevision: 67,
  qaHelmApplyPerformed: true,
  qaSecretSyncObjectPresent: true,
  qaRenderedKeycloakRuntimeSecretProviderPresent: true,
  qaRenderedKeycloakRuntimeSecretTarget: 'keycloak-runtime-secrets',
  qaRenderedKeycloakRuntimeSecretRefsTotal: 12,
  qaRenderedKeycloakRuntimeSecretRefsWithSecretPresent: 12,
  qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion: 12,
  qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersionLiveCount: 0,
  qaRenderedKeycloakRuntimeSecretRefsExistingRuntimeSourceDiscovered: true,
  qaRuntimeBootstrapSecretContainsAllNineMissingRefs: false,
  qaWebAuthBootstrapSecretContainsAllNineMissingRefs: false,
  qaSecretSyncLiveProbeResult: 'create-succeeded',
  qaHelmListProbeResult: 'release-present-revision-67',
  keycloakServiceAccountLiveProbeResult: 'present',
  liveKeycloakDeploymentSecretSource: 'keycloak-runtime-secrets',
  liveKeycloakUsesHelmSecretSync: true,
  liveKeycloakServiceAccountName: 'keycloak',
  liveKeycloakServiceAccountPresent: true,
  keycloakRuntimeSecretProviderApplied: true,
  keycloakRuntimeSecretSyncApplied: true,
  keycloakRuntimeSyncedSecretPresent: true,
  keycloakAdminConsoleProofReadiness: 'blocked',
  productAdminCredentialRefPresent: true,
  productAdminRbacProofPassed: true,
  adminAuditProofPassed: true,
  publicIngestMtlsIngressPresent: false,
  externalAiIngestValidated: 'blocked',
  mtlsContractValidated: 'blocked',
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  productionReady: false,
  rollbackCommand:
    'gcloud secrets delete <metadata-only-keycloak-runtime-secret-shell> --project=veyviz-qa',
};

const REQUIRED_LABELS = {
  'managed-by': 'codex',
  phase: '12i-r',
  environment: 'qa',
  purpose: 'keycloak-bootstrap-admin',
};
const REQUIRED_BLOCKERS = [
  'All 12 QA Keycloak runtime Secret Manager metadata shells exist and have enabled versions without printing values',
  'QA Helm release veyviz-qa is deployed at revision 67',
  'QA Helm-rendered keycloak-runtime-secrets SecretSync reports CreateSucceeded and created the synced runtime secret',
  'QA live Keycloak uses the Helm-rendered keycloak service account and keycloak-runtime-secrets path',
  'QA Terraform backend/apply remains blocked, so the metadata-only Secret Manager refs are live drift until imported or reconciled',
  'Durable admin bootstrap/recovery still needs Terraform import/plan and Helm hook/recovery proof after the earlier live admin/RBAC repair',
  'public service-client mTLS ingress and external AI ingest proof remain blocked',
];
const REQUIRED_VALIDATIONS = [
  'gcloud secrets describe veyviz-qa-premium-cell-keycloak-bootstrap-admin-password --project=veyviz-qa --format="value(name)"',
  'gcloud secrets versions list veyviz-qa-premium-cell-keycloak-bootstrap-admin-password --project=veyviz-qa --filter="state=enabled" --format="value(name)"',
  'gcloud secrets describe <each rendered keycloak-runtime-secret-provider Secret Manager ref> --project=veyviz-qa --format="value(name)"',
  "kubectl -n veyviz-qa get deployment keycloak -o jsonpath=\"{range .spec.template.spec.containers[0].env[*]}{.name}{'\\t'}{.valueFrom.secretKeyRef.name}{'\\t'}{.valueFrom.secretKeyRef.key}{'\\n'}{end}\"",
  'kubectl -n veyviz-qa get serviceaccount keycloak -o name',
  'kubectl -n veyviz-qa get secretproviderclass keycloak-runtime-secret-provider -o name',
  'kubectl -n veyviz-qa get secretsync keycloak-runtime-secrets -o name',
  'helm list -n veyviz-qa',
  'kubectl -n veyviz-qa get secretsync',
  'node --test tools/architecture/check-phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.test.mjs',
  'node tools/architecture/check-phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.mjs',
  'node --test tools/architecture/check-phase-12i-admin-secret-delivery-source.test.mjs',
  'node tools/architecture/check-phase-12i-admin-secret-delivery-source.mjs',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];
const REPORT_FRAGMENTS = [
  'Phase 12I-R QA Keycloak Bootstrap Admin Secret Shell',
  '`statusClass=blocked`',
  '`qaSecretMetadataPresent=true`',
  '`qaSecretEnabledVersionPresent=true`',
  '`secretValueAdded=true`',
  '`secretValuesPrinted=false`',
  '`secretValuesDecoded=false`',
  'All 12 rendered Secret Manager refs now have enabled versions without printing values.',
  '`productAdminRbacProofPassed=true`',
  '`adminAuditProofPassed=true`',
  '`liveKeycloakDeploymentSecretSource=keycloak-runtime-secrets`',
  '`qaRenderedKeycloakRuntimeSecretRefsTotal=12`',
  '`qaRenderedKeycloakRuntimeSecretRefsWithSecretPresent=12`',
  '`qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion=12`',
  'QA Terraform backend/apply remains blocked',
  'QA Helm release veyviz-qa is deployed at revision 67',
  'Public service-client mTLS ingress and external AI ingest proof remain blocked.',
  '`productionReady=false`',
];
const FORBIDDEN_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'secretPayload',
  'password=',
  'token=',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'private_key',
  'client_secret',
  '.eyJ',
];
const REQUIRED_ENABLED_REFS = [
  'veyviz-qa-premium-cell-keycloak-admin-password',
  'veyviz-qa-premium-cell-keycloak-admin-username',
  'veyviz-qa-premium-cell-web-oidc-client-secret',
  'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password',
  'veyviz-qa-premium-cell-keycloak-bootstrap-lnpr-denied-password',
  'veyviz-qa-premium-cell-keycloak-bootstrap-viewer-password',
  'veyviz-qa-premium-cell-keycloak-api-client-secret',
  'veyviz-qa-premium-cell-keycloak-bridge-client-secret',
  'veyviz-qa-premium-cell-keycloak-db-username',
  'veyviz-qa-premium-cell-keycloak-e2e-client-secret',
  'veyviz-qa-premium-cell-keycloak-smtp-password',
  'veyviz-qa-premium-cell-keycloak-db-password',
];

const REQUIRED_METADATA_ONLY_REFS = [];

const REQUIRED_RUNTIME_BOOTSTRAP_KEYS = [
  'KEYCLOAK_ADMIN',
  'KEYCLOAK_ADMIN_PASSWORD',
  'KEYCLOAK_CLIENT_SECRET_WEB',
  'TENANT_A_READ_ONLY_PASSWORD',
  'TENANT_A_READ_ONLY_USERNAME',
  'TENANT_B_READ_ONLY_PASSWORD',
  'TENANT_B_READ_ONLY_USERNAME',
];

const REQUIRED_WEB_AUTH_BOOTSTRAP_KEYS = [
  'INTERNAL_SERVICE_TOKEN',
  'NEXTAUTH_SECRET',
  'OIDC_CLIENT_SECRET',
];

const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required Phase 12I-R file: ${path}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function readJson(path) {
  const source = readRequired(path);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${path} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function scanForbidden(path, source) {
  for (const fragment of FORBIDDEN_FRAGMENTS) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const tfvarsSource = readRequired(QA_TFVARS);
const artifact = readJson(ARTIFACT_PATH);
const tfvars = readJson(QA_TFVARS);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  for (const [key, expected] of Object.entries(REQUIRED_LABELS)) {
    if (artifact.qaSecretLabelsObserved?.[key] !== expected) {
      errors.push(`qaSecretLabelsObserved.${key} must be ${JSON.stringify(expected)}.`);
    }
  }
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
  if (!Array.isArray(artifact.qaRenderedKeycloakRuntimeSecretRefsMissing)) {
    errors.push('qaRenderedKeycloakRuntimeSecretRefsMissing must be an array.');
  } else if (artifact.qaRenderedKeycloakRuntimeSecretRefsMissing.length !== 0) {
    errors.push(
      'qaRenderedKeycloakRuntimeSecretRefsMissing must be empty after metadata shell creation.',
    );
  }
  requireArrayIncludes(
    artifact.qaRenderedKeycloakRuntimeSecretRefsEnabledVersionPresent,
    REQUIRED_ENABLED_REFS,
    'qaRenderedKeycloakRuntimeSecretRefsEnabledVersionPresent',
  );
  if (
    artifact.qaRenderedKeycloakRuntimeSecretRefsEnabledVersionPresent?.length !==
    REQUIRED_ENABLED_REFS.length
  ) {
    errors.push(
      'qaRenderedKeycloakRuntimeSecretRefsEnabledVersionPresent must contain only the expected refs.',
    );
  }
  requireArrayIncludes(
    artifact.qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersion,
    REQUIRED_METADATA_ONLY_REFS,
    'qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersion',
  );
  if (
    artifact.qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersion?.length !==
    REQUIRED_METADATA_ONLY_REFS.length
  ) {
    errors.push(
      'qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersion must contain only the expected refs.',
    );
  }
  requireArrayIncludes(
    artifact.qaRuntimeBootstrapSecretKeyNamesObserved,
    REQUIRED_RUNTIME_BOOTSTRAP_KEYS,
    'qaRuntimeBootstrapSecretKeyNamesObserved',
  );
  if (
    artifact.qaRuntimeBootstrapSecretKeyNamesObserved?.length !==
    REQUIRED_RUNTIME_BOOTSTRAP_KEYS.length
  ) {
    errors.push('qaRuntimeBootstrapSecretKeyNamesObserved must contain only the expected keys.');
  }
  requireArrayIncludes(
    artifact.qaWebAuthBootstrapSecretKeyNamesObserved,
    REQUIRED_WEB_AUTH_BOOTSTRAP_KEYS,
    'qaWebAuthBootstrapSecretKeyNamesObserved',
  );
  if (
    artifact.qaWebAuthBootstrapSecretKeyNamesObserved?.length !==
    REQUIRED_WEB_AUTH_BOOTSTRAP_KEYS.length
  ) {
    errors.push('qaWebAuthBootstrapSecretKeyNamesObserved must contain only the expected keys.');
  }
}

if (tfvars) {
  if (!tfvars.secret_names?.includes('veyviz-qa-premium-cell-keycloak-bootstrap-admin-password')) {
    errors.push(`${QA_TFVARS} must declare the QA keycloak bootstrap admin secret name.`);
  }
  const readers =
    tfvars.secret_access_bindings?.['veyviz-qa-premium-cell-keycloak-bootstrap-admin-password'];
  for (const reader of ['external-secrets', 'keycloak']) {
    if (!readers?.includes(reader)) {
      errors.push(`${QA_TFVARS} must bind ${reader} to the QA keycloak bootstrap admin secret.`);
    }
  }
}

for (const fragment of REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);
scanForbidden(QA_TFVARS, tfvarsSource);

if (errors.length) {
  console.error('Phase 12I-R QA keycloak bootstrap admin secret shell check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12I-R QA keycloak bootstrap admin secret shell check passed.');
