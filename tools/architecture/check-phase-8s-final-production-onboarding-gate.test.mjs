import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8s-final-production-onboarding-gate.mjs';
const artifactPath = 'artifacts/architecture/phase-8s-final-production-onboarding-gate.json';
const reportPath = 'docs/architecture/phase-8s-final-production-onboarding-gate.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8s-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
    { encoding: 'utf8' },
  );
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    mutator(fixture);
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 8S-AH files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8S-AH gate update', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8S final production onboarding gate check passed/);
});

test('artifact keeps production and architecture completion false', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8S');
  assert.equal(artifact.gateUpdate, '8S-AH');
  assert.equal(artifact.gateStatus, 'blocked');
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.productArchitectureReworkFullyComplete, false);
  assert.equal(artifact.productionPromotionApproved, false);
  assert.equal(artifact.defaultDecision, 'no-go');
  assert.equal(artifact.allPrerequisitesSatisfied, false);
});

test('artifact records current prerequisite statuses', () => {
  const artifact = readArtifact();
  assert.deepEqual(
    artifact.requiredPrerequisites.map((entry) => [
      entry.phase,
      entry.currentStatus,
      entry.executionApproved,
      entry.waiverApproved,
    ]),
    [
      ['8J', 'execution-complete-pass', false, false],
      ['8K', 'execution-complete-pass', false, false],
      ['8L', 'execution-complete-pass', false, false],
      ['8L-R2', 'execution-complete-pass', false, false],
      ['8JK-Z-R', 'completed-with-8l-r2-rerun', false, false],
      ['9E', 'runtime-rollout-complete-with-deep-warn', false, false],
      ['9F', 'read-only-soak-complete-authenticated-route-blocked', false, false],
      ['9G-R2', 'execution-complete-pass', false, false],
      ['10F', 'media-signing-identity-complete', false, false],
      ['11E', 'live-health-complete', false, false],
      ['12E', 'live-health-complete-with-warnings', false, false],
      ['12G-S', 'source-switch-complete-live-rollout-pending', false, false],
      ['12G-R', 'live-legal-proof-complete-data-migration-not-proven', false, false],
      ['11F-X', 'private-db-executed-no-traffic-switch', false, false],
      ['12F-X', 'private-db-executed-no-traffic-switch', false, false],
      [
        '12J',
        'private-db-and-controller-health-executed-no-target-workload-mutation',
        false,
        false,
      ],
      ['12J-R', 'source-hardening-complete-no-live-mutation', false, false],
      ['11G-R2', 'source-harness-preserved-no-current-live-proof', false, false],
      ['11I', 'source-complete-live-public-smoke-pass', false, false],
      ['11H-S', 'source-owner-package-complete-traffic-migration-blocked', false, false],
      ['11H-R', 'source-routing-complete-live-rollout-private-db-outbox-blocked', false, false],
      ['11H-H', 'helm-runtime-source-wired-live-rollout-private-db-outbox-blocked', false, false],
      ['11H-I', 'image-build-source-ready-live-rollout-private-db-outbox-blocked', false, false],
      ['11H-J', 'live-runtime-ready-public-smoke-private-db-outbox-blocked', false, false],
      ['11H-K', 'public-smoke-pass-private-db-outbox-blocked', false, false],
      ['11H-L', 'source-of-truth-reconciled-private-db-outbox-blocked', false, false],
      ['11H-M', 'runtime-private-db-readonly-ping-pass-migration-outbox-blocked', false, false],
      ['12H', 'platform-private-db-runtime-proof-pass-device-identity-mtls-deferred', false, false],
      ['12I', 'blocked-ca-csi-repaired-full-helm-external-ai-mtls-pending', false, false],
      ['12K', 'source-adoption-complete-runtime-adoption-blocked', false, false],
      ['12L', 'source-catalog-complete-runtime-rollout-blocked', false, false],
    ],
  );
});

test('artifact records DNS action and passing readiness execution', () => {
  const artifact = readArtifact();
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.staticIpAddress, '8.233.159.30');
  assert.equal(
    artifact.latestRoundEvidence.phase8JkZR.dnsActionRequired,
    'A app.veyviz.com -> 8.233.159.30',
  );
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.dnsMatchesStaticIp, true);
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.tlsReady, true);
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.managedCertificateStatus, 'Active');
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.phase8JExecuted, true);
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.phase8JResult, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.phase8KExecuted, true);
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.phase8KResult, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.phase8LExecuted, true);
  assert.equal(artifact.latestRoundEvidence.phase8JkZR.phase8LResult, 'pass-after-8l-r2');
  assert.equal(artifact.latestRoundEvidence.phase8LR2.loadSoakResult, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase8LR2.requestCount, 1988);
  assert.equal(artifact.latestRoundEvidence.phase8LR2.http5xxRatePercent, 0);
  assert.equal(artifact.latestRoundEvidence.phase8LR2.timeoutRatePercent, 0);
  assert.equal(artifact.latestRoundEvidence.phase8LR2.p95LatencyMs, 1078);
  assert.equal(artifact.latestRoundEvidence.phase8LR2.browserCrash, false);
  assert.equal(artifact.latestRoundEvidence.phase8LR2.writeMethodCount, 0);
});

