#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const RESULT_PATH = 'artifacts/architecture/qa-secret-access-iam-binding-result.json';
const REPORT_PATH = 'docs/architecture/qa-secret-access-iam-binding-result.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_MUTATION_SCOPE = 'apply-approved-secret-level-iam-bindings-only';
const REQUIRED_BINDING_ROLE = 'roles/secretmanager.secretAccessor';
const REQUIRED_BINDING_SCOPE = 'secret-level-only';

const APPROVED_BINDINGS = [
  {
    secret: 'veyviz-qa-reports-mongo-uri',
    member: 'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
  },
  {
    secret: 'veyviz-qa-reports-mongo-password',
    member: 'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
  },
  {
    secret: 'veyviz-qa-internal-service-token',
    member: 'serviceAccount:veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
  },
  {
    secret: 'veyviz-qa-reports-mongo-uri',
    member: 'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
  },
  {
    secret: 'veyviz-qa-reports-mongo-password',
    member: 'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
  },
];

const REQUIRED_SECRET_NAMES = [
  'veyviz-qa-reports-mongo-uri',
  'veyviz-qa-reports-mongo-password',
  'veyviz-qa-internal-service-token',
  'veyviz-qa-keycloak-admin-bootstrap',
  'veyviz-qa-service-client-ca',
];

const REQUIRED_RESULT_VALUES = {
  phase: '3K-G',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  mutationScope: REQUIRED_MUTATION_SCOPE,
  bindingRole: REQUIRED_BINDING_ROLE,
  bindingScope: REQUIRED_BINDING_SCOPE,
  projectIamBindingsChanged: false,
  secretIamBindingsChanged: true,
  secretAccessGranted: true,
  projectLevelSecretAccessorGranted: false,
  secretManagerAdminGranted: false,
  ownerOrEditorGranted: false,
  imageBuilderSecretAccessGranted: false,
  validationRunnerSecretAccessGranted: false,
  keycloakAdminBootstrapSecretAccessGranted: false,
  serviceClientCaSecretAccessGranted: false,
  secretVersionsCreated: false,
  secretPayloadsAccessed: false,
  secretPayloadsStored: false,
  serviceAccountKeysCreated: false,
  kubernetesServiceAccountsCreated: false,
  namespaceCreated: false,
  gkeClustersCreated: false,
  dbResourcesCreated: false,
  imageBuildExecuted: false,
  dockerPushExecuted: false,
  kubectlApplyExecuted: false,
  helmExecuted: false,
  terraformApplyExecuted: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Only approved secret-level IAM bindings were added',
  'No project-level secretAccessor grant was added',
  'No Secret Manager Admin grant was added',
  'No Owner or Editor grant was added',
  'Image builder has no Secret Manager access',
  'Validation runner has no Secret Manager access',
  'Keycloak admin bootstrap secret has no access binding',
  'Service-client CA secret has no access binding',
  'No secret version was created',
  'No secret payload was stored',
  'No secret payload was accessed',
  'No service account key was created',
  'No Kubernetes ServiceAccount was created',
  'No namespace was created',
  'No GKE cluster was created',
  'No DB was created',
  'No image was built',
  'No image was pushed',
  'No deploy or apply occurred',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
];

const FORBIDDEN_SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  '-----BEGIN CERTIFICATE-----',
];

const FORBIDDEN_COMMAND_FRAGMENTS = [
  'gcloud secrets versions add',
  'gcloud secrets versions access',
  '--data-file',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const PRODUCTION_REFERENCE_SCAN_PATHS = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];

const FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const errors = [];

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function listFiles(path) {
  if (!existsSync(path)) {
    return [];
  }

  const stats = statSync(path);
  if (stats.isFile()) {
    return [path];
  }

  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }

    const childPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(childPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt|md|Dockerfile)$/.test(entry.name)) {
      files.push(childPath);
    } else if (entry.name === 'Dockerfile') {
      files.push(childPath);
    }
  }
  return files;
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 3K-G secret access IAM binding result file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readRequiredJson(filePath, label) {
  const source = readRequiredFile(filePath);
  if (!source) {
    return undefined;
  }

  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${label} JSON is invalid at ${filePath}: ${error.message}`);
    return undefined;
  }
}

function bindingKey(binding) {
  return `${binding.secret}::${binding.member}`;
}

function requireExactValues(object, expectedValues, label) {
  if (!object) {
    return;
  }

  for (const [key, value] of Object.entries(expectedValues)) {
    if (object[key] !== value) {
      errors.push(`${label} must set ${key}: ${JSON.stringify(value)}.`);
    }
  }
}

function requireApprovedBindingArray(result, key) {
  if (!Array.isArray(result?.[key])) {
    errors.push(`Phase 3K-G result must include ${key} array.`);
    return;
  }

  const actual = new Set(result[key].map(bindingKey));
  for (const approvedBinding of APPROVED_BINDINGS) {
    if (!actual.has(bindingKey(approvedBinding))) {
      errors.push(
        `Phase 3K-G result ${key} missing approved binding: ${bindingKey(approvedBinding)}`,
      );
    }
  }
}

function requireOnlyApprovedBindings(result, key) {
  if (!Array.isArray(result?.[key])) {
    errors.push(`Phase 3K-G result must include ${key} array.`);
    return;
  }

  const approvedKeys = new Set(APPROVED_BINDINGS.map(bindingKey));
  for (const binding of result[key]) {
    if (!approvedKeys.has(bindingKey(binding))) {
      errors.push(`Phase 3K-G result ${key} contains unapproved binding: ${bindingKey(binding)}`);
    }
  }
}

function requireZeroSecretVersions(result) {
  const versionCounts = result?.secretVersionsExistingAfter;
  if (!versionCounts || typeof versionCounts !== 'object' || Array.isArray(versionCounts)) {
    errors.push('Phase 3K-G result must include secretVersionsExistingAfter object.');
    return;
  }

  for (const secretName of REQUIRED_SECRET_NAMES) {
    if (versionCounts[secretName] !== 0) {
      errors.push(`Phase 3K-G result must show zero versions for ${secretName}.`);
    }
  }
}

function scanForbiddenFragments(filePath, source, fragments, label) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden ${label}: ${fragment}`);
    }
  }
}

