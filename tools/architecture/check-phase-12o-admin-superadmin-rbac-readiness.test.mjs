#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12o-admin-superadmin-rbac-readiness.mjs';
const artifactPath = 'artifacts/architecture/phase-12o-admin-superadmin-rbac-readiness.json';
const reportPath = 'docs/architecture/phase-12o-admin-superadmin-rbac-readiness.md';
const phase12IrPath =
  'artifacts/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.json';
const phase12NPath = 'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json';
const sourceFiles = [
  checkerPath,
  artifactPath,
  reportPath,
  phase12IrPath,
  phase12NPath,
  'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json',
  'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml',
  'deploy/helm/veyviz-hub/templates/gke-secret-sync.yaml',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12o-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    mutator(artifact);
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = spawnSync(
      process.execPath,
      [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 12O files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12O evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12O admin\/super-admin\/RBAC readiness check passed/);
});

test('artifact records durable Keycloak admin, product admin, RBAC, and audit proof', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'production-gate-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.manualDriftRemaining, false);
  assert.equal(artifact.durableBackportRequired, false);
  assert.equal(artifact.stream, 'A');
  assert.equal(artifact.streamBranch, 'codex/close-a-12o-admin-durable-recovery');
  assert.deepEqual(artifact.dependsOnPhase12IArtifacts, [
    'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json',
    'artifacts/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.json',
    'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json',
  ]);
  assert.deepEqual(artifact.terraformHelmSecretDeliveryPathsInspected, [
    'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
    'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
    'deploy/helm/veyviz-hub/templates/external-secret-store.yaml',
    'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml',
    'deploy/terraform/envs/prod/main.tf',
    'deploy/terraform/modules/tenant-cell/main.tf',
    'deploy/terraform/modules/global-edge/main.tf',
  ]);
  assert.equal(artifact.secretDeliveryEvidenceScope, 'source-and-metadata-only-no-secret-values');
  assert.equal(artifact.adminProofBlockerCarriedFrom12I, false);
  assert.equal(artifact.keycloakAdminSurfaceReachable, true);
  assert.equal(artifact.productLoginReachable, true);
  assert.equal(artifact.keycloakAdminLoginProofPassed, true);
  assert.equal(artifact.keycloakAdminProofMode, 'in-pod-kcadm-master-admin-metadata-only');
  assert.equal(artifact.keycloakAdminProofRealmCount, 3);
  assert.equal(artifact.keycloakAdminProofTenantARealmVisible, true);
  assert.equal(artifact.keycloakAdminProofTenantBRealmVisible, true);
  assert.equal(artifact.keycloakAdminProofHubWebClientVisible, true);
  assert.equal(artifact.productSuperAdminLiveMetadataProofAttempted, true);
  assert.equal(artifact.productSuperAdminLiveMetadataProofPassed, true);
  assert.equal(artifact.tenantAProductAdminDesiredUsername, 'tenant-a-admin@veyviz.com');
  assert.equal(artifact.tenantBProductAdminDesiredUsername, 'tenant-b-admin@veyviz.com');
  assert.equal(artifact.productAdminDesiredUsernamesPresentInHelm, true);
  assert.equal(artifact.tenantAProductAdminUserVisible, true);
  assert.equal(artifact.tenantBProductAdminUserVisible, true);
  assert.equal(artifact.tenantAProductAdminRealmRoleAdminMapped, true);
  assert.equal(artifact.tenantBProductAdminRealmRoleAdminMapped, true);
  assert.equal(artifact.productAdminLiveBootstrapMissing, false);
  assert.equal(artifact.productAdminRuntimeRepairPerformed, true);
  assert.equal(artifact.productAdminRuntimeTemporaryCredentialCreated, true);
  assert.equal(artifact.productAdminTemporaryCredentialPrinted, false);
  assert.equal(artifact.iamPermissionCatalogRuntimeUpserted, true);
  assert.equal(artifact.iamPermissionCatalogRuntimePermissionCount, 132);
  assert.equal(artifact.tenantAProductAdminVeyvizRbacBindingUpserted, true);
  assert.equal(artifact.tenantBProductAdminVeyvizRbacBindingUpserted, true);
  assert.equal(artifact.productSuperAdminLoginProofAttempted, true);
  assert.equal(artifact.productSuperAdminLoginFailureClass, 'none');
  assert.equal(artifact.productSuperAdminLoginProofPassed, true);
  assert.equal(artifact.productSuperAdminLoginFinalUrlClass, 'veyviz-app');
  assert.equal(artifact.productSuperAdminLoginSessionHasUser, true);
  assert.equal(artifact.productSuperAdminLoginSessionHasRoles, true);
  assert.equal(artifact.productSuperAdminLoginRootCauseFixed, 'password-reset-stdin-cr-stripped');
  assert.equal(artifact.productSuperAdminRbacProofPassed, true);
  assert.equal(artifact.adminAuditTrailProofPassed, true);
  assert.equal(artifact.policyAuditAdminEventsObserved, true);
  assert.equal(
    artifact.adminAuditProofMode,
    'api-gateway-pod-to-topology-iam-audit-record-list-policy-audit-owner-service',
  );
  assert.equal(artifact.adminAuditProofAction, 'admin.proof.phase12o');
  assert.equal(artifact.adminAuditProofActorId, 'tenant-a-admin@veyviz.com');
  assert.equal(artifact.adminAuditProofTenantId, 'qa-tenant-a');
  assert.equal(artifact.adminAuditProofRecordOk, true);
  assert.equal(artifact.adminAuditProofReadbackOk, true);
  assert.equal(artifact.adminAuditProofFoundEntryHash, true);
  assert.equal(artifact.adminAuditProofFoundCreatedAt, true);
  assert.equal(artifact.keycloakBootstrapAdminSecretEnabledVersionPresent, true);
  assert.equal(artifact.keycloakSecretSyncObjectApplied, true);
  assert.equal(artifact.keycloakRuntimeSecretsFromSecretSyncPresent, true);
  assert.equal(artifact.keycloakRuntimeSecretProviderApplied, true);
  assert.equal(artifact.keycloakRuntimeSecretSyncApplied, true);
  assert.equal(artifact.keycloakRuntimeSyncedSecretPresent, true);
  assert.equal(artifact.keycloakRuntimeSecretManagerRefsEnabled, true);
  assert.equal(artifact.keycloakRuntimeSecretManagerRefsEnabledCount, 12);
  assert.equal(artifact.helmReleasePresentInQa, true);
  assert.equal(artifact.helmReleaseName, 'veyviz-qa');
  assert.equal(artifact.helmReleaseNamespace, 'veyviz-qa');
  assert.equal(artifact.helmReleaseRevision, 67);
  assert.equal(artifact.helmReleaseStatus, 'deployed');
  assert.equal(artifact.productAdminCredentialSourceAvailable, true);
  assert.equal(artifact.productAdminCredentialRefPresentInQaHarness, true);
  assert.equal(artifact.productAdminRbacBootstrapRepresentedInHelmSource, true);
  assert.equal(artifact.productAdminRbacBootstrapRecoveredThroughHelmManagedRuntime, true);
  assert.equal(artifact.adminAuditProofPassedThroughPolicyAudit, true);
  assert.equal(artifact.phase12NDurableConvergenceCarriedForward, true);
  assert.deepEqual(artifact.remainingBlockers, []);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake admin completion and unsafe evidence', () => {
  expectFailure((artifact) => (artifact.statusClass = 'blocked'), 'statusClass');
  expectFailure((artifact) => (artifact.liveProofPassed = false), 'liveProofPassed');
  expectFailure((artifact) => (artifact.manualDriftRemaining = true), 'manualDriftRemaining');
  expectFailure((artifact) => (artifact.durableBackportRequired = true), 'durableBackportRequired');
  expectFailure(
    (artifact) => (artifact.keycloakAdminLoginProofPassed = false),
    'keycloakAdminLoginProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.productSuperAdminLiveMetadataProofPassed = false),
    'productSuperAdminLiveMetadataProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.tenantAProductAdminUserVisible = false),
    'tenantAProductAdminUserVisible',
  );
  expectFailure(
    (artifact) => (artifact.tenantBProductAdminUserVisible = false),
    'tenantBProductAdminUserVisible',
  );
  expectFailure(
    (artifact) => (artifact.productSuperAdminLoginProofPassed = false),
    'productSuperAdminLoginProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.productSuperAdminLoginSessionHasRoles = false),
    'productSuperAdminLoginSessionHasRoles',
  );
  expectFailure(
    (artifact) => (artifact.productSuperAdminRbacProofPassed = false),
    'productSuperAdminRbacProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.adminAuditTrailProofPassed = false),
    'adminAuditTrailProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.adminAuditProofPassedThroughPolicyAudit = false),
    'adminAuditProofPassedThroughPolicyAudit',
  );
  expectFailure(
    (artifact) => (artifact.policyAuditAdminEventsObserved = false),
    'policyAuditAdminEventsObserved',
  );
  expectFailure(
    (artifact) => (artifact.keycloakRuntimeSecretManagerRefsEnabledCount = 11),
    'keycloakRuntimeSecretManagerRefsEnabledCount',
  );
  expectFailure((artifact) => (artifact.helmReleaseRevision = 66), 'helmReleaseRevision');
  expectFailure(
    (artifact) => (artifact.productAdminRbacBootstrapRepresentedInHelmSource = false),
    'productAdminRbacBootstrapRepresentedInHelmSource',
  );
  expectFailure((artifact) => (artifact.secretValuesPrinted = true), 'secretValuesPrinted');
  expectFailure((artifact) => (artifact.tokensPrinted = true), 'tokensPrinted');
  expectFailure((artifact) => (artifact.cookiesPrinted = true), 'cookiesPrinted');
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
  expectFailure(
    (artifact) => (artifact.productArchitectureReworkFullyComplete = true),
    'productArchitectureReworkFullyComplete',
  );
});

