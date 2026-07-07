#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12d-legal-runtime-package-integration.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12d-legal-runtime-package-integration.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const LEGAL_COMMANDS = [
  'legal.documents.current',
  'legal.acceptance.status',
  'legal.acceptance.accept',
  'legal.acceptance.audit.list',
];

const REQUIRED_RUNTIME_FILES = [
  'services/legal/src/legal.module.ts',
  'services/legal/src/health/legal-health.controller.ts',
  'services/legal/src/contracts/legal-command-contracts.ts',
];

const REQUIRED_TEST_FILES = [
  'services/legal/src/health/legal-health.controller.spec.ts',
  'services/legal/src/contracts/legal-command-contracts.spec.ts',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12D Legal Runtime Package Integration',
  'Objective',
  'Runtime Package',
  'Commands',
  'Data Ownership',
  'Policy Audit Dependency',
  'What Was Not Changed',
  'Validation',
  'Residual Risks',
  'Legal workspace integrated: `true`.',
  'Legal build passes: `true`.',
  'Legal tests pass: `true`.',
  'Runtime traffic switched: `false`.',
  'Topology compatibility preserved: `true`.',
  'API Gateway changed: `false`.',
  'DB migration performed: `false`.',
  'Policy audit dependency preserved: `true`.',
  'Production ready: `false`.',
  'Live mutation performed: `false`.',
  'Target service: `legal-service`.',
  '@veyviz/legal',
  'policy-audit-service',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN CERTIFICATE',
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
  'Bearer ',
];

const FORBIDDEN_MUTATION_MARKERS = [
  'PHASE_12D_LIVE_MUTATION',
  'PHASE_12D_RUNTIME_TRAFFIC_SWITCH',
  'PHASE_12D_TOPOLOGY_ROUTE_REMOVAL',
  'PHASE_12D_API_GATEWAY_CHANGE',
  'PHASE_12D_DB_MIGRATION',
  'PHASE_12D_LEGAL_MODEL_MOVE',
  'PHASE_12D_DEPLOY_MANIFEST',
  'PHASE_12D_PRODUCTION_CONFIG',
  'PHASE_12D_POLICY_AUDIT_BEHAVIOR_CHANGE',
];

const PROTECTED_PATHS = [
  'services/topology/src',
  'services/api-gateway/src',
  'deploy',
  'rendered',
  'apps/web',
  'services/runtime-config-controller',
];

const ALLOWED_CHANGED_PATH_PREFIXES = ['services/legal/'].map((path) => normalize(path));

