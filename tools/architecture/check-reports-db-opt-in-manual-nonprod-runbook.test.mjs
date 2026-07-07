import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-reports-db-opt-in-manual-nonprod-runbook.mjs';
const runbookPath = 'docs/architecture/reports-db-opt-in-manual-nonprod-runbook.md';
const evidenceTemplatePath =
  'artifacts/architecture/reports-db-opt-in-manual-nonprod-evidence-template.json';

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

test('Phase 3G manual validation files exist', () => {
  for (const filePath of [checkerPath, runbookPath, evidenceTemplatePath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('Phase 3G checker enforces manual non-production boundaries', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'phase: 3G',
    'manualValidationOnly',
    'overlayApplicationPerformedByThisPhase',
    'productionConfigChanged',
    'runtimeWiringChanged',
    'tenantAuthorizationChanged',
    'do not apply this overlay as part of Phase 3G',
    'operator-run non-production validation only',
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'deploy/k8s/overlays/reports-db-opt-in/nonprod',
    'PRODUCTION_REFERENCE_SCAN_PATHS',
    'FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS',
    '.env.vm.example',
    'docker-compose.vm.yml',
    'deploy/k8s/base',
    'deploy/k8s/argocd',
    'deploy/helm',
    'deploy/terraform',
  ]) {
    assert.match(
      checkerSource,
      new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `checker must enforce ${expectedFragment}`,
    );
  }
});

test('Phase 3G runbook is manual-only, non-production-only, and tenant-safe', () => {
  const runbook = readRequiredSource(runbookPath);

  for (const expectedFragment of [
    'Phase 3G',
    'operator-run non-production validation only',
    'Do not apply this overlay as part of Phase 3G',
    'Do not apply this overlay to production',
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'deploy/k8s/overlays/reports-db-opt-in/nonprod',
    'kubectl kustomize deploy/k8s/overlays/reports-db-opt-in/nonprod',
    'production config is unchanged',
    'tenant authorization is unchanged',
    'DB isolation does not replace tenant authorization',
    'no AI/service-client/mTLS/Redis contract change',
    'no NATS/service mesh change',
    'no Helm, Terraform, ArgoCD, Docker Compose, or .env.vm change',
    'rollback',
    'evidence template',
  ]) {
    assert.match(
      runbook,
      new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      `runbook must include ${expectedFragment}`,
    );
  }
});

test('Phase 3G evidence template records no runtime or production changes', () => {
  const template = JSON.parse(readRequiredSource(evidenceTemplatePath));

  assert.equal(template.phase, '3G');
  assert.equal(template.service, 'reports');
  assert.equal(template.manualValidationOnly, true);
  assert.equal(template.overlayPath, 'deploy/k8s/overlays/reports-db-opt-in/nonprod');
  assert.equal(template.optInFlag, 'REPORTS_DATABASE_CONFIG_OPT_IN');
  assert.equal(template.overlayApplicationPerformedByThisPhase, false);
  assert.equal(template.productionConfigChanged, false);
  assert.equal(template.runtimeWiringChanged, false);
  assert.equal(template.tenantAuthorizationChanged, false);
  assert.equal(template.deploymentAppliedByCodex, false);

  assert.ok(
    template.requiredEvidence.some((entry) => entry.id === 'production-path-grep'),
    'production path grep evidence must be required',
  );
  assert.ok(
    template.requiredEvidence.some((entry) => entry.id === 'kustomize-render'),
    'kustomize render evidence must be required',
  );
  assert.ok(
    template.requiredEvidence.some((entry) => entry.id === 'tenant-authorization'),
    'tenant authorization evidence must be required',
  );
});
