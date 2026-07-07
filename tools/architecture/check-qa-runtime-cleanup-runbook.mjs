#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/qa-runtime-cleanup-runbook.json';
const REPORT_PATH = 'docs/architecture/qa-runtime-cleanup-runbook.md';

const REQUIRED_VALUES = {
  phase: '3K-Z-CLEANUP-PLAN',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  cleanupTargetNamespace: 'veyviz-qa',
  approvalRequired: true,
  cleanupExecuted: false,
  kubectlDeleteExecuted: false,
  gcloudDeleteExecuted: false,
  terraformApplyExecuted: false,
  helmExecuted: false,
  plannedCommandsWereExecuted: false,
  commandStatus: 'NOT EXECUTED',
  secretManagerMetadataDeleted: false,
  artifactRegistryImagesDeleted: false,
  tenantDataOutsideQaRuntimeSmokeDeleted: false,
  productionResourcesDeleted: false,
};

const FALSE_AUDIT_FIELDS = [
  'cleanupExecuted',
  'kubectlDeleteExecuted',
  'gcloudDeleteExecuted',
  'terraformApplyExecuted',
  'helmExecuted',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 3K-Z-CLEANUP-PLAN',
  'NOT EXECUTED',
  'Actual cleanup requires separate operator approval',
  'namespace `veyviz-qa` only',
  'ConfigMap `qa-smoke-jwks`',
  'qa-smoke-jwks`',
  'kubectl -n veyviz-qa delete deployment qa-smoke-jwks --ignore-not-found # NOT EXECUTED',
  'kubectl -n veyviz-qa delete service qa-smoke-jwks --ignore-not-found # NOT EXECUTED',
  'kubectl -n veyviz-qa delete configmap qa-smoke-jwks --ignore-not-found # NOT EXECUTED',
  'Do not delete production resources',
  'Secret Manager metadata',
  'Artifact Registry images',
  'tenant data outside QA runtime smoke',
  'No `gcloud delete` command is part of this plan',
  'No `terraform apply` command is part of this plan',
  'No `helm` command is part of this plan',
  'Cleanup executed: false',
  'kubectl delete executed: false',
  'gcloud delete executed: false',
  'terraform apply executed: false',
  'helm executed: false',
];

const REQUIRED_ARTIFACT_ARRAY_INCLUDES = {
  allowedNamespaces: ['veyviz-qa'],
  temporaryQaResources: [
    'qa-runtime-internal-token',
    'qa-reports-mongo-auth',
    'qa-reports-mongo',
    'reports-service',
    'api-gateway',
    'ConfigMap qa-smoke-jwks',
    'Deployment qa-smoke-jwks',
    'Service qa-smoke-jwks',
  ],
  forbiddenTargets: [
    'veyviz-prod',
    'production resources',
    'Secret Manager metadata',
    'Artifact Registry images',
    'tenant data outside QA runtime smoke',
  ],
};

const REQUIRED_NOT_EXECUTED_COMMANDS = [
  'kubectl -n veyviz-qa delete deployment qa-smoke-jwks --ignore-not-found',
  'kubectl -n veyviz-qa delete service qa-smoke-jwks --ignore-not-found',
  'kubectl -n veyviz-qa delete configmap qa-smoke-jwks --ignore-not-found',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'mongodb\\+srv://',
  'AIza',
  'ya29.',
];
// Regex probe source marker: mongodb\+srv://

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required QA runtime cleanup file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequiredFile(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireExactValues(result) {
  if (!result) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (result[key] !== expected) {
      errors.push(`${key} must be ${JSON.stringify(expected)}.`);
    }
  }
}

function requireFalseAuditFields(result) {
  if (!result) return;
  for (const field of FALSE_AUDIT_FIELDS) {
    if (result[field] !== false) {
      errors.push(`${field} must be false.`);
    }
  }
}

function requireArrayIncludes(result, key, values) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const value of values) {
    if (!actual.includes(value)) {
      errors.push(`${key} must include ${value}.`);
    }
  }
}

