import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEGAL_MIGRATION_ROLLBACK_PROOF,
  buildLegalMigrationRollbackProofPlan,
} from './migration-rollback-proof';

test('legal migration rollback proof plan is non-destructive for pre-onboarding', () => {
  const plan = buildLegalMigrationRollbackProofPlan();

  assert.equal(plan.mode, 'pre-onboarding-non-destructive');
  assert.equal(plan.schemaMigrationPerformed, true);
  assert.equal(plan.defaultLegalDocumentsSeeded, true);
  assert.equal(plan.customerDataMigrationPerformed, false);
  assert.equal(plan.customerDataPresentAssumed, false);
  assert.equal(plan.rollbackRehearsalPerformed, false);
  assert.equal(plan.dataRecoveryRehearsalPerformed, false);
  assert.equal(plan.destructiveCommandsAllowed, false);
  assert.equal(plan.requiresExplicitOperatorApproval, true);
  assert.equal(plan.productionReady, false);
  assert.equal(LEGAL_MIGRATION_ROLLBACK_PROOF.owner, 'Stream B legal data owner');
  assert.ok(
    plan.evidenceRequiredBeforeUnblock.includes('post-migration parity through legal-service APIs'),
  );
  assert.ok(
    plan.executableProofCommands.includes(
      'node tools/architecture/check-phase-12g-legal-migration-rollback-executable-proof.mjs --input artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json',
    ),
  );
});
