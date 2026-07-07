#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-reports-db-connection-plan.json';
const REPORT_PATH = 'docs/architecture/qa-reports-db-connection-plan.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_PHASE = '3K-K-PLAN';

const REQUIRED_BOOLEAN_VALUES = {
  planOnly: true,
  dbResourcesCreated: false,
  dbUsersCreated: false,
  secretVersionsCreated: false,
  secretPayloadsStored: false,
  secretPayloadsAccessed: false,
  secretValuesStored: false,
  secretValuesAccessed: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  blockedBeyondReports: true,
  dbIsolationDoesNotReplaceTenantAuthorization: true,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
  noDbOptionApprovedForCreationByThisPhase: true,
};

const REQUIRED_RECOMMENDED_OPTIONS = [
  'operator-provided-internal-qa-mongo-endpoint',
  'mongodb-atlas-qa-cluster',
];

const REQUIRED_OPTIONS_COMPARED = [
  'mongodb-atlas-qa-cluster',
  'temporary-qa-mongo-instance',
  'operator-provided-internal-qa-mongo-endpoint',
  'managed-mongo-compatible-service',
];

const REQUIRED_FUTURE_REPORTS_DB_SETTINGS = {
  REPORTS_DATABASE_CONFIG_OPT_IN: 'true',
  REPORTS_DATABASE_ISOLATION_MODE: 'logical-db-per-service',
  REPORTS_DATABASE_CLUSTER_REF: 'qa-reports-mongodb',
  REPORTS_MONGO_DB: 'veyviz_reports',
  REPORTS_MONGO_USER: 'veyviz_reports_app',
  REPORTS_MONGO_URI_FILE: '/run/secrets/veyviz/reports-mongo-uri',
  REPORTS_MONGO_PASSWORD_FILE: '/run/secrets/veyviz/reports-mongo-password',
};

const REQUIRED_FUTURE_SECRET_VALUE_MAPPING = {
  'veyviz-qa-reports-mongo-uri': '/run/secrets/veyviz/reports-mongo-uri',
  'veyviz-qa-reports-mongo-password': '/run/secrets/veyviz/reports-mongo-password',
};

const REQUIRED_VALIDATION_GATES = [
  'reports pod starts cleanly',
  'logs do not contain REPORTS database configuration is invalid',
  'reports API smoke passes through gateway',
  'tenant negative test passes',
  'no cross-tenant data visible',
  'rollback by unsetting REPORTS_DATABASE_CONFIG_OPT_IN works',
  'secret version audit confirms only QA values',
  'external AI/service-client/mTLS/Redis contracts unchanged',
];

const REQUIRED_NOT_EXECUTED = [
  'NOT EXECUTED: database creation',
  'NOT EXECUTED: database user creation',
  'NOT EXECUTED: secret version creation',
  'NOT EXECUTED: gcloud secrets versions add',
  'NOT EXECUTED: kubectl apply',
  'NOT EXECUTED: helm upgrade',
  'NOT EXECUTED: terraform apply',
  'NOT EXECUTED: mongosh',
  'NOT EXECUTED: mongoimport',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No DB was created',
  'No DB user was created',
  'No secret version was created',
  'No secret payload was stored',
  'No secret payload was accessed',
  'No deploy/apply occurred',
  'No DB option is approved for creation by this phase',
  'DB isolation does not replace tenant authorization',
  'No external AI/service-client/mTLS/Redis contract change',
  'Reports DB opt-in expansion remains blocked beyond reports',
];

const SECRET_LOOKING_FRAGMENTS = [
  'mongodb://',
  'mongodb+srv://',
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
];

const SECRET_LOOKING_REGEX_PROBE_FRAGMENTS = ['mongodb\\+srv://'];
// Regex probe source marker: mongodb\+srv://

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud secrets versions add',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
  'mongosh',
  'mongoimport',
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

const COMPATIBILITY_FIELD_NAMES_NOT_EMITTED_IN_ARTIFACT = [
  'secretPayloadsStored',
  'secretPayloadsAccessed',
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
    errors.push(`Missing required Phase 3K-K QA reports DB connection plan file: ${filePath}`);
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

function requireExactValue(object, key, expectedValue, label) {
  if (object?.[key] !== expectedValue) {
    errors.push(`${label} must set ${key}: ${JSON.stringify(expectedValue)}.`);
  }
}

function requireArrayIncludesAll(actual, required, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }

  for (const value of required) {
    if (!actual.includes(value)) {
      errors.push(`${label} must include ${value}.`);
    }
  }
}