test('checker rejects drift in carried-forward 12I-R admin secret delivery counts', () => {
  const dir = join(tmpdir(), `phase-12o-cross-${process.pid}-${Date.now()}-${Math.random()}`);
  try {
    for (const filePath of [
      checkerPath,
      artifactPath,
      reportPath,
      phase12IrPath,
      'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json',
    ]) {
      const targetPath = join(dir, filePath);
      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, readFileSync(filePath, 'utf8'));
    }

    const phase12IrCopy = join(dir, phase12IrPath);
    const phase12Ir = JSON.parse(readFileSync(phase12IrCopy, 'utf8'));
    phase12Ir.qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion = 3;
    phase12Ir.qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersion = [
      'veyviz-qa-premium-cell-keycloak-db-password',
    ];
    phase12Ir.qaSecretSyncObjectPresent = false;
    writeFileSync(phase12IrCopy, `${JSON.stringify(phase12Ir, null, 2)}\n`);

    const result = spawnSync(process.execPath, [checkerPath], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(result.status, 0, 'checker should reject 12I-R count drift');
    assert.match(`${result.stdout}\n${result.stderr}`, /all 12 Keycloak runtime secret versions/);
    assert.match(`${result.stdout}\n${result.stderr}`, /no metadata-only Keycloak runtime refs/);
    assert.match(`${result.stdout}\n${result.stderr}`, /SecretSync object is present/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checker rejects drift in carried-forward 12N durable convergence', () => {
  const dir = join(tmpdir(), `phase-12o-12n-${process.pid}-${Date.now()}-${Math.random()}`);
  try {
    for (const filePath of sourceFiles) {
      const targetPath = join(dir, filePath);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(filePath, targetPath);
    }

    const phase12NCopy = join(dir, phase12NPath);
    const phase12N = JSON.parse(readFileSync(phase12NCopy, 'utf8'));
    phase12N.helmReleaseRevision = 66;
    phase12N.secretSyncRuntimeReconciled = false;
    phase12N.manualDriftRemaining = true;
    writeFileSync(phase12NCopy, `${JSON.stringify(phase12N, null, 2)}\n`);

    const result = spawnSync(process.execPath, [checkerPath, '--source-root', dir], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0, 'checker should reject stale 12N convergence');
    assert.match(`${result.stdout}\n${result.stderr}`, /helmReleaseRevision/);
    assert.match(`${result.stdout}\n${result.stderr}`, /secretSyncRuntimeReconciled/);
    assert.match(`${result.stdout}\n${result.stderr}`, /manualDriftRemaining/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checker rejects Helm source without product admin RBAC bootstrap', () => {
  const dir = join(tmpdir(), `phase-12o-helm-${process.pid}-${Date.now()}-${Math.random()}`);
  try {
    for (const filePath of sourceFiles) {
      const targetPath = join(dir, filePath);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(filePath, targetPath);
    }

    const bootstrapCopy = join(dir, 'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml');
    const source = readFileSync(bootstrapCopy, 'utf8').replace("id: 'prod.admin'", "id: 'qa.admin'");
    writeFileSync(bootstrapCopy, source);

    const result = spawnSync(process.execPath, [checkerPath, '--source-root', dir], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0, 'checker should reject missing prod.admin bootstrap');
    assert.match(`${result.stdout}\n${result.stderr}`, /prod\.admin/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
