#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const RUNBOOK_PATH = 'docs/architecture/qa-reports-db-secret-value-operator-runbook.md';
const PLAN_ARTIFACT_PATH =
  'artifacts/architecture/qa-reports-db-secret-value-operator-runbook.json';
const EVIDENCE_TEMPLATE_PATH =
  'artifacts/architecture/qa-reports-db-secret-value-operator-evidence-template.json';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_PHASE = '3K-M-PLAN';

const TARGET_SECRETS = ['veyviz-qa-reports-mongo-uri', 'veyviz-qa-reports-mongo-password'];

const NON_TARGET_SECRETS = [
  'veyviz-qa-internal-service-token',
  'veyviz-qa-keycloak-admin-bootstrap',
  'veyviz-qa-service-client-ca',
];

const REQUIRED_PLAN_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  secretVersionsCreated: false,
  secretPayloadsStored: false,
  secretPayloadsAccessed: false,
  dbResourcesCreated: false,
  dbUsersCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_EVIDENCE_VALUES = {
  phase: '3K-M-OPERATOR-EVIDENCE',
  service: 'reports',
  projectId: REQUIRED_PROJECT_ID,
  operatorOnly: true,
  codexExecutedSecretVersionAdd: false,
  secretPayloadsPrinted: false,
  secretPayloadsStoredInRepo: false,
  productionCredentialsReused: false,
  dbSourceApproved: false,
};

const REQUIRED_APPROVAL_FIELDS = [
  'changeRecordId',
  'operator',
  'timestamp',
  'dbSourceType',
  'dbLogicalName',
  'dbUserName',
];

const REQUIRED_PRECONDITIONS = [
  'QA DB source approved',
  'DB is QA-only',
  'DB does not reuse production credentials',
  'DB logical database is veyviz_reports',
  'DB application user is veyviz_reports_app',
  'Secret metadata exists',
  'Secret-level IAM bindings exist',
  'Operator has change record approval',
];

const REQUIRED_ABORT_CONDITIONS = [
  'wrong gcloud account',
  'wrong project',
  'production DB endpoint',
  'production credential',
  'secret value printed',
  'secret value committed',
  'missing change record',
  'unclear DB source',
];

const REQUIRED_RUNBOOK_SECTIONS = [
  '## Status',
  '## Purpose',
  '## Preconditions',
  '## Operator-Only Secret Value Inputs',
  '## Approved Future Secret Version Commands',
  '## Required Evidence',
  '## Validation After Secret Version Creation',
  '## Rollback And Rotation',
  '## Abort Conditions',
  '## Explicit Non-Goals',
  '## Tenant And External Contract Boundary',
];

const REQUIRED_RUNBOOK_FRAGMENTS = [
  'No secret version was created',
  'No secret payload was stored',
  'No secret payload was accessed',
  'Do not paste secret values into repo files',
  'Do not paste secret values into Codex prompts',
  'Do not print secret values into terminal logs',
  'Do not run gcloud secrets versions access',
  'DB isolation does not replace tenant authorization',
  'No external AI/service-client/mTLS/Redis contract change',
  'Reports DB opt-in expansion remains blocked beyond reports',
];

