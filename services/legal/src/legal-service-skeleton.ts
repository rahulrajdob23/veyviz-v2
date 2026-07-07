export const LEGAL_SERVICE_COMMANDS = [
  'legal.documents.current',
  'legal.acceptance.status',
  'legal.acceptance.accept',
  'legal.acceptance.audit.list',
] as const;

export type LegalServiceCommand = (typeof LEGAL_SERVICE_COMMANDS)[number];

export const POLICY_AUDIT_DEPENDENCY = {
  preserved: true,
  currentOwner: 'topology-service',
  futureOwner: 'policy-audit-service',
  requirement:
    'Future legal-service extraction must preserve legal acceptance audit semantics and policy-audit correlation without changing current runtime behavior.',
} as const;

export const LEGAL_DOCUMENT_MODEL_OWNERSHIP = {
  legalDocumentModel: 'LegalDocumentEntity',
  legalAcceptanceModel: 'LegalAcceptanceEntity',
  currentOwner: 'topology-service',
  targetOwner: 'legal-service',
  movedInThisPhase: false,
  migrationRequiredBeforeMove: true,
} as const;

export const LEGAL_SERVICE_PACKAGE_STATUS = {
  phase: '12D',
  legalServiceSkeletonCreated: true,
  legalWorkspaceIntegrated: true,
  legalBuildPasses: true,
  legalTestsPass: true,
  runtimeTrafficSwitched: false,
  topologyCompatibilityPreserved: true,
  apiGatewayChanged: false,
  dbMigrationPerformed: false,
  legalCommandsDocumented: true,
  policyAuditDependencyPreserved: true,
  productionReady: false,
} as const;

export type LegalServiceSkeletonStatus = typeof LEGAL_SERVICE_PACKAGE_STATUS;

export const LEGAL_SERVICE_PACKAGE_SKELETON = {
  packageName: '@veyviz/legal',
  servicePath: 'services/legal',
  runtimeOwnerStillActive: 'topology-service',
  targetOwner: 'legal-service',
  commands: LEGAL_SERVICE_COMMANDS,
  policyAuditDependency: POLICY_AUDIT_DEPENDENCY,
  dataModelOwnership: LEGAL_DOCUMENT_MODEL_OWNERSHIP,
  status: LEGAL_SERVICE_PACKAGE_STATUS,
} as const;

export function getLegalServiceSkeletonStatus(): LegalServiceSkeletonStatus {
  return LEGAL_SERVICE_PACKAGE_STATUS;
}