test('artifact records service rollout, media signing, soak, and DB execution evidence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.latestRoundEvidence.phase9E.internalRpcAdoptionLive, true);
  assert.equal(artifact.latestRoundEvidence.phase9E.gatewayHealthDeep, 'warn');
  assert.equal(artifact.latestRoundEvidence.phase9F.gatewayRpcRuntimeSoakExecuted, true);
  assert.equal(artifact.latestRoundEvidence.phase9F.alertTypesRouteAuthenticated, false);
  assert.equal(artifact.latestRoundEvidence.phase9GR2.authenticatedGatewayRpcSoakExecuted, true);
  assert.equal(artifact.latestRoundEvidence.phase9GR2.authenticatedReadOnlyRouteStatus, 'pass');
  assert.deepEqual(artifact.latestRoundEvidence.phase9GR2.statusCodes, [200]);
  assert.equal(artifact.latestRoundEvidence.phase9GR2.legalPreconditionCount, 0);
  assert.equal(artifact.latestRoundEvidence.phase9GR2.tenantALegalAcceptanceSatisfied, true);
  assert.equal(artifact.latestRoundEvidence.phase9GR2.tenantBLegalAcceptanceSatisfied, true);
  assert.equal(artifact.latestRoundEvidence.phase9GR2.secretSafeBrowserFetchHarness, true);
  assert.equal(artifact.latestRoundEvidence.phase9GR2.sessionEndpointLandingUsed, true);
  assert.equal(artifact.latestRoundEvidence.phase10F.privateMediaSigningStatus, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase10F.publicMediaExposed, false);
  assert.equal(artifact.latestRoundEvidence.phase11E.lprHealthDeep, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11E.runtimeTrafficSwitched, false);
  assert.equal(artifact.latestRoundEvidence.phase12E.legalHealthDeep, 'warn');
  assert.equal(artifact.latestRoundEvidence.phase12E.runtimeTrafficSwitched, false);
  assert.equal(artifact.latestRoundEvidence.phase12GS.legalServiceHandlersImplemented, true);
  assert.equal(artifact.latestRoundEvidence.phase12GS.legalServiceTargetUsedByGatewaySource, true);
  assert.equal(artifact.latestRoundEvidence.phase12GS.legalPrivateDbTargetConfigured, true);
  assert.equal(artifact.latestRoundEvidence.phase12GS.legalPrivateDbTarget, 'veyviz_legal');
  assert.equal(artifact.latestRoundEvidence.phase12GS.topologyLegalCodeDeleted, false);
  assert.equal(artifact.latestRoundEvidence.phase12GS.legalDataMigrationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12GS.legalLiveRolloutPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12GS.liveMutationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12GS.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.legalServiceDeploymentReady, true);
  assert.equal(artifact.latestRoundEvidence.phase12GR.topologyServiceDeploymentReady, true);
  assert.equal(artifact.latestRoundEvidence.phase12GR.apiGatewayDeploymentReady, true);
  assert.equal(artifact.latestRoundEvidence.phase12GR.legalServiceTargetUsed, true);
  assert.equal(artifact.latestRoundEvidence.phase12GR.gatewayLegalHostEnvObserved, 'legal-service');
  assert.equal(artifact.latestRoundEvidence.phase12GR.gatewayLegalPortEnvObserved, '7001');
  assert.equal(artifact.latestRoundEvidence.phase12GR.legalPrivateDbTarget, 'veyviz_legal');
  assert.equal(artifact.latestRoundEvidence.phase12GR.topologyCompatibilityPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase12GR.topologyLegalCodeDeleted, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.legalDataMigrationPerformed, false);
  assert.equal(
    artifact.latestRoundEvidence.phase12GR.legalDataMigrationStatus,
    'not-proven-no-customer-data-assumed',
  );
  assert.equal(artifact.latestRoundEvidence.phase12GR.tenantALegalAcceptanceSatisfied, true);
  assert.equal(artifact.latestRoundEvidence.phase12GR.tenantBLegalAcceptanceSatisfied, true);
  assert.equal(artifact.latestRoundEvidence.phase12GR.legalAcceptancePath, '/web-api/legal/accept');
  assert.equal(artifact.latestRoundEvidence.phase12GR.gatewayAuthenticatedSoakRerunStatus, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12GR.gatewayAuthenticatedSoakRounds, 60);
  assert.equal(
    artifact.latestRoundEvidence.phase12GR.lprAuthenticatedSmokeRerunStatus,
    'pass-after-transient-session-timeout-rerun',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12GR.lprTransientFirstFailureClass,
    'browser-session-navigation-timeout-before-lpr-route',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12GR.legalPreconditionObservedAfterAcceptance,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12GR.webHtml404Observed, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.oidcMismatchObserved, false);
  assert.equal(
    artifact.latestRoundEvidence.phase12GR.writeMethodsUsedOutsideLegalAcceptance,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12GR.liveMutationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.dbMutationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.tokensPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.storageStatesCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.authDisabled, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.tenantSemanticShortcutAdded, false);
  assert.equal(artifact.latestRoundEvidence.phase12GR.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase11FX.lprPrivateDbCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase11FX.apiGatewayTrafficSwitched, false);
  assert.equal(artifact.latestRoundEvidence.phase12FX.legalPrivateDbCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase12FX.topologyTrafficSwitched, false);
  assert.equal(artifact.latestRoundEvidence.phase12J.runtimeConfigPrivateDbCreated, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12J.runtimeConfigDbTarget,
    'veyviz_runtime_config',
  );
  assert.equal(artifact.latestRoundEvidence.phase12J.runtimeConfigDbUserCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase12J.runtimeConfigControllerHealthStatus, 'pass');
  assert.equal(
    artifact.latestRoundEvidence.phase12J.runtimeConfigControllerStatusReason,
    'NoTargetsRequested',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12J.runtimeConfigTargetWorkloadMutationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12J.runtimeConfigWorkloadConsumersPresent, false);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.authenticatedLprPublicSmokeExecuted, false);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.lprTrafficSwitched, false);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.lprServiceTargetUsed, false);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.lprPrivateDbUsed, false);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.routeSmokeStatus, 'not-run-no-deploy');
  assert.equal(artifact.latestRoundEvidence.phase11GR2.routesPassed.length, 0);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.routesFailed.length, 0);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.legalPreconditionObserved, false);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.secretSafeBrowserFetchHarness, true);
  assert.equal(artifact.latestRoundEvidence.phase11GR2.sessionEndpointLandingUsed, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.dashboardReadModelOwner, 'analytics-core');
  assert.equal(artifact.latestRoundEvidence.phase11I.gatewayDashboardRoutesTargetAnalytics, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11I.analyticsCoreDashboardCommandsRegistered,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11I.dashboardReadModelServiceCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.liveDashboardReadSmokeExecuted, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.liveDashboardReadSmokeStatus, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11I.liveRolloutProven, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.dashboardReadIamBootstrapApplied, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.dashboardPermissionCatalogSeeded, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11I.dashboardReadIamDurableHelmBootstrapReconciled,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11I.qaPrimaryViewerBootstrapUsername,
    'tenant-a-read-only-user@veyviz.com',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11I.qaSecondaryViewerBootstrapUsername,
    'tenant-b-read-only-user@veyviz.com',
  );
  assert.equal(artifact.latestRoundEvidence.phase11I.tenantADashboardSmokeStatus, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11I.tenantBDashboardSmokeStatus, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11I.legalAcceptanceSatisfiedThroughRealApi, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.apiGatewayTypedResponseObserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.webHtml404Observed, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.legalPreconditionObserved, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.oidcMismatchObserved, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.topologyDashboardSourcePreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11I.topologyTrafficSwitched, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.publicRouteChanged, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.dbMigrationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.redisStreamChanged, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.writeEndpointsAdded, false);
  assert.equal(artifact.latestRoundEvidence.phase11I.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase11HS.operationsLedgerServicePackageCreated, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HS.operationsLedgerOwnerService,
    '@veyviz/operations-ledger',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HS.operationsLedgerPrivateDbTargetDeclared,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HS.operationsLedgerPrivateDbTarget,
    'veyviz_operations_ledger',
  );
  assert.equal(artifact.latestRoundEvidence.phase11HS.operationsLedgerCommandSurfaceDeclared, true);
  assert.equal(artifact.latestRoundEvidence.phase11HS.operationsLedgerCommandCount, 19);
  assert.equal(artifact.latestRoundEvidence.phase11HS.operationsLedgerHealthImplemented, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HS.operationsLedgerTcpBootstrapImplemented,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HS.operationsLedgerHttpHealthBootstrapImplemented,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HS.operationsLedgerTrafficSwitched, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HS.operationsLedgerDataMigrationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HS.analyticsCompatibilityPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11HS.legacyAnalyticsLedgerCodeDeleted, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HS.writeCommandsRejectedUntilTrafficSwitch,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HS.tenantAuthPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11HS.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HS.storageStatesCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HS.productionReady, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.apiGatewayOperationsLedgerTargetsOwnerService,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.apiGatewayOwnerServiceDefaultHost,
    'operations-ledger-service',
  );
  assert.equal(artifact.latestRoundEvidence.phase11HR.apiGatewayOwnerServiceDefaultPort, 7001);
  assert.equal(artifact.latestRoundEvidence.phase11HR.apiGatewayAnalyticsFallbackPreserved, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.operationsLedgerOwnerServiceCompatibilityForwarding,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.operationsLedgerFullCommandSurfaceForwarded,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.writeBehaviorPreservedThroughCompatibility,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.operationsLedgerTrafficSwitchedInSource,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HR.operationsLedgerTrafficSwitchedLive, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.operationsLedgerPrivateDbRuntimeOwnership,
    false,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HR.operationsLedgerDataMigrationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HR.operationsLedgerOutboxImplemented, false);
  assert.equal(artifact.latestRoundEvidence.phase11HR.analyticsCompatibilityPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11HR.legacyAnalyticsLedgerCodeDeleted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HR.tenantAuthPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11HR.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HR.storageStatesCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HR.productionReady, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HH.operationsLedgerKustomizeWorkloadDefined,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HH.operationsLedgerHelmDeploymentRendered, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.operationsLedgerHelmServiceRendered, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.operationsLedgerHelmConfigRendered, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.apiGatewayOperationsLedgerEnvRendered, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.operationsLedgerImageValueDefined, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.operationsLedgerImageRewriteDefined, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HH.operationsLedgerWorkloadIdentitySourceDefined,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HH.operationsLedgerSecretProviderSourceDefined,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HH.operationsLedgerPrivateDbSecretMountDefined,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HH.operationsLedgerAnalyticsCompatibilityEnvRendered,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HH.defaultRuntimeBundleRegenerated, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.costCellRuntimeBundleRegenerated, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.terraformHelmSourceOfTruthPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11HH.manualKubectlDriftIntroduced, false);
  assert.equal(artifact.latestRoundEvidence.phase11HH.operationsLedgerTrafficSwitchedLive, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HH.operationsLedgerPrivateDbRuntimeOwnership,
    false,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HH.operationsLedgerDataMigrationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HH.operationsLedgerOutboxImplemented, false);
  assert.equal(artifact.latestRoundEvidence.phase11HH.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase11HI.operationsLedgerDockerfileCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase11HI.operationsLedgerImageInventoryMapped, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HI.operationsLedgerImageBuildReadinessMapped,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HI.operationsLedgerPackageBuildPassed, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HI.operationsLedgerLocalImageBuildExecuted,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HI.operationsLedgerLocalImageBuildResult,
    'pass',
  );
  assert.equal(artifact.latestRoundEvidence.phase11HI.operationsLedgerImagePushed, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HI.operationsLedgerHelmLiveRolloutPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HI.operationsLedgerTrafficSwitchedLive, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HI.operationsLedgerPrivateDbRuntimeOwnership,
    false,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HI.operationsLedgerDataMigrationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HI.operationsLedgerOutboxImplemented, false);
  assert.equal(artifact.latestRoundEvidence.phase11HI.terraformHelmSourceOfTruthPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11HI.manualKubectlDriftIntroduced, false);
  assert.equal(artifact.latestRoundEvidence.phase11HI.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerDeploymentExists, true);
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerDeploymentReady, true);
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerServiceType, 'ClusterIP');
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerImagePushed, true);
  assert.match(
    artifact.latestRoundEvidence.phase11HJ.operationsLedgerImageDigest,
    /operations-ledger-service@sha256:f644bea1b55adda/,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HJ.operationsLedgerImmutableDigestCaptured,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HJ.apiGatewayOperationsLedgerTargetLive, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HJ.apiGatewayOperationsLedgerHost,
    'operations-ledger-service',
  );
  assert.equal(artifact.latestRoundEvidence.phase11HJ.apiGatewayOperationsLedgerPort, '7001');
  assert.equal(
    artifact.latestRoundEvidence.phase11HJ.operationsLedgerPrivateDbSecretRefsPresent,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HJ.operationsLedgerPrivateDbConfigStatus,
    'pass-metadata-only',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HJ.operationsLedgerPrivateDbRuntimeOwnership,
    'metadata-only',
  );
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerHealthLive, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerHealthReady, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerHealthDeep, 'pass');
  assert.equal(
    artifact.latestRoundEvidence.phase11HJ.operationsLedgerPublicRouteSmokeStatus,
    'not-executed',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HJ.operationsLedgerDataMigrationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HJ.operationsLedgerOutboxImplemented, false);
  assert.equal(artifact.latestRoundEvidence.phase11HJ.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HJ.tokensPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HJ.storageStatesCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HJ.productionReady, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HK.authenticatedOperationsLedgerPublicSmokeExecuted,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HK.operationsLedgerPublicRouteSmokeStatus,
    'pass',
  );
  assert.equal(artifact.latestRoundEvidence.phase11HK.tenantASmokeStatus, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11HK.tenantBSmokeStatus, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase11HK.legalAcceptanceSatisfiedThroughRealApi, true);
  assert.equal(artifact.latestRoundEvidence.phase11HK.iamReadOnlyRoleReconciled, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HK.iamReadOnlyRoleId,
    'qa.operations-ledger.readonly',
  );
  assert.deepEqual(artifact.latestRoundEvidence.phase11HK.iamReadOnlyPermissions, [
    'operations.camera_capability.read',
    'operations.context.read',
    'operations.ledger.read',
    'operations.rules.read',
  ]);
  assert.equal(
    artifact.latestRoundEvidence.phase11HK.writeMethodsUsedOutsideLegalAcceptance,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HK.apiGatewayOperationsLedgerTargetLive, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HK.apiGatewayOperationsLedgerHost,
    'operations-ledger-service',
  );
  assert.equal(artifact.latestRoundEvidence.phase11HK.apiGatewayOperationsLedgerPort, '7001');
  assert.equal(artifact.latestRoundEvidence.phase11HK.webHtml404Observed, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.oidcMismatchObserved, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.legalPreconditionObserved, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.operationsLedgerServiceTargetUsed, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HK.operationsLedgerPrivateDbRuntimeOwnership,
    'metadata-only',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HK.operationsLedgerDataMigrationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HK.operationsLedgerOutboxImplemented, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.authDisabled, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.tenantSemanticShortcutAdded, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.tokensPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.storageStatesCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HK.productionReady, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HL.terraformOperationsLedgerMongoSecretGenerated,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HL.premiumCellTfvarsSecretDeclared, true);
  assert.equal(artifact.latestRoundEvidence.phase11HL.sharedTfvarsSecretDeclared, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HL.operationsLedgerWorkloadIdentityDeclared,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HL.operationsLedgerMongoSecretLeastPrivilegeBound,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HL.operationsLedgerApiInternalTokenAccessDeclared,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HL.qaHelmOperationsLedgerDigestPinned, true);
  assert.equal(
    artifact.latestRoundEvidence.phase11HL.viewerBootstrapOperationsLedgerReadPermissionsPresent,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HL.durableIamBootstrapReconciled, true);
  assert.equal(artifact.latestRoundEvidence.phase11HL.terraformHelmSourceOfTruthPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase11HL.manualKubectlDriftIntroduced, false);
  assert.equal(
    artifact.latestRoundEvidence.phase11HL.operationsLedgerPrivateDbRuntimeOwnership,
    'metadata-only',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase11HL.operationsLedgerDataMigrationPerformed,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase11HL.operationsLedgerOutboxImplemented, false);
  assert.equal(artifact.latestRoundEvidence.phase11HL.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HL.tokensPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HL.storageStatesCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase11HL.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditDbReady, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditDbTarget, 'veyviz_policy_audit');
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditDbUserCreated, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.policyAuditDbUserName,
    'veyviz_policy_audit_app',
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditDeploymentReady, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditServiceType, 'ClusterIP');
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditHealthLive, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditHealthReady, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditHealthDeep, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12H.policyAuditTrafficSwitched, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.runtimeConfigDbReady, 'pass');
  assert.equal(
    artifact.latestRoundEvidence.phase12H.runtimeConfigDbTarget,
    'veyviz_runtime_config',
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityDbReady, 'pass');
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityDbTarget,
    'veyviz_device_identity',
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityDbUserCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityDeploymentReady, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityServicePackageExists, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityServicePackageBuildPasses, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityServicePackageTestsPass, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityDockerfileExists, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityImageBuildSourceReady, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityLocalNoPushImageBuildPasses,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityLocalNoPushImageTag,
    'veyviz-local/device-identity-service:codex-source-check',
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityImagePushed, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityImageTag,
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres',
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityImmutableDigestCaptured, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityImageDigest,
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a',
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityLivePreflightExecuted, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentitySecretProviderClassCrdAvailable,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityExternalSecretCrdAvailable,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityServiceAccountExists, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityInternalPkiSecretExists, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentitySecretManagerCsiAddonEnabled,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentitySecretManagerCsiDriverName,
    'secrets-store-gke.csi.k8s.io',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentitySecretProviderClassProvider,
    'gke',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentitySecretProviderClassMounted,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentitySecretProviderClassMountedObjectCount,
    3,
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityHealthLive, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityHealthReady, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityHealthDeep, 'warn');
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityDbExecutionProof,
    'runtime-proof-postgresql-read-write-owner-proof',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityTerraformSecretSourceDefined,
    true,
  );
  assert.deepEqual(artifact.latestRoundEvidence.phase12H.deviceIdentityTerraformSecretNames, [
    'veyviz-prod-premium-cell-device-identity-db-url',
    'veyviz-prod-premium-cell-device-identity-db-password',
  ]);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentitySecretAccessBoundToWorkload,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityHelmWorkloadSourceDefined, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12H.deviceIdentityHelmSecretProviderClassDefined,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityHelmServiceRendered, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceIdentityRuntimeBundlesRegenerated, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.leastPrivilegeUsersCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase12H.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12H.secretValuesDecoded, false);
  assert.equal(artifact.latestRoundEvidence.phase12H.deviceMtlsBehaviorChanged, false);
  assert.equal(artifact.latestRoundEvidence.phase12H.serviceClientContractChanged, false);
  assert.equal(artifact.latestRoundEvidence.phase12H.runtimeConfigBehaviorChanged, false);
  assert.equal(artifact.latestRoundEvidence.phase12H.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.externalAiIngestValidated, 'blocked');
  assert.equal(artifact.latestRoundEvidence.phase12I.serviceClientRegistryValidated, 'pass');
  assert.equal(
    artifact.latestRoundEvidence.phase12I.serviceClientCertificateLifecycleValidated,
    'pass',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.mtlsContractValidated, 'blocked');
  assert.equal(artifact.latestRoundEvidence.phase12I.tenantScopingValidated, 'pass');
  assert.equal(artifact.latestRoundEvidence.phase12I.durableTerraformHelmSecretPathAudited, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.prodTerraformKeycloakBootstrapAdminSecretDefined,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.prodTerraformServiceClientCaSecretsDefined,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.prodTfvarsSecretNamesPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.prodTfvarsSecretAccessBindingsPresent, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.helmKeycloakRuntimeSecretsExternalSecretDefined,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.helmKeycloakBootstrapJobUsesRuntimeSecretRefs,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.helmServiceClientCaSecretProviderClassDefined,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.prodSecretMetadataGcloudInspectable, false);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.prodSecretMetadataGcloudBlocker,
    'BILLING_DISABLED',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaTerraformHelmSourceWiringAdded, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaHelmPreonboardingValuesFile,
    'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaHelmPreonboardingRenderValidated, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformPreonboardingTfvarsFile,
    'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaTerraformPreonboardingTfvarsPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.qaTerraformPreonboardingTfvarsValidated, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformPreonboardingSecretNamesDeclared,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformPreonboardingSecretAccessBindingsDeclared,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaTerraformHelmSecretPathSourceWired, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformSecretPrefix,
    'veyviz-qa-premium-cell',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaRenderedKeycloakExternalSecretPresent, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaRenderedKeycloakRuntimeSecretTarget,
    'keycloak-runtime-secrets',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaRenderedKeycloakBootstrapAdminSecretRef,
    'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaRenderedServiceClientCaSecretProviderClassPresent,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaRenderedServiceClientCaCertSecretRef,
    'veyviz-qa-premium-cell-topology-service-client-ca-cert',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaRenderedServiceClientCaPrivateKeySecretRef,
    'veyviz-qa-premium-cell-topology-service-client-ca-private-key',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaTerraformSecretManagerSecretsPresent, false);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformSecretManagerSecretVersionsPresent,
    false,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformServiceClientCaSecretsPresent,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformServiceClientCaSecretVersionsPresent,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaTerraformKeycloakBootstrapAdminSecretPresent,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaExternalSecretsCrdPresent, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.qaSecretProviderClassCrdPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.qaHelmReleasePresent, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.qaHelmApplyAttempted, false);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.qaHelmApplyBlockedReason,
    'QA Terraform tfvars now declare the missing Terraform-style secret shells and access bindings, SecretProviderClass CRDs are present, Terraform-style QA service-client CA Secret Manager versions exist, and topology-service now uses a live CA-only SecretProviderClass repair; ExternalSecret CRDs, Terraform apply for the remaining QA Secret Manager refs, the Helm release, full topology SecretProviderClass application, and public service-client mTLS ingress remain absent.',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.qaTerraformHelmSecretPathWired, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.qaExternalSecretPresent, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.qaSecretProviderClassPresent, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.qaKubernetesBootstrapSecretsPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.keycloakBootstrapSecretPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.tenantReadOnlyPrincipalsPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.productAdminCredentialRefPresent, false);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.productAdminCredentialRefPresentInProdTerraformHelm,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.productAdminCredentialRefPresentInQaHarness,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.serviceClientCaSecretMetadataPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.serviceClientCaEnabledVersionPresent, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaMounted, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaMountType,
    'gke-secret-manager-csi-ca-only-runtime-repair',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaDurableHelmCsiPathRendered,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaSecretProviderClassPresent,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaSecretProviderClassName,
    'topology-service-client-ca-secret-manager',
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaUsesKubernetesSecret,
    false,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaSecretAccessBoundToWorkload,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaFullHelmPlaceholderApplied,
    false,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I
      .topologyRuntimeServiceClientCaFullHelmPlaceholderBlockedByMissingSecretRefs,
    true,
  );
  assert.deepEqual(
    artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaMissingHelmSecretRefs,
    [
      'veyviz-qa-premium-cell-topology-mongo-uri',
      'veyviz-qa-premium-cell-topology-redis-url',
      'veyviz-qa-premium-cell-live-video-device-ca-cert',
    ],
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.topologyRuntimeRolloutReady, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.syntheticServiceClientId,
    'qa-ai-12i-1781125432342',
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.syntheticServiceClientTenant, 'qa-tenant-a');
  assert.equal(artifact.latestRoundEvidence.phase12I.syntheticServiceClientRegistryCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.syntheticServiceClientBootstrapIssued, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.syntheticServiceClientCertificateIssued, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.syntheticServiceClientCertificateRowsObserved,
    1,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.syntheticServiceClientTenantBVisibility,
    false,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12I.syntheticServiceClientCertificateMaterialPrinted,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.publicIngestMtlsIngressPresent, false);
  assert.equal(
    artifact.latestRoundEvidence.phase12I.apiGatewayServiceClientRuntimeEnvObserved,
    false,
  );
  assert.equal(artifact.latestRoundEvidence.phase12I.liveMutationPerformed, true);
  assert.equal(artifact.latestRoundEvidence.phase12I.privateKeysCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.secretValuesDecoded, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.tokensPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.storageStatesCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.tenantSemanticShortcutAdded, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.authDisabled, false);
  assert.equal(artifact.latestRoundEvidence.phase12I.productionReady, false);
  assert.deepEqual(artifact.latestRoundEvidence.phase12I.blockers, [
    'The QA pre-onboarding Helm overlay renders Terraform-style ExternalSecret and SecretProviderClass references, and deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json now declares the corresponding Secret Manager shells and access bindings; the current veyviz-qa namespace has not applied those resources as a Helm release. SecretProviderClass CRDs are present through the GKE Secret Manager CSI add-on; ExternalSecret CRDs remain absent.',
    'The QA cluster does not currently expose the ExternalSecret API resource needed by the Helm-rendered Keycloak secret sync.',
    'QA Terraform tfvars now declare the topology mongo, topology redis, live-video device CA, keycloak bootstrap admin, and topology service-client CA Secret Manager shells with least-privilege workload bindings, but Terraform has not applied the missing live Secret Manager refs yet.',
    'The QA cluster exposes the SecretProviderClass API resource through the GKE Secret Manager CSI add-on, and topology-service now uses a live CA-only SecretProviderClass repair backed by Terraform-style service-client CA Secret Manager versions and narrow secret-level IAM; however, the full Helm-rendered topology-service-secret-manager-placeholder has not been applied because required QA Secret Manager refs for topology mongo, topology redis, and live-video device CA are declared in source but absent live.',
    'GCP Secret Manager Terraform-style secret veyviz-qa-premium-cell-keycloak-bootstrap-admin-password is declared in QA Terraform tfvars but absent live, so the QA admin bootstrap path cannot drive 12I product-admin mutation.',
    'Production Secret Manager metadata for surveillance-demo-490508 could not be inspected with gcloud because the project returned BILLING_DISABLED.',
    'The veyviz-qa namespace exposes app.veyviz.com only; no public ingest/service-client mTLS ingress or service is present for external AI ingest validation.',
  ]);
  assert.equal(artifact.latestRoundEvidence.phase12K.sagaOutboxDecisionCompleted, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.cqrsReadModelDecisionCompleted, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.jetstreamDecisionCompleted, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.alertsOutboxRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.lprOutboxRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.legalOutboxRequired, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.dashboardReadModelRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.jetstreamRequiredNow, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.jetstreamImplemented, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.outboxScaffoldImplemented, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.readModelScaffoldImplemented, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.alertsOutboxSourceAdopted, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.alertsOutboxWritePathSourceAdopted, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.lprOutboxSourceAdopted, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.lprReadModelSourceAdopted, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.runtimeOutboxAdoptionComplete, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.runtimeReadModelProjectionComplete, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.sourceMutationPerformed, true);
  assert.equal(artifact.latestRoundEvidence.phase12K.liveMutationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.tenantSemanticsChanged, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.authDisabled, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.tenantSemanticShortcutAdded, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12K.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.observabilityDecisionCompleted, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.serviceObservabilityCatalogCreated, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.logsRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.metricsRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.tracesRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.alertsRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.runbooksRequired, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.tenantSafeTelemetryRulesDefined, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.reportsObservabilityLiveEvidence, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.apiGatewayObservabilityLiveEvidence, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12L.tenantSafeRuntimeHealthEvidenceCollected,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12L.runtimeHealthEvidenceScope,
    'tenant-safe live/ready/deep health probes and deployment metadata only; no raw logs, tenant payloads, tokens, cookies, or secret values committed',
  );
  assert.equal(artifact.latestRoundEvidence.phase12L.legalServiceRuntimeHealthEvidence, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.lprServiceRuntimeHealthEvidence, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.policyAuditServiceRuntimeHealthEvidence, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12L.operationsLedgerServiceRuntimeHealthEvidence,
    true,
  );
  assert.equal(
    artifact.latestRoundEvidence.phase12L.runtimeConfigControllerRuntimeHealthEvidence,
    true,
  );
  assert.equal(artifact.latestRoundEvidence.phase12L.deviceIdentityRuntimeDeploymentEvidence, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12L.deviceIdentityTcpHealthProbeStatus,
    'not-counted-raw-frame-timeout',
  );
  assert.equal(artifact.latestRoundEvidence.phase12L.fullRuntimeObservabilityComplete, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.observabilityAlertsRuntimeComplete, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.liveMutationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.sourceMutationPerformed, true);
  assert.equal(artifact.latestRoundEvidence.phase12L.secretValuesPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.tokensPrinted, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.rawLogsCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.tenantPayloadsCommitted, false);
  assert.equal(artifact.latestRoundEvidence.phase12L.productionReady, false);
  assert.equal(artifact.latestRoundEvidence.phase12JR.runtimeConfigPrivateDbSourceHardened, true);
  assert.equal(
    artifact.latestRoundEvidence.phase12JR.defaultPrivateDbTarget,
    'veyviz_runtime_config',
  );
  assert.equal(artifact.latestRoundEvidence.phase12JR.runtimeConfigMongoUriFilePreferred, true);
  assert.equal(artifact.latestRoundEvidence.phase12JR.runtimeConfigMongoUriPreferred, true);
  assert.equal(artifact.latestRoundEvidence.phase12JR.runtimeConfigMongoDbPreferred, true);
  assert.equal(artifact.latestRoundEvidence.phase12JR.genericMongoFallbackPreserved, true);
  assert.equal(artifact.latestRoundEvidence.phase12JR.liveMutationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12JR.dbMutationPerformed, false);
  assert.equal(artifact.latestRoundEvidence.phase12JR.productionReady, false);
});

