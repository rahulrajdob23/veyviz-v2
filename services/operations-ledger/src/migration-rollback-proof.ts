export const OPERATIONS_LEDGER_MIGRATION_ROLLBACK_PROOF = {
  serviceId: 'operations-ledger',
  mode: 'pre-onboarding-non-destructive',
  privateDbTarget: 'veyviz_operations_ledger',
  trafficSwitchChanged: false,
  dataMigrationPerformed: false,
  outboxImplemented: true,
  outboxReplayProofPassed: false,
  rollbackRehearsalPerformed: false,
  dataRecoveryRehearsalPerformed: false,
  destructiveCommandsAllowed: false,
  requiresExplicitOperatorApproval: true,
  owner: 'Stream B platform data owner',
  rollbackOwner: 'Stream B platform data owner',
  productionReady: false,
} as const;

export function buildOperationsLedgerMigrationRollbackProofPlan() {
  return {
    ...OPERATIONS_LEDGER_MIGRATION_ROLLBACK_PROOF,
    safePreOnboardingChecks: [
      'verify private DB ping through operations-ledger health without reading tenant rows',
      'verify source and target collection inventory counts and hashes only',
      'verify DB-backed operation_outbox enqueue and replay state machine without publishing side effects',
      'verify analytics compatibility forwarding remains intact',
      'verify rollback commands are recorded but not executed',
    ],
    evidenceRequiredBeforeUnblock: [
      'pre-migration source and target inventory with counts and hashes',
      'dry-run transformation diff with tenant-scoped samples redacted',
      'approved non-production migration execution log',
      'post-migration read parity proof through operations-ledger owner service',
      'rollback rehearsal log proving previous digest or data restore path',
      'outbox implementation and replay/idempotency proof',
    ],
    executableProofCommands: [
      'node tools/architecture/check-phase-11h-n-operations-ledger-migration-rollback-executable-proof.mjs --input artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json',
    ],
  } as const;
}