const ALLOWED_EXACT_CHANGED_PATHS = new Set(
  [
    'package.json',
    'pnpm-lock.yaml',
    'artifacts/architecture/phase-12d-legal-runtime-package-integration.json',
    'docs/architecture/phase-12d-legal-runtime-package-integration.md',
    'tools/architecture/check-phase-12d-legal-runtime-package-integration.mjs',
    'tools/architecture/check-phase-12d-legal-runtime-package-integration.test.mjs',
  ].map((path) => normalize(path)),
);

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12D file: ${filePath}`);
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

function requireValue(result, key, expected) {
  if (result?.[key] !== expected) {
    errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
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
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(child));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

function scanProtectedPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, FORBIDDEN_MUTATION_MARKERS);
    }
  }
}

function requireOnlyOwnedGitChanges() {
  if (PROTECTED_ROOT !== '.') return;
  if (process.env.PHASE_12D_ENFORCE_OWNED_GIT !== '1') return;
  const result = spawnSync('git', ['status', '--porcelain=v1'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const changedPaths = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.slice(3))
    .filter(Boolean)
    .map((line) => line.replace(/^.* -> /, ''))
    .map((line) => normalize(line));
  for (const changedPath of changedPaths) {
    const allowed =
      ALLOWED_EXACT_CHANGED_PATHS.has(changedPath) ||
      ALLOWED_CHANGED_PATH_PREFIXES.some((prefix) => changedPath.startsWith(prefix));
    if (!allowed) {
      errors.push(`Phase 12D changed non-owned path: ${changedPath}`);
    }
  }
}

function requireAbsent(path, reason) {
  if (existsSync(join(PROTECTED_ROOT, path))) {
    errors.push(`${path} must be absent: ${reason}`);
  }
}

function requireLegalRuntimePackageSource() {
  const packageJson = readJson(join(PROTECTED_ROOT, 'services/legal/package.json'));
  if (packageJson?.name !== '@veyviz/legal') {
    errors.push('services/legal/package.json name must be @veyviz/legal.');
  }
  if (packageJson?.private !== true) {
    errors.push('services/legal/package.json private must be true.');
  }
  if (
    packageJson?.scripts?.build !==
    'pnpm --filter @veyviz/contracts run build && tsc -p tsconfig.build.json'
  ) {
    errors.push('services/legal/package.json must build contracts before the package-local TypeScript build.');
  }
  if (packageJson?.scripts?.test !== 'node scripts/run-tests.mjs') {
    errors.push('services/legal/package.json must use the package-local Node test runner.');
  }
  for (const dependency of ['@nestjs/common', '@veyviz/contracts', 'reflect-metadata', 'rxjs']) {
    if (!packageJson?.dependencies?.[dependency]) {
      errors.push(`services/legal/package.json must declare ${dependency}.`);
    }
  }

  for (const filePath of [
    'services/legal/README.md',
    'services/legal/tsconfig.json',
    'services/legal/tsconfig.build.json',
    'services/legal/scripts/run-tests.mjs',
    'services/legal/src/index.ts',
    'services/legal/src/legal-service-skeleton.ts',
    ...REQUIRED_RUNTIME_FILES,
    ...REQUIRED_TEST_FILES,
  ]) {
    readRequiredFile(join(PROTECTED_ROOT, filePath));
  }

  requireAbsent('services/legal/Dockerfile', 'Phase 12D does not add a deployable legal image');
  requireAbsent('services/legal/src/main.ts', 'Phase 12D does not add a runtime entrypoint');
  requireAbsent('services/legal/nest-cli.json', 'Phase 12D does not add a Nest runtime service start target');

  const sourcePath = join(PROTECTED_ROOT, 'services/legal/src/legal-service-skeleton.ts');
  const contractPath = join(
    PROTECTED_ROOT,
    'services/legal/src/contracts/legal-command-contracts.ts',
  );
  const healthPath = join(PROTECTED_ROOT, 'services/legal/src/health/legal-health.controller.ts');
  const modulePath = join(PROTECTED_ROOT, 'services/legal/src/legal.module.ts');
  const readmePath = join(PROTECTED_ROOT, 'services/legal/README.md');

  const source = readRequiredFile(sourcePath);
  const contract = readRequiredFile(contractPath);
  const health = readRequiredFile(healthPath);
  const module = readRequiredFile(modulePath);
  const readme = readRequiredFile(readmePath);

  requireFragments(sourcePath, source, [
    "phase: '12D'",
    'legalWorkspaceIntegrated: true',
    'legalBuildPasses: true',
    'legalTestsPass: true',
    'runtimeTrafficSwitched: false',
    'apiGatewayChanged: false',
    'dbMigrationPerformed: false',
    'productionReady: false',
    'policyAuditDependencyPreserved: true',
  ]);
  requireFragments(contractPath, contract, [
    'LEGAL_RUNTIME_COMPATIBILITY_COMMANDS',
    'LEGAL_COMMAND_CONTRACT_DECISIONS',
    'topologyCompatibilityPreserved: true',
    'policyAuditDependencyPreserved: true',
    'runtimeTrafficSwitched: false',
    'productionReady: false',
  ]);
  requireFragments(healthPath, health, [
    'LegalHealthController',
    'legal.runtime-package',
    'legal-runtime-traffic-not-switched',
    'topology-legal-command-names-preserved',
    'policy-audit-dependency-preserved',
    'tenantDataExposed: false',
  ]);
  requireFragments(modulePath, module, ['LegalModule', 'LegalHealthController']);
  requireFragments(readmePath, readme, [
    'Legal Runtime Package',
    'Runtime traffic switched: `false`.',
    'Legal workspace integrated: `true`.',
    'Legal build passes: `true`.',
    'Legal tests pass: `true`.',
    'API Gateway changed: `false`.',
    'DB migration performed: `false`.',
    'Policy Audit Dependency',
    'LegalDocumentEntity',
    'LegalAcceptanceEntity',
    'No legal RPC `@MessagePattern` handlers.',
  ]);
  for (const [filePath, fileSource] of [
    [sourcePath, source],
    [contractPath, contract],
    [healthPath, health],
    [modulePath, module],
  ]) {
    scanForbiddenFragments(filePath, fileSource, [
      '@MessagePattern',
      'connectMicroservice',
      'PHASE_12D_RUNTIME_TRAFFIC_SWITCH',
    ]);
  }
}

function requireArtifact(result) {
  requireValue(result, 'phase', '12D');
  requireValue(result, 'legalWorkspaceIntegrated', true);
  requireValue(result, 'legalBuildPasses', true);
  requireValue(result, 'legalTestsPass', true);
  requireValue(result, 'runtimeTrafficSwitched', false);
  requireValue(result, 'topologyCompatibilityPreserved', true);
  requireValue(result, 'apiGatewayChanged', false);
  requireValue(result, 'dbMigrationPerformed', false);
  requireValue(result, 'policyAuditDependencyPreserved', true);
  requireValue(result, 'productionReady', false);
  requireValue(result, 'liveMutationPerformed', false);
  requireValue(result, 'currentRuntimeOwner', 'topology-service');
  requireValue(result, 'targetService', 'legal-service');
  requireArray(result, 'commands', LEGAL_COMMANDS);
  if (result?.package?.name !== '@veyviz/legal') {
    errors.push('package.name must be @veyviz/legal.');
  }
  if (result?.package?.path !== 'services/legal') {
    errors.push('package.path must be services/legal.');
  }
  requireArray(result?.package, 'runtimeFiles', REQUIRED_RUNTIME_FILES);
  requireArray(result?.package, 'testFiles', REQUIRED_TEST_FILES);
  for (const [key, expected] of [
    ['hasRuntimeEntrypoint', false],
    ['hasDockerfile', false],
    ['hasDeployManifest', false],
    ['hasProductionConfig', false],
    ['hasRpcHandlers', false],
  ]) {
    if (result?.package?.[key] !== expected) {
      errors.push(`package.${key} must be ${expected}.`);
    }
  }
  if (result?.policyAuditDependency?.preserved !== true) {
    errors.push('policyAuditDependency.preserved must be true.');
  }
  if (result?.policyAuditDependency?.futureOwner !== 'policy-audit-service') {
    errors.push('policyAuditDependency.futureOwner must be policy-audit-service.');
  }
  if (result?.policyAuditDependency?.behaviorChanged !== false) {
    errors.push('policyAuditDependency.behaviorChanged must be false.');
  }
  const movedModels = (result?.dataModels ?? []).filter((model) => model?.movedInThisPhase);
  if (movedModels.length > 0) {
    errors.push('dataModels must not be moved in Phase 12D.');
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireArtifact(result);
requireLegalRuntimePackageSource();
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();
requireOnlyOwnedGitChanges();

if (errors.length) {
  console.error('Phase 12D legal runtime package integration check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12D legal runtime package integration check passed.');
