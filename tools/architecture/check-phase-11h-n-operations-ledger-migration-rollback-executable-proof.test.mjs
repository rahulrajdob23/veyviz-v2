import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11h-n-operations-ledger-migration-rollback-executable-proof.mjs';
const inputPath =
  'artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json';

test('operations-ledger executable proof calculates no-data inventory parity and rollback plan', () => {
  const result = spawnSync(process.execPath, [checkerPath, '--input', inputPath], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  const proof = JSON.parse(result.stdout);

  assert.equal(proof.phase, '11H-N');
  assert.equal(proof.serviceId, 'operations-ledger');
  assert.equal(proof.mode, 'mock-no-data-non-destructive');
  assert.equal(proof.customerDataMigrationPerformed, false);
  assert.equal(proof.rollbackExecutionPerformed, false);
  assert.equal(proof.dataRecoveryExecutionPerformed, false);
  assert.equal(proof.destructiveCommandsAllowed, false);
  assert.equal(proof.productionReady, false);
  assert.deepEqual(
    proof.inventory.sourceCollections.map((entry) => entry.name),
    ['operation_events', 'operation_audit_entries', 'operation_outbox'],
  );
  assert.equal(proof.inventory.totalSourceRows, 0);
  assert.equal(proof.inventory.totalTargetRows, 0);
  assert.equal(proof.parity.status, 'pass-no-data');
  assert.equal(proof.rollbackPlan.executionStatus, 'not-executed');
  assert.equal(proof.rollbackPlan.requiresExplicitOperatorApproval, true);
  assert.equal(proof.safety.rawTenantPayloadsRead, false);
});

test('operations-ledger executable proof rejects non-zero mocked customer rows', () => {
  const result = spawnSync(
    process.execPath,
    [
      checkerPath,
      '--input',
      'artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-unsafe-input.json',
    ],
    {
      encoding: 'utf8',
    },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /non-zero source row count/i);
});
