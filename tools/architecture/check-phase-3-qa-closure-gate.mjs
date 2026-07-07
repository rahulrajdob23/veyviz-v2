#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/phase-3-qa-closure-gate.json';
const REPORT_PATH = 'docs/architecture/phase-3-qa-closure-gate.md';

const SOURCE_ARTIFACTS = {
  standardGke: 'artifacts/architecture/qa-standard-gke-bootstrap-result.json',
  runtimeSmoke: 'artifacts/architecture/qa-runtime-smoke-deployment-result.json',
  authenticatedSmoke: 'artifacts/architecture/qa-authenticated-reports-smoke-result.json',
  runtimeValidation: 'artifacts/architecture/qa-runtime-validation-evidence-pack.json',
};

const REQUIRED_VALUES = {
  phase: '3K-Y-STD',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  closureScope: 'phase-3-qa-standard-gke-runtime-foundation',
  liveMutationPerformedByThisPhase: false,
  phase3ClosureRecommended: true,
  phase3ClosedByThisPhase: true,
  qaRuntimeFoundationComplete: true,
  standardGkeReady: true,
  runtimeSmokeReady: true,
  authenticatedReportsSmokePassed: true,
  tenantNegativeTestPassed: true,
  allServicesClusterIP: true,
  ingressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  publicIngressApproved: false,
  reportsDbOptInScope: 'reports-only',
  temporaryQaMongoDecision: 'retain-until-separate-operator-decision',
  qaSmokeJwksDecision: 'retain-until-separate-operator-cleanup-decision',
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
  tenantAuthorizationUnchanged: true,
  tenantDataMovedMigratedSeededDeletedOrExported: false,
  externalAiDirectInternalTcpAllowed: false,
  serviceClientBootstrapChanged: false,
};

const REQUIRED_DEFERRALS = [
  'public QA ingress/DNS/TLS',
  'production promotion',
  'analytics/topology/alerts/watchlist/recordings DB opt-in expansion',
  'shared Mongo fallback removal',
  'NATS/JetStream implementation',
  'service mesh implementation',
  'Sagas/CQRS/read models implementation',
  'deep health runtime implementation beyond existing checks',
];

const REQUIRED_FUTURE_PHASES = [
  'Phase 4A Health Check API And Readiness Guardrail Foundation',
  'QA public ingress phase if operator approves exposure',
  'QA cleanup/teardown phase if operator approves cleanup',
  'DB opt-in expansion only after reports evidence acceptance',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 3K-Y-STD',
  'Phase 3 is closed for QA runtime foundation',
  'Closure Decision',
  'What Is Complete',
  'What Is Intentionally Not Included',
  'QA Runtime Status',
  'Authenticated Smoke Summary',
  'Tenant-Negative Summary',
  'Service Exposure Summary',
  'Production Boundary',
  'Tenant Boundary',
  'External Contract Boundary',
  'Cost And Cleanup Note',
  'Future Phase Candidates',
  'Public ingress is not approved',
  'Tenant authorization remains unchanged',
  'Tenant semantics remain unchanged',
  'No cross-tenant behavior was loosened',
  'DB isolation does not replace tenant authorization',
  'No tenant data was moved, migrated, seeded, deleted, or exported by this phase',
  'External AI services must not call internal Nest TCP services directly',
  'mTLS machine ingest and Redis private writer contracts remain separate from QA internal runtime smoke',
  'No service-client certificate or bootstrap contract changed',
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
    errors.push(`Missing required Phase 3 closure file: ${filePath}`);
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

function requireArrayIncludes(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const expectedValue of expectedValues) {
    if (!actual.includes(expectedValue)) {
      errors.push(`${key} must include ${expectedValue}.`);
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
    for (const filePath of listFiles(protectedPath)) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

function requireSourceEvidence() {
  const standardGke = readJson(SOURCE_ARTIFACTS.standardGke);
  const runtimeSmoke = readJson(SOURCE_ARTIFACTS.runtimeSmoke);
  const authenticatedSmoke = readJson(SOURCE_ARTIFACTS.authenticatedSmoke);
  const runtimeValidation = readJson(SOURCE_ARTIFACTS.runtimeValidation);

  if (standardGke?.phase !== '3K-U-STD' || standardGke?.cluster?.status !== 'RUNNING') {
    errors.push('3K-U Standard GKE bootstrap evidence must remain valid.');
  }
  if (
    standardGke?.cluster?.mode !== 'standard' ||
    standardGke?.cluster?.autopilotEnabled !== false
  ) {
    errors.push('3K-U evidence must record Standard GKE, not Autopilot.');
  }
  if (runtimeSmoke?.phase !== '3K-V-STD' || runtimeSmoke?.apiGatewayHealthStatus !== 200) {
    errors.push('3K-V runtime smoke evidence must remain valid.');
  }
  if (
    runtimeSmoke?.ingressCreated !== false ||
    runtimeSmoke?.loadBalancerServiceCreated !== false ||
    runtimeSmoke?.nodePortServiceCreated !== false
  ) {
    errors.push('3K-V runtime smoke must remain internal-only.');
  }
  if (authenticatedSmoke?.phase !== '3K-W-STD') {
    errors.push('3K-W authenticated reports smoke evidence must remain valid.');
  }
  if (
    authenticatedSmoke?.validReportsSummaryStatus !== 201 ||
    authenticatedSmoke?.validReportsRecipientsStatus !== 200 ||
    authenticatedSmoke?.tenantHostMismatchStatus !== 403
  ) {
    errors.push('3K-W authenticated reports smoke and tenant-negative statuses must remain valid.');
  }
  if (runtimeValidation?.phase !== '3K-X-STD' || runtimeValidation?.runtimeStackReady !== true) {
    errors.push('3K-X runtime validation evidence must remain valid.');
  }
  if (runtimeValidation?.ingressDecision?.publicIngressApprovedByThisPhase !== false) {
    errors.push('3K-X must keep public ingress unapproved.');
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireArrayIncludes(result, 'explicitlyDeferredOutOfPhase3', REQUIRED_DEFERRALS);
requireArrayIncludes(result, 'futurePhaseCandidates', REQUIRED_FUTURE_PHASES);
requireSourceEvidence();

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 3 QA closure gate check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 3 QA closure gate check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- project: ${result.projectId}`);
console.log(`- cluster: ${result.cluster}`);
console.log(`- namespace: ${result.namespace}`);
console.log('- phase 3 closure recommended: true');
console.log('- phase 3 closed by this phase: true');
console.log('- QA runtime foundation complete: true');
console.log('- authenticated reports smoke: passed');
console.log('- tenant negative: passed');
console.log('- service exposure: ClusterIP only');
console.log('- public ingress approved: false');
