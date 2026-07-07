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
  'artifacts/architecture/phase-12c-legal-service-package-skeleton.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12c-legal-service-package-skeleton.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const LEGAL_COMMANDS = [
  'legal.documents.current',
  'legal.acceptance.status',
  'legal.acceptance.accept',
  'legal.acceptance.audit.list',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12C Legal Service Package Skeleton',
  'Objective',
  'Package Skeleton',
  'Commands',
  'Data Ownership',
  'Policy Audit Dependency',
  'What Was Not Changed',
  'Validation',
  'Residual Risks',
  'Legal service skeleton created: `true`.',
  'Runtime traffic switched: `false`.',
  'Topology compatibility preserved: `true`.',
  'API Gateway changed: `false`.',
  'DB migration performed: `false`.',
  'Legal commands documented: `true`.',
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
  'PHASE_12C_LIVE_MUTATION',
  'PHASE_12C_RUNTIME_TRAFFIC_SWITCH',
  'PHASE_12C_TOPOLOGY_ROUTE_REMOVAL',
  'PHASE_12C_API_GATEWAY_CHANGE',
  'PHASE_12C_DB_MIGRATION',
  'PHASE_12C_LEGAL_MODEL_MOVE',
  'PHASE_12C_DEPLOY_MANIFEST',
  'PHASE_12C_PRODUCTION_CONFIG',
];

const PROTECTED_PATHS = [
  'services/topology/src',
  'services/api-gateway/src',
  'deploy',
  'rendered',
  'apps/web',
  'services/runtime-config-controller',
  'package.json',
  'pnpm-lock.yaml',
];

const ALLOWED_CHANGED_PATH_PREFIXES = ['services/legal/'].map((path) => normalize(path));

const ALLOWED_EXACT_CHANGED_PATHS = new Set(
  [
    'artifacts/architecture/phase-12c-legal-service-package-skeleton.json',
    'docs/architecture/phase-12c-legal-service-package-skeleton.md',
    'tools/architecture/check-phase-12c-legal-service-package-skeleton.mjs',
    'tools/architecture/check-phase-12c-legal-service-package-skeleton.test.mjs',
  ].map((path) => normalize(path)),
);

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12C file: ${filePath}`);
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
  if (process.env.PHASE_12C_ENFORCE_OWNED_GIT !== '1') return;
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
      errors.push(`Phase 12C changed non-owned path: ${changedPath}`);
    }
  }
}

function requireAbsent(path, reason) {
  if (existsSync(join(PROTECTED_ROOT, path))) {
    errors.push(`${path} must be absent: ${reason}`);
  }
}

function requireLegalSkeletonSource() {
  const packageJson = readJson(join(PROTECTED_ROOT, 'services/legal/package.json'));
  if (packageJson?.name !== '@veyviz/legal') {
    errors.push('services/legal/package.json name must be @veyviz/legal.');
  }
  if (packageJson?.private !== true) {
    errors.push('services/legal/package.json private must be true.');
  }
  if (packageJson?.scripts?.build !== 'tsc -p tsconfig.build.json') {
    errors.push('services/legal/package.json must use the package-local TypeScript build.');
  }
  if (packageJson?.dependencies || packageJson?.devDependencies) {
    errors.push('services/legal/package.json must not add runtime or dev dependencies in Phase 12C.');
  }

  for (const filePath of [
    'services/legal/README.md',
    'services/legal/tsconfig.json',
    'services/legal/tsconfig.build.json',
    'services/legal/src/index.ts',
    'services/legal/src/legal-service-skeleton.ts',
  ]) {
    readRequiredFile(join(PROTECTED_ROOT, filePath));
  }

  requireAbsent('services/legal/Dockerfile', 'Phase 12C does not add a deployable legal image');
  requireAbsent('services/legal/src/main.ts', 'Phase 12C does not add a runtime entrypoint');
  requireAbsent('services/legal/nest-cli.json', 'Phase 12C does not add a Nest runtime service');

  const sourcePath = join(PROTECTED_ROOT, 'services/legal/src/legal-service-skeleton.ts');
  const readmePath = join(PROTECTED_ROOT, 'services/legal/README.md');
  const source = readRequiredFile(sourcePath);
  const readme = readRequiredFile(readmePath);
  requireFragments(sourcePath, source, [
    'LEGAL_SERVICE_COMMANDS',
    'LEGAL_SERVICE_PACKAGE_STATUS',
    'LEGAL_DOCUMENT_MODEL_OWNERSHIP',
    'POLICY_AUDIT_DEPENDENCY',
    'runtimeTrafficSwitched: false',
    'apiGatewayChanged: false',
    'dbMigrationPerformed: false',
    'productionReady: false',
    'policyAuditDependencyPreserved: true',
  ]);
  requireFragments(readmePath, readme, [
    'Runtime traffic switched: `false`.',
    'API Gateway changed: `false`.',
    'DB migration performed: `false`.',
    'Policy Audit Dependency',
    'LegalDocumentEntity',
    'LegalAcceptanceEntity',
  ]);
  scanForbiddenFragments(sourcePath, source, [
    '@MessagePattern',
    'NestFactory',
    'connectMicroservice',
    'PHASE_12C_RUNTIME_TRAFFIC_SWITCH',
  ]);
}

function requireArtifact(result) {
  requireValue(result, 'phase', '12C');
  requireValue(result, 'legalServiceSkeletonCreated', true);
  requireValue(result, 'runtimeTrafficSwitched', false);
  requireValue(result, 'topologyCompatibilityPreserved', true);
  requireValue(result, 'apiGatewayChanged', false);
  requireValue(result, 'dbMigrationPerformed', false);
  requireValue(result, 'legalCommandsDocumented', true);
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
  for (const [key, expected] of [
    ['hasRuntimeEntrypoint', false],
    ['hasDockerfile', false],
    ['hasDeployManifest', false],
    ['hasProductionConfig', false],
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
  const movedModels = (result?.dataModels ?? []).filter((model) => model?.movedInThisPhase);
  if (movedModels.length > 0) {
    errors.push('dataModels must not be moved in Phase 12C.');
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireArtifact(result);
requireLegalSkeletonSource();
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();
requireOnlyOwnedGitChanges();

if (errors.length) {
  console.error('Phase 12C legal service package skeleton check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12C legal service package skeleton check passed.');
