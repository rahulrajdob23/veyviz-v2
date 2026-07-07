import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-12g-legal-migration-rollback-executable-proof.mjs';
const inputPath = 'artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json';

test('legal executable proof calculates no-data inventory parity and rollback plan', () => {
  const result = spawnSync(process.execPath, [checkerPath, '--input', inputPath], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  const proof = JSON.parse(result.stdout);

  assert.equal(proof.phase, '12G');
  assert.equal(proof.serviceId, 'legal');
  assert.equal(proof.mode, 'mock-no-data-non-destructive');
  assert.equal(proof.schemaMigrationPerformed, true);
  assert.equal(proof.defaultLegalDocumentsSeeded, true);
  assert.equal(proof.customerDataMigrationPerformed, false);
  assert.equal(proof.rollbackExecutionPerformed, false);
  assert.equal(proof.dataRecoveryExecutionPerformed, false);
  assert.equal(proof.destructiveCommandsAllowed, false);
  assert.equal(proof.productionReady, false);
  assert.deepEqual(
    proof.inventory.sourceCollections.map((entry) => entry.name),
    ['legal_acceptances', 'legal_document_versions'],
  );
  assert.equal(proof.inventory.totalSourceRows, 0);
  assert.equal(proof.inventory.totalTargetRows, 0);
  assert.equal(proof.parity.status, 'pass-no-data');
  assert.equal(proof.rollbackPlan.executionStatus, 'not-executed');
  assert.equal(proof.rollbackPlan.requiresExplicitOperatorApproval, true);
  assert.equal(proof.safety.rawTenantPayloadsRead, false);
});

test('legal executable proof rejects non-zero mocked customer rows', () => {
  const result = spawnSync(
    process.execPath,
    [checkerPath, '--input', 'artifacts/docs/phase-12g-legal-migration-rollback-unsafe-input.json'],
    {
      encoding: 'utf8',
    },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /non-zero source row count/i);
});
