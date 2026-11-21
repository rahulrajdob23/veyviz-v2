import type { LegalDocumentType } from '../legal-policy-activation';

/** Echo this exact snapshot from the documents shown to the user. Present only in pointer mode. */
export type LegalPolicyPresentation = {
  locale: string;
  generation: number;
  bundleHash: string;
  version: string;
  documentHashes: Record<LegalDocumentType, string>;
};

export const LEGAL_RUNTIME_COMPATIBILITY_COMMANDS = [
  'legal.documents.current',
  'legal.acceptance.status',
  'legal.acceptance.accept',
  'legal.acceptance.audit.list',
] as const;

export type LegalRuntimeCompatibilityCommand =
  (typeof LEGAL_RUNTIME_COMPATIBILITY_COMMANDS)[number];

export const LEGAL_COMMAND_CONTRACT_DECISIONS = {
  legalWorkspaceIntegrated: true,
  sourceTrafficSwitched: true,
  runtimeTrafficSwitched: false,
  topologyCompatibilityPreserved: true,
  dbMigrationPerformed: false,
  policyAuditDependencyPreserved: true,
  productionReady: false,
} as const;

export {
  LEGAL_DOCUMENT_MODEL_OWNERSHIP,
  LEGAL_SERVICE_COMMANDS,
  LEGAL_SERVICE_PACKAGE_SKELETON,
  LEGAL_SERVICE_PACKAGE_STATUS,
  POLICY_AUDIT_DEPENDENCY,
  getLegalServiceSkeletonStatus,
} from '../legal-service-skeleton';
