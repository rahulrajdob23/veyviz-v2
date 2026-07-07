import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const controllerSource = readFileSync(
  new URL('./operations-ledger-command.controller.ts', import.meta.url),
  'utf8',
);
const contractSource = readFileSync(
  new URL('./contracts/operations-ledger-command-contracts.ts', import.meta.url),
  'utf8',
);
const mongoSource = readFileSync(
  new URL('./config/operations-ledger-mongo.module.ts', import.meta.url),
  'utf8',
);
const serviceSource = readFileSync(
  new URL('./operations-ledger.service.ts', import.meta.url),
  'utf8',
);
const moduleSource = readFileSync(
  new URL('./operations-ledger.module.ts', import.meta.url),
  'utf8',
);
const migrationRollbackProofSource = readFileSync(
  new URL('./migration-rollback-proof.ts', import.meta.url),
  'utf8',
);
const outboxStoreSource = readFileSync(
  new URL('./outbox/operations-ledger-outbox.store.ts', import.meta.url),
  'utf8',
);
const sharedOperationsLedgerSource = readFileSync(
  new URL('../../../libs/shared/src/domain/operations-ledger.ts', import.meta.url),
  'utf8',
);

const commands = [
  'operations.ledger.events',
  'operations.ledger.events.review',
  'operations.ledger.exceptions.get',
  'operations.ledger.exceptions.decision',
  'operations.ledger.areas',
  'operations.ledger.areas.upsert',
  'operations.ledger.rules',
  'operations.ledger.rule_templates',
  'operations.ledger.rule_instances.create',
  'operations.ledger.rule_instances.update',
  'operations.ledger.contexts',
  'operations.ledger.contexts.create',
  'operations.ledger.contexts.update',
  'operations.ledger.camera_capabilities',
  'operations.ledger.evidence_health',
  'operations.ledger.camera_capabilities.update',
  'operations.ledger.area_camera_mappings',
  'operations.ledger.report_data',
  'operations.ledger.reports.create',
  'operations.ledger.reports.get',
  'operations.ledger.lpr_visit_decision.record',
  'operations.ledger.calibration_published',
];

test('declares the full operations-ledger command surface', () => {
  for (const command of commands) {
    assert.match(contractSource, new RegExp(command.replaceAll('.', '\\.')));
    assert.match(controllerSource, new RegExp(command.replaceAll('.', '\\.')));
  }
});

test('declares private DB target and file-based secret preference', () => {
  assert.match(mongoSource, /veyviz_operations_ledger/);
  assert.match(mongoSource, /OPERATIONS_LEDGER_MONGO_URI_FILE/);
  assert.match(mongoSource, /OPERATIONS_LEDGER_DB_URL_FILE/);
});

