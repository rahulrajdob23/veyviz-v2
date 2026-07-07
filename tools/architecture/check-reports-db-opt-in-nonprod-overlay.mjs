#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const OVERLAY_PATH = 'deploy/k8s/overlays/reports-db-opt-in/nonprod';
const KUSTOMIZATION_PATH = `${OVERLAY_PATH}/kustomization.yaml`;
const CONFIGMAP_PATCH_PATH = `${OVERLAY_PATH}/reports-service-configmap-patch.yaml`;
const README_PATH = `${OVERLAY_PATH}/README.md`;
const ARTIFACT_PATH = 'artifacts/architecture/reports-db-opt-in-nonprod-overlay.json';

const REQUIRED_FILES = [KUSTOMIZATION_PATH, CONFIGMAP_PATCH_PATH, README_PATH, ARTIFACT_PATH];

const KUSTOMIZATION_FRAGMENTS = [
  '../../../base/reports/reports-service',
  'reports-service-configmap-patch.yaml',
  'veyviz.io/not-production',
  'reports-db-opt-in-nonprod',
];

const CONFIGMAP_FRAGMENTS = [
  'kind: ConfigMap',
  'name: reports-service-config',
  "REPORTS_DATABASE_CONFIG_OPT_IN: 'true'",
  'REPORTS_DATABASE_ISOLATION_MODE: logical-db-per-service',
  'REPORTS_DATABASE_CLUSTER_REF: shared-managed-mongodb',
  'REPORTS_MONGO_URI_FILE',
  'REPORTS_MONGO_DB',
  'REPORTS_MONGO_USER',
  'REPORTS_MONGO_PASSWORD_FILE',
  "db.veyviz.com/runtime-cutover-approved: 'false'",
];

const README_FRAGMENTS = [
  'non-production validation only',
  'Do not apply this overlay to production',
  'rollback',
  'tenant authorization',
];

const FORBIDDEN_OVERLAY_FRAGMENTS = [
  'mongodb://mongo:27017/veyviz',
  'MONGO_DB=veyviz',
  'password=',
  'PASSWORD=',
  'change-me',
  '__REPLACE_ME__',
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

const DOCUMENTATION_REFERENCE_PATHS = ['deploy/k8s/overlays/README.md'];

const FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
  'reports-db-opt-in/nonprod',
  'deploy/k8s/overlays/reports-db-opt-in/nonprod',
  'overlays/reports-db-opt-in/nonprod',
];

const errors = [];

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required reports DB opt-in non-production overlay file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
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
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt|md)$/.test(entry.name)) {
      files.push(childPath);
    }
  }
  return files;
}

function isAllowedDeploymentOptInPath(filePath) {
  return toPosixPath(filePath).startsWith(`${OVERLAY_PATH}/`);
}

function requireFragments(source, fragments, label) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${label} must include: ${fragment}`);
    }
  }
}

for (const filePath of REQUIRED_FILES) {
  readRequiredFile(filePath);
}

const kustomization = readRequiredFile(KUSTOMIZATION_PATH);
const configMapPatch = readRequiredFile(CONFIGMAP_PATCH_PATH);
const readme = readRequiredFile(README_PATH);
const artifactJson = readRequiredFile(ARTIFACT_PATH);

requireFragments(kustomization, KUSTOMIZATION_FRAGMENTS, 'reports DB opt-in overlay kustomization');
requireFragments(configMapPatch, CONFIGMAP_FRAGMENTS, 'reports DB opt-in ConfigMap patch');
requireFragments(readme, README_FRAGMENTS, 'reports DB opt-in overlay README');

if (/kind:\s*Deployment/.test(configMapPatch)) {
  errors.push('reports DB opt-in overlay must patch only the reports service ConfigMap.');
}

const overlaySource = listFiles(OVERLAY_PATH)
  .map((filePath) => readFileSync(filePath, 'utf8'))
  .concat(artifactJson)
  .join('\n');

for (const fragment of FORBIDDEN_OVERLAY_FRAGMENTS) {
  if (overlaySource.includes(fragment)) {
    errors.push(`reports DB opt-in overlay contains forbidden value fragment: ${fragment}`);
  }
}

try {
  const artifact = JSON.parse(artifactJson);
  const expectedValues = {
    phase: '3F',
    service: 'reports',
    overlayPath: OVERLAY_PATH,
    productionConfigChanged: false,
    deploymentApplied: false,
    runtimeWiringChangedByThisPhase: false,
    optInFlag: 'REPORTS_DATABASE_CONFIG_OPT_IN',
    nonProductionOnly: true,
  };

  for (const [key, value] of Object.entries(expectedValues)) {
    if (artifact[key] !== value) {
      errors.push(`reports DB opt-in overlay artifact must set ${key}: ${JSON.stringify(value)}.`);
    }
  }
} catch (error) {
  errors.push(`reports DB opt-in overlay artifact JSON is invalid: ${error.message}`);
}

for (const documentationPath of DOCUMENTATION_REFERENCE_PATHS) {
  if (PRODUCTION_REFERENCE_SCAN_PATHS.includes(documentationPath)) {
    errors.push(
      `${documentationPath} is documentation and must not be scanned as production config.`,
    );
  }
}

for (const guardedPath of PRODUCTION_REFERENCE_SCAN_PATHS) {
  for (const filePath of listFiles(guardedPath)) {
    if (isAllowedDeploymentOptInPath(filePath)) {
      continue;
    }

    const source = readFileSync(filePath, 'utf8');
    for (const fragment of FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS) {
      if (source.includes(fragment)) {
        errors.push(
          `${fragment} must not appear in production config path: ${toPosixPath(filePath)}`,
        );
      }
    }
  }
}

if (errors.length) {
  console.error('reports DB opt-in non-production overlay check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('reports DB opt-in non-production overlay check PASSED');
console.log(`- overlay: ${OVERLAY_PATH}`);
console.log(`- kustomization: ${KUSTOMIZATION_PATH}`);
console.log(`- configmap patch: ${CONFIGMAP_PATCH_PATH}`);
console.log(`- artifact: ${ARTIFACT_PATH}`);
