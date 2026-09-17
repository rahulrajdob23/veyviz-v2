import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const controllerSource = source('./operations-ledger-command.controller.ts');
const contractSource = source('../../../libs/contracts/src/operations-ledger-commands.ts');
const ownerContractSource = source('./contracts/operations-ledger-command-contracts.ts');
const mongoSource = source('./config/operations-ledger-mongo.module.ts');
const serviceSource = source('./operations-ledger.service.ts');
const domainSource = source('./domain/operations-ledger-domain.service.ts');
const moduleSource = source('./operations-ledger.module.ts');
const analyticsModuleSource = source('../../analytics/src/modules/analytics.module.ts');
const analyticsClientSource = source('../../analytics/src/services/operations-ledger.service.ts');
const analyticsModelsSource = source('../../analytics/src/modules/shared-domain-imports.ts');
const sharedOperationsLedgerSource = source('../../../libs/shared/src/domain/operations-ledger.ts');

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
  'operations.ledger.analytics_events.publish',
  'operations.ledger.outbox.replay',
];

test('declares and handles the complete owner command surface', () => {
  for (const command of commands) {
    const pattern = new RegExp(command.replaceAll('.', '\\.'));
    assert.match(contractSource, pattern);
    assert.match(controllerSource, pattern);
  }
});

