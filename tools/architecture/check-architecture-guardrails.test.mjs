import assert from 'node:assert/strict';
import test from 'node:test';

import { evaluateArchitectureGuardrails } from './check-architecture-guardrails.mjs';

const REQUIRED_EXTERNAL_CONTRACT_DOCS = [
  'docs/gke-ai-service-integration-bible.md',
  'docs/external-service-ingest-spec.md',
  'docs/ai-service-hub-integration-manual.md',
  'docs/external-service-ingest-guide.md',
  'docs/premium-shared-tenant-catalog.md',
];

test('fails when a required external contract document is missing', () => {
  const inventory = makeInventory({
    externalContractDocs: REQUIRED_EXTERNAL_CONTRACT_DOCS
      .filter((file) => file !== 'docs/gke-ai-service-integration-bible.md')
      .map(makeExternalDoc),
  });

  const result = evaluateArchitectureGuardrails(inventory);

  assert.equal(result.failed, true);
  assert.deepEqual(result.missingExternalContractDocs, [
    { file: 'docs/gke-ai-service-integration-bible.md' },
  ]);
});

test('fails when the GKE Bible exists without required concept coverage', () => {
  const inventory = makeInventory({
    externalContractDocs: REQUIRED_EXTERNAL_CONTRACT_DOCS.map((file) =>
      makeExternalDoc(file, {
        mentionsRedis: file !== 'docs/gke-ai-service-integration-bible.md',
      }),
    ),
  });

  const result = evaluateArchitectureGuardrails(inventory);

  assert.equal(result.failed, true);
  assert.equal(result.gkeBibleConceptCoverage.status, 'fail');
  assert.deepEqual(result.gkeBibleConceptCoverage.missingConcepts, ['Redis']);
});

test('passes required external docs and GKE Bible concept coverage while tracking future findings', () => {
  const inventory = makeInventory({
    externalContractDocs: REQUIRED_EXTERNAL_CONTRACT_DOCS.map(makeExternalDoc),
    sharedMongoDefaults: [{ file: 'services/alerts/src/config/mongo.module.ts' }],
    loosePayloadTypes: [{ file: 'services/recordings/src/domains/recordings.controller.ts' }],
    tcpOnlyHealthChecks: [{ file: 'deploy/k8s/base/services/alerts.yaml' }],
  });

  const result = evaluateArchitectureGuardrails(inventory);

  assert.equal(result.failed, false);
  assert.equal(result.missingExternalContractDocs.length, 0);
  assert.equal(result.gkeBibleConceptCoverage.status, 'pass');
  assert.equal(result.futureFindings.sharedMongoDefaults.length, 1);
  assert.equal(result.futureFindings.loosePayloadTypes.length, 1);
  assert.equal(result.futureFindings.tcpOnlyHealthChecks.length, 1);
});

function makeInventory(overrides = {}) {
  return {
    unsafeEnvFallbacks: [],
    sharedMongoDefaults: [],
    loosePayloadTypes: [],
    tcpOnlyHealthChecks: [],
    externalContractDocs: [],
    ...overrides,
  };
}

function makeExternalDoc(file, overrides = {}) {
  return {
    file,
    exists: true,
    mentionsTenant: true,
    mentionsServiceClient: true,
    mentionsRedis: true,
    mentionsMtls: true,
    ...overrides,
  };
}
