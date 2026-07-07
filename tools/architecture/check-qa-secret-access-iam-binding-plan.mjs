#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-secret-access-iam-binding-plan.json';
const REPORT_PATH = 'docs/architecture/qa-secret-access-iam-binding-plan.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_BINDING_SCOPE = 'secret-level-only';
const REQUIRED_FUTURE_ROLE = 'roles/secretmanager.secretAccessor';

const REQUIRED_VALUES = {
  phase: '3K-F',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  resourcesCreated: false,
  iamBindingsChanged: false,
  secretAccessGranted: false,
  secretVersionsCreated: false,
  secretPayloadsAccessed: false,
  secretPayloadsStored: false,
  serviceAccountKeysCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  bindingScope: REQUIRED_BINDING_SCOPE,
  futureRole: REQUIRED_FUTURE_ROLE,
};

const REQUIRED_PRINCIPAL_SECRET_PAIRS = [
  {
    principal: 'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
    secret: 'veyviz-qa-reports-mongo-uri',
  },
  {
    principal: 'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
    secret: 'veyviz-qa-reports-mongo-password',
  },
  {
    principal: 'serviceAccount:veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
    secret: 'veyviz-qa-internal-service-token',
  },
  {
    principal: 'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
    secret: 'veyviz-qa-reports-mongo-uri',
  },
  {
    principal: 'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
    secret: 'veyviz-qa-reports-mongo-password',
  },
];

const REQUIRED_NO_SECRET_ACCESS_PRINCIPALS = [
  'serviceAccount:veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com',
  'serviceAccount:veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com',
];

