import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const canonicalRunbookPath = 'docs/architecture/reports-db-opt-in-manual-nonprod-runbook.md';
const compatibilityRunbookPath = 'docs/architecture/reports-db-opt-in-manual-validation-runbook.md';
const canonicalEvidenceTemplatePath =
  'artifacts/architecture/reports-db-opt-in-manual-nonprod-evidence-template.json';
const compatibilityEvidenceTemplatePath =
  'artifacts/architecture/reports-db-opt-in-manual-validation-evidence-template.json';
const canonicalCheckerPath =
  'tools/architecture/check-reports-db-opt-in-manual-nonprod-runbook.mjs';
const compatibilityCheckerPath =
  'tools/architecture/check-reports-db-opt-in-manual-validation-runbook.mjs';

const operatorOnlyApplyCommand =
  'kubectl apply -k deploy/k8s/overlays/reports-db-opt-in/nonprod --context <nonprod-context> --namespace <nonprod-namespace>';

const requiredRunbookSections = [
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
];

const requiredApprovalFields = [
  'changeRecordId',
  'operator',
  'nonprodContext',
  'nonprodNamespace',
  'reportsImageTag',
  'renderedYamlSha256',
];

const requiredEvidenceFields = [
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
];

const requiredAbortConditions = [
  'production context detected',
  'plaintext secret rendered',
  'missing reports DB secret file',
  'reports readiness failure',
  'reports API smoke failure',
  'cross-tenant data visibility',
  'external contract regression',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

test('Phase 3G manual-validation compatibility files exist', () => {
  for (const filePath of [
    canonicalRunbookPath,
    compatibilityRunbookPath,
    canonicalEvidenceTemplatePath,
    compatibilityEvidenceTemplatePath,
    canonicalCheckerPath,
    compatibilityCheckerPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('Phase 3G runbook contains approved operator-only validation sections', () => {
  for (const filePath of [canonicalRunbookPath, compatibilityRunbookPath]) {
    const runbook = readRequiredSource(filePath);

    for (const expectedFragment of [
      'Phase 3G',
      'Manual non-production validation',
      'Codex must not perform this step',
      operatorOnlyApplyCommand,
      'Tenant authorization validation',
      'Rollback',
      'Evidence template',
      'no AI/service-client/mTLS/Redis contract change',
      'no NATS/service mesh change',
      'production config is unchanged',
      'Phase 3D, 3E, 3F approved',
      '/run/secrets/veyviz/reports-mongo-uri',
      '/run/secrets/veyviz/reports-mongo-password',
      'reports image contains Phase 3D resolver',
    ]) {
      assert.match(
        runbook,
        new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
        `${filePath} must include ${expectedFragment}`,
      );
    }

    for (const expectedSection of requiredRunbookSections) {
      assert.match(
        runbook,
        new RegExp(`^## ${expectedSection.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'),
        `${filePath} must include exact section heading ## ${expectedSection}`,
      );
    }
  }
});

test('Phase 3G evidence templates use approved manual-validation fields', () => {
  for (const filePath of [canonicalEvidenceTemplatePath, compatibilityEvidenceTemplatePath]) {
    const template = JSON.parse(readRequiredSource(filePath));

    assert.equal(template.phase, '3G');
    assert.equal(template.validationType, 'manual-non-production');
    assert.equal(template.deploymentPerformedByCodex, false);
    assert.equal(template.requiresHumanOperator, true);
    assert.equal(template.overlayPath, 'deploy/k8s/overlays/reports-db-opt-in/nonprod');
    assert.equal(template.operatorOnlyApplyCommand, operatorOnlyApplyCommand);
    assert.deepEqual(template.approvedRunbookSections, requiredRunbookSections);

    for (const fieldName of [
      'requiredApprovalFields',
      'requiredEvidenceFields',
      'abortConditions',
    ]) {
      assert.equal(Array.isArray(template[fieldName]), true, `${fieldName} must be an array`);
      assert.ok(template[fieldName].length > 0, `${fieldName} must not be empty`);
    }

    assert.deepEqual(template.requiredApprovalFields, requiredApprovalFields);
    assert.deepEqual(template.requiredEvidenceFields, requiredEvidenceFields);
    assert.deepEqual(template.abortConditions, requiredAbortConditions);
  }
});

test('Phase 3G compatibility checker enforces approved names and production guards', () => {
  const checkerSource = readRequiredSource(compatibilityCheckerPath);

  for (const expectedFragment of [
    canonicalRunbookPath,
    compatibilityRunbookPath,
    canonicalEvidenceTemplatePath,
    compatibilityEvidenceTemplatePath,
    'validationType',
    'deploymentPerformedByCodex',
    'requiresHumanOperator',
    'requiredApprovalFields',
    'requiredEvidenceFields',
    'abortConditions',
    'approvedRunbookSections',
    'Phase 3D, 3E, 3F approved',
    '/run/secrets/veyviz/reports-mongo-uri',
    '/run/secrets/veyviz/reports-mongo-password',
    'reports image contains Phase 3D resolver',
    operatorOnlyApplyCommand,
    ...requiredRunbookSections,
    ...requiredApprovalFields,
    ...requiredEvidenceFields,
    ...requiredAbortConditions,
    'PRODUCTION_REFERENCE_SCAN_PATHS',
    'FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS',
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'deploy/k8s/overlays/reports-db-opt-in/nonprod',
  ]) {
    assert.match(
      checkerSource,
      new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `compatibility checker must enforce ${expectedFragment}`,
    );
  }
});
