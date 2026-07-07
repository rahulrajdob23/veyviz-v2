#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const GATE_ARTIFACT_PATH = 'artifacts/architecture/db-opt-in-expansion-gate.json';
const EXAMPLE_RESULT_PATH =
  'artifacts/architecture/reports-db-opt-in-manual-validation-result.example.json';
const ACTUAL_RESULT_PATH = 'artifacts/architecture/reports-db-opt-in-manual-validation-result.json';

const ALLOWED_RUNTIME_SERVICES = ['reports', 'recordings'];
const NEW_ALLOWED_RUNTIME_SERVICE = 'recordings';
const ALLOWED_RUNTIME_IMPORTS = new Set([
  'services/reports/src/config/mongo.module.ts',
  'services/recordings/src/config/mongo.module.ts',
]);
const ALLOWED_OPT_IN_FLAGS = new Set([
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'RECORDINGS_DATABASE_CONFIG_OPT_IN',
]);
const BLOCKED_RUNTIME_SERVICES = [
  'alerts',
  'topology',
  'analytics',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
  'legal',
  'policy-audit',
];

const ALLOWED_OPT_IN_PATHS = new Set([
  'services/reports/src/config/mongo.module.ts',
  'services/reports/src/config/mongo.module.spec.ts',
  'services/reports/package.json',
  'services/reports/Dockerfile',
  'services/recordings/src/config/mongo.module.ts',
  'services/recordings/src/config/mongo.module.spec.ts',
  'services/recordings/package.json',
  'services/recordings/Dockerfile',
]);

const RUNTIME_SCAN_PATHS = ['services'];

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
  'reports-db-opt-in/nonprod',
  'deploy/k8s/overlays/reports-db-opt-in/nonprod',
  'overlays/reports-db-opt-in/nonprod',
];

const REQUIRED_GATE_VALUES = {
  phase: '5A',
  purpose: 'Allow DB opt-in runtime wiring for reports and recordings only.',
  newAllowedRuntimeService: NEW_ALLOWED_RUNTIME_SERVICE,
  expansionAllowed: true,
  sharedMongoFallbackRemoved: false,
  productionPromotionApproved: false,
  deploymentPerformedByCodex: false,
  productionConfigChanged: false,
  runtimeWiringChangedByThisPhase: true,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
};

const REQUIRED_EXAMPLE_VALUES = {
  phase: '3G',
  service: 'reports',
  validationType: 'manual-non-production',
  exampleOnly: true,
  approvedForExpansion: false,
};

const REQUIRED_APPROVAL_EVIDENCE_FIELDS = [
  'architectureGuardrailsPassed',
  'contractsGuardrailsPassed',
  'reportsUnitTestsPassed',
  'kustomizeRenderPassed',
  'secretFilesAvailable',
  'reportsPodReady',
  'reportsApiSmokePassed',
  'tenantNegativeTestPassed',
  'rollbackTestPassed',
  'externalContractsUnchanged',
];

const errors = [];
let manualEvidenceResultPresent = false;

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
    errors.push(`Missing required Phase 5A expansion gate file: ${filePath}`);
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

