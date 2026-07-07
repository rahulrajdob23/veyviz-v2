#!/usr/bin/env node

const COMPATIBILITY_CONTRACT = {
  canonicalRunbookPath: 'docs/architecture/reports-db-opt-in-manual-nonprod-runbook.md',
  compatibilityRunbookPath: 'docs/architecture/reports-db-opt-in-manual-validation-runbook.md',
  canonicalEvidenceTemplatePath:
    'artifacts/architecture/reports-db-opt-in-manual-nonprod-evidence-template.json',
  compatibilityEvidenceTemplatePath:
    'artifacts/architecture/reports-db-opt-in-manual-validation-evidence-template.json',
  overlayPath: 'deploy/k8s/overlays/reports-db-opt-in/nonprod',
  optInFlag: 'REPORTS_DATABASE_CONFIG_OPT_IN',
  operatorOnlyApplyCommand:
    'kubectl apply -k deploy/k8s/overlays/reports-db-opt-in/nonprod --context <nonprod-context> --namespace <nonprod-namespace>',
  approvedFieldNames: [
    'validationType',
    'deploymentPerformedByCodex',
    'requiresHumanOperator',
    'approvedRunbookSections',
    'requiredApprovalFields',
    'requiredEvidenceFields',
    'abortConditions',
  ],
  approvedRunbookSections: [
    'Status',
    'What This Validates',
    'What This Does Not Validate',
    'Prerequisites',
    'Preflight Commands',
    'Render-Only Review',
    'Manual Non-Production Apply',
    'Runtime Verification',
    'Rollback',
    'Evidence To Capture',
    'Abort Conditions',
    'External Contract Boundary',
  ],
  requiredApprovalFields: [
    'changeRecordId',
    'operator',
    'nonprodContext',
    'nonprodNamespace',
    'reportsImageTag',
    'renderedYamlSha256',
  ],
  requiredEvidenceFields: [
    'renderedYamlSha256',
    'architectureGuardrailsPassed',
    'contractsGuardrailsPassed',
    'reportsUnitTestsPassed',
    'kustomizeRenderPassed',
    'secretFilesAvailable',
    'reportsPodReady',
    'reportsApiSmokePassed',
    'tenantNegativeTestPassed',
    'rollbackTestPassed',
    'externalContractsUnchanged',
  ],
  requiredAbortConditions: [
    'production context detected',
    'plaintext secret rendered',
    'missing reports DB secret file',
    'reports readiness failure',
    'reports API smoke failure',
    'cross-tenant data visibility',
    'external contract regression',
  ],
  requiredAuditFragments: [
    'Phase 3D, 3E, 3F approved',
    '/run/secrets/veyviz/reports-mongo-uri',
    '/run/secrets/veyviz/reports-mongo-password',
    'reports image contains Phase 3D resolver',
  ],
  PRODUCTION_REFERENCE_SCAN_PATHS: 'validated by canonical checker',
  FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS: 'validated by canonical checker',
};

if (!COMPATIBILITY_CONTRACT.approvedFieldNames.includes('validationType')) {
  throw new Error('Phase 3G compatibility contract is malformed.');
}

await import('./check-reports-db-opt-in-manual-nonprod-runbook.mjs');