test('owner service is local authority and has no Analytics compatibility client', () => {
  assert.match(serviceSource, /OperationsLedgerDomainService/);
  // BOTH AUTHORITY PROVIDERS ARE NAMED, NOT AN EXACT PROVIDER ARRAY. This assertion's subject is the
  // three `doesNotMatch` lines below it — that the owner holds its own authority and reaches for no
  // Analytics client. Pinning the literal `providers: [A, B]` array made it also assert "and exactly
  // two providers, in this order", which nobody decided: `operations-ledger.tenant.purge` added
  // `OperationsLedgerTenantPurgeService` and reddened a test about analytics coupling. The lane that
  // hit it retired this whole file from the `test` script instead of fixing the line, which took the
  // other two `.spec.mjs` suites offline with it.
  assert.match(moduleSource, /providers: \[[\s\S]*?\bOperationsLedgerService\b/);
  assert.match(moduleSource, /providers: \[[\s\S]*?\bOperationsLedgerDomainService\b/);
  assert.doesNotMatch(serviceSource, /ANALYTICS_SERVICE_HOST|analyticsCompatibilityClient/);
  assert.doesNotMatch(serviceSource, /ClientProxyFactory|firstValueFrom/);
  assert.doesNotMatch(analyticsModuleSource, /OperationsLedgerModule/);
});

test('Analytics publishes facts to the owner service without owning Ledger models', () => {
  assert.match(analyticsClientSource, /operations-ledger-service/);
  assert.match(analyticsClientSource, /operations\.ledger\.analytics_events\.publish/);
  assert.match(analyticsClientSource, /operations\.ledger\.outbox\.replay/);
  assert.doesNotMatch(analyticsModelsSource, /OperationsLedger|OperationsDeadLetter/);
});

test('owner stores replayable envelopes, checkpoints and dead letters in its private DB', () => {
  assert.match(ownerContractSource, /veyviz_operations_ledger/);
  assert.match(mongoSource, /OPERATIONS_LEDGER_PRIVATE_DB_TARGET/);
  assert.match(mongoSource, /OPERATIONS_LEDGER_MODEL_DEFINITIONS/);
  assert.match(domainSource, /publishOperationsLedgerEnvelopes/);
  assert.match(domainSource, /replayOperationsLedgerOutbox/);
  assert.match(domainSource, /consumeOperationsLedgerOutboxEnvelope/);
  assert.match(domainSource, /deadLetterOutboxRow/);
  assert.match(domainSource, /ingestionCheckpointModel/);
  assert.match(domainSource, /outboxModel/);
  assert.match(domainSource, /deadLetterModel/);
});

test('owner validates tenant and internal token before domain dispatch', () => {
  assert.match(serviceSource, /INTERNAL_SERVICE_TOKEN_FILE/);
  assert.match(serviceSource, /INTERNAL_SERVICE_TOKEN/);
  assert.match(serviceSource, /const input = this\.requireAuthorizedPayload\(payload\)/);
  assert.match(serviceSource, /error: 'TENANT_REQUIRED'/);
  assert.match(serviceSource, /error: 'INVALID_INTERNAL_TOKEN'/);
});

test('owner handles LPR, calibration and analytics facts as replayable domain events', () => {
  assert.match(serviceSource, /publishLprVisitDecision/);
  assert.match(serviceSource, /publishDrawingCalibrationEvent/);
  assert.match(serviceSource, /publishAnalyticsEvents/);
  assert.match(domainSource, /lpr\.visit_decision_recorded\.v1/);
  assert.match(domainSource, /drawing\.calibration_published\.v1/);
});

test('a decision time the ledger cannot read is refused, never replaced with the current time', () => {
  // The ledger is append-only: a wrong occurredAt is filed permanently and is not part
  // of the idempotency key, so a retry deduplicates against the bad row rather than
  // correcting it. Remote callers send an ISO string (a Date cannot cross the JSON hop);
  // the in-process replay path sends a Date. Both must be accepted, neither guessed at.
  // ponytail: source-level guard. This package's test script is `node --test *.spec.mjs`
  // with no TypeScript runner, so the rule cannot be exercised directly here. Promote to
  // a real unit test if this package ever gains one.
  const helper = domainSource.match(/function toIsoTimestamp\([\s\S]*?\n\}/)?.[0];
  assert.ok(helper, 'timestamp normalisation helper is missing');
  assert.match(helper, /throw new Error/, 'an unreadable timestamp must be refused');
  assert.doesNotMatch(
    helper,
    /isNaN[\s\S]*\?\s*new Date\(\)/,
    'an unreadable timestamp must not silently become the current time',
  );
  assert.match(domainSource, /occurredAt\?: string \| Date;/);
});

test('the operations-ledger image still carries what its Helm jobs require at runtime', () => {
  // Both jobs run node inline inside this service image and reach its dependencies
  // through createRequire('/app/package.json'). Nothing imports these modules from
  // src/, so a dependency sweep that only reads source would drop them and break the
  // seed and migration hooks on the next production upgrade.
  const declared = Object.keys(JSON.parse(source('../package.json')).dependencies ?? {});
  for (const job of [
    'operations-ledger-seed-job.yaml',
    'operations-ledger-authority-migration-job.yaml',
  ]) {
    const template = source(`../../../deploy/helm/veyviz-hub/templates/${job}`);
    assert.match(
      template,
      /createRequire\('\/app\/package\.json'\)/,
      `${job} lost its runtime require`,
    );
    for (const [, moduleName] of template.matchAll(/(?<!create)require\('([^'./][^']*)'\)/g)) {
      assert.ok(
        declared.includes(moduleName),
        `${job} requires "${moduleName}" but operations-ledger no longer depends on it`,
      );
    }
  }
});

test('health makes private DB and owner authority required', () => {
  const healthSource = source('./operations-ledger-health.controller.ts');
  assert.match(healthSource, /privateDbRuntimeCheck/);
  assert.match(healthSource, /this\.connection\.db\.command\(\{ ping: 1 \}\)/);
  assert.match(healthSource, /OPERATIONS_LEDGER_AUTHORITY_ENABLED/);
  assert.match(healthSource, /owner-service-authority-disabled/);
  assert.doesNotMatch(healthSource, /criticality: 'optional'/);
});

test('shared domain keeps versioned replay-safe event contracts', () => {
  for (const field of [
    'OperationsLedgerEventContractEnvelopeSchema',
    'eventId',
    'schemaVersion',
    'tenantId',
    'dedupeKey',
    'sourceEventId',
    'payloadHash',
    'correlationId',
    'causationId',
    'normalizeOperationsLedgerEventContract',
  ]) {
    assert.match(sharedOperationsLedgerSource, new RegExp(field));
  }
});
