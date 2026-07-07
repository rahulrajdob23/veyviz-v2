#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/qa-architecture-handoff-and-deferred-track-decision.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/qa-architecture-handoff-and-deferred-track-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '4B-A',
  objective: 'qa-architecture-handoff-non-regression-and-deferred-track-decision',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  qaRuntimeHandoffComplete: true,
  externalContractNonRegressionComplete: true,
  publicIngressApproved: false,
  publicIngressPrerequisitesDocumented: true,
  qaRuntimeDependencyRetentionDecisionDocumented: true,
  qaCleanupExecutionApproved: false,
  productionPromotionApproved: false,
  observabilityImplementationApproved: false,
  natsImplementationApproved: false,
  cqrsSagaReadModelImplementationApproved: false,
  dbExpansionApproved: false,
  serviceMeshApproved: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  publicExposureChanged: false,
  secretValuesPrinted: false,
  tenantDataQueried: false,
};

const REQUIRED_HANDOFF_ITEMS = [
  'QA cluster',
  'namespace',
  'deployments',
  'services',
  'probes',
  'temporary QA dependencies',
  'inspection commands',
  'rollback references',
  'do-not-expose warning',
];

const REQUIRED_DEFERRALS = [
  'public QA ingress/DNS/TLS',
  'production promotion',
  'DB opt-in expansion beyond reports',
  'shared Mongo fallback removal',
  'NATS/JetStream',
  'service mesh',
  'CQRS/sagas/read models',
  'full observability/tracing',
  'QA cleanup/teardown execution',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4B-A',
  'Objective',
  'QA Runtime Handoff',
  'How To Inspect QA Safely',
  'What Is Internal-Only',
  'External Contract Non-Regression',
  'Tenant Safety',
  'Dependency Retention Decision',
  'Cleanup/Teardown Decision',
  'Public Ingress Prerequisites',
  'Future-Track Decision Matrix',
  'What Remains Explicitly Unapproved',
  'Rollback Note',
  'Audit Criteria',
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
];

const PROTECTED_PRODUCTION_PATHS = [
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
const PRODUCTION_MARKERS = ['REPORTS_DATABASE_CONFIG_OPT_IN', 'reports-db-opt-in'];
const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 4B-A file: ${filePath}`);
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

function requireArrayIncludes(result, key, requiredValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const required of requiredValues) {
    if (!actual.includes(required)) {
      errors.push(`${key} must include: ${required}`);
    }
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const files = [];
  for (const entry of readdirSync(path)) {
    const child = join(path, entry);
    const childStat = statSync(child);
    if (childStat.isDirectory()) {
      files.push(...listFiles(child));
    } else if (childStat.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PRODUCTION_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireArrayIncludes(result, 'operatorHandoffIncludes', REQUIRED_HANDOFF_ITEMS);
requireArrayIncludes(result, 'deferredTracks', REQUIRED_DEFERRALS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4B-A QA architecture handoff decision check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4B-A QA architecture handoff decision check passed.');
