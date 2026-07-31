#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12i-ai-service-client-mtls-validation.md';

const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-12i-ai-service-client-mtls-validation.test.mjs',
  'node tools/architecture/check-phase-12i-ai-service-client-mtls-validation.mjs',
  'node tools/architecture/phase-12i-synthetic-external-ai-ingest-harness.mjs --dry-run',
  'pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-ai-rule-measurements-ingest.spec.ts --project=chromium --reporter=line',
  'pnpm --filter @veyviz/web run test -- lib/calibration/advanced-ai-rule-contract.spec.ts --runInBand',
  'pnpm --filter @veyviz/analytics run test -- analytics.service.spec.ts --runInBand',
  'pnpm --filter @veyviz/lpr run test -- lpr-write.controller.spec.ts --runInBand',
  'pnpm --filter @veyviz/lpr run test -- lpr-recognition-materializer.service.spec.ts --runInBand',
  'pnpm --filter @veyviz/api-gateway run test -- ai-rule-measurements.service.spec.ts --runInBand',
  'pnpm --filter @veyviz/topology run test -- ai-rule-criteria.service.spec.ts --runInBand',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_DIGESTS = {
  apiGateway: 'sha256:bfc35fda975e258d08a99c9bd6be41ec2b0d687eed92e0bb35940667fce1aee2',
  topologyService: 'sha256:3fcff7ca4b3a5ba07417979fbfad1196073861ed2100b0d3b4a6a4b2a262f5f9',
  analyticsService: 'sha256:f513ae7addc2c41cc0c2f08901f1252253b35029fd7dfe4cb78366d5aa7c7464',
  lprService: 'sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70',
};

const REQUIRED_TRUE_FIELDS = [
  'liveProofPassed',
  'terraformBacked',
  'helmBacked',
  'liveMutationPerformed',
  'durableTerraformHelmSecretPathAudited',
  'qaTerraformHelmSourceWiringAdded',
  'qaHelmApplyAttempted',
  'qaHelmServerDryRunAttempted',
  'qaHelmReleasePresent',
  'qaRuntimePatchHelmReleasePresent',
  'qaRuntimePatchHelmAppliedDigestProof',
  'publicIngestDomainResolved',
  'publicIngestDnsPointsToQaPublicIp',
  'publicIngestStaticIpAttachedToForwardingRule',
  'publicIngestBelongsToQaForwardingRule',
  'publicIngestManagedCertificateConfigured',
  'publicIngestIngressHostRuleConfigured',
  'publicIngestApplicationResponseValidated',
  'syntheticExternalAiHarnessExecuted',
  'syntheticExternalAiHarnessAppJsonResponseValidated',
  'syntheticExternalAiHarnessTenantAPositiveValidated',
  'syntheticExternalAiHarnessTenantBNegativeValidated',
  'syntheticExternalAiHarnessNoClientCertRejected',
  'syntheticExternalAiHarnessWrongOrRevokedCertRejectedWherePossible',
  'syntheticExternalAiHarnessLprReadModelMaterialized',
  'syntheticExternalAiHarnessTenantBReadIsolationValidated',
  'syntheticExternalAiHarnessUiVisibilityValidated',
  'syntheticExternalAiPayloadAcceptedForTenantA',
  'syntheticExternalAiAuditEvidenceObserved',
  'auditEvidenceObserved',
  'metricsEvidenceObserved',
  'traceCorrelationEvidenceObserved',
  'noRawPayloadPrintedOrCommitted',
];

