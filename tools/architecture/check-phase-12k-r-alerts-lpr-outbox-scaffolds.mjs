#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12k-r-alerts-lpr-outbox-scaffolds.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12k-r-alerts-lpr-outbox-scaffolds.md';

const REQUIRED_SOURCE_FILES = [
  'services/alerts/src/models/alerts-outbox-event.model.ts',
  'services/alerts/src/services/alerts-outbox.service.ts',
  'services/alerts/src/services/alerts-outbox.service.spec.ts',
  'services/alerts/src/modules/shared-domain-imports.ts',
  'services/alerts/src/modules/alerts-core.module.ts',
  'services/lpr/src/domains/lpr-outbox.schemas.ts',
  'services/lpr/src/domains/lpr-outbox.service.ts',
  'services/lpr/src/domains/lpr-outbox.service.spec.ts',
  'services/lpr/src/lpr.module.ts',
];

const REQUIRED_VALUES = {
  phase: '12K-R',
  objective: 'alerts-lpr-db-backed-outbox-scaffolds',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  alertsOutboxScaffoldImplemented: true,
  lprOutboxScaffoldImplemented: true,
  alertsOutboxCollection: 'alerts_outbox_events',
  lprOutboxCollection: 'lpr_outbox_events',
  alertsOutboxModelWired: true,
  lprOutboxModelWired: true,
  alertsOutboxServiceAdded: true,
  lprOutboxServiceAdded: true,
  tenantScopedOutboxRecords: true,
  idempotencyKeySupported: true,
  alertsPrimaryIdempotentAppendProven: true,
  lprPrimaryIdempotentAppendProven: true,
  primaryIdempotentOutboxDesignProven: true,
  pendingStatusDefaulted: true,
  dispatchRuntimeEnabled: false,
  jetstreamImplemented: false,
  tenantSemanticsChanged: false,
  secretValuesPrinted: false,
  rawTenantPayloadsCommitted: false,
  productionReady: false,
  productArchitectureReworkFullyComplete: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'pnpm --filter @veyviz/alerts exec jest src/services/alerts-outbox.service.spec.ts --runInBand',
  'pnpm --filter @veyviz/lpr run test -- src/domains/lpr-outbox.service.spec.ts --runInBand',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/lpr run build',
  'node --test tools/architecture/check-phase-12k-r-alerts-lpr-outbox-scaffolds.test.mjs',
  'node tools/architecture/check-phase-12k-r-alerts-lpr-outbox-scaffolds.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12K-R Alerts/LPR Outbox Scaffolds',
  'source-level blocker that Phase 12K recorded',
  'Alerts now has a tenant-scoped Mongo outbox model',
  'LPR now has a tenant-scoped Mongo outbox schema',
  'dispatchRuntimeEnabled=false',
  'jetstreamImplemented=false',
  'productionReady=false',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'postgres://',
  'postgresql://',
  'redis://:',
  'rediss://:',
  'password=',
  'token=',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'private_key',
  'client_secret',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12K-R file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireExactValues(artifact) {
  if (!artifact) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${value}.`);
  }
}

function requireSourceFragments() {
  const alertsModel = readRequired('services/alerts/src/models/alerts-outbox-event.model.ts');
  const alertsService = readRequired('services/alerts/src/services/alerts-outbox.service.ts');
  const alertsModule = readRequired('services/alerts/src/modules/shared-domain-imports.ts');
  const lprSchema = readRequired('services/lpr/src/domains/lpr-outbox.schemas.ts');
  const lprService = readRequired('services/lpr/src/domains/lpr-outbox.service.ts');
  const lprModule = readRequired('services/lpr/src/lpr.module.ts');

  for (const fragment of [
    "collection: 'alerts_outbox_events'",
    'tenantId',
    'idempotencyKey',
    'status!: AlertsOutboxEventStatus',
    "default: 'pending'",
  ]) {
    if (!alertsModel.includes(fragment)) errors.push(`alerts outbox model missing ${fragment}.`);
  }
  for (const fragment of [
    'AlertsOutboxService',
    'randomUUID',
    'payload is required',
    'findOneAndUpdate',
    '$setOnInsert',
    '{ tenantId, idempotencyKey }',
  ]) {
    if (!alertsService.includes(fragment))
      errors.push(`alerts outbox service missing ${fragment}.`);
  }
  for (const fragment of ['AlertsOutboxEventEntity', 'AlertsOutboxEventSchema']) {
    if (!alertsModule.includes(fragment)) errors.push(`alerts module wiring missing ${fragment}.`);
  }
  for (const fragment of [
    "LPR_OUTBOX_EVENT_MODEL = 'LprOutboxEvent'",
    "collection: 'lpr_outbox_events'",
    'tenantId',
    'idempotencyKey',
    "default: 'pending'",
  ]) {
    if (!lprSchema.includes(fragment)) errors.push(`lpr outbox schema missing ${fragment}.`);
  }
  for (const fragment of [
    'LprOutboxService',
    'randomUUID',
    'payload is required',
    'findOneAndUpdate',
    '$setOnInsert',
    '{ tenantId, idempotencyKey }',
  ]) {
    if (!lprService.includes(fragment)) errors.push(`lpr outbox service missing ${fragment}.`);
  }
  for (const fragment of ['LPR_OUTBOX_EVENT_MODEL', 'LprOutboxEventSchema', 'LprOutboxService']) {
    if (!lprModule.includes(fragment)) errors.push(`lpr module wiring missing ${fragment}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

for (const filePath of REQUIRED_SOURCE_FILES) readRequired(filePath);

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

requireExactValues(artifact);
requireSourceFragments();
requireArrayIncludes(
  artifact?.validationCommands,
  REQUIRED_VALIDATION_COMMANDS,
  'validationCommands',
);
requireArrayIncludes(
  artifact?.remainingBlockers,
  [
    'device-identity/runtime-config private DB ownership execution remains pending',
    'observability closure remains pending',
    'outbox dispatch workers and runtime publication remain disabled until service-specific rollout evidence is approved',
  ],
  'remainingBlockers',
);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12K-R alerts/LPR outbox scaffold check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12K-R alerts/LPR outbox scaffold check passed.');
