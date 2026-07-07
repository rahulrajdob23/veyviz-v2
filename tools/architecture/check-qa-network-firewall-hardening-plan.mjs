#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-network-firewall-hardening-plan.json';
const REPORT_PATH = 'docs/architecture/qa-network-firewall-hardening-plan.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_NETWORK_STRATEGY = 'dedicated-custom-mode-qa-vpc-before-production-like-validation';

const REQUIRED_VALUES = {
  phase: '3K-H-PLAN',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  resourcesCreated: false,
  networkResourcesChanged: false,
  firewallRulesChanged: false,
  gkeClustersCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  recommendedNetworkStrategy: REQUIRED_NETWORK_STRATEGY,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_FIREWALL_RULES = [
  'default-allow-icmp',
  'default-allow-rdp',
  'default-allow-ssh',
  'default-allow-internal',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No network resource was created',
  'No firewall rule was changed',
  'No GKE cluster was created',
  'No deploy/apply occurred',
  'dedicated custom-mode QA VPC',
  'broad SSH/RDP/ICMP ingress is a risk',
  'QA GKE cluster creation must wait until this network plan is approved',
  'No external AI/service-client/mTLS/Redis contract changes',
  'DB isolation does not replace tenant authorization',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud compute networks create',
  'gcloud compute firewall-rules create',
  'gcloud compute firewall-rules delete',
  'gcloud compute addresses create',
  'gcloud compute routers create',
  'gcloud container clusters create',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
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
    errors.push(`Missing required Phase 3K-H network firewall plan file: ${filePath}`);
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

function requireFirewallRules(plan) {
  for (const ruleName of REQUIRED_FIREWALL_RULES) {
    requireArrayIncludes(plan?.observedBroadFirewallRules, ruleName, 'observedBroadFirewallRules');
  }
}

function requireFutureNotExecuted(plan) {
  if (!Array.isArray(plan?.futureNotExecuted)) {
    errors.push('Phase 3K-H plan must include futureNotExecuted array.');
    return;
  }

  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    if (
      !plan.futureNotExecuted.some(
        (entry) => entry.includes(command) && entry.includes('NOT EXECUTED'),
      )
    ) {
      errors.push(`futureNotExecuted must mark mutation command as NOT EXECUTED: ${command}`);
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

function scanMutationCommands(filePath, source) {
  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    for (const [index, line] of source.split(/\r?\n/).entries()) {
      if (line.includes(command) && !line.includes('NOT EXECUTED')) {
        errors.push(
          `${filePath}:${index + 1} contains mutation command not marked NOT EXECUTED: ${command}`,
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
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-H QA network firewall plan');

requireExactValues(plan, REQUIRED_VALUES, 'Phase 3K-H QA network firewall plan');
requireFirewallRules(plan);
requireFutureNotExecuted(plan);

if (plan?.currentNetwork?.name !== 'default') {
  errors.push('Phase 3K-H plan must document current default network.');
}
if (plan?.currentNetwork?.mode !== 'auto') {
  errors.push('Phase 3K-H plan must document current auto-mode VPC.');
}
if (
  plan?.temporaryDefaultVpcUseAllowed !==
  'only-for-explicit-nonproduction-smoke-with-no-public-app-exposure'
) {
  errors.push('Phase 3K-H plan must restrict temporary default VPC use.');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);
scanMutationCommands(ARTIFACT_PATH, artifactSource);
scanMutationCommands(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA network firewall hardening plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA network firewall hardening plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log('- plan only: true');
console.log('- network resources changed: false');
console.log('- firewall rules changed: false');
console.log('- GKE clusters created: false');
console.log(`- observed broad firewall rules: ${REQUIRED_FIREWALL_RULES.length}`);
console.log(`- recommended network strategy: ${REQUIRED_NETWORK_STRATEGY}`);
console.log('- production path scan passed: yes');