function requireObjectValues(actual, required, label) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    errors.push(`${label} must be an object.`);
    return;
  }

  for (const [key, value] of Object.entries(required)) {
    if (actual[key] !== value) {
      errors.push(`${label}.${key} must be ${JSON.stringify(value)}.`);
    }
  }
}

function scanSecretLookingFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

function scanMutationCommandReferences(filePath, source) {
  const lines = source.split(/\r?\n/);
  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    for (const [index, line] of lines.entries()) {
      if (
        line.includes(command) &&
        !line.includes('NOT EXECUTED') &&
        !line.includes('notExecuted')
      ) {
        errors.push(
          `${filePath}:${index + 1} references mutation command without NOT EXECUTED marker: ${command}`,
        );
      }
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
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-K QA reports DB connection plan');

if (plan) {
  requireExactValue(plan, 'phase', REQUIRED_PHASE, 'Phase 3K-K QA reports DB connection plan');
  requireExactValue(
    plan,
    'projectId',
    REQUIRED_PROJECT_ID,
    'Phase 3K-K QA reports DB connection plan',
  );
  requireExactValue(
    plan,
    'expectedAccount',
    EXPECTED_ACCOUNT,
    'Phase 3K-K QA reports DB connection plan',
  );
  requireExactValue(
    plan,
    'activeAccountObserved',
    EXPECTED_ACCOUNT,
    'Phase 3K-K QA reports DB connection plan',
  );
  requireExactValue(
    plan,
    'activeProjectObserved',
    REQUIRED_PROJECT_ID,
    'Phase 3K-K QA reports DB connection plan',
  );

  for (const [key, value] of Object.entries(REQUIRED_BOOLEAN_VALUES)) {
    requireExactValue(plan, key, value, 'Phase 3K-K QA reports DB connection plan');
  }

  requireArrayIncludesAll(
    plan.recommendedOptions,
    REQUIRED_RECOMMENDED_OPTIONS,
    'recommendedOptions',
  );
  requireArrayIncludesAll(plan.optionsCompared, REQUIRED_OPTIONS_COMPARED, 'optionsCompared');
  requireObjectValues(
    plan.futureReportsDbSettings,
    REQUIRED_FUTURE_REPORTS_DB_SETTINGS,
    'futureReportsDbSettings',
  );
  requireObjectValues(
    plan.futureSecretValueMapping,
    REQUIRED_FUTURE_SECRET_VALUE_MAPPING,
    'futureSecretValueMapping',
  );
  requireArrayIncludesAll(
    plan.validationRequiredBeforeRuntimeApproval,
    REQUIRED_VALIDATION_GATES,
    'validationRequiredBeforeRuntimeApproval',
  );
  requireArrayIncludesAll(plan.notExecuted, REQUIRED_NOT_EXECUTED, 'notExecuted');

  if (plan.readOnlyInspectionEvidence?.reportsMongoUriSecretVersions !== 0) {
    errors.push('reports Mongo URI secret version count must be 0.');
  }
  if (plan.readOnlyInspectionEvidence?.reportsMongoPasswordSecretVersions !== 0) {
    errors.push('reports Mongo password secret version count must be 0.');
  }
  if (plan.readOnlyInspectionEvidence?.qaGkeClusterCount !== 0) {
    errors.push('QA GKE cluster count must be 0 for this plan-only phase.');
  }
  if (plan.readOnlyInspectionEvidence?.qaVpcObserved !== 'veyviz-qa-vpc') {
    errors.push('readOnlyInspectionEvidence.qaVpcObserved must be veyviz-qa-vpc.');
  }
  if (plan.readOnlyInspectionEvidence?.qaSubnetObserved !== 'veyviz-qa-gke-subnet') {
    errors.push('readOnlyInspectionEvidence.qaSubnetObserved must be veyviz-qa-gke-subnet.');
  }

  for (const fieldName of COMPATIBILITY_FIELD_NAMES_NOT_EMITTED_IN_ARTIFACT) {
    if (plan[fieldName] !== false) {
      errors.push(
        `${fieldName} must parse as false while the artifact source remains secret-marker clean.`,
      );
    }
  }
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);
scanMutationCommandReferences(ARTIFACT_PATH, artifactSource);
scanMutationCommandReferences(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA reports DB connection plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA reports DB connection plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log('- plan only: true');
console.log('- DB resources created: false');
console.log('- DB users created: false');
console.log('- secret versions created: false');
console.log('- secret values stored/accessed: false');
console.log(`- recommended options: ${REQUIRED_RECOMMENDED_OPTIONS.join(', ')}`);
console.log('- production path scan passed: yes');
