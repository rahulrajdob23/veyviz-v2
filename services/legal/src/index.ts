export {
  LEGAL_COMMAND_CONTRACT_DECISIONS,
  LEGAL_DOCUMENT_MODEL_OWNERSHIP,
  LEGAL_RUNTIME_COMPATIBILITY_COMMANDS,
  LEGAL_SERVICE_COMMANDS,
  LEGAL_SERVICE_PACKAGE_SKELETON,
  LEGAL_SERVICE_PACKAGE_STATUS,
  POLICY_AUDIT_DEPENDENCY,
  getLegalServiceSkeletonStatus,
} from './contracts/legal-command-contracts';
export { LegalHealthController } from './health/legal-health.controller';
export { LegalCommandController } from './legal-command.controller';
export { LegalModule } from './legal.module';
export { LegalService } from './legal.service';
export {
  LEGAL_MIGRATION_ROLLBACK_PROOF,
  buildLegalMigrationRollbackProofPlan,
} from './migration-rollback-proof';
export {
  LEGAL_DOCUMENT_MODEL_OWNERSHIP as LEGAL_DOCUMENT_MODEL_OWNERSHIP_METADATA,
  LEGAL_SERVICE_COMMANDS as LEGAL_SERVICE_SKELETON_COMMANDS,
  LEGAL_SERVICE_PACKAGE_SKELETON as LEGAL_SERVICE_PACKAGE_SKELETON_METADATA,
  LEGAL_SERVICE_PACKAGE_STATUS as LEGAL_SERVICE_PACKAGE_SKELETON_STATUS,
  POLICY_AUDIT_DEPENDENCY as LEGAL_POLICY_AUDIT_DEPENDENCY_METADATA,
} from './legal-service-skeleton';

export type { LegalServiceCommand, LegalServiceSkeletonStatus } from './legal-service-skeleton';
