#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12h-platform-private-db-execution.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12h-platform-private-db-execution.md';

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'postgres://',
  'postgresql://',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
  '.eyJ',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-12h-platform-private-db-execution.test.mjs',
  'node tools/architecture/check-phase-12h-platform-private-db-execution.mjs',
  'pnpm --filter @veyviz/device-identity run test',
  'pnpm --filter @veyviz/device-identity run build',
  'docker build -f services/device-identity/Dockerfile -t veyviz-local/device-identity-service:codex-source-check .',
  'docker build -f services/device-identity/Dockerfile -t asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres .',
  'docker push asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres',
  'gcloud artifacts docker images describe asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres --format="value(image_summary.digest)"',
  'gcloud container clusters update veyviz-qa-gke-asia-south1 --region asia-south1 --project veyviz-qa --enable-secret-manager --enable-secret-manager-rotation --secret-manager-rotation-interval=120s',
  'kubectl get crd secretproviderclasses.secrets-store.csi.x-k8s.io secretproviderclasspodstatuses.secrets-store.csi.x-k8s.io',
  'kubectl -n veyviz-qa get serviceaccount device-identity-service',
  'kubectl -n veyviz-qa get secret internal-http-pki',
  'kubectl -n veyviz-qa rollout status deployment/device-identity-service --timeout=300s',
  'kubectl -n veyviz-qa get secretproviderclasspodstatus',
  'kubectl -n veyviz-qa exec <device-identity-pod> -- node -e <health-command-smoke>',
  'node tools/k8s/validate-image-inventory.mjs',
  'node tools/k8s/validate-image-build-readiness.mjs',
  'node tools/k8s/validate-all-kustomize.mjs',
  'node tools/k8s/validate-service-pack-catalog.mjs',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12H file: ${filePath}`);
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

function requireValue(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireArray(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    errors.push(`${label} must be exactly ${JSON.stringify(expected)}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  requireValue(artifact.phase, '12H', 'phase');
  requireValue(artifact.objective, 'platform-private-db-execution', 'objective');
  requireValue(artifact.liveMutationPerformed, true, 'liveMutationPerformed');
  requireValue(artifact.targetEnvironment?.projectId, 'veyviz-qa', 'targetEnvironment.projectId');
  requireValue(artifact.targetEnvironment?.namespace, 'veyviz-qa', 'targetEnvironment.namespace');
  requireValue(artifact.policyAuditDbReady, 'pass', 'policyAuditDbReady');
  requireValue(artifact.policyAuditPrivateDbCreated, true, 'policyAuditPrivateDbCreated');
  requireValue(artifact.policyAuditDbName, 'veyviz_policy_audit', 'policyAuditDbName');
  requireValue(artifact.policyAuditDbUserCreated, true, 'policyAuditDbUserCreated');
  requireValue(artifact.policyAuditDbUserName, 'veyviz_policy_audit_app', 'policyAuditDbUserName');
  requireValue(artifact.policyAuditSecretName, 'policy-audit-private-db', 'policyAuditSecretName');
  requireArray(
    artifact.policyAuditSecretKeysObserved,
    ['POLICY_AUDIT_DB_PASSWORD', 'POLICY_AUDIT_DB_URL'],
    'policyAuditSecretKeysObserved',
  );
  requireValue(artifact.policyAuditDeploymentReady, true, 'policyAuditDeploymentReady');
  requireValue(artifact.policyAuditServiceType, 'ClusterIP', 'policyAuditServiceType');
  if (
    !artifact.policyAuditImageDigest?.startsWith(
      'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/policy-audit-service@sha256:',
    )
  ) {
    errors.push('policyAuditImageDigest must be a pinned Artifact Registry digest.');
  }
  requireValue(artifact.policyAuditHealthLive, 'pass', 'policyAuditHealthLive');
  requireValue(artifact.policyAuditHealthReady, 'pass', 'policyAuditHealthReady');
  requireValue(artifact.policyAuditHealthDeep, 'pass', 'policyAuditHealthDeep');
  requireValue(artifact.policyAuditTrafficSwitched, true, 'policyAuditTrafficSwitched');
  requireValue(artifact.runtimeConfigDbReady, 'pass', 'runtimeConfigDbReady');
  requireValue(artifact.runtimeConfigDbTarget, 'veyviz_runtime_config', 'runtimeConfigDbTarget');
  requireValue(
    artifact.runtimeConfigEvidenceCarriedForwardFrom12J,
    true,
    'runtimeConfigEvidenceCarriedForwardFrom12J',
  );
  requireValue(artifact.deviceIdentityDbReady, 'pass', 'deviceIdentityDbReady');
  requireValue(artifact.deviceIdentityDbTarget, 'veyviz_device_identity', 'deviceIdentityDbTarget');
  requireValue(
    artifact.deviceIdentityDbProviderTarget,
    'postgresql',
    'deviceIdentityDbProviderTarget',
  );
  requireValue(artifact.deviceIdentityDbUserCreated, true, 'deviceIdentityDbUserCreated');
  requireValue(
    artifact.deviceIdentityDbUserTarget,
    'veyviz_device_identity_app',
    'deviceIdentityDbUserTarget',
  );
  requireValue(
    artifact.deviceIdentityDbRuntimeProbeSourceImplemented,
    true,
    'deviceIdentityDbRuntimeProbeSourceImplemented',
  );
  requireValue(
    artifact.deviceIdentityDbRuntimeProbeMode,
    'runtime-read-write-owner-proof',
    'deviceIdentityDbRuntimeProbeMode',
  );
  requireArray(
    artifact.deviceIdentityDbEnvContract,
    [
      'DEVICE_IDENTITY_DB_URL_FILE',
      'DEVICE_IDENTITY_DB_PASSWORD_FILE',
      'DEVICE_IDENTITY_DB_NAME',
      'DEVICE_IDENTITY_DB_USER',
    ],
    'deviceIdentityDbEnvContract',
  );
  requireValue(
    artifact.deviceIdentityDbSourceStatus,
    'runtime-proof',
    'deviceIdentityDbSourceStatus',
  );
  requireValue(
    artifact.deviceIdentityDbDurablePostgresBackportRequired,
    false,
    'deviceIdentityDbDurablePostgresBackportRequired',
  );
  requireValue(
    artifact.deviceIdentityDbDurablePostgresBackportCompleted,
    true,
    'deviceIdentityDbDurablePostgresBackportCompleted',
  );
  requireValue(artifact.deviceIdentityDeploymentReady, true, 'deviceIdentityDeploymentReady');
  requireValue(
    artifact.deviceIdentityServicePackageExists,
    true,
    'deviceIdentityServicePackageExists',
  );
  requireValue(
    artifact.deviceIdentityServicePackageBuildPasses,
    true,
    'deviceIdentityServicePackageBuildPasses',
  );
  requireValue(
    artifact.deviceIdentityServicePackageTestsPass,
    true,
    'deviceIdentityServicePackageTestsPass',
  );
  requireValue(artifact.deviceIdentityDockerfileExists, true, 'deviceIdentityDockerfileExists');
  requireValue(
    artifact.deviceIdentityImageBuildSourceReady,
    true,
    'deviceIdentityImageBuildSourceReady',
  );
  requireValue(
    artifact.deviceIdentityLocalNoPushImageBuildPasses,
    true,
    'deviceIdentityLocalNoPushImageBuildPasses',
  );
  requireValue(
    artifact.deviceIdentityLocalNoPushImageTag,
    'veyviz-local/device-identity-service:codex-source-check',
    'deviceIdentityLocalNoPushImageTag',
  );
  requireValue(artifact.deviceIdentityImagePushed, true, 'deviceIdentityImagePushed');
  requireValue(
    artifact.deviceIdentityImageTag,
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres',
    'deviceIdentityImageTag',
  );
  requireValue(
    artifact.deviceIdentityImmutableDigestCaptured,
    true,
    'deviceIdentityImmutableDigestCaptured',
  );
  requireValue(
    artifact.deviceIdentityImageDigest,
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a',
    'deviceIdentityImageDigest',
  );
  requireValue(
    artifact.deviceIdentityLivePreflightExecuted,
    true,
    'deviceIdentityLivePreflightExecuted',
  );
  requireValue(
    artifact.deviceIdentitySecretProviderClassCrdAvailable,
    true,
    'deviceIdentitySecretProviderClassCrdAvailable',
  );
  requireValue(
    artifact.deviceIdentityExternalSecretCrdAvailable,
    false,
    'deviceIdentityExternalSecretCrdAvailable',
  );
  requireValue(
    artifact.deviceIdentityServiceAccountExists,
    true,
    'deviceIdentityServiceAccountExists',
  );
  requireValue(
    artifact.deviceIdentityInternalPkiSecretExists,
    true,
    'deviceIdentityInternalPkiSecretExists',
  );
  requireValue(
    artifact.deviceIdentitySecretManagerCsiAddonEnabled,
    true,
    'deviceIdentitySecretManagerCsiAddonEnabled',
  );
  requireValue(
    artifact.deviceIdentitySecretManagerCsiDriverName,
    'secrets-store-gke.csi.k8s.io',
    'deviceIdentitySecretManagerCsiDriverName',
  );
  requireValue(
    artifact.deviceIdentitySecretProviderClassProvider,
    'gke',
    'deviceIdentitySecretProviderClassProvider',
  );
  requireValue(
    artifact.deviceIdentitySecretProviderClassMounted,
    true,
    'deviceIdentitySecretProviderClassMounted',
  );
  requireValue(
    artifact.deviceIdentitySecretProviderClassMountedObjectCount,
    3,
    'deviceIdentitySecretProviderClassMountedObjectCount',
  );
  requireValue(artifact.deviceIdentityHealthLive, 'pass', 'deviceIdentityHealthLive');
  requireValue(artifact.deviceIdentityHealthReady, 'pass', 'deviceIdentityHealthReady');
  requireValue(artifact.deviceIdentityHealthDeep, 'warn', 'deviceIdentityHealthDeep');
  requireValue(
    artifact.deviceIdentityDbExecutionProof,
    'runtime-proof-postgresql-read-write-owner-proof',
    'deviceIdentityDbExecutionProof',
  );
  requireValue(
    artifact.deviceIdentityLiveRolloutCommandHealthExecuted,
    true,
    'deviceIdentityLiveRolloutCommandHealthExecuted',
  );
  requireValue(
    artifact.deviceIdentityTerraformSecretSourceDefined,
    true,
    'deviceIdentityTerraformSecretSourceDefined',
  );
  requireArray(
    artifact.deviceIdentityTerraformSecretNames,
    [
      'veyviz-prod-premium-cell-device-identity-db-url',
      'veyviz-prod-premium-cell-device-identity-db-password',
    ],
    'deviceIdentityTerraformSecretNames',
  );
  requireValue(
    artifact.deviceIdentitySecretAccessBoundToWorkload,
    true,
    'deviceIdentitySecretAccessBoundToWorkload',
  );
  requireValue(
    artifact.deviceIdentityHelmWorkloadSourceDefined,
    true,
    'deviceIdentityHelmWorkloadSourceDefined',
  );
  requireValue(
    artifact.deviceIdentityHelmSecretProviderClassDefined,
    true,
    'deviceIdentityHelmSecretProviderClassDefined',
  );
  requireValue(
    artifact.deviceIdentityHelmServiceRendered,
    true,
    'deviceIdentityHelmServiceRendered',
  );
  requireValue(
    artifact.deviceIdentityRuntimeBundlesRegenerated,
    true,
    'deviceIdentityRuntimeBundlesRegenerated',
  );
  if (
    !artifact.deviceIdentityBlocker?.includes('deployed in veyviz-qa') ||
    !artifact.deviceIdentityBlocker?.includes('PostgreSQL runtime read-write owner proof') ||
    !artifact.deviceIdentityBlocker?.includes('private DB ownership now passes') ||
    !artifact.deviceIdentityBlocker?.includes('mTLS validation remains deferred to 12I')
  ) {
    errors.push(
      'deviceIdentityBlocker must record the exact remaining device-identity mTLS blocker.',
    );
  }
  requireValue(artifact.leastPrivilegeUsersCreated, true, 'leastPrivilegeUsersCreated');
  requireArray(
    artifact.leastPrivilegeUsersCreatedFor,
    ['policy-audit', 'runtime-config', 'device-identity'],
    'leastPrivilegeUsersCreatedFor',
  );
  requireValue(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  requireValue(artifact.secretValuesDecoded, false, 'secretValuesDecoded');
  requireValue(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  requireValue(artifact.tenantPayloadsCommitted, false, 'tenantPayloadsCommitted');
  requireValue(artifact.deviceMtlsBehaviorChanged, false, 'deviceMtlsBehaviorChanged');
  requireValue(artifact.serviceClientContractChanged, false, 'serviceClientContractChanged');
  requireValue(artifact.runtimeConfigBehaviorChanged, false, 'runtimeConfigBehaviorChanged');
  requireValue(artifact.productionReady, false, 'productionReady');
  requireArray(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

requireFragments(REPORT_PATH, reportSource, [
  'Phase 12H Platform Private DB Execution',
  '`policy-audit-service` private DB execution: `pass`',
  '`runtime-config` private DB execution: `pass`',
  '`device-identity` service package: `pass`',
  '`device-identity` private DB execution: `pass`',
  'DB target: `veyviz_policy_audit`',
  'App principal: `veyviz_policy_audit_app`',
  'Service type: `ClusterIP`',
  'Health: live `pass`, ready `pass`, deep `pass`',
  'No secret values, DB URLs, raw logs, raw tenant payloads, cookies, tokens, or storage states were printed or committed.',
  'Package: `@veyviz/device-identity`',
  'Dockerfile: `services/device-identity/Dockerfile`',
  'Image build source: `ready`',
  'Local no-push image build: `pass`',
  'Registry push: `true`',
  'QA image tag: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres`',
  'Immutable digest captured: `true`',
  'QA image digest: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a`',
  'Live rollout image tag: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres`',
  'Live rollout digest: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a`',
  'GKE Secret Manager CSI add-on: `enabled`',
  'CSI driver: `secrets-store-gke.csi.k8s.io`',
  'SecretProviderClass provider: `gke`',
  'ServiceAccount: `device-identity-service`',
  'Internal HTTP PKI secret: `internal-http-pki`',
  'SecretProviderClass mount: `pass`, mounted objects `3`',
  'Deployment readiness: `pass`',
  'Health surface: live `pass`, ready `pass`, deep `warn`',
  'DB provider target: `postgresql`',
  'Source DB probe: `runtime-proof`, `runtime-read-write-owner-proof`',
  'Source env contract: `DEVICE_IDENTITY_DB_URL_FILE`, `DEVICE_IDENTITY_DB_PASSWORD_FILE`, `DEVICE_IDENTITY_DB_NAME`, `DEVICE_IDENTITY_DB_USER`',
  'Terraform Secret Manager sources: `veyviz-prod-premium-cell-device-identity-db-url`, `veyviz-prod-premium-cell-device-identity-db-password`',
  'Helm/Kustomize workload source: `device-identity-service`',
  'Runtime bundles regenerated: default and cost-cell',
  '`secretproviderclasses.secrets-store.csi.x-k8s.io` CRD: present',
  '`externalsecrets.external-secrets.io` CRD: missing',
  '`serviceaccount/device-identity-service`: present',
  '`secret/internal-http-pki`: present',
  'Device-identity private DB ownership now passes in `veyviz-qa`.',
  'Live TCP health returned ready `pass` with `device-identity.private-db-runtime` reason `private-db-runtime-read-write-owner-proof`.',
  'Deep health remains `warn` only because `device-identity.mtls-contract` remains deferred to 12I.',
  'productionReady=false',
]);

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12H platform private DB execution check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12H platform private DB execution check passed.');