function requireArrayEquals(object, key, expectedValues, label) {
  const actual = object?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${label} must set ${key} as an array.`);
    return;
  }

  if (actual.length !== expectedValues.length) {
    errors.push(`${label} ${key} must contain exactly ${expectedValues.join(', ')}.`);
    return;
  }

  for (const expectedValue of expectedValues) {
    if (!actual.includes(expectedValue)) {
      errors.push(`${label} ${key} must include ${expectedValue}.`);
    }
  }
}

function isDataAuthorityRuntimeImport(source) {
  return (
    /from\s+['"]@veyviz\/data-authority['"]/.test(source) ||
    /import\s*\([^)]*['"]@veyviz\/data-authority['"][^)]*\)/.test(source) ||
    /require\s*\(\s*['"]@veyviz\/data-authority['"]\s*\)/.test(source)
  );
}

function allowedServiceForPath(posixPath) {
  return ALLOWED_RUNTIME_SERVICES.find((service) => posixPath.startsWith(`services/${service}/`));
}

function scanRuntimeDataAuthorityImports() {
  for (const rootPath of RUNTIME_SCAN_PATHS) {
    for (const filePath of listFiles(rootPath)) {
      const posixPath = toPosixPath(filePath);
      const source = readFileSync(filePath, 'utf8');
      if (!isDataAuthorityRuntimeImport(source)) {
        continue;
      }

      const service = allowedServiceForPath(posixPath);
      if (!service) {
        errors.push(`Only reports and recordings may import @veyviz/data-authority: ${posixPath}`);
        continue;
      }

      if (!ALLOWED_RUNTIME_IMPORTS.has(posixPath)) {
        errors.push(
          `${service} data-authority runtime import is only allowed in its Mongo module: ${posixPath}`,
        );
      }
    }
  }
}

function scanRuntimeOptInFlags() {
  for (const rootPath of RUNTIME_SCAN_PATHS) {
    for (const filePath of listFiles(rootPath)) {
      const posixPath = toPosixPath(filePath);
      const source = readFileSync(filePath, 'utf8');
      if (
        !source.includes('DATABASE_CONFIG_OPT_IN') &&
        !source.includes('_DATABASE_CONFIG_OPT_IN')
      ) {
        continue;
      }

      const optInMatches = source.match(/\b[A-Z][A-Z0-9_]*_DATABASE_CONFIG_OPT_IN\b/g) ?? [];
      for (const optInFlag of new Set(optInMatches)) {
        if (!ALLOWED_OPT_IN_FLAGS.has(optInFlag)) {
          errors.push(`Unapproved database opt-in flag: ${optInFlag} in ${posixPath}`);
        }
      }

      if (!ALLOWED_OPT_IN_PATHS.has(posixPath)) {
        errors.push(
          `Database opt-in flag is only allowed in approved reports/recordings paths: ${posixPath}`,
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

function validateActualApprovalEvidence() {
  if (!existsSync(ACTUAL_RESULT_PATH)) {
    manualEvidenceResultPresent = false;
    return;
  }

  manualEvidenceResultPresent = true;
  const actualResult = readRequiredJson(ACTUAL_RESULT_PATH, 'Phase 3G manual validation result');
  if (!actualResult || actualResult.approvedForExpansion !== true) {
    return;
  }

  for (const evidenceField of REQUIRED_APPROVAL_EVIDENCE_FIELDS) {
    if (actualResult[evidenceField] !== true) {
      errors.push(
        `${ACTUAL_RESULT_PATH} sets approvedForExpansion=true but ${evidenceField} is missing or not true.`,
      );
    }
  }
}

const gateArtifact = readRequiredJson(GATE_ARTIFACT_PATH, 'Phase 5A expansion gate artifact');
requireExactValues(gateArtifact, REQUIRED_GATE_VALUES, 'Phase 5A expansion gate artifact');
requireArrayEquals(
  gateArtifact,
  'allowedRuntimeServices',
  ALLOWED_RUNTIME_SERVICES,
  'Phase 5A expansion gate artifact',
);
requireArrayEquals(
  gateArtifact,
  'blockedRuntimeServices',
  BLOCKED_RUNTIME_SERVICES,
  'Phase 5A expansion gate artifact',
);

const exampleResult = readRequiredJson(
  EXAMPLE_RESULT_PATH,
  'Phase 3G manual validation example result',
);
requireExactValues(
  exampleResult,
  REQUIRED_EXAMPLE_VALUES,
  'Phase 3G manual validation example result',
);

scanRuntimeDataAuthorityImports();
scanRuntimeOptInFlags();
scanProductionReferences();
validateActualApprovalEvidence();

if (errors.length) {
  console.error('DB opt-in expansion gate check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('DB opt-in expansion gate check PASSED');
console.log(`- allowed runtime services: ${ALLOWED_RUNTIME_SERVICES.join(', ')}`);
console.log(`- new runtime service: ${NEW_ALLOWED_RUNTIME_SERVICE}`);
console.log(`- blocked runtime services: ${BLOCKED_RUNTIME_SERVICES.length}`);
console.log(
  `- manual reports evidence result present: ${manualEvidenceResultPresent ? 'yes' : 'no'}`,
);
console.log('- production path scan passed: yes');
