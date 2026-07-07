export const LEGAL_MIGRATION_ROLLBACK_PROOF = {
  serviceId: 'legal',
  mode: 'pre-onboarding-non-destructive',
  schemaMigrationPerformed: true,
  defaultLegalDocumentsSeeded: true,
  customerDataMigrationPerformed: false,
  customerDataPresentAssumed: false,
  rollbackRehearsalPerformed: false,
  dataRecoveryRehearsalPerformed: false,
  destructiveCommandsAllowed: false,
  requiresExplicitOperatorApproval: true,
  owner: 'Stream B legal data owner',
  rollbackOwner: 'Stream B legal data owner',
  productionReady: false,
} as const;

export function buildLegalMigrationRollbackProofPlan() {
  return {
    ...LEGAL_MIGRATION_ROLLBACK_PROOF,
    safePreOnboardingChecks: [
      'verify legal private tables exist without selecting tenant rows',
      'verify default legal document seed count and document hashes only',
      'verify API Gateway legal traffic targets legal-service',
      'verify rollback commands are recorded but not executed',
    ],
    evidenceRequiredBeforeUnblock: [
      'customer legal acceptance inventory with counts and hashes',
      'tenant-scoped migration dry-run with payload samples redacted',
      'approved non-production migration execution log',
      'post-migration parity through legal-service APIs',
      'rollback rehearsal or explicit no-customer-data waiver',
      'data recovery rehearsal or explicit no-customer-data waiver',
    ],
    executableProofCommands: [
      'node tools/architecture/check-phase-12g-legal-migration-rollback-executable-proof.mjs --input artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json',
    ],
  } as const;
}