test('health performs a read-only runtime check against the private Mongo DB', () => {
  const healthSource = readFileSync(
    new URL('./operations-ledger-health.controller.ts', import.meta.url),
    'utf8',
  );

  assert.match(healthSource, /InjectConnection/);
  assert.match(healthSource, /privateDbRuntimeCheck/);
  assert.match(healthSource, /this\.connection\.db\.command\(\{ ping: 1 \}\)/);
  assert.match(healthSource, /private-db-runtime-readonly-ping-pass/);
  assert.match(healthSource, /private-db-target-mismatch/);
  assert.doesNotMatch(healthSource, /find\(/);
  assert.doesNotMatch(healthSource, /insert/);
  assert.doesNotMatch(healthSource, /update/);
  assert.doesNotMatch(healthSource, /delete/);
});

test('owner service forwards read commands through analytics compatibility during migration', () => {
  assert.match(serviceSource, /ANALYTICS_SERVICE_HOST/);
  assert.match(serviceSource, /ClientProxyFactory\.create/);
  assert.match(serviceSource, /firstValueFrom/);
  assert.match(
    serviceSource,
    /this\.analyticsCompatibilityClient\.send\(\{ cmd: command \}, authorizedPayload\)/,
  );
  assert.doesNotMatch(
    serviceSource,
    /handleCommand[\s\S]*OPERATIONS_LEDGER_TRAFFIC_NOT_SWITCHED[\s\S]*payloadAccepted/,
  );
});

test('owner service records native LPR visit decisions as durable ledger outbox events', () => {
  assert.match(serviceSource, /operations\.ledger\.lpr_visit_decision\.record/);
  assert.match(serviceSource, /recordNativeLprVisitDecision/);
  assert.match(serviceSource, /eventType:\s*'lpr\.visit_decision_recorded\.v1'/);
  assert.match(serviceSource, /this\.outbox\.enqueue/);
  assert.match(serviceSource, /payloadDigest:\s*this\.stablePayloadDigest/);
  assert.match(controllerSource, /lprVisitDecision/);
  assert.match(controllerSource, /delegate\('operations\.ledger\.lpr_visit_decision\.record'/);
  assert.match(controllerSource, /calibrationPublished/);
  assert.match(controllerSource, /delegate\('operations\.ledger\.calibration_published'/);
});

test('owner service requires internal token and tenant before forwarding commands', () => {
  assert.match(serviceSource, /readFileSync/);
  assert.match(serviceSource, /INTERNAL_SERVICE_TOKEN_FILE/);
  assert.match(serviceSource, /INTERNAL_SERVICE_TOKEN/);
  assert.match(
    serviceSource,
    /const authorizedPayload = this\.requireAuthorizedPayload\(payload\);/,
  );
  assert.match(
    serviceSource,
    /const tenantId = this\.readString\(candidate\.tenantId\)\.trim\(\);/,
  );
  assert.match(
    serviceSource,
    /throw new RpcException\(\{ statusCode: 400, error: 'TENANT_REQUIRED' \}\)/,
  );
  assert.match(
    serviceSource,
    /const suppliedToken = this\.readString\(candidate\.internalToken\)\.trim\(\);/,
  );
  assert.match(
    serviceSource,
    /throw new RpcException\(\{ statusCode: 403, error: 'INVALID_INTERNAL_TOKEN' \}\)/,
  );
  assert.match(serviceSource, /return \{[\s\S]*\.\.\.candidate,[\s\S]*tenantId,[\s\S]*\};/);
});

test('owner service preserves write behavior through analytics compatibility during migration', () => {
  assert.doesNotMatch(controllerSource, /rejectWrite\(/);
  assert.match(controllerSource, /delegate\('operations\.ledger\.events\.review'/);
  assert.match(controllerSource, /delegate\('operations\.ledger\.rule_instances\.create'/);
  assert.match(controllerSource, /delegate\('operations\.ledger\.reports\.create'/);
});

test('owner service exposes a tenant-safe runtime observability contract endpoint', () => {
  const observabilitySource = readFileSync(
    new URL('./observability/operations-ledger-observability.controller.ts', import.meta.url),
    'utf8',
  );

  assert.match(moduleSource, /OperationsLedgerObservabilityController/);
  assert.match(observabilitySource, /OBSERVABILITY_RUNTIME_TELEMETRY_SLICES/);
  assert.match(observabilitySource, /operations-ledger-service/);
  assert.match(observabilitySource, /observability\/runtime-contract/);
  assert.match(observabilitySource, /observability\/metrics/);
  assert.match(observabilitySource, /observability\/trace-marker/);
  assert.match(observabilitySource, /operations_ledger_observability_contract_source_ready/);
  assert.match(observabilitySource, /operations_ledger_observability_trace_marker_source_ready/);
  assert.match(observabilitySource, /Cloud Trace marker/);
  assert.match(observabilitySource, /rawTenantPayloadLoggingAllowed/);
  assert.match(observabilitySource, /credentialLoggingAllowed/);
  assert.doesNotMatch(observabilitySource, /req\.body/);
  assert.doesNotMatch(observabilitySource, /authorization/i);
});

test('owner service has DB-backed outbox source adoption without runtime replay claim', () => {
  assert.match(moduleSource, /OperationsLedgerOutboxStore/);
  assert.match(outboxStoreSource, /OPERATIONS_LEDGER_OUTBOX_COLLECTION = 'operation_outbox'/);
  assert.match(outboxStoreSource, /InjectConnection/);
  assert.match(outboxStoreSource, /insertOne\(event\)/);
  assert.match(outboxStoreSource, /findOneAndUpdate/);
  assert.match(outboxStoreSource, /markPublished/);
  assert.match(outboxStoreSource, /markFailed/);
  assert.match(outboxStoreSource, /countByStatus/);
  assert.match(outboxStoreSource, /payloadDigest/);
  assert.doesNotMatch(outboxStoreSource, /console\.log/);
  assert.doesNotMatch(outboxStoreSource, /client_secret|access_token|refresh_token/);
});

test('owner service outbox publish/fail transitions are tenant-qualified', () => {
  assert.match(
    outboxStoreSource,
    /markPublished\([\s\S]*event: Pick<OperationsLedgerOutboxEvent, '_id' \| 'tenantId'>/,
  );
  assert.match(
    outboxStoreSource,
    /\{\s*_id:\s*event\._id,\s*tenantId:\s*event\.tenantId,\s*status:\s*'publishing'\s*\}/,
  );
  assert.match(
    outboxStoreSource,
    /markFailed\([\s\S]*event: Pick<OperationsLedgerOutboxEvent, '_id' \| 'tenantId'>/,
  );
  assert.doesNotMatch(outboxStoreSource, /\{\s*_id:\s*id,\s*status:\s*'publishing'\s*\}/);
});

test('owner service outbox enqueue rejects tenantless writes before DB insert', () => {
  assert.match(outboxStoreSource, /private requireTenant\(tenantId: string\)/);
  assert.match(outboxStoreSource, /throw new Error\('tenantId is required'\)/);
  assert.match(outboxStoreSource, /tenantId:\s*this\.requireTenant\(input\.tenantId\)/);
});

test('owner service outbox claims and replay filters skip tenantless rows', () => {
  assert.match(
    outboxStoreSource,
    /const TENANT_SCOPED_OUTBOX_FILTER = \{\s*tenantId:\s*\{\s*\$type:\s*'string',\s*\$ne:\s*''\s*\},?\s*\}/,
  );
  assert.match(
    outboxStoreSource,
    /findOneAndUpdate\(\s*\{\s*\.\.\.TENANT_SCOPED_OUTBOX_FILTER,[\s\S]*status:\s*\{\s*\$in:\s*\['pending',\s*'failed'\]\s*\}/,
  );
  assert.match(
    outboxStoreSource,
    /return \{\s*\.\.\.TENANT_SCOPED_OUTBOX_FILTER,[\s\S]*status:\s*\{\s*\$in:\s*\['pending',\s*'failed'\]\s*\}/,
  );
});

test('shared domain declares replay-safe versioned operations ledger event contracts', () => {
  const eventTypes = [
    'analytics.queue_threshold_breached.v1',
    'analytics.restricted_zone_presence.v1',
    'lpr.plate_recognized.v1',
    'lpr.policy_matched.v1',
    'operations.ledger.decision_recorded.v1',
    'drawing.calibration_published.v1',
    'drawing.calibration_readiness_changed.v1',
  ];

  for (const eventType of eventTypes) {
    assert.match(sharedOperationsLedgerSource, new RegExp(eventType.replaceAll('.', '\\.')));
  }

  for (const contractField of [
    'OperationsLedgerEventContractEnvelopeSchema',
    'eventId',
    'schemaVersion',
    'tenantId',
    'sourceService',
    'occurredAt',
    'dedupeKey',
    'sourceEventId',
    'payloadHash',
    'actor',
    'correlationId',
    'causationId',
    'decision',
    'action',
    'provenance',
    'policyRef',
    'scheduleRef',
    'normalizeOperationsLedgerEventContract',
  ]) {
    assert.match(sharedOperationsLedgerSource, new RegExp(contractField));
  }
});

test('migration rollback proof plan is non-destructive and keeps blockers honest', () => {
  assert.match(migrationRollbackProofSource, /pre-onboarding-non-destructive/);
  assert.match(migrationRollbackProofSource, /veyviz_operations_ledger/);
  assert.match(migrationRollbackProofSource, /dataMigrationPerformed: false/);
  assert.match(migrationRollbackProofSource, /outboxImplemented: true/);
  assert.match(migrationRollbackProofSource, /outboxReplayProofPassed: false/);
  assert.match(migrationRollbackProofSource, /rollbackRehearsalPerformed: false/);
  assert.match(migrationRollbackProofSource, /dataRecoveryRehearsalPerformed: false/);
  assert.match(migrationRollbackProofSource, /destructiveCommandsAllowed: false/);
  assert.match(migrationRollbackProofSource, /requiresExplicitOperatorApproval: true/);
  assert.match(migrationRollbackProofSource, /productionReady: false/);
  assert.match(migrationRollbackProofSource, /post-migration read parity proof/);
  assert.doesNotMatch(migrationRollbackProofSource, /deleteMany|dropDatabase|dropCollection/);
});