test('checker rejects readiness, execution, secret, and migration drift', () => {
  for (const key of [
    'productionReady',
    'productArchitectureReworkFullyComplete',
    'productionPromotionApproved',
    'liveMutationPerformed',
    'productionMutationPerformed',
    'dbMutationPerformed',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
    'tenantPayloadsCommitted',
    'storageStatesCommitted',
    'allPrerequisitesSatisfied',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase8JkZR.phase8LResult = 'fail'),
      ),
    'phase8LResult',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase8LR2.loadSoakResult = 'fail'),
      ),
    'loadSoakResult',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase8LR2.writeMethodCount = 1),
      ),
    'writeMethodCount',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase10F.publicMediaExposed = true),
      ),
    'publicMediaExposed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase11FX.apiGatewayTrafficSwitched = true),
      ),
    'apiGatewayTrafficSwitched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12FX.topologyTrafficSwitched = true),
      ),
    'topologyTrafficSwitched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12GS.legalLiveRolloutPerformed = true),
      ),
    'legalLiveRolloutPerformed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12GR.legalServiceTargetUsed = false),
      ),
    'legalServiceTargetUsed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12GR.legalDataMigrationPerformed = true),
      ),
    'legalDataMigrationPerformed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12GR.tenantALegalAcceptanceSatisfied = false),
      ),
    'tenantALegalAcceptanceSatisfied',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12GR.legalPreconditionObservedAfterAcceptance = true),
      ),
    'legalPreconditionObservedAfterAcceptance',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12J.runtimeConfigTargetWorkloadMutationPerformed = true),
      ),
    'runtimeConfigTargetWorkloadMutationPerformed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase10F.privateMediaSigningStatus = 'blocked'),
      ),
    'privateMediaSigningStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase9GR2.authenticatedReadOnlyRouteStatus = 'fail'),
      ),
    'authenticatedReadOnlyRouteStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase9GR2.legalPreconditionCount = 1),
      ),
    'legalPreconditionCount',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase11GR2.routeSmokeStatus = 'partial'),
      ),
    'routeSmokeStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11I.gatewayDashboardRoutesTargetAnalytics = false),
      ),
    'gatewayDashboardRoutesTargetAnalytics',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase11I.liveRolloutProven = false),
      ),
    'liveRolloutProven',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HS.operationsLedgerTrafficSwitched = true),
      ),
    'operationsLedgerTrafficSwitched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HS.operationsLedgerDataMigrationPerformed = true),
      ),
    'operationsLedgerDataMigrationPerformed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HS.legacyAnalyticsLedgerCodeDeleted = true),
      ),
    'legacyAnalyticsLedgerCodeDeleted',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HR.operationsLedgerTrafficSwitchedLive = true),
      ),
    'operationsLedgerTrafficSwitchedLive',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HR.operationsLedgerPrivateDbRuntimeOwnership = true),
      ),
    'operationsLedgerPrivateDbRuntimeOwnership',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HR.operationsLedgerOutboxImplemented = true),
      ),
    'operationsLedgerOutboxImplemented',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HH.operationsLedgerHelmDeploymentRendered = false),
      ),
    'operationsLedgerHelmDeploymentRendered',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HH.operationsLedgerTrafficSwitchedLive = true),
      ),
    'operationsLedgerTrafficSwitchedLive',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HH.operationsLedgerPrivateDbRuntimeOwnership = true),
      ),
    'operationsLedgerPrivateDbRuntimeOwnership',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HK.operationsLedgerPublicRouteSmokeStatus = 'fail'),
      ),
    'operationsLedgerPublicRouteSmokeStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HK.legalAcceptanceSatisfiedThroughRealApi = false),
      ),
    'legalAcceptanceSatisfiedThroughRealApi',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HK.writeMethodsUsedOutsideLegalAcceptance = true),
      ),
    'writeMethodsUsedOutsideLegalAcceptance',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HK.operationsLedgerPrivateDbRuntimeOwnership =
            'pass'),
      ),
    'operationsLedgerPrivateDbRuntimeOwnership',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HK.operationsLedgerDataMigrationPerformed = true),
      ),
    'operationsLedgerDataMigrationPerformed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase11HK.operationsLedgerOutboxImplemented = true),
      ),
    'operationsLedgerOutboxImplemented',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12JR.runtimeConfigPrivateDbSourceHardened = false),
      ),
    'runtimeConfigPrivateDbSourceHardened',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12I.externalAiIngestValidated = 'pass'),
      ),
    'externalAiIngestValidated',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12I.mtlsContractValidated = 'pass'),
      ),
    'mtlsContractValidated',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.serviceClientRegistryValidated = 'blocked'),
      ),
    'serviceClientRegistryValidated',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.serviceClientCertificateLifecycleValidated =
            'blocked'),
      ),
    'serviceClientCertificateLifecycleValidated',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12I.tenantScopingValidated = 'blocked'),
      ),
    'tenantScopingValidated',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.serviceClientCaEnabledVersionPresent = false),
      ),
    'serviceClientCaEnabledVersionPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaMounted = false),
      ),
    'topologyRuntimeServiceClientCaMounted',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaMountType =
            'temporary-kubernetes-secret-runtime-repair'),
      ),
    'topologyRuntimeServiceClientCaMountType',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaUsesKubernetesSecret = true),
      ),
    'topologyRuntimeServiceClientCaUsesKubernetesSecret',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaFullHelmPlaceholderApplied = true),
      ),
    'topologyRuntimeServiceClientCaFullHelmPlaceholderApplied',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.syntheticServiceClientCertificateIssued = false),
      ),
    'syntheticServiceClientCertificateIssued',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.syntheticServiceClientTenantBVisibility = true),
      ),
    'syntheticServiceClientTenantBVisibility',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.blockers = [
            'GCP Secret Manager Terraform-style secret veyviz-qa-premium-cell-topology-service-client-ca-cert is absent, so QA service-client CA material is not available for mTLS validation.',
          ]),
      ),
    'phase12I.blockers',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12I.qaTerraformHelmSecretPathWired = true),
      ),
    'qaTerraformHelmSecretPathWired',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.qaTerraformHelmSourceWiringAdded = false),
      ),
    'qaTerraformHelmSourceWiringAdded',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.qaTerraformPreonboardingTfvarsPresent = false),
      ),
    'qaTerraformPreonboardingTfvarsPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.qaTerraformHelmSecretPathSourceWired = false),
      ),
    'qaTerraformHelmSecretPathSourceWired',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.qaRenderedKeycloakBootstrapAdminSecretRef =
            'veyviz-qa-legacy'),
      ),
    'qaRenderedKeycloakBootstrapAdminSecretRef',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.qaRenderedServiceClientCaSecretProviderClassPresent = false),
      ),
    'qaRenderedServiceClientCaSecretProviderClassPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.qaTerraformSecretManagerSecretsPresent = true),
      ),
    'qaTerraformSecretManagerSecretsPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12I.qaExternalSecretsCrdPresent = true),
      ),
    'qaExternalSecretsCrdPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.qaSecretProviderClassCrdPresent = false),
      ),
    'qaSecretProviderClassCrdPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12I.qaHelmApplyAttempted = true),
      ),
    'qaHelmApplyAttempted',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.productAdminCredentialRefPresentInProdTerraformHelm = false),
      ),
    'productAdminCredentialRefPresentInProdTerraformHelm',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12I.prodSecretMetadataGcloudInspectable = true),
      ),
    'prodSecretMetadataGcloudInspectable',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12I.publicIngestMtlsIngressPresent = true),
      ),
    'publicIngestMtlsIngressPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12K.jetstreamImplemented = true),
      ),
    'jetstreamImplemented',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12K.runtimeOutboxAdoptionComplete = true),
      ),
    'runtimeOutboxAdoptionComplete',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12K.runtimeReadModelProjectionComplete = true),
      ),
    'runtimeReadModelProjectionComplete',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12L.fullRuntimeObservabilityComplete = true),
      ),
    'fullRuntimeObservabilityComplete',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.latestRoundEvidence.phase12L.observabilityAlertsRuntimeComplete = true),
      ),
    'observabilityAlertsRuntimeComplete',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.latestRoundEvidence.phase12L.rawLogsCommitted = true),
      ),
    'rawLogsCommitted',
  );
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Production readiness remains false.', 'Production readiness TBD.'),
      ),
    'Production readiness remains false',
  );
  for (const fragment of [
    'mongodb://example',
    'redis://example',
    'nats://example',
    'password=secret',
    'Bearer token',
    'BEGIN PRIVATE KEY',
  ]) {
    expectFailure(
      (fixture) => writeFileSync(fixture.report, `${readReport()}\n${fragment}\n`),
      'forbidden fragment',
    );
  }
});
