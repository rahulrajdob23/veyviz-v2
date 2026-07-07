#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12j-runtime-config-private-db-execution.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12j-runtime-config-private-db-execution.md';

const SOURCE_FILES = [
  'services/runtime-config-controller/src/topology-source.ts',
  'services/runtime-config-controller/src/models/configmap-model.ts',
  'services/runtime-config-controller/src/k8s/apply.ts',
  'services/runtime-config-controller/test/topology-source.test.mjs',
  'services/runtime-config-controller/test/k8s-apply.test.mjs',
  'deploy/terraform/modules/tenant-cell/main.tf',
  'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
  'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
  'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  'tools/deploy/validate-product-deployment-config.test.mjs',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-12j-runtime-config-private-db-execution.test.mjs',
  'node tools/architecture/check-phase-12j-runtime-config-private-db-execution.mjs',
  'node --test tools/deploy/validate-product-deployment-config.test.mjs',
  'helm template veyviz-qa deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  'pnpm --filter @veyviz/runtime-config-controller run test',
  'pnpm --filter @veyviz/runtime-config-controller run build',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'node tools/security/docker-build-context-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12J file: ${filePath}`);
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
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  requireValue(artifact.phase, '12J', 'phase');
  requireValue(artifact.sourceMutationPerformed, true, 'sourceMutationPerformed');
  requireValue(artifact.terraformBacked, true, 'terraformBacked');
  requireValue(artifact.helmBacked, true, 'helmBacked');
  requireValue(
    artifact.durableRuntimeConfigMongoSecretGenerated,
    true,
    'durableRuntimeConfigMongoSecretGenerated',
  );
  requireValue(
    artifact.prodPremiumCellTfvarsSecretDeclared,
    true,
    'prodPremiumCellTfvarsSecretDeclared',
  );
  requireValue(artifact.prodSharedTfvarsSecretDeclared, true, 'prodSharedTfvarsSecretDeclared');
  requireValue(
    artifact.qaPremiumCellTfvarsSecretDeclared,
    true,
    'qaPremiumCellTfvarsSecretDeclared',
  );
  requireValue(
    artifact.runtimeConfigMongoSecretLeastPrivilegeBound,
    true,
    'runtimeConfigMongoSecretLeastPrivilegeBound',
  );
  requireValue(artifact.helmRuntimeConfigCsiWired, true, 'helmRuntimeConfigCsiWired');
  requireValue(
    artifact.topologyMongoGrantRemovedFromRuntimeConfigController,
    true,
    'topologyMongoGrantRemovedFromRuntimeConfigController',
  );
  requireValue(artifact.liveMutationPerformed, true, 'liveMutationPerformed');
  requireValue(artifact.runtimeConfigPrivateDbCreated, true, 'runtimeConfigPrivateDbCreated');
  requireValue(artifact.runtimeConfigDbName, 'veyviz_runtime_config', 'runtimeConfigDbName');
  requireValue(artifact.runtimeConfigDbUserCreated, true, 'runtimeConfigDbUserCreated');
  requireValue(
    artifact.runtimeConfigDbUserName,
    'veyviz_runtime_config_app',
    'runtimeConfigDbUserName',
  );
  requireValue(
    artifact.runtimeConfigSecretName,
    'qa-runtime-config-mongo-auth',
    'runtimeConfigSecretName',
  );
  requireValue(
    artifact.runtimeConfigServiceUsesPrivateDb,
    true,
    'runtimeConfigServiceUsesPrivateDb',
  );
  requireValue(
    artifact.runtimeConfigControllerImageBuiltAndPushed,
    true,
    'runtimeConfigControllerImageBuiltAndPushed',
  );
  if (
    !artifact.runtimeConfigControllerImage?.digest?.startsWith(
      'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/runtime-config-controller@sha256:',
    )
  ) {
    errors.push(
      'runtimeConfigControllerImage.digest must be a pinned runtime-config-controller digest.',
    );
  }
  requireValue(
    artifact.runtimeConfigControllerDeploymentReady,
    true,
    'runtimeConfigControllerDeploymentReady',
  );
  requireValue(
    artifact.runtimeConfigControllerServiceType,
    'ClusterIP',
    'runtimeConfigControllerServiceType',
  );
  requireValue(
    artifact.runtimeConfigControllerHealthStatus,
    'pass',
    'runtimeConfigControllerHealthStatus',
  );
  requireValue(
    artifact.runtimeConfigControllerStatusReason,
    'NoTargetsRequested',
    'runtimeConfigControllerStatusReason',
  );
  requireValue(artifact.runtimeConfigRequestMode, 'enforce', 'runtimeConfigRequestMode');
  requireValue(artifact.runtimeConfigRequestGeneration, 1201, 'runtimeConfigRequestGeneration');
  requireArray(
    artifact.runtimeConfigActiveTargetsRequested,
    [],
    'runtimeConfigActiveTargetsRequested',
  );
  requireValue(
    artifact.runtimeConfigTargetWorkloadMutationPerformed,
    false,
    'runtimeConfigTargetWorkloadMutationPerformed',
  );
  requireValue(
    artifact.runtimeConfigTopologySnapshotCopied,
    true,
    'runtimeConfigTopologySnapshotCopied',
  );
  requireValue(
    artifact.runtimeConfigTopologySnapshotCountsCaptured,
    true,
    'runtimeConfigTopologySnapshotCountsCaptured',
  );
  for (const collection of [
    'devices',
    'device_agent_bindings',
    'device_camera_bindings',
    'cameras',
  ]) {
    requireValue(
      artifact.runtimeConfigTopologySnapshotCounts?.[collection],
      0,
      `runtimeConfigTopologySnapshotCounts.${collection}`,
    );
  }
  requireValue(
    artifact.runtimeConfigWorkloadConsumersPresent,
    false,
    'runtimeConfigWorkloadConsumersPresent',
  );
  requireValue(
    artifact.runtimeConfigWorkloadApplyStatus,
    'not-attempted-no-active-targets',
    'runtimeConfigWorkloadApplyStatus',
  );
  requireValue(
    artifact.runtimeConfigGeneratedConfigMapsChanged,
    false,
    'runtimeConfigGeneratedConfigMapsChanged',
  );
  requireValue(
    artifact.topologyRuntimeConfigCompatibilityPreserved,
    true,
    'topologyRuntimeConfigCompatibilityPreserved',
  );
  requireValue(artifact.deviceMtlsBehaviorChanged, false, 'deviceMtlsBehaviorChanged');
  requireValue(artifact.serviceClientContractChanged, false, 'serviceClientContractChanged');
  requireValue(artifact.runtimeConfigBehaviorChanged, false, 'runtimeConfigBehaviorChanged');
  requireValue(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  requireValue(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  requireValue(artifact.tenantPayloadsCommitted, false, 'tenantPayloadsCommitted');
  requireValue(artifact.productionReady, false, 'productionReady');
  requireArray(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

requireFragments(REPORT_PATH, reportSource, [
  'Phase 12J Runtime-Config Private DB Ownership Execution',
  'Private DB: `veyviz_runtime_config`',
  'App principal: `veyviz_runtime_config_app`',
  'Service type: `ClusterIP`',
  'Health: `pass`',
  'NoTargetsRequested',
  'did not request ACL, processor, or transcoder target mutation',
  'productionReady=false',
]);

const topologySource = readRequired(SOURCE_FILES[0]);
requireFragments(SOURCE_FILES[0], topologySource, [
  'RUNTIME_CONFIG_MONGO_URI_FILE',
  'RUNTIME_CONFIG_MONGO_URI',
  'RUNTIME_CONFIG_MONGO_DB',
  'MONGO_URI_FILE',
  'MONGO_URI',
  'MONGO_DB',
]);

const parserSource = readRequired(SOURCE_FILES[1]);
requireFragments(SOURCE_FILES[1], parserSource, ['rawTargets.length !== targets.length']);

const applySource = readRequired(SOURCE_FILES[2]);
requireFragments(SOURCE_FILES[2], applySource, [
  'NoTargetsRequested',
  'plan.generatedConfigMaps.length === 0',
]);

const topologyTest = readRequired(SOURCE_FILES[3]);
requireFragments(SOURCE_FILES[3], topologyTest, [
  'prefers runtime-config scoped mounted URI files',
  'prefers runtime-config scoped DB env before generic DB env',
]);

const applyTest = readRequired(SOURCE_FILES[4]);
requireFragments(SOURCE_FILES[4], applyTest, [
  'records ready status for an enforce request with no active targets',
  'NoTargetsRequested',
]);

requireFragments(SOURCE_FILES[5], readRequired(SOURCE_FILES[5]), [
  '"${local.secret_prefix}-runtime-config-mongo-uri"',
  'veyviz_runtime_config',
]);

for (const filePath of [SOURCE_FILES[6], SOURCE_FILES[7], SOURCE_FILES[8]]) {
  const source = readRequired(filePath);
  requireFragments(filePath, source, ['runtime-config-mongo-uri', '"runtime-config-controller"']);
  if (source.includes('"topology-mongo-uri": ["runtime-config-controller"')) {
    errors.push(`${filePath} must not grant topology-mongo-uri to runtime-config-controller.`);
  }
}

for (const filePath of [SOURCE_FILES[9], SOURCE_FILES[10]]) {
  requireFragments(filePath, readRequired(filePath), [
    'RUNTIME_CONFIG_MONGO_URI_FILE',
    '/run/secrets/veyviz/runtime-config/MONGO_URI',
    'RUNTIME_CONFIG_MONGO_DB',
    'veyviz_runtime_config',
    'runtime-config-controller-secret-manager-placeholder',
    'runtime-config-mongo-uri',
  ]);
}

requireFragments(SOURCE_FILES[11], readRequired(SOURCE_FILES[11]), [
  'runtime-config-mongo-uri',
  'runtime-config private Mongo URI is Terraform-owned and least-privilege bound',
]);

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12J runtime-config private DB execution check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12J runtime-config private DB execution check passed.');