const REQUIRED_DENIED_RULES = [
  'No project-level secretAccessor grant.',
  'No project-wide Secret Manager Admin grant.',
  'No runtime service account may receive Owner.',
  'No runtime service account may receive Editor.',
  'No runtime service account may receive Secret Manager Admin.',
  'No image-builder service account may receive Secret Manager access.',
  'No production secret may be referenced.',
  'No secret value may be recorded.',
  'No service account key may be created.',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No IAM binding changed',
  'No secret access was granted',
  'No secret version was created',
  'No secret payload was stored',
  'No secret payload was accessed',
  'secret-level only',
  'no project-level secretAccessor grant',
  'no Secret Manager Admin grant',
  'Image builder must not read runtime secrets',
  'Validation runner has no runtime secret access in this plan',
  'No deploy/apply occurred',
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

const MUTATION_COMMANDS = [
  'gcloud secrets add-iam-policy-binding',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'gcloud secrets versions add',
  'gcloud secrets versions access',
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
    errors.push(`Missing required Phase 3K-F secret access IAM plan file: ${filePath}`);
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

function requireArrayIncludes(array, expectedValue, label) {
  if (!Array.isArray(array)) {
    errors.push(`${label} must be an array.`);
    return;
  }

  if (!array.includes(expectedValue)) {
    errors.push(`${label} must include ${expectedValue}.`);
  }
}

function requirePrincipalSecretPairs(plan) {
  if (!Array.isArray(plan?.plannedBindings)) {
    errors.push('Phase 3K-F plan must include plannedBindings array.');
    return;
  }

  for (const binding of plan.plannedBindings) {
    if (binding.executed !== false) {
      errors.push(
        `Planned binding for ${binding.principal || 'unknown principal'} must not be executed.`,
      );
    }
    if (binding.role !== REQUIRED_FUTURE_ROLE) {
      errors.push(
        `Planned binding for ${binding.principal || 'unknown principal'} must use ${REQUIRED_FUTURE_ROLE}.`,
      );
    }
    if (binding.scope !== REQUIRED_BINDING_SCOPE) {
      errors.push(
        `Planned binding for ${binding.principal || 'unknown principal'} must be secret-level only.`,
      );
    }
    if (['roles/owner', 'roles/editor', 'roles/secretmanager.admin'].includes(binding.role)) {
      errors.push(`Overbroad allowed role in planned binding: ${binding.role}`);
    }
  }

  for (const requiredPair of REQUIRED_PRINCIPAL_SECRET_PAIRS) {
    const match = plan.plannedBindings.find(
      (binding) =>
        binding.principal === requiredPair.principal &&
        Array.isArray(binding.secrets) &&
        binding.secrets.includes(requiredPair.secret),
    );
    if (!match) {
      errors.push(
        `Missing required planned secret-level pair: ${requiredPair.principal} -> ${requiredPair.secret}`,
      );
    }
  }
}

function requireDeniedRules(plan) {
  for (const deniedRule of REQUIRED_DENIED_RULES) {
    requireArrayIncludes(plan?.deniedRules, deniedRule, 'Phase 3K-F deniedRules');
  }
}

function requireNoSecretAccessPrincipals(plan) {
  for (const principal of REQUIRED_NO_SECRET_ACCESS_PRINCIPALS) {
    requireArrayIncludes(
      plan?.explicitlyNoSecretAccess,
      principal,
      'Phase 3K-F explicitlyNoSecretAccess',
    );
  }
}

function requireMutationCommandsNotExecuted(plan, artifactSource, reportSource) {
  for (const command of MUTATION_COMMANDS) {
    requireArrayIncludes(plan?.notExecuted, command, 'Phase 3K-F notExecuted');

    if (artifactSource.includes(command) && !Array.isArray(plan?.notExecuted)) {
      errors.push(
        `${ARTIFACT_PATH} contains mutation command outside a notExecuted array: ${command}`,
      );
    }

    for (const line of reportSource.split(/\r?\n/)) {
      if (line.includes(command) && !line.includes('NOT EXECUTED')) {
        errors.push(`${REPORT_PATH} must mark mutation command as NOT EXECUTED: ${command}`);
      }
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

function scanProjectLevelOrOverbroadAllowedRole(plan) {
  const source = JSON.stringify(plan ?? {});
  if (source.includes('projects/veyviz-qa/secrets/*')) {
    errors.push('Phase 3K-F plan must not contain wildcard project-level secret access.');
  }

  for (const binding of plan?.plannedBindings ?? []) {
    const secrets = binding.secrets ?? [];
    if (!Array.isArray(secrets) || secrets.length === 0) {
      errors.push(
        `Planned binding must include explicit secret list: ${binding.principal || 'unknown principal'}`,
      );
    }
    if (secrets.includes('*') || secrets.includes('any production secret')) {
      errors.push(
        `Planned binding must not allow wildcard or production secret access: ${binding.principal}`,
      );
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-F QA secret access IAM binding plan');

requireExactValues(plan, REQUIRED_VALUES, 'Phase 3K-F QA secret access IAM binding plan');
requirePrincipalSecretPairs(plan);
requireNoSecretAccessPrincipals(plan);
requireDeniedRules(plan);
requireMutationCommandsNotExecuted(plan, artifactSource, reportSource);
scanProjectLevelOrOverbroadAllowedRole(plan);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(
  ARTIFACT_PATH,
  artifactSource,
  FORBIDDEN_SECRET_LOOKING_FRAGMENTS,
  'secret-looking fragment',
);
scanForbiddenFragments(
  REPORT_PATH,
  reportSource,
  FORBIDDEN_SECRET_LOOKING_FRAGMENTS,
  'secret-looking fragment',
);
scanProductionReferences();

if (errors.length) {
  console.error('QA secret access IAM binding plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA secret access IAM binding plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- plan only: ${String(plan.planOnly)}`);
console.log(`- planned bindings: ${plan.plannedBindings.length}`);
console.log(`- explicitly no secret access principals: ${plan.explicitlyNoSecretAccess.length}`);
console.log('- IAM bindings changed: false');
console.log('- secret access granted: false');
console.log('- secret versions created: false');
console.log('- secret payloads accessed: false');
console.log('- secret payloads stored: false');
console.log('- production path scan passed: yes');