const REQUIRED_FALSE_FIELDS = [
  'qaTerraformPlanSafeToApply',
  'publicIngestDnsPointsToAppIngressIp',
  'publicIngestDnsOnlyAcceptedForCompletion',
  'publicIngestHandshakeOnlyAcceptedForCompletion',
  'syntheticExternalAiHarnessRawPayloadCommitted',
  'syntheticExternalAiHarnessCertPrivateKeyCommitted',
  'syntheticExternalAiHarnessStorageStateCommitted',
  'privateKeysCommitted',
  'secretValuesPrinted',
  'secretValuesDecoded',
  'tokensPrinted',
  'storageStatesCommitted',
  'tenantSemanticShortcutAdded',
  'authDisabled',
  'productionReady',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'Bearer ',
  '.eyJ',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12I file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireValue(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireStringIncludes(actual, fragments, label) {
  if (typeof actual !== 'string') {
    errors.push(`${label} must be a string.`);
    return;
  }
  for (const fragment of fragments) {
    if (!actual.includes(fragment))
      errors.push(`${label} must include ${JSON.stringify(fragment)}.`);
  }
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function requireObjectValues(actual, expected, label) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    errors.push(`${label} must be an object.`);
    return;
  }
  for (const [key, value] of Object.entries(expected)) {
    if (actual[key] !== value) {
      errors.push(`${label}.${key} must be ${JSON.stringify(value)}.`);
    }
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function requireTableRow(table, item, expected) {
  if (!Array.isArray(table)) {
    errors.push('missingItemClassification must be an array.');
    return;
  }
  const row = table.find((entry) => entry?.item === item);
  if (!row) {
    errors.push(`missingItemClassification must include ${JSON.stringify(item)}.`);
    return;
  }
  for (const [key, value] of Object.entries(expected)) {
    if (row[key] !== value) {
      errors.push(`missingItemClassification ${item}.${key} must be ${JSON.stringify(value)}.`);
    }
  }
  if (typeof row.remainingAction !== 'string' || row.remainingAction.length === 0) {
    errors.push(`missingItemClassification ${item} must include remainingAction.`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (artifact) {
  requireValue(artifact.phase, '12I', 'phase');
  requireValue(artifact.statusClass, 'runtime-proof', 'statusClass');
  requireValue(artifact.externalAiIngestValidated, 'runtime-proof', 'externalAiIngestValidated');
  requireValue(
    artifact.serviceClientRegistryValidated,
    'runtime-proof',
    'serviceClientRegistryValidated',
  );
  requireValue(
    artifact.serviceClientCertificateLifecycleValidated,
    'runtime-proof',
    'serviceClientCertificateLifecycleValidated',
  );
  requireValue(artifact.mtlsContractValidated, 'runtime-proof', 'mtlsContractValidated');
  requireValue(artifact.tenantScopingValidated, 'runtime-proof', 'tenantScopingValidated');
  requireValue(
    artifact.liveMutationType,
    'diagnostic/convergence-step-with-source-backed-helm-application',
    'liveMutationType',
  );
  requireStringIncludes(
    artifact.blocker,
    [
      '12I public service-client mTLS ingest app path is runtime-proven',
      'Remaining final-gate blockers',
      '12N',
      '12K',
      '12L',
      '12M',
      '12Z',
    ],
    'blocker',
  );

  for (const field of REQUIRED_TRUE_FIELDS) requireValue(artifact[field], true, field);
  for (const field of REQUIRED_FALSE_FIELDS) requireValue(artifact[field], false, field);

  requireValue(artifact.manualDriftRemaining, true, 'manualDriftRemaining');
  requireValue(artifact.durableBackportRequired, true, 'durableBackportRequired');
  requireValue(artifact.qaHelmReleaseRevision, 67, 'qaHelmReleaseRevision');
  requireValue(artifact.qaHelmReleaseStatus, 'deployed', 'qaHelmReleaseStatus');
  requireValue(artifact.qaRuntimePatchHelmReleaseRevision, 9, 'qaRuntimePatchHelmReleaseRevision');
  requireValue(
    artifact.qaRuntimePatchHelmReleaseStatus,
    'deployed',
    'qaRuntimePatchHelmReleaseStatus',
  );
  requireValue(artifact.publicIngestDomain, 'hubingest.veyviz.com', 'publicIngestDomain');
  requireValue(
    artifact.publicIngestDomainResolvedIp,
    '34.128.157.9',
    'publicIngestDomainResolvedIp',
  );
  requireValue(
    artifact.publicIngestStaticIpReservationStatus,
    'IN_USE',
    'publicIngestStaticIpReservationStatus',
  );
  requireValue(
    artifact.publicIngestRequiresClientCertificate,
    'active-reject-invalid',
    'publicIngestRequiresClientCertificate',
  );
  requireValue(
    artifact.publicIngestClientCertificateProbeResult,
    'no-client-cert-rejected-and-client-cert-app-json-accepted',
    'publicIngestClientCertificateProbeResult',
  );
  requireValue(
    artifact.publicIngestOwnershipProofStatus,
    'runtime-proof-gcp-lb-mtls-backend-app-response',
    'publicIngestOwnershipProofStatus',
  );
  requireValue(
    artifact.syntheticExternalAiHarnessLiveRunStatus,
    'pass',
    'syntheticExternalAiHarnessLiveRunStatus',
  );
  requireValue(
    artifact.syntheticExternalAiTenantBNegativeValidated,
    true,
    'syntheticExternalAiTenantBNegativeValidated',
  );
  requireValue(
    artifact.syntheticExternalAiWrongOrNoCertRejected,
    'pass-no-client-cert-rejected',
    'syntheticExternalAiWrongOrNoCertRejected',
  );

  requireObjectValues(artifact.qaHelmAppliedDigests, REQUIRED_DIGESTS, 'qaHelmAppliedDigests');
  requireObjectValues(
    artifact.publicIngestCompletionProofRequirements,
    {
      dns: true,
      gcpLoadBalancerForwardingRule: true,
      terraformSource: true,
      helmSource: true,
      kubernetesIngressServiceBackend: true,
      runtimeEnvWiring: true,
      applicationIngestResponse: true,
      auditMetricsTraceEvidence: true,
    },
    'publicIngestCompletionProofRequirements',
  );
  requireObjectValues(
    artifact.syntheticExternalAiHarnessAcceptance,
    {
      realThirdPartyVendorRequired: false,
      syntheticHarnessAllowed: true,
      realVeyvizServiceClientIdentityRequired: true,
      realTenantScopedClientCertificateRequired: true,
      intendedPublicMtlsIngestEdgeRequired: true,
      syntheticNonCustomerPayloadRequired: true,
      tenantAPositiveValidationRequired: true,
      tenantBNegativeIsolationRequired: true,
      wrongNoRevokedCertRejectionRequiredWherePossible: true,
      certPrivateKeyTokenCookieStorageStateRawPayloadPrintOrCommitForbidden: true,
      auditMetricsTraceEvidenceRequired: true,
      terraformHelmBackedPathRequired: true,
    },
    'syntheticExternalAiHarnessAcceptance',
  );

  requireTableRow(artifact.missingItemClassification, 'hubingest.veyviz.com public ownership', {
    missingFromLiveVeyvizQa: false,
    missingFromHelmRender: false,
    missingFromTerraformSource: false,
    missingFromTerraformStateBackend: true,
    presentInSourceNotApplied: false,
  });
  requireTableRow(
    artifact.missingItemClassification,
    'public mTLS ingest Kubernetes host/service/backend',
    {
      missingFromLiveVeyvizQa: false,
      missingFromHelmRender: false,
      missingFromTerraformSource: false,
      missingFromTerraformStateBackend: true,
      presentInSourceNotApplied: false,
    },
  );
  requireTableRow(artifact.missingItemClassification, 'synthetic external AI ingest app response', {
    missingFromLiveVeyvizQa: false,
    missingFromHelmRender: 'not-applicable',
    missingFromTerraformSource: 'not-applicable',
    missingFromTerraformStateBackend: 'not-applicable',
    presentInSourceNotApplied: false,
  });
  requireTableRow(
    artifact.missingItemClassification,
    'synthetic ingest audit metrics trace evidence',
    {
      missingFromLiveVeyvizQa: false,
      missingFromHelmRender: 'not-applicable',
      missingFromTerraformSource: 'not-applicable',
      missingFromTerraformStateBackend: 'not-applicable',
      presentInSourceNotApplied: false,
    },
  );

  requireArrayIncludes(
    artifact.blockers,
    [
      '12I runtime app-path proof is complete: hubingest.veyviz.com DNS, QA global forwarding rule/LB, mTLS policy, Kubernetes backend, API Gateway runtime env, synthetic tenant A app JSON acceptance, LPR read-model materialization/UI visibility, tenant B negative isolation, no-client-cert rejection, and audit/metrics/trace evidence are recorded without secrets or raw payload commits.',
      '12I remains not a final production gate by itself because 12N Terraform import/apply reconciliation, 12K runtime dispatch/replay/projection closure, 12L observability closure, 12M regression, and 12Z final gate remain open.',
    ],
    'blockers',
  );
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

requireStringIncludes(
  reportSource,
  [
    '# Phase 12I AI / Service-Client / mTLS Validation',
    '12I runtime proof is complete.',
    'Final readiness is still blocked',
    'hubingest.veyviz.com',
    '34.128.157.9',
    'Helm release `veyviz-qa` revision 67',
    'Helm release `veyviz-qa-runtime-patch` revision 9',
    'tenant A positive',
    'tenant B negative',
    'no-client-cert rejection',
    'LPR read-model materialization',
    'UI visibility',
    'audit/metrics/trace',
    'productionReady=false',
  ],
  REPORT_PATH,
);

const harnessDryRun = spawnSync(
  process.execPath,
  ['tools/architecture/phase-12i-synthetic-external-ai-ingest-harness.mjs', '--dry-run'],
  { encoding: 'utf8' },
);
if (harnessDryRun.status !== 0) {
  errors.push(`Synthetic external AI harness dry-run failed: ${harnessDryRun.stderr}`);
} else {
  requireStringIncludes(
    harnessDryRun.stdout,
    [
      '"mode": "dry-run"',
      '"contract": "phase-12i-synthetic-external-ai-ingest"',
      '"rawPayloadPrinted": false',
      '"certMaterialPrinted": false',
      'phase-12i synthetic external AI ingest dry-run contract passed',
    ],
    'synthetic harness dry-run output',
  );
}

if (errors.length) {
  console.error('Phase 12I AI/service-client/mTLS validation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12I AI/service-client/mTLS validation check passed.');
