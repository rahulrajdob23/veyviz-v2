#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8e-alerts-feature-architecture-validation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8e-alerts-feature-architecture-validation.md';

const REQUIRED_VALUES = {
  phase: '8E',
  feature: 'alerts',
  liveMutationPerformed: false,
  owningService: 'alerts',
  e2eCoverage: 'partial',
  runtimeStatus: 'blocked',
  productionReady: false,
};

const REQUIRED_API_ROUTES = [
  'GET /api/alerts',
  'GET /api/alerts/taxonomy',
  'GET /api/alerts/stats',
  'POST /api/alerts',
  'GET /api/alert-types',
  'POST /api/alert-types',
  'POST /api/alert-types/load-defaults',
  'PATCH /api/alert-types/:id',
  'DELETE /api/alert-types/:id',
  'POST /api/media/alerts',
  'POST /api/ws/ticket scope=alerts',
  'WS /ws/alerts',
];

const REQUIRED_GATEWAY_CONTROLLERS = [
  'AlertsController',
  'AlertTypesController',
  'MediaController',
  'WsTicketController',
];

const REQUIRED_MODELS = [
  'AlertEntity alerts',
  'AlertTypeEntity alert_types',
  'CameraEntity cameras',
  'AgentEntity agents',
  'ZoneEntity zones',
  'alerts_daily rollup collection',
];

const REQUIRED_LINKS = [
  'dashboard',
  'recordings',
  'watchlist',
  'topology',
  'notifications',
];

const REQUIRED_TENANT_CHECK_FRAGMENTS = [
  'Tenant decorator',
  'scoped camera permissions',
  'INTERNAL_SERVICE_TOKEN',
  'requires the internal token and tenantId',
  'queries include tenantId',
  'tenantId and gateway websocket broadcast filters',
  'one-time JTI consumption',
  'Watchlist policy lookup',
];

const REQUIRED_RISK_FRAGMENTS = [
  'Realtime websocket ownership is split',
  'Realtime fanout is disabled when Redis is not configured',
  'No single checked proof covers',
  'Notification dispatch is best-effort',
  'AlertTypeEntity declares tenantId optional',
  'secondary alert indexes are not tenant-prefixed',
];

const REQUIRED_REMEDIATION_FRAGMENTS = [
  'Decide and document whether /ws/alerts is owned',
  'Add a non-production end-to-end proof',
  'Add runtime readiness evidence',
  'Tighten alert taxonomy governance',
  'Review alert Mongo indexes',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8E',
  'API Gateway Routes',
  'Owning Service',
  'Alert Creation',
  'Taxonomy, Category, And Severity',
  'Snapshot And Media',
  'Watchlist Relationship',
  'Recording Relationship',
  'Dashboard Widgets',
  'Notifications',
  'Realtime Fanout',
  'Tenant Isolation',
  'DB Ownership',
  'E2E Coverage',
  'Runtime Status',
  'Architecture Risks',
  'Required Remediation',
  'Production Readiness',
  'productionReady=false',
  'No live mutation',
  'Realtime websocket ownership is split',
  'Redis is not durable alert authority',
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
  'Bearer ',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8E file: ${filePath}`);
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
    if (result[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireExactArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
  }
}

function requireArrayFragments(result, key, fragments) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  const joined = actual.join('\n');
  for (const fragment of fragments) {
    if (!joined.includes(fragment)) errors.push(`${key} must include: ${fragment}`);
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'apiRoutes', REQUIRED_API_ROUTES);
requireExactArray(result, 'gatewayControllers', REQUIRED_GATEWAY_CONTROLLERS);
requireExactArray(result, 'modelsUsed', REQUIRED_MODELS);
requireExactArray(result, 'crossFeatureLinks', REQUIRED_LINKS);
requireArrayFragments(result, 'tenantChecks', REQUIRED_TENANT_CHECK_FRAGMENTS);
requireArrayFragments(result, 'architectureRisks', REQUIRED_RISK_FRAGMENTS);
requireArrayFragments(result, 'requiredRemediation', REQUIRED_REMEDIATION_FRAGMENTS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length) {
  console.error('Phase 8E alerts feature architecture validation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8E alerts feature architecture validation check passed.');