function scanProductionReferences() {
  for (const guardedPath of PRODUCTION_REFERENCE_SCAN_PATHS) {
    for (const filePath of listFiles(guardedPath)) {
      const posixPath = toPosixPath(filePath);
      const source = readFileSync(filePath, 'utf8');
      for (const fragment of FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS) {
        if (source.includes(fragment)) {
          errors.push(`${fragment} must not appear in production/root path: ${posixPath}`);
        }
      }
    }
  }
}

function requireSecretNoBindings(result, secretName, accessFlagName) {
  if (result?.[accessFlagName] !== false) {
    errors.push(`Phase 3K-G result must keep ${accessFlagName} false.`);
  }

  const afterPolicy = result?.secretIamPoliciesAfter?.find(
    (policy) => policy.secretName === secretName,
  );
  if (!afterPolicy) {
    errors.push(`Phase 3K-G result missing after-policy for ${secretName}.`);
    return;
  }

  if (!Array.isArray(afterPolicy.bindings) || afterPolicy.bindings.length !== 0) {
    errors.push(`Phase 3K-G result must keep ${secretName} without access bindings.`);
  }
}

const resultSource = readRequiredFile(RESULT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readRequiredJson(RESULT_PATH, 'Phase 3K-G QA secret access IAM binding result');

requireExactValues(
  result,
  REQUIRED_RESULT_VALUES,
  'Phase 3K-G QA secret access IAM binding result',
);
requireApprovedBindingArray(result, 'approvedBindingsRequested');
requireApprovedBindingArray(result, 'bindingsExistingAfter');
requireOnlyApprovedBindings(result, 'approvedBindingsRequested');
requireOnlyApprovedBindings(result, 'bindingsAddedByThisPhase');
requireOnlyApprovedBindings(result, 'bindingsExistingAfter');

if (!Array.isArray(result?.bindingsExistingBefore)) {
  errors.push('Phase 3K-G result must include bindingsExistingBefore array.');
} else {
  requireOnlyApprovedBindings(result, 'bindingsExistingBefore');
}

if (!Array.isArray(result?.unexpectedBindingsAddedByThisPhase)) {
  errors.push('Phase 3K-G result must include unexpectedBindingsAddedByThisPhase array.');
} else if (result.unexpectedBindingsAddedByThisPhase.length !== 0) {
  errors.push('Phase 3K-G result must keep unexpectedBindingsAddedByThisPhase empty.');
}

if (result?.projectIamPolicyEtagBefore !== result?.projectIamPolicyEtagAfter) {
  errors.push('Phase 3K-G result must show unchanged project IAM policy etag.');
}

requireSecretNoBindings(
  result,
  'veyviz-qa-keycloak-admin-bootstrap',
  'keycloakAdminBootstrapSecretAccessGranted',
);
requireSecretNoBindings(
  result,
  'veyviz-qa-service-client-ca',
  'serviceClientCaSecretAccessGranted',
);
requireZeroSecretVersions(result);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(
  RESULT_PATH,
  resultSource,
  FORBIDDEN_SECRET_LOOKING_FRAGMENTS,
  'secret-looking fragment',
);
scanForbiddenFragments(
  REPORT_PATH,
  reportSource,
  FORBIDDEN_SECRET_LOOKING_FRAGMENTS,
  'secret-looking fragment',
);
scanForbiddenFragments(
  RESULT_PATH,
  resultSource,
  FORBIDDEN_COMMAND_FRAGMENTS,
  'forbidden command fragment',
);
scanForbiddenFragments(
  REPORT_PATH,
  reportSource,
  FORBIDDEN_COMMAND_FRAGMENTS,
  'forbidden command fragment',
);
scanProductionReferences();

if (errors.length) {
  console.error('QA secret access IAM binding result check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA secret access IAM binding result check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- mutation scope: ${REQUIRED_MUTATION_SCOPE}`);
console.log(`- approved binding role: ${REQUIRED_BINDING_ROLE}`);
console.log(`- approved bindings requested: ${APPROVED_BINDINGS.length}`);
console.log(`- bindings added by this phase: ${result.bindingsAddedByThisPhase.length}`);
console.log('- unexpected bindings added by this phase: 0');
console.log('- project IAM bindings changed: false');
console.log('- secret versions created: false');
console.log('- production path scan passed: yes');
