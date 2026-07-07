#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const MARKDOWN_PATH = 'docs/architecture/reports-db-opt-in-nonprod-validation.md';
const JSON_PATH = 'artifacts/architecture/reports-db-opt-in-nonprod-validation.json';
const SPEC_PATH = 'services/reports/src/config/mongo.module.spec.ts';

const REQUIRED_MARKDOWN_FRAGMENTS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'REPORTS_MONGO_URI_FILE',
  'REPORTS_MONGO_URI',
  'not deployment config',
  'production config is unchanged',
  'DB isolation does not replace tenant authorization',
  'no AI/service-client/mTLS/Redis contract change',
];

const REQUIRED_JSON_VALUES = {
  runtimeWiringChanged: false,
  productionConfigChanged: false,
  deploymentChanged: false,
  optInFlag: 'REPORTS_DATABASE_CONFIG_OPT_IN',
};

const ALLOWED_DEPLOYMENT_OPT_IN_PATH = 'deploy/k8s/overlays/reports-db-opt-in/nonprod';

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

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required reports DB opt-in validation pack file: ${filePath}`);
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
  return filePath.replace(/\\/g, '/').startsWith(`${ALLOWED_DEPLOYMENT_OPT_IN_PATH}/`);
}

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

const markdown = readRequiredFile(MARKDOWN_PATH);
const json = readRequiredFile(JSON_PATH);
readRequiredFile(SPEC_PATH);

for (const fragment of REQUIRED_MARKDOWN_FRAGMENTS) {
  if (!markdown.toLowerCase().includes(fragment.toLowerCase())) {
    errors.push(`Reports DB opt-in validation markdown must include: ${fragment}`);
  }
}

try {
  const artifact = JSON.parse(json);
  for (const [key, value] of Object.entries(REQUIRED_JSON_VALUES)) {
    if (artifact[key] !== value) {
      errors.push(`Reports DB opt-in validation JSON must set ${key}: ${JSON.stringify(value)}.`);
    }
  }
} catch (error) {
  errors.push(`Reports DB opt-in validation JSON is invalid: ${error.message}`);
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
          `${fragment} must not be referenced by production config: ${toPosixPath(filePath)}`,
        );
      }
    }
  }
}

if (errors.length) {
  console.error('reports DB opt-in validation pack check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('reports DB opt-in validation pack check PASSED');
console.log(`- markdown: ${MARKDOWN_PATH}`);
console.log(`- artifact: ${JSON_PATH}`);
console.log(`- resolver spec: ${SPEC_PATH}`);