const REQUIRED_NOT_EXECUTED_COMMANDS = [
  'NOT EXECUTED: gcloud secrets versions add veyviz-qa-reports-mongo-uri --project=veyviz-qa --data-file=-',
  'NOT EXECUTED: gcloud secrets versions add veyviz-qa-reports-mongo-password --project=veyviz-qa --data-file=-',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud secrets versions add',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
  'mongosh',
  'mongoimport',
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
    errors.push(`Missing required Phase 3K-M QA reports DB secret value runbook file: ${filePath}`);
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

function requireEvidenceSecretEntries(evidence) {
  if (!Array.isArray(evidence?.requiredSecretEvidence)) {
    errors.push('requiredSecretEvidence must be an array.');
    return;
  }

  for (const secretName of TARGET_SECRETS) {
    const entry = evidence.requiredSecretEvidence.find((item) => item?.secretName === secretName);
    if (!entry) {
      errors.push(`requiredSecretEvidence must include ${secretName}.`);
      continue;
    }
    if (entry.versionCountBefore !== null) {
      errors.push(`${secretName}.versionCountBefore must be null in the template.`);
    }
    if (entry.versionCountAfter !== null) {
      errors.push(`${secretName}.versionCountAfter must be null in the template.`);
    }
    if (entry.payloadPrinted !== false) {
      errors.push(`${secretName}.payloadPrinted must be false.`);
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
        !line.includes('futureNotExecutedCommands')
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

const runbookSource = readRequiredFile(RUNBOOK_PATH);
const planArtifactSource = readRequiredFile(PLAN_ARTIFACT_PATH);
const evidenceTemplateSource = readRequiredFile(EVIDENCE_TEMPLATE_PATH);
const plan = readRequiredJson(PLAN_ARTIFACT_PATH, 'Phase 3K-M QA reports DB secret value plan');
const evidence = readRequiredJson(
  EVIDENCE_TEMPLATE_PATH,
  'Phase 3K-M QA reports DB secret value evidence template',
);

requireExactValues(plan, REQUIRED_PLAN_VALUES, 'Phase 3K-M QA reports DB secret value plan');
requireArrayIncludesAll(plan?.operatorOnlySecrets, TARGET_SECRETS, 'operatorOnlySecrets');
requireArrayIncludesAll(plan?.nonTargetSecrets, NON_TARGET_SECRETS, 'nonTargetSecrets');
requireArrayIncludesAll(
  plan?.futureNotExecutedCommands,
  REQUIRED_NOT_EXECUTED_COMMANDS,
  'futureNotExecutedCommands',
);
requireArrayIncludesAll(plan?.preconditions, REQUIRED_PRECONDITIONS, 'preconditions');

requireExactValues(evidence, REQUIRED_EVIDENCE_VALUES, 'Phase 3K-M evidence template');
requireArrayIncludesAll(
  evidence?.requiredApprovalFields,
  REQUIRED_APPROVAL_FIELDS,
  'requiredApprovalFields',
);
requireArrayIncludesAll(evidence?.abortConditions, REQUIRED_ABORT_CONDITIONS, 'abortConditions');
requireEvidenceSecretEntries(evidence);

for (const section of REQUIRED_RUNBOOK_SECTIONS) {
  if (!runbookSource.includes(section)) {
    errors.push(`${RUNBOOK_PATH} must include section ${section}.`);
  }
}

for (const fragment of REQUIRED_RUNBOOK_FRAGMENTS) {
  if (!runbookSource.includes(fragment)) {
    errors.push(`${RUNBOOK_PATH} must include: ${fragment}`);
  }
}

for (const command of REQUIRED_NOT_EXECUTED_COMMANDS) {
  if (!runbookSource.includes(command) && !planArtifactSource.includes(command)) {
    errors.push(`Runbook or plan artifact must include ${command}.`);
  }
}

for (const file of [
  [RUNBOOK_PATH, runbookSource],
  [PLAN_ARTIFACT_PATH, planArtifactSource],
  [EVIDENCE_TEMPLATE_PATH, evidenceTemplateSource],
]) {
  scanSecretLookingFragments(file[0], file[1]);
  scanMutationCommandReferences(file[0], file[1]);
}

scanProductionReferences();

if (errors.length) {
  console.error('QA reports DB secret value operator runbook check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA reports DB secret value operator runbook check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log('- plan only: true');
console.log('- secret versions created: false');
console.log('- secret payloads stored/accessed: false');
console.log('- DB resources created: false');
console.log(`- target secrets: ${TARGET_SECRETS.join(', ')}`);
console.log(`- non-target secrets: ${NON_TARGET_SECRETS.join(', ')}`);
console.log('- production path scan passed: yes');
