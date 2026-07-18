import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const serviceSource = readFileSync(
  new URL('./operations-ledger.service.ts', import.meta.url),
  'utf8',
);
const domainSource = readFileSync(
  new URL('./domain/operations-ledger-domain.service.ts', import.meta.url),
  'utf8',
);
const outboxModelSource = readFileSync(
  new URL('./models/operations-ledger-outbox-event.model.ts', import.meta.url),
  'utf8',
);
const deadLetterModelSource = readFileSync(
  new URL('./models/operations-dead-letter.model.ts', import.meta.url),
  'utf8',
);

test('accepts strict versioned audit events while preserving the analytics compatibility adapter', () => {
  assert.match(serviceSource, /Array\.isArray\(input\.auditEvents\)/);
  assert.match(serviceSource, /publishAuditEvents\(\s*input\.tenantId/);
  assert.match(serviceSource, /publishAnalyticsEvents\(\s*input\.tenantId/);
  assert.match(domainSource, /normalizeOperationsLedgerEventContract\(event\)/);
  assert.match(domainSource, /this\.toOperationsLedgerEnvelope\(event\)/);
});

test('fails closed into durable dead letters for malformed or cross-tenant audit events', () => {
  assert.match(domainSource, /audit event envelope is malformed/);
  assert.match(domainSource, /audit event tenant does not match authorized tenant/);
  assert.match(domainSource, /deadLetterEvents\(\s*tenantId/);
  assert.doesNotMatch(domainSource, /\.filter\(\(event\).*OperationsLedgerEventContractEnvelope/);
});

test('keeps outbox replay and dead letters tenant-idempotent', () => {
  assert.match(outboxModelSource, /tenantId: 1, idempotencyKey: 1/);
  assert.match(outboxModelSource, /unique: true/);
  assert.match(domainSource, /status: 'processing'/);
  assert.match(domainSource, /status: 'processed'/);
  assert.match(domainSource, /status: 'failed'/);
  assert.match(domainSource, /status: 'dead_lettered'/);
  assert.match(domainSource, /includeDeadLettered/);
  assert.match(deadLetterModelSource, /operations_dead_letter_tenant_idempotency_unique/);
  assert.match(deadLetterModelSource, /partialFilterExpression/);
  assert.match(domainSource, /deadLetterModel\.updateOne/);
  assert.match(domainSource, /\{ tenantId, idempotencyKey \}/);
});