function requireQaOnlyNamespace(result) {
  if (!result) return;
  const allowedNamespaces = result.allowedNamespaces;
  if (
    !Array.isArray(allowedNamespaces) ||
    allowedNamespaces.length !== 1 ||
    allowedNamespaces[0] !== 'veyviz-qa'
  ) {
    errors.push('allowedNamespaces must contain only veyviz-qa.');
  }
  if (result.cleanupTargetNamespace !== 'veyviz-qa') {
    errors.push('cleanupTargetNamespace must be veyviz-qa.');
  }
}

function requireCommandsNotExecuted(result, reportSource) {
  if (!result) return;
  if (!Array.isArray(result.plannedCommands) || result.plannedCommands.length === 0) {
    errors.push('plannedCommands must be a non-empty array.');
    return;
  }

  const plannedCommandSet = new Set(result.plannedCommands.map((entry) => entry.command));
  for (const requiredCommand of REQUIRED_NOT_EXECUTED_COMMANDS) {
    if (!plannedCommandSet.has(requiredCommand)) {
      errors.push(`plannedCommands must include NOT EXECUTED command: ${requiredCommand}`);
    }
  }

  for (const [index, commandEntry] of result.plannedCommands.entries()) {
    const command = String(commandEntry.command ?? '');
    if (commandEntry.status !== 'NOT EXECUTED') {
      errors.push(`plannedCommands[${index}].status must be NOT EXECUTED.`);
    }
    if (commandEntry.tool !== 'kubectl') {
      errors.push(`plannedCommands[${index}].tool must be kubectl.`);
    }
    if (/\bdelete\b/.test(command) && !command.includes('-n veyviz-qa')) {
      errors.push(`planned delete command must target namespace veyviz-qa: ${command}`);
    }
    if (/veyviz-prod|production/i.test(command)) {
      errors.push(`planned command must not target production: ${command}`);
    }
  }

  let inCodeBlock = false;
  for (const line of reportSource.split(/\r?\n/)) {
    if (line.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock && /^(kubectl|gcloud|terraform|helm)\b/.test(line)) {
      if (!line.includes('NOT EXECUTED')) {
        errors.push(`command line must include NOT EXECUTED: ${line}`);
      }
      if (/\bdelete\b/.test(line) && !line.includes('-n veyviz-qa')) {
        errors.push(`documented delete command must target namespace veyviz-qa: ${line}`);
      }
      if (/veyviz-prod/.test(line)) {
        errors.push(`documented command must not target veyviz-prod: ${line}`);
      }
    }
  }
}

function requireNoForbiddenRuntimeDeletion(result) {
  if (!result) return;
  if (result.secretManagerMetadataDeleted !== false) {
    errors.push('Secret Manager metadata must not be deleted.');
  }
  if (result.artifactRegistryImagesDeleted !== false) {
    errors.push('Artifact Registry images must not be deleted.');
  }
  if (result.tenantDataOutsideQaRuntimeSmokeDeleted !== false) {
    errors.push('tenant data outside QA runtime smoke must not be deleted.');
  }
  if (result.productionResourcesDeleted !== false) {
    errors.push('production resources must not be deleted.');
  }
}

function scanSecretLookingFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireFalseAuditFields(result);
requireQaOnlyNamespace(result);
requireCommandsNotExecuted(result, reportSource);
requireNoForbiddenRuntimeDeletion(result);

for (const [key, values] of Object.entries(REQUIRED_ARTIFACT_ARRAY_INCLUDES)) {
  requireArrayIncludes(result, key, values);
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('QA runtime cleanup runbook check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA runtime cleanup runbook check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- project: ${result.projectId}`);
console.log(`- cluster: ${result.cluster}`);
console.log(`- namespace: ${result.cleanupTargetNamespace}`);
console.log('- commands: NOT EXECUTED');
console.log('- cleanup executed: false');
console.log('- tenant boundary: QA runtime smoke only');
