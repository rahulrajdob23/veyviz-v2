#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8s-final-production-onboarding-gate.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8s-final-production-onboarding-gate.md';

const REQUIRED_VALUES = {
  phase: '8S',
  gateUpdate: '8S-AH',
  objective:
    'final-production-onboarding-gate-reconciled-after-operations-ledger-source-of-truth-repair',
  gateStatus: 'blocked',
  productionReady: false,
  productArchitectureReworkFullyComplete: false,
  productionPromotionApproved: false,
  liveMutationPerformed: false,
  sourceMutationPerformed: false,
  productionMutationPerformed: false,
  dbMutationPerformed: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  rawLogsCommitted: false,
  tenantPayloadsCommitted: false,
  storageStatesCommitted: false,
  defaultDecision: 'no-go',
  allPrerequisitesSatisfied: false,
};

const REQUIRED_PREREQUISITES = [
  ['8J', 'execution-complete-pass'],
  ['8K', 'execution-complete-pass'],
  ['8L', 'execution-complete-pass'],
  ['8L-R2', 'execution-complete-pass'],
  ['8JK-Z-R', 'completed-with-8l-r2-rerun'],
  ['9E', 'runtime-rollout-complete-with-deep-warn'],
  ['9F', 'read-only-soak-complete-authenticated-route-blocked'],
  ['9G-R2', 'execution-complete-pass'],
  ['10F', 'media-signing-identity-complete'],
  ['11E', 'live-health-complete'],
  ['12E', 'live-health-complete-with-warnings'],
  ['12G-S', 'source-switch-complete-live-rollout-pending'],
  ['12G-R', 'live-legal-proof-complete-data-migration-not-proven'],
  ['11F-X', 'private-db-executed-no-traffic-switch'],
  ['12F-X', 'private-db-executed-no-traffic-switch'],
  ['12J', 'private-db-and-controller-health-executed-no-target-workload-mutation'],
  ['12J-R', 'source-hardening-complete-no-live-mutation'],
  ['11G-R2', 'source-harness-preserved-no-current-live-proof'],
  ['11I', 'source-complete-live-public-smoke-pass'],
  ['11H-S', 'source-owner-package-complete-traffic-migration-blocked'],
  ['11H-R', 'source-routing-complete-live-rollout-private-db-outbox-blocked'],
  ['11H-H', 'helm-runtime-source-wired-live-rollout-private-db-outbox-blocked'],
  ['11H-I', 'image-build-source-ready-live-rollout-private-db-outbox-blocked'],
  ['11H-J', 'live-runtime-ready-public-smoke-private-db-outbox-blocked'],
  ['11H-K', 'public-smoke-pass-private-db-outbox-blocked'],
  ['11H-L', 'source-of-truth-reconciled-private-db-outbox-blocked'],
  ['11H-M', 'runtime-private-db-readonly-ping-pass-migration-outbox-blocked'],
  ['12H', 'platform-private-db-runtime-proof-pass-device-identity-mtls-deferred'],
  ['12I', 'blocked-ca-csi-repaired-full-helm-external-ai-mtls-pending'],
  ['12K', 'source-adoption-complete-runtime-adoption-blocked'],
  ['12L', 'source-catalog-complete-runtime-rollout-blocked'],
];

const REQUIRED_BLOCKED_UNTIL = [
  'legal-service data migration proof and rollback/data recovery evidence are completed or explicitly waived for the no-customer-data pre-onboarding environment',
  'operations-ledger data migration, outbox, and rollback/data recovery evidence complete',
  'device-identity mTLS validation remains in 12I after private DB runtime ownership passed for veyviz_device_identity using veyviz_device_identity_app',
  'external AI/service-client/mTLS contract validation is unblocked by installing/applying ExternalSecret support, applying the QA Terraform tfvars to create missing live Secret Manager refs including the keycloak bootstrap admin secret, reconciling the live topology service-client CA-only CSI repair into the full Helm SecretProviderClass path, applying the QA Helm overlay as a release, and adding public ingest mTLS routing',
  'Saga/outbox and CQRS runtime adoption completes for alerts, LPR, device-identity, runtime-config, and dashboard projection storage',
  'observability runtime rollout, telemetry alerts, and runbooks complete for remaining services',
  'final full tenant/AI/external contract regression and 12Z gate execute',
];

const REQUIRED_FORBIDDEN_CLAIMS = [
  'productionReady=true',
  'productArchitectureReworkFullyComplete=true',
  'production promotion approved',
  'legal traffic switched without current-branch evidence',
  'production DB migration complete',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-9g-r2-authenticated-gateway-rpc-soak.test.mjs',
  'node tools/architecture/check-phase-9g-r2-authenticated-gateway-rpc-soak.mjs',
  'node --test tools/architecture/check-phase-11g-r2-authenticated-lpr-public-smoke.test.mjs',
  'node tools/architecture/check-phase-11g-r2-authenticated-lpr-public-smoke.mjs',
  'node --test tools/architecture/check-phase-11i-analytics-dashboard-read-model-ownership.test.mjs',
  'node tools/architecture/check-phase-11i-analytics-dashboard-read-model-ownership.mjs',
  'node --test tools/architecture/check-phase-11h-s-operations-ledger-source-owner-package.test.mjs',
  'node tools/architecture/check-phase-11h-s-operations-ledger-source-owner-package.mjs',
  'node --test tools/architecture/check-phase-11h-r-operations-ledger-owner-routing.test.mjs',
  'node tools/architecture/check-phase-11h-r-operations-ledger-owner-routing.mjs',
  'node --test tools/architecture/check-phase-11h-h-operations-ledger-helm-runtime-wiring.test.mjs',
  'node tools/architecture/check-phase-11h-h-operations-ledger-helm-runtime-wiring.mjs',
  'node --test tools/architecture/check-phase-11h-i-operations-ledger-image-build-source.test.mjs',
  'node tools/architecture/check-phase-11h-i-operations-ledger-image-build-source.mjs',
  'node --test tools/architecture/check-phase-11h-j-operations-ledger-live-runtime-proof.test.mjs',
  'node tools/architecture/check-phase-11h-j-operations-ledger-live-runtime-proof.mjs',
  'node --test tools/architecture/check-phase-11h-k-operations-ledger-public-smoke.test.mjs',
  'node tools/architecture/check-phase-11h-k-operations-ledger-public-smoke.mjs',
  'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/operations-ledger-public-smoke.spec.ts --project=chromium',
  'node --test tools/architecture/check-phase-11h-l-operations-ledger-terraform-helm-reconciliation.test.mjs',
  'node tools/architecture/check-phase-11h-l-operations-ledger-terraform-helm-reconciliation.mjs',
  'node --test tools/architecture/check-phase-11h-m-operations-ledger-private-db-runtime-ownership.test.mjs',
  'node tools/architecture/check-phase-11h-m-operations-ledger-private-db-runtime-ownership.mjs',
  'node --test tools/deploy/validate-product-deployment-config.test.mjs',
  'node --test tools/architecture/check-phase-12j-r-runtime-config-private-db-source-hardening.test.mjs',
  'node tools/architecture/check-phase-12j-r-runtime-config-private-db-source-hardening.mjs',
  'node --test tools/architecture/check-phase-12g-s-legal-service-source-traffic-switch.test.mjs',
  'node tools/architecture/check-phase-12g-s-legal-service-source-traffic-switch.mjs',
  'node --test tools/architecture/check-phase-12g-r-live-legal-service-traffic-proof.test.mjs',
  'node tools/architecture/check-phase-12g-r-live-legal-service-traffic-proof.mjs',
  'node --test tools/architecture/check-phase-12h-platform-private-db-execution.test.mjs',
  'node tools/architecture/check-phase-12h-platform-private-db-execution.mjs',
  'docker build -f services/device-identity/Dockerfile -t veyviz-local/device-identity-service:codex-source-check .',
  'docker build -f services/device-identity/Dockerfile -t asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres .',
  'docker push asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres',
  'gcloud artifacts docker images describe asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres --format="value(image_summary.digest)"',
  'gcloud container clusters update veyviz-qa-gke-asia-south1 --region asia-south1 --project veyviz-qa --enable-secret-manager --enable-secret-manager-rotation --secret-manager-rotation-interval=120s',
  'kubectl get crd secretproviderclasses.secrets-store.csi.x-k8s.io secretproviderclasspodstatuses.secrets-store.csi.x-k8s.io',
  'kubectl -n veyviz-qa get serviceaccount device-identity-service',
  'kubectl -n veyviz-qa get secret internal-http-pki',
  'kubectl -n veyviz-qa rollout status deployment/device-identity-service --timeout=300s',
  'kubectl -n veyviz-qa get secretproviderclasspodstatus',
  'kubectl -n veyviz-qa exec <device-identity-pod> -- node -e <health-command-smoke>',
  'node tools/k8s/validate-image-inventory.mjs',
  'node tools/k8s/validate-image-build-readiness.mjs',
  'node tools/k8s/validate-all-kustomize.mjs',
  'node tools/k8s/validate-service-pack-catalog.mjs',
  'node --test tools/architecture/check-phase-12i-ai-service-client-mtls-validation.test.mjs',
  'node tools/architecture/check-phase-12i-ai-service-client-mtls-validation.mjs',
  'helm template veyviz-qa deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  'node --test tools/deploy/validate-product-deployment-config.test.mjs',
  'kubectl api-resources',
  'gcloud secrets describe veyviz-qa-premium-cell-keycloak-bootstrap-admin-password --project=veyviz-qa',
  'gcloud secrets describe veyviz-qa-premium-cell-topology-service-client-ca-cert --project=veyviz-qa',
  'gcloud secrets describe veyviz-qa-premium-cell-topology-service-client-ca-private-key --project=veyviz-qa',
  'gcloud secrets versions list veyviz-qa-premium-cell-topology-service-client-ca-cert --project=veyviz-qa --filter="state=enabled"',
  'gcloud secrets versions list veyviz-qa-premium-cell-topology-service-client-ca-private-key --project=veyviz-qa --filter="state=enabled"',
  'kubectl -n veyviz-qa rollout status deployment/topology-service --timeout=300s',
  'kubectl -n veyviz-qa exec <topology-pod> -- node -e <service-client-lifecycle-proof>',
  'node --test tools/architecture/check-phase-12k-workflow-readmodel-eventing-execution.test.mjs',
  'node tools/architecture/check-phase-12k-workflow-readmodel-eventing-execution.mjs',
  'node --test tools/architecture/check-phase-12l-observability-closure.test.mjs',
  'node tools/architecture/check-phase-12l-observability-closure.mjs',
  'node --test tools/architecture/check-phase-8s-final-production-onboarding-gate.test.mjs',
  'node tools/architecture/check-phase-8s-final-production-onboarding-gate.mjs',
  'git diff --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8S, update 8S-AH.',
  'DNS_ACTION_REQUIRED:',
  'A hub.veyviz.com -> 8.233.159.30',
  'Production readiness remains false.',
  'The full product architecture rework remains false.',
  'Production promotion is not approved.',
  'execution-complete-pass',
  'execution-complete-pass',
  'completed-with-8l-r2-rerun',
  '1,988 requests',
  'p95 latency 1,078 ms',
  'read-only-soak-complete-authenticated-route-blocked',
  'media-signing-identity-complete',
  'live-health-complete',
  'live-health-complete-with-warnings',
  'source-switch-complete-live-rollout-pending',
  'private-db-executed-no-traffic-switch',
  'private-db-and-controller-health-executed-no-target-workload-mutation',
  'source-hardening-complete-no-live-mutation',
  'NoTargetsRequested',
  '12J-R runtime-config private DB source hardening as complete without live mutation',
  '12G-S legal-service source traffic switch as complete with live rollout pending',
  '12G-R live legal-service proof as complete with data migration not proven',
  'gateway legal target `legal-service:7001`',
  'tenant A/B legal acceptance satisfied through the real API path',
  '9G-R2 authenticated gateway soak as pass',
  '11G-R2 preserves the authenticated LPR public smoke harness and confirms the source no-switch guardrail',
  '11I dashboard read-model source ownership as complete with tenant A/B live public dashboard smoke passing',
  'QA Helm bootstrap reconciliation',
  '11H-S operations-ledger source owner package as complete',
  '11H-R operations-ledger owner routing source progress',
  '11H-H operations-ledger Helm runtime source wiring',
  '11H-I operations-ledger image build source readiness',
  '11H-J operations-ledger live runtime proof',
  '11H-K operations-ledger public authenticated route smoke',
  '11H-L operations-ledger Terraform/Helm source reconciliation',
  '11H-M operations-ledger private DB runtime source proof',
  'operations-ledger Terraform/Helm source reconciliation as complete',
  'operations-ledger private DB runtime source proof as complete',
  'read-only Mongo ping health check',
  'live private DB runtime ownership proof now passes for the read-only Mongo ping',
  'operations-ledger Mongo Secret Manager shell',
  'QA Helm operations-ledger image digest',
  'durable IAM bootstrap reconciliation is complete',
  'API Gateway targeting `operations-ledger-service:7001`',
  'Kustomize-rendered `operations-ledger-service` Deployment, Service, ConfigMap, Workload Identity, and Secret Manager CSI placeholder',
  'default and cost-cell Helm runtime bundles regenerated',
  'full command-surface compatibility forwarding',
  'private DB runtime ownership false',
  'outbox false',
  'operations-ledger local no-push image build pass',
  'operations-ledger live deployment ready',
  'operations-ledger private DB ownership metadata-only',
  'operations-ledger public authenticated route smoke as pass',
  '`qa.operations-ledger.readonly`',
  '`operations.rules.read`',
  '`@veyviz/operations-ledger`',
  'private DB target `veyviz_operations_ledger`',
  '12H platform private DB execution now has runtime proof',
  'policy-audit-service private DB pass',
  '`@veyviz/device-identity` package creation',
  'Dockerfile image build source',
  'local no-push image build pass',
  'pushed QA image tag',
  'immutable digest',
  'Terraform/Helm source wiring for `device-identity-service`',
  'Device-identity private DB runtime ownership now passes',
  '12I external AI/service-client/mTLS validation as blocked overall',
  'durable production Terraform/Helm path defines',
  'QA pre-onboarding Helm overlay',
  '`deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json`',
  'current live `veyviz-qa` namespace has not applied those rendered resources as a Helm release',
  'SecretProviderClass CRDs are present through the GKE Secret Manager CSI add-on',
  'Terraform-style QA service-client CA Secret Manager versions now exist',
  'live CA-only GKE Secret Manager CSI `SecretProviderClass`',
  'narrow secret-level IAM',
  'QA Terraform tfvars declare the topology mongo, topology redis, live-video device CA, keycloak bootstrap admin, and topology service-client CA Secret Manager shells with least-privilege workload bindings',
  'full Helm-rendered `topology-service-secret-manager-placeholder` is not applied live because QA Secret Manager refs for topology mongo, topology redis, and live-video device CA are declared in source but absent live',
  '`deploy/helm/veyviz-hub/values-qa-preonboarding.yaml`',
  '`veyviz-qa-premium-cell-keycloak-bootstrap-admin-password`',
  '`veyviz-qa-premium-cell-topology-service-client-ca-cert`',
  '`veyviz-qa-premium-cell-topology-service-client-ca-private-key`',
  '`BILLING_DISABLED`',
  'no public ingest/service-client mTLS ingress is present',
  '`externalAiIngestValidated=blocked`',
  '`serviceClientRegistryValidated=pass`',
  '`serviceClientCertificateLifecycleValidated=pass`',
  '`tenantScopingValidated=pass`',
  '`mtlsContractValidated=blocked`',
  '12K workflow/read-model/eventing as source-adoption complete',
  '`jetstreamRequiredNow=false`',
  '`jetstreamImplemented=false`',
  '`runtimeOutboxAdoptionComplete=false`',
  '`runtimeReadModelProjectionComplete=false`',
  '12L observability closure as source-catalog complete',
  '`fullRuntimeObservabilityComplete=false`',
  '`observabilityAlertsRuntimeComplete=false`',
  'Reports-service Phase 6C/6D and API Gateway Phase 6F/6G live observability evidence',
  'tenant-safe runtime health evidence for legal-service, LPR-service, policy-audit-service, operations-ledger-service, and runtime-config-controller',
  'Device-identity runtime deployment and TCP health now prove private DB ownership; observability telemetry remains incomplete',
  'Observability runtime rollout, telemetry alerts, and runbooks must complete',
  'p95 latency 381 ms',
  'private media signing as pass',
  'No production mutation',
  'audit criteria',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'nats://',
  'NATS_URL=',
  'Bearer ',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8S file: ${filePath}`);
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

function requireExactValues(artifact) {
  if (!artifact) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireExactArray(artifact, key, expectedValues) {
  const actual = artifact?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
  }
}

function requirePrerequisites(artifact) {
  const prerequisites = artifact?.requiredPrerequisites;
  if (!Array.isArray(prerequisites)) {
    errors.push('requiredPrerequisites must be an array.');
    return;
  }
  if (prerequisites.length !== REQUIRED_PREREQUISITES.length) {
    errors.push(`requiredPrerequisites must contain ${REQUIRED_PREREQUISITES.length} entries.`);
    return;
  }
  REQUIRED_PREREQUISITES.forEach(([phase, currentStatus], index) => {
    const entry = prerequisites[index];
    if (entry?.phase !== phase)
      errors.push(`requiredPrerequisites[${index}].phase must be ${phase}.`);
    if (entry?.currentStatus !== currentStatus) {
      errors.push(`requiredPrerequisites[${index}].currentStatus must be ${currentStatus}.`);
    }
    if (
      !['executed-or-explicitly-waived', 'completed-or-explicitly-waived'].includes(
        entry?.requiredEvidence,
      )
    ) {
      errors.push(`requiredPrerequisites[${index}].requiredEvidence is invalid.`);
    }
    if (entry?.executionApproved !== false) {
      errors.push(`requiredPrerequisites[${index}].executionApproved must be false.`);
    }
    if (entry?.waiverApproved !== false) {
      errors.push(`requiredPrerequisites[${index}].waiverApproved must be false.`);
    }
  });
}

function requireLatestRoundEvidence(artifact) {
  const evidence = artifact?.latestRoundEvidence;
  if (!evidence || typeof evidence !== 'object') {
    errors.push('latestRoundEvidence must be present.');
    return;
  }
  const checks = [
    ['phase8JkZR.staticIpAddress', evidence.phase8JkZR?.staticIpAddress, '8.233.159.30'],
    [
      'phase8JkZR.dnsActionRequired',
      evidence.phase8JkZR?.dnsActionRequired,
      'A hub.veyviz.com -> 8.233.159.30',
    ],
    ['phase8JkZR.dnsMatchesStaticIp', evidence.phase8JkZR?.dnsMatchesStaticIp, true],
    ['phase8JkZR.tlsReady', evidence.phase8JkZR?.tlsReady, true],
    [
      'phase8JkZR.managedCertificateStatus',
      evidence.phase8JkZR?.managedCertificateStatus,
      'Active',
    ],
    ['phase8JkZR.publicIngressCreated', evidence.phase8JkZR?.publicIngressCreated, true],
    [
      'phase8JkZR.keycloakDeploymentCreatedOrUpdated',
      evidence.phase8JkZR?.keycloakDeploymentCreatedOrUpdated,
      true,
    ],
    [
      'phase8JkZR.tenantAReadOnlyPrincipalCreatedOrFound',
      evidence.phase8JkZR?.tenantAReadOnlyPrincipalCreatedOrFound,
      true,
    ],
    [
      'phase8JkZR.tenantBReadOnlyPrincipalCreatedOrFound',
      evidence.phase8JkZR?.tenantBReadOnlyPrincipalCreatedOrFound,
      true,
    ],
    [
      'phase8JkZR.tenantAReadOnlyStorageStateCreated',
      evidence.phase8JkZR?.tenantAReadOnlyStorageStateCreated,
      true,
    ],
    [
      'phase8JkZR.tenantBReadOnlyStorageStateCreated',
      evidence.phase8JkZR?.tenantBReadOnlyStorageStateCreated,
      true,
    ],
    ['phase8JkZR.phase8JExecuted', evidence.phase8JkZR?.phase8JExecuted, true],
    ['phase8JkZR.phase8JResult', evidence.phase8JkZR?.phase8JResult, 'pass'],
    ['phase8JkZR.phase8KExecuted', evidence.phase8JkZR?.phase8KExecuted, true],
    ['phase8JkZR.phase8KResult', evidence.phase8JkZR?.phase8KResult, 'pass'],
    ['phase8JkZR.phase8LExecuted', evidence.phase8JkZR?.phase8LExecuted, true],
    ['phase8JkZR.phase8LResult', evidence.phase8JkZR?.phase8LResult, 'pass-after-8l-r2'],
    ['phase8JkZR.readyFor8J8K8LExecution', evidence.phase8JkZR?.readyFor8J8K8LExecution, true],
    ['phase8LR2.domain', evidence.phase8LR2?.domain, 'hub.veyviz.com'],
    ['phase8LR2.loadSoakResult', evidence.phase8LR2?.loadSoakResult, 'pass'],
    ['phase8LR2.requestCount', evidence.phase8LR2?.requestCount, 1988],
    ['phase8LR2.successCount', evidence.phase8LR2?.successCount, 1988],
    ['phase8LR2.failureCount', evidence.phase8LR2?.failureCount, 0],
    ['phase8LR2.http5xxRatePercent', evidence.phase8LR2?.http5xxRatePercent, 0],
    ['phase8LR2.timeoutRatePercent', evidence.phase8LR2?.timeoutRatePercent, 0],
    ['phase8LR2.p95LatencyMs', evidence.phase8LR2?.p95LatencyMs, 1078],
    ['phase8LR2.browserCrash', evidence.phase8LR2?.browserCrash, false],
    ['phase8LR2.writeMethodCount', evidence.phase8LR2?.writeMethodCount, 0],
    ['phase8LR2.storageStatesCommitted', evidence.phase8LR2?.storageStatesCommitted, false],
    ['phase8LR2.secretValuesPrinted', evidence.phase8LR2?.secretValuesPrinted, false],
    [
      'phase8LR2.tenantAAuthSessionsInvalidatedAfterRun',
      evidence.phase8LR2?.tenantAAuthSessionsInvalidatedAfterRun,
      true,
    ],
    ['phase9E.internalRpcAdoptionLive', evidence.phase9E?.internalRpcAdoptionLive, true],
    ['phase9E.gatewayHealthLive', evidence.phase9E?.gatewayHealthLive, 'pass'],
    ['phase9E.gatewayHealthReady', evidence.phase9E?.gatewayHealthReady, 'pass'],
    ['phase9E.gatewayHealthDeep', evidence.phase9E?.gatewayHealthDeep, 'warn'],
    ['phase10E.notificationProviderStatus', evidence.phase10E?.notificationProviderStatus, 'pass'],
    ['phase10E.privateMediaSigningStatus', evidence.phase10E?.privateMediaSigningStatus, 'blocked'],
    ['phase10E.notificationSent', evidence.phase10E?.notificationSent, false],
    ['phase10E.publicMediaExposed', evidence.phase10E?.publicMediaExposed, false],
    [
      'phase9F.gatewayRpcRuntimeSoakExecuted',
      evidence.phase9F?.gatewayRpcRuntimeSoakExecuted,
      true,
    ],
    ['phase9F.gatewayHealthLive', evidence.phase9F?.gatewayHealthLive, 'pass'],
    ['phase9F.gatewayHealthReady', evidence.phase9F?.gatewayHealthReady, 'pass'],
    ['phase9F.gatewayHealthDeep', evidence.phase9F?.gatewayHealthDeep, 'warn'],
    ['phase9F.alertTypesRouteAuthenticated', evidence.phase9F?.alertTypesRouteAuthenticated, false],
    ['phase9F.timeoutPolicyObserved', evidence.phase9F?.timeoutPolicyObserved, true],
    [
      'phase9GR2.authenticatedGatewayRpcSoakExecuted',
      evidence.phase9GR2?.authenticatedGatewayRpcSoakExecuted,
      true,
    ],
    ['phase9GR2.gatewayPath', evidence.phase9GR2?.gatewayPath, 'alert-types'],
    [
      'phase9GR2.publicProductPath',
      evidence.phase9GR2?.publicProductPath,
      'https://hub.veyviz.com/web-api/alert-types',
    ],
    [
      'phase9GR2.apiGatewayTargetPath',
      evidence.phase9GR2?.apiGatewayTargetPath,
      '/api/alert-types',
    ],
    ['phase9GR2.rounds', evidence.phase9GR2?.rounds, 60],
    ['phase9GR2.requestCount', evidence.phase9GR2?.requestCount, 60],
    [
      'phase9GR2.authenticatedReadOnlyRouteStatus',
      evidence.phase9GR2?.authenticatedReadOnlyRouteStatus,
      'pass',
    ],
    ['phase9GR2.http5xxCount', evidence.phase9GR2?.http5xxCount, 0],
    ['phase9GR2.timeoutCount', evidence.phase9GR2?.timeoutCount, 0],
    ['phase9GR2.legalPreconditionCount', evidence.phase9GR2?.legalPreconditionCount, 0],
    ['phase9GR2.p95LatencyMs', evidence.phase9GR2?.p95LatencyMs, 381],
    [
      'phase9GR2.tenantALegalAcceptanceSatisfied',
      evidence.phase9GR2?.tenantALegalAcceptanceSatisfied,
      true,
    ],
    [
      'phase9GR2.tenantBLegalAcceptanceSatisfied',
      evidence.phase9GR2?.tenantBLegalAcceptanceSatisfied,
      true,
    ],
    [
      'phase9GR2.secretSafeBrowserFetchHarness',
      evidence.phase9GR2?.secretSafeBrowserFetchHarness,
      true,
    ],
    ['phase9GR2.sessionEndpointLandingUsed', evidence.phase9GR2?.sessionEndpointLandingUsed, true],
    ['phase9GR2.writeMethodsUsed', evidence.phase9GR2?.writeMethodsUsed, false],
    ['phase9GR2.storageStatesCommitted', evidence.phase9GR2?.storageStatesCommitted, false],
    ['phase9GR2.secretValuesPrinted', evidence.phase9GR2?.secretValuesPrinted, false],
    [
      'phase10F.alertsWorkloadIdentityConfigured',
      evidence.phase10F?.alertsWorkloadIdentityConfigured,
      true,
    ],
    [
      'phase10F.alertsServiceAccountAnnotated',
      evidence.phase10F?.alertsServiceAccountAnnotated,
      true,
    ],
    ['phase10F.privateMediaSigningStatus', evidence.phase10F?.privateMediaSigningStatus, 'pass'],
    [
      'phase10F.privateMediaBucketPublicAccess',
      evidence.phase10F?.privateMediaBucketPublicAccess,
      'prevented',
    ],
    ['phase10F.signedUrlGenerated', evidence.phase10F?.signedUrlGenerated, false],
    ['phase10F.publicMediaExposed', evidence.phase10F?.publicMediaExposed, false],
    ['phase11E.lprServiceType', evidence.phase11E?.lprServiceType, 'ClusterIP'],
    ['phase11E.lprHealthDeep', evidence.phase11E?.lprHealthDeep, 'pass'],
    ['phase11E.runtimeTrafficSwitched', evidence.phase11E?.runtimeTrafficSwitched, false],
    ['phase12E.legalServiceType', evidence.phase12E?.legalServiceType, 'ClusterIP'],
    ['phase12E.legalHealthDeep', evidence.phase12E?.legalHealthDeep, 'warn'],
    ['phase12E.runtimeTrafficSwitched', evidence.phase12E?.runtimeTrafficSwitched, false],
    [
      'phase12GS.legalServiceHandlersImplemented',
      evidence.phase12GS?.legalServiceHandlersImplemented,
      true,
    ],
    [
      'phase12GS.legalServiceTargetUsedByGatewaySource',
      evidence.phase12GS?.legalServiceTargetUsedByGatewaySource,
      true,
    ],
    [
      'phase12GS.legalPrivateDbTargetConfigured',
      evidence.phase12GS?.legalPrivateDbTargetConfigured,
      true,
    ],
    ['phase12GS.legalPrivateDbTarget', evidence.phase12GS?.legalPrivateDbTarget, 'veyviz_legal'],
    [
      'phase12GS.topologyCompatibilityPreserved',
      evidence.phase12GS?.topologyCompatibilityPreserved,
      true,
    ],
    ['phase12GS.topologyLegalCodeDeleted', evidence.phase12GS?.topologyLegalCodeDeleted, false],
    [
      'phase12GS.legalDataMigrationPerformed',
      evidence.phase12GS?.legalDataMigrationPerformed,
      false,
    ],
    ['phase12GS.legalLiveRolloutPerformed', evidence.phase12GS?.legalLiveRolloutPerformed, false],
    [
      'phase12GS.policyAuditBehaviorPreserved',
      evidence.phase12GS?.policyAuditBehaviorPreserved,
      true,
    ],
    ['phase12GS.tenantAuthPreserved', evidence.phase12GS?.tenantAuthPreserved, true],
    ['phase12GS.liveMutationPerformed', evidence.phase12GS?.liveMutationPerformed, false],
    ['phase12GS.dbMutationPerformed', evidence.phase12GS?.dbMutationPerformed, false],
    ['phase12GS.secretValuesPrinted', evidence.phase12GS?.secretValuesPrinted, false],
    ['phase12GS.productionReady', evidence.phase12GS?.productionReady, false],
    [
      'phase12GR.legalServiceDeploymentReady',
      evidence.phase12GR?.legalServiceDeploymentReady,
      true,
    ],
    [
      'phase12GR.topologyServiceDeploymentReady',
      evidence.phase12GR?.topologyServiceDeploymentReady,
      true,
    ],
    ['phase12GR.apiGatewayDeploymentReady', evidence.phase12GR?.apiGatewayDeploymentReady, true],
    ['phase12GR.legalServiceTargetUsed', evidence.phase12GR?.legalServiceTargetUsed, true],
    [
      'phase12GR.gatewayLegalHostEnvObserved',
      evidence.phase12GR?.gatewayLegalHostEnvObserved,
      'legal-service',
    ],
    [
      'phase12GR.gatewayLegalPortEnvObserved',
      evidence.phase12GR?.gatewayLegalPortEnvObserved,
      '7001',
    ],
    ['phase12GR.legalPrivateDbTarget', evidence.phase12GR?.legalPrivateDbTarget, 'veyviz_legal'],
    [
      'phase12GR.topologyCompatibilityPreserved',
      evidence.phase12GR?.topologyCompatibilityPreserved,
      true,
    ],
    ['phase12GR.topologyLegalCodeDeleted', evidence.phase12GR?.topologyLegalCodeDeleted, false],
    [
      'phase12GR.legalDataMigrationPerformed',
      evidence.phase12GR?.legalDataMigrationPerformed,
      false,
    ],
    [
      'phase12GR.legalDataMigrationStatus',
      evidence.phase12GR?.legalDataMigrationStatus,
      'not-proven-no-customer-data-assumed',
    ],
    [
      'phase12GR.tenantALegalAcceptanceSatisfied',
      evidence.phase12GR?.tenantALegalAcceptanceSatisfied,
      true,
    ],
    [
      'phase12GR.tenantBLegalAcceptanceSatisfied',
      evidence.phase12GR?.tenantBLegalAcceptanceSatisfied,
      true,
    ],
    [
      'phase12GR.legalAcceptancePath',
      evidence.phase12GR?.legalAcceptancePath,
      '/web-api/legal/accept',
    ],
    [
      'phase12GR.gatewayAuthenticatedSoakRerunStatus',
      evidence.phase12GR?.gatewayAuthenticatedSoakRerunStatus,
      'pass',
    ],
    [
      'phase12GR.gatewayAuthenticatedSoakRounds',
      evidence.phase12GR?.gatewayAuthenticatedSoakRounds,
      60,
    ],
    [
      'phase12GR.lprAuthenticatedSmokeRerunStatus',
      evidence.phase12GR?.lprAuthenticatedSmokeRerunStatus,
      'pass-after-transient-session-timeout-rerun',
    ],
    [
      'phase12GR.lprTransientFirstFailureClass',
      evidence.phase12GR?.lprTransientFirstFailureClass,
      'browser-session-navigation-timeout-before-lpr-route',
    ],
    [
      'phase12GR.legalPreconditionObservedAfterAcceptance',
      evidence.phase12GR?.legalPreconditionObservedAfterAcceptance,
      false,
    ],
    ['phase12GR.webHtml404Observed', evidence.phase12GR?.webHtml404Observed, false],
    ['phase12GR.oidcMismatchObserved', evidence.phase12GR?.oidcMismatchObserved, false],
    [
      'phase12GR.writeMethodsUsedOutsideLegalAcceptance',
      evidence.phase12GR?.writeMethodsUsedOutsideLegalAcceptance,
      false,
    ],
    ['phase12GR.liveMutationPerformed', evidence.phase12GR?.liveMutationPerformed, false],
    ['phase12GR.dbMutationPerformed', evidence.phase12GR?.dbMutationPerformed, false],
    ['phase12GR.secretValuesPrinted', evidence.phase12GR?.secretValuesPrinted, false],
    ['phase12GR.tokensPrinted', evidence.phase12GR?.tokensPrinted, false],
    ['phase12GR.storageStatesCommitted', evidence.phase12GR?.storageStatesCommitted, false],
    ['phase12GR.authDisabled', evidence.phase12GR?.authDisabled, false],
    [
      'phase12GR.tenantSemanticShortcutAdded',
      evidence.phase12GR?.tenantSemanticShortcutAdded,
      false,
    ],
    ['phase12GR.productionReady', evidence.phase12GR?.productionReady, false],
    ['phase11FX.lprPrivateDbCreated', evidence.phase11FX?.lprPrivateDbCreated, true],
    ['phase11FX.lprDbTarget', evidence.phase11FX?.lprDbTarget, 'veyviz_lpr'],
    ['phase11FX.lprDbUserCreated', evidence.phase11FX?.lprDbUserCreated, true],
    ['phase11FX.lprServiceUsesPrivateDb', evidence.phase11FX?.lprServiceUsesPrivateDb, true],
    ['phase11FX.apiGatewayTrafficSwitched', evidence.phase11FX?.apiGatewayTrafficSwitched, false],
    ['phase12FX.legalPrivateDbCreated', evidence.phase12FX?.legalPrivateDbCreated, true],
    ['phase12FX.legalDbTarget', evidence.phase12FX?.legalDbTarget, 'veyviz_legal'],
    ['phase12FX.legalDbUserCreated', evidence.phase12FX?.legalDbUserCreated, true],
    ['phase12FX.legalServiceUsesPrivateDb', evidence.phase12FX?.legalServiceUsesPrivateDb, true],
    ['phase12FX.topologyTrafficSwitched', evidence.phase12FX?.topologyTrafficSwitched, false],
    [
      'phase12J.runtimeConfigPrivateDbCreated',
      evidence.phase12J?.runtimeConfigPrivateDbCreated,
      true,
    ],
    [
      'phase12J.runtimeConfigDbTarget',
      evidence.phase12J?.runtimeConfigDbTarget,
      'veyviz_runtime_config',
    ],
    ['phase12J.runtimeConfigDbUserCreated', evidence.phase12J?.runtimeConfigDbUserCreated, true],
    [
      'phase12J.runtimeConfigServiceUsesPrivateDb',
      evidence.phase12J?.runtimeConfigServiceUsesPrivateDb,
      true,
    ],
    [
      'phase12J.runtimeConfigControllerDeploymentReady',
      evidence.phase12J?.runtimeConfigControllerDeploymentReady,
      true,
    ],
    [
      'phase12J.runtimeConfigControllerServiceType',
      evidence.phase12J?.runtimeConfigControllerServiceType,
      'ClusterIP',
    ],
    [
      'phase12J.runtimeConfigControllerHealthStatus',
      evidence.phase12J?.runtimeConfigControllerHealthStatus,
      'pass',
    ],
    [
      'phase12J.runtimeConfigControllerStatusReason',
      evidence.phase12J?.runtimeConfigControllerStatusReason,
      'NoTargetsRequested',
    ],
    [
      'phase12J.runtimeConfigTargetWorkloadMutationPerformed',
      evidence.phase12J?.runtimeConfigTargetWorkloadMutationPerformed,
      false,
    ],
    [
      'phase12J.runtimeConfigWorkloadConsumersPresent',
      evidence.phase12J?.runtimeConfigWorkloadConsumersPresent,
      false,
    ],
    [
      'phase12J.runtimeConfigWorkloadApplyStatus',
      evidence.phase12J?.runtimeConfigWorkloadApplyStatus,
      'not-attempted-no-active-targets',
    ],
    [
      'phase12J.topologyRuntimeConfigCompatibilityPreserved',
      evidence.phase12J?.topologyRuntimeConfigCompatibilityPreserved,
      true,
    ],
    [
      'phase11GR2.authenticatedLprPublicSmokeExecuted',
      evidence.phase11GR2?.authenticatedLprPublicSmokeExecuted,
      false,
    ],
    ['phase11GR2.lprTrafficSwitched', evidence.phase11GR2?.lprTrafficSwitched, false],
    ['phase11GR2.lprServiceTargetUsed', evidence.phase11GR2?.lprServiceTargetUsed, false],
    ['phase11GR2.lprPrivateDbUsed', evidence.phase11GR2?.lprPrivateDbUsed, false],
    ['phase11GR2.routeSmokeStatus', evidence.phase11GR2?.routeSmokeStatus, 'not-run-no-deploy'],
    ['phase11GR2.webHtml404Observed', evidence.phase11GR2?.webHtml404Observed, false],
    ['phase11GR2.oidcMismatchObserved', evidence.phase11GR2?.oidcMismatchObserved, false],
    ['phase11GR2.legalPreconditionObserved', evidence.phase11GR2?.legalPreconditionObserved, false],
    [
      'phase11GR2.secretSafeBrowserFetchHarness',
      evidence.phase11GR2?.secretSafeBrowserFetchHarness,
      true,
    ],
    [
      'phase11GR2.sessionEndpointLandingUsed',
      evidence.phase11GR2?.sessionEndpointLandingUsed,
      true,
    ],
    ['phase11GR2.writeMethodsUsed', evidence.phase11GR2?.writeMethodsUsed, false],
    ['phase11GR2.storageStatesCommitted', evidence.phase11GR2?.storageStatesCommitted, false],
    ['phase11GR2.secretValuesPrinted', evidence.phase11GR2?.secretValuesPrinted, false],
    [
      'phase11I.dashboardReadModelOwner',
      evidence.phase11I?.dashboardReadModelOwner,
      'analytics-core',
    ],
    [
      'phase11I.gatewayDashboardRoutesTargetAnalytics',
      evidence.phase11I?.gatewayDashboardRoutesTargetAnalytics,
      true,
    ],
    [
      'phase11I.analyticsCoreDashboardCommandsRegistered',
      evidence.phase11I?.analyticsCoreDashboardCommandsRegistered,
      true,
    ],
    [
      'phase11I.dashboardReadModelServiceCreated',
      evidence.phase11I?.dashboardReadModelServiceCreated,
      true,
    ],
    [
      'phase11I.liveDashboardReadSmokeExecuted',
      evidence.phase11I?.liveDashboardReadSmokeExecuted,
      true,
    ],
    [
      'phase11I.liveDashboardReadSmokeStatus',
      evidence.phase11I?.liveDashboardReadSmokeStatus,
      'pass',
    ],
    ['phase11I.liveRolloutProven', evidence.phase11I?.liveRolloutProven, true],
    [
      'phase11I.dashboardReadIamBootstrapApplied',
      evidence.phase11I?.dashboardReadIamBootstrapApplied,
      true,
    ],
    [
      'phase11I.dashboardPermissionCatalogSeeded',
      evidence.phase11I?.dashboardPermissionCatalogSeeded,
      true,
    ],
    [
      'phase11I.dashboardReadIamDurableHelmBootstrapReconciled',
      evidence.phase11I?.dashboardReadIamDurableHelmBootstrapReconciled,
      true,
    ],
    [
      'phase11I.qaPrimaryViewerBootstrapUsername',
      evidence.phase11I?.qaPrimaryViewerBootstrapUsername,
      'tenant-a-read-only-user@veyviz.com',
    ],
    [
      'phase11I.qaSecondaryViewerBootstrapUsername',
      evidence.phase11I?.qaSecondaryViewerBootstrapUsername,
      'tenant-b-read-only-user@veyviz.com',
    ],
    [
      'phase11I.tenantADashboardSmokeStatus',
      evidence.phase11I?.tenantADashboardSmokeStatus,
      'pass',
    ],
    [
      'phase11I.tenantBDashboardSmokeStatus',
      evidence.phase11I?.tenantBDashboardSmokeStatus,
      'pass',
    ],
    [
      'phase11I.legalAcceptanceSatisfiedThroughRealApi',
      evidence.phase11I?.legalAcceptanceSatisfiedThroughRealApi,
      true,
    ],
    [
      'phase11I.apiGatewayTypedResponseObserved',
      evidence.phase11I?.apiGatewayTypedResponseObserved,
      true,
    ],
    ['phase11I.webHtml404Observed', evidence.phase11I?.webHtml404Observed, false],
    ['phase11I.legalPreconditionObserved', evidence.phase11I?.legalPreconditionObserved, false],
    ['phase11I.oidcMismatchObserved', evidence.phase11I?.oidcMismatchObserved, false],
    [
      'phase11I.topologyDashboardSourcePreserved',
      evidence.phase11I?.topologyDashboardSourcePreserved,
      true,
    ],
    ['phase11I.topologyTrafficSwitched', evidence.phase11I?.topologyTrafficSwitched, false],
    ['phase11I.publicRouteChanged', evidence.phase11I?.publicRouteChanged, false],
    ['phase11I.dbMigrationPerformed', evidence.phase11I?.dbMigrationPerformed, false],
    ['phase11I.redisStreamChanged', evidence.phase11I?.redisStreamChanged, false],
    ['phase11I.writeEndpointsAdded', evidence.phase11I?.writeEndpointsAdded, false],
    ['phase11I.tenantAuthPreserved', evidence.phase11I?.tenantAuthPreserved, true],
    ['phase11I.jetstreamDecision', evidence.phase11I?.jetstreamDecision, 'deferred'],
    ['phase11I.productionReady', evidence.phase11I?.productionReady, false],
    [
      'phase11HS.operationsLedgerServicePackageCreated',
      evidence.phase11HS?.operationsLedgerServicePackageCreated,
      true,
    ],
    [
      'phase11HS.operationsLedgerOwnerService',
      evidence.phase11HS?.operationsLedgerOwnerService,
      '@veyviz/operations-ledger',
    ],
    [
      'phase11HS.operationsLedgerPrivateDbTargetDeclared',
      evidence.phase11HS?.operationsLedgerPrivateDbTargetDeclared,
      true,
    ],
    [
      'phase11HS.operationsLedgerPrivateDbTarget',
      evidence.phase11HS?.operationsLedgerPrivateDbTarget,
      'veyviz_operations_ledger',
    ],
    [
      'phase11HS.operationsLedgerCommandSurfaceDeclared',
      evidence.phase11HS?.operationsLedgerCommandSurfaceDeclared,
      true,
    ],
    [
      'phase11HS.operationsLedgerCommandCount',
      evidence.phase11HS?.operationsLedgerCommandCount,
      19,
    ],
    [
      'phase11HS.operationsLedgerHealthImplemented',
      evidence.phase11HS?.operationsLedgerHealthImplemented,
      true,
    ],
    [
      'phase11HS.operationsLedgerTcpBootstrapImplemented',
      evidence.phase11HS?.operationsLedgerTcpBootstrapImplemented,
      true,
    ],
    [
      'phase11HS.operationsLedgerHttpHealthBootstrapImplemented',
      evidence.phase11HS?.operationsLedgerHttpHealthBootstrapImplemented,
      true,
    ],
    [
      'phase11HS.operationsLedgerTrafficSwitched',
      evidence.phase11HS?.operationsLedgerTrafficSwitched,
      false,
    ],
    [
      'phase11HS.operationsLedgerDataMigrationPerformed',
      evidence.phase11HS?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HS.analyticsCompatibilityPreserved',
      evidence.phase11HS?.analyticsCompatibilityPreserved,
      true,
    ],
    [
      'phase11HS.legacyAnalyticsLedgerCodeDeleted',
      evidence.phase11HS?.legacyAnalyticsLedgerCodeDeleted,
      false,
    ],
    [
      'phase11HS.writeCommandsRejectedUntilTrafficSwitch',
      evidence.phase11HS?.writeCommandsRejectedUntilTrafficSwitch,
      true,
    ],
    ['phase11HS.tenantAuthPreserved', evidence.phase11HS?.tenantAuthPreserved, true],
    ['phase11HS.secretValuesPrinted', evidence.phase11HS?.secretValuesPrinted, false],
    ['phase11HS.storageStatesCommitted', evidence.phase11HS?.storageStatesCommitted, false],
    ['phase11HS.productionReady', evidence.phase11HS?.productionReady, false],
    [
      'phase11HR.apiGatewayOperationsLedgerTargetsOwnerService',
      evidence.phase11HR?.apiGatewayOperationsLedgerTargetsOwnerService,
      true,
    ],
    [
      'phase11HR.apiGatewayOwnerServiceDefaultHost',
      evidence.phase11HR?.apiGatewayOwnerServiceDefaultHost,
      'operations-ledger-service',
    ],
    [
      'phase11HR.apiGatewayOwnerServiceDefaultPort',
      evidence.phase11HR?.apiGatewayOwnerServiceDefaultPort,
      7001,
    ],
    [
      'phase11HR.apiGatewayAnalyticsFallbackPreserved',
      evidence.phase11HR?.apiGatewayAnalyticsFallbackPreserved,
      true,
    ],
    [
      'phase11HR.operationsLedgerOwnerServiceCompatibilityForwarding',
      evidence.phase11HR?.operationsLedgerOwnerServiceCompatibilityForwarding,
      true,
    ],
    [
      'phase11HR.operationsLedgerFullCommandSurfaceForwarded',
      evidence.phase11HR?.operationsLedgerFullCommandSurfaceForwarded,
      true,
    ],
    [
      'phase11HR.writeBehaviorPreservedThroughCompatibility',
      evidence.phase11HR?.writeBehaviorPreservedThroughCompatibility,
      true,
    ],
    [
      'phase11HR.operationsLedgerTrafficSwitchedInSource',
      evidence.phase11HR?.operationsLedgerTrafficSwitchedInSource,
      true,
    ],
    [
      'phase11HR.operationsLedgerTrafficSwitchedLive',
      evidence.phase11HR?.operationsLedgerTrafficSwitchedLive,
      false,
    ],
    [
      'phase11HR.operationsLedgerPrivateDbRuntimeOwnership',
      evidence.phase11HR?.operationsLedgerPrivateDbRuntimeOwnership,
      false,
    ],
    [
      'phase11HR.operationsLedgerDataMigrationPerformed',
      evidence.phase11HR?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HR.operationsLedgerOutboxImplemented',
      evidence.phase11HR?.operationsLedgerOutboxImplemented,
      false,
    ],
    [
      'phase11HR.analyticsCompatibilityPreserved',
      evidence.phase11HR?.analyticsCompatibilityPreserved,
      true,
    ],
    [
      'phase11HR.legacyAnalyticsLedgerCodeDeleted',
      evidence.phase11HR?.legacyAnalyticsLedgerCodeDeleted,
      false,
    ],
    ['phase11HR.tenantAuthPreserved', evidence.phase11HR?.tenantAuthPreserved, true],
    ['phase11HR.secretValuesPrinted', evidence.phase11HR?.secretValuesPrinted, false],
    ['phase11HR.storageStatesCommitted', evidence.phase11HR?.storageStatesCommitted, false],
    ['phase11HR.productionReady', evidence.phase11HR?.productionReady, false],
    [
      'phase11HH.operationsLedgerKustomizeWorkloadDefined',
      evidence.phase11HH?.operationsLedgerKustomizeWorkloadDefined,
      true,
    ],
    [
      'phase11HH.operationsLedgerHelmDeploymentRendered',
      evidence.phase11HH?.operationsLedgerHelmDeploymentRendered,
      true,
    ],
    [
      'phase11HH.operationsLedgerHelmServiceRendered',
      evidence.phase11HH?.operationsLedgerHelmServiceRendered,
      true,
    ],
    [
      'phase11HH.operationsLedgerHelmConfigRendered',
      evidence.phase11HH?.operationsLedgerHelmConfigRendered,
      true,
    ],
    [
      'phase11HH.apiGatewayOperationsLedgerEnvRendered',
      evidence.phase11HH?.apiGatewayOperationsLedgerEnvRendered,
      true,
    ],
    [
      'phase11HH.operationsLedgerImageValueDefined',
      evidence.phase11HH?.operationsLedgerImageValueDefined,
      true,
    ],
    [
      'phase11HH.operationsLedgerImageRewriteDefined',
      evidence.phase11HH?.operationsLedgerImageRewriteDefined,
      true,
    ],
    [
      'phase11HH.operationsLedgerWorkloadIdentitySourceDefined',
      evidence.phase11HH?.operationsLedgerWorkloadIdentitySourceDefined,
      true,
    ],
    [
      'phase11HH.operationsLedgerSecretProviderSourceDefined',
      evidence.phase11HH?.operationsLedgerSecretProviderSourceDefined,
      true,
    ],
    [
      'phase11HH.operationsLedgerPrivateDbSecretMountDefined',
      evidence.phase11HH?.operationsLedgerPrivateDbSecretMountDefined,
      true,
    ],
    [
      'phase11HH.operationsLedgerAnalyticsCompatibilityEnvRendered',
      evidence.phase11HH?.operationsLedgerAnalyticsCompatibilityEnvRendered,
      true,
    ],
    [
      'phase11HH.defaultRuntimeBundleRegenerated',
      evidence.phase11HH?.defaultRuntimeBundleRegenerated,
      true,
    ],
    [
      'phase11HH.costCellRuntimeBundleRegenerated',
      evidence.phase11HH?.costCellRuntimeBundleRegenerated,
      true,
    ],
    [
      'phase11HH.terraformHelmSourceOfTruthPreserved',
      evidence.phase11HH?.terraformHelmSourceOfTruthPreserved,
      true,
    ],
    [
      'phase11HH.manualKubectlDriftIntroduced',
      evidence.phase11HH?.manualKubectlDriftIntroduced,
      false,
    ],
    [
      'phase11HH.operationsLedgerTrafficSwitchedLive',
      evidence.phase11HH?.operationsLedgerTrafficSwitchedLive,
      false,
    ],
    [
      'phase11HH.operationsLedgerPrivateDbRuntimeOwnership',
      evidence.phase11HH?.operationsLedgerPrivateDbRuntimeOwnership,
      false,
    ],
    [
      'phase11HH.operationsLedgerDataMigrationPerformed',
      evidence.phase11HH?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HH.operationsLedgerOutboxImplemented',
      evidence.phase11HH?.operationsLedgerOutboxImplemented,
      false,
    ],
    ['phase11HH.productionReady', evidence.phase11HH?.productionReady, false],
    [
      'phase11HI.operationsLedgerDockerfileCreated',
      evidence.phase11HI?.operationsLedgerDockerfileCreated,
      true,
    ],
    [
      'phase11HI.operationsLedgerImageInventoryMapped',
      evidence.phase11HI?.operationsLedgerImageInventoryMapped,
      true,
    ],
    [
      'phase11HI.operationsLedgerImageBuildReadinessMapped',
      evidence.phase11HI?.operationsLedgerImageBuildReadinessMapped,
      true,
    ],
    [
      'phase11HI.operationsLedgerPackageBuildPassed',
      evidence.phase11HI?.operationsLedgerPackageBuildPassed,
      true,
    ],
    [
      'phase11HI.operationsLedgerLocalImageBuildExecuted',
      evidence.phase11HI?.operationsLedgerLocalImageBuildExecuted,
      true,
    ],
    [
      'phase11HI.operationsLedgerLocalImageBuildResult',
      evidence.phase11HI?.operationsLedgerLocalImageBuildResult,
      'pass',
    ],
    [
      'phase11HI.operationsLedgerImagePushed',
      evidence.phase11HI?.operationsLedgerImagePushed,
      false,
    ],
    [
      'phase11HI.operationsLedgerHelmLiveRolloutPerformed',
      evidence.phase11HI?.operationsLedgerHelmLiveRolloutPerformed,
      false,
    ],
    [
      'phase11HI.operationsLedgerTrafficSwitchedLive',
      evidence.phase11HI?.operationsLedgerTrafficSwitchedLive,
      false,
    ],
    [
      'phase11HI.operationsLedgerPrivateDbRuntimeOwnership',
      evidence.phase11HI?.operationsLedgerPrivateDbRuntimeOwnership,
      false,
    ],
    [
      'phase11HI.operationsLedgerDataMigrationPerformed',
      evidence.phase11HI?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HI.operationsLedgerOutboxImplemented',
      evidence.phase11HI?.operationsLedgerOutboxImplemented,
      false,
    ],
    [
      'phase11HI.terraformHelmSourceOfTruthPreserved',
      evidence.phase11HI?.terraformHelmSourceOfTruthPreserved,
      true,
    ],
    [
      'phase11HI.manualKubectlDriftIntroduced',
      evidence.phase11HI?.manualKubectlDriftIntroduced,
      false,
    ],
    ['phase11HI.productionReady', evidence.phase11HI?.productionReady, false],
    [
      'phase11HJ.operationsLedgerDeploymentExists',
      evidence.phase11HJ?.operationsLedgerDeploymentExists,
      true,
    ],
    [
      'phase11HJ.operationsLedgerDeploymentReady',
      evidence.phase11HJ?.operationsLedgerDeploymentReady,
      true,
    ],
    [
      'phase11HJ.operationsLedgerServiceType',
      evidence.phase11HJ?.operationsLedgerServiceType,
      'ClusterIP',
    ],
    [
      'phase11HJ.operationsLedgerImagePushed',
      evidence.phase11HJ?.operationsLedgerImagePushed,
      true,
    ],
    [
      'phase11HJ.operationsLedgerImmutableDigestCaptured',
      evidence.phase11HJ?.operationsLedgerImmutableDigestCaptured,
      true,
    ],
    [
      'phase11HJ.apiGatewayOperationsLedgerTargetLive',
      evidence.phase11HJ?.apiGatewayOperationsLedgerTargetLive,
      true,
    ],
    [
      'phase11HJ.apiGatewayOperationsLedgerHost',
      evidence.phase11HJ?.apiGatewayOperationsLedgerHost,
      'operations-ledger-service',
    ],
    [
      'phase11HJ.apiGatewayOperationsLedgerPort',
      evidence.phase11HJ?.apiGatewayOperationsLedgerPort,
      '7001',
    ],
    [
      'phase11HJ.operationsLedgerPrivateDbSecretRefsPresent',
      evidence.phase11HJ?.operationsLedgerPrivateDbSecretRefsPresent,
      true,
    ],
    [
      'phase11HJ.operationsLedgerPrivateDbConfigStatus',
      evidence.phase11HJ?.operationsLedgerPrivateDbConfigStatus,
      'pass-metadata-only',
    ],
    [
      'phase11HJ.operationsLedgerPrivateDbRuntimeOwnership',
      evidence.phase11HJ?.operationsLedgerPrivateDbRuntimeOwnership,
      'metadata-only',
    ],
    [
      'phase11HJ.operationsLedgerHealthLive',
      evidence.phase11HJ?.operationsLedgerHealthLive,
      'pass',
    ],
    [
      'phase11HJ.operationsLedgerHealthReady',
      evidence.phase11HJ?.operationsLedgerHealthReady,
      'pass',
    ],
    [
      'phase11HJ.operationsLedgerHealthDeep',
      evidence.phase11HJ?.operationsLedgerHealthDeep,
      'pass',
    ],
    [
      'phase11HJ.operationsLedgerPublicRouteSmokeStatus',
      evidence.phase11HJ?.operationsLedgerPublicRouteSmokeStatus,
      'not-executed',
    ],
    [
      'phase11HJ.operationsLedgerDataMigrationPerformed',
      evidence.phase11HJ?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HJ.operationsLedgerOutboxImplemented',
      evidence.phase11HJ?.operationsLedgerOutboxImplemented,
      false,
    ],
    ['phase11HJ.secretValuesPrinted', evidence.phase11HJ?.secretValuesPrinted, false],
    ['phase11HJ.tokensPrinted', evidence.phase11HJ?.tokensPrinted, false],
    ['phase11HJ.storageStatesCommitted', evidence.phase11HJ?.storageStatesCommitted, false],
    ['phase11HJ.productionReady', evidence.phase11HJ?.productionReady, false],
    [
      'phase11HK.authenticatedOperationsLedgerPublicSmokeExecuted',
      evidence.phase11HK?.authenticatedOperationsLedgerPublicSmokeExecuted,
      true,
    ],
    [
      'phase11HK.operationsLedgerPublicRouteSmokeStatus',
      evidence.phase11HK?.operationsLedgerPublicRouteSmokeStatus,
      'pass',
    ],
    ['phase11HK.tenantASmokeStatus', evidence.phase11HK?.tenantASmokeStatus, 'pass'],
    ['phase11HK.tenantBSmokeStatus', evidence.phase11HK?.tenantBSmokeStatus, 'pass'],
    [
      'phase11HK.legalAcceptanceSatisfiedThroughRealApi',
      evidence.phase11HK?.legalAcceptanceSatisfiedThroughRealApi,
      true,
    ],
    ['phase11HK.iamReadOnlyRoleReconciled', evidence.phase11HK?.iamReadOnlyRoleReconciled, true],
    [
      'phase11HK.iamReadOnlyRoleId',
      evidence.phase11HK?.iamReadOnlyRoleId,
      'qa.operations-ledger.readonly',
    ],
    [
      'phase11HK.writeMethodsUsedOutsideLegalAcceptance',
      evidence.phase11HK?.writeMethodsUsedOutsideLegalAcceptance,
      false,
    ],
    [
      'phase11HK.apiGatewayOperationsLedgerTargetLive',
      evidence.phase11HK?.apiGatewayOperationsLedgerTargetLive,
      true,
    ],
    [
      'phase11HK.apiGatewayOperationsLedgerHost',
      evidence.phase11HK?.apiGatewayOperationsLedgerHost,
      'operations-ledger-service',
    ],
    [
      'phase11HK.apiGatewayOperationsLedgerPort',
      evidence.phase11HK?.apiGatewayOperationsLedgerPort,
      '7001',
    ],
    ['phase11HK.webHtml404Observed', evidence.phase11HK?.webHtml404Observed, false],
    ['phase11HK.oidcMismatchObserved', evidence.phase11HK?.oidcMismatchObserved, false],
    ['phase11HK.legalPreconditionObserved', evidence.phase11HK?.legalPreconditionObserved, false],
    [
      'phase11HK.operationsLedgerServiceTargetUsed',
      evidence.phase11HK?.operationsLedgerServiceTargetUsed,
      true,
    ],
    [
      'phase11HK.operationsLedgerPrivateDbRuntimeOwnership',
      evidence.phase11HK?.operationsLedgerPrivateDbRuntimeOwnership,
      'metadata-only',
    ],
    [
      'phase11HK.operationsLedgerDataMigrationPerformed',
      evidence.phase11HK?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HK.operationsLedgerOutboxImplemented',
      evidence.phase11HK?.operationsLedgerOutboxImplemented,
      false,
    ],
    ['phase11HK.authDisabled', evidence.phase11HK?.authDisabled, false],
    [
      'phase11HK.tenantSemanticShortcutAdded',
      evidence.phase11HK?.tenantSemanticShortcutAdded,
      false,
    ],
    ['phase11HK.secretValuesPrinted', evidence.phase11HK?.secretValuesPrinted, false],
    ['phase11HK.tokensPrinted', evidence.phase11HK?.tokensPrinted, false],
    ['phase11HK.storageStatesCommitted', evidence.phase11HK?.storageStatesCommitted, false],
    ['phase11HK.productionReady', evidence.phase11HK?.productionReady, false],
    [
      'phase11HL.terraformOperationsLedgerMongoSecretGenerated',
      evidence.phase11HL?.terraformOperationsLedgerMongoSecretGenerated,
      true,
    ],
    [
      'phase11HL.premiumCellTfvarsSecretDeclared',
      evidence.phase11HL?.premiumCellTfvarsSecretDeclared,
      true,
    ],
    ['phase11HL.sharedTfvarsSecretDeclared', evidence.phase11HL?.sharedTfvarsSecretDeclared, true],
    [
      'phase11HL.operationsLedgerWorkloadIdentityDeclared',
      evidence.phase11HL?.operationsLedgerWorkloadIdentityDeclared,
      true,
    ],
    [
      'phase11HL.operationsLedgerMongoSecretLeastPrivilegeBound',
      evidence.phase11HL?.operationsLedgerMongoSecretLeastPrivilegeBound,
      true,
    ],
    [
      'phase11HL.operationsLedgerApiInternalTokenAccessDeclared',
      evidence.phase11HL?.operationsLedgerApiInternalTokenAccessDeclared,
      true,
    ],
    [
      'phase11HL.qaHelmOperationsLedgerDigestPinned',
      evidence.phase11HL?.qaHelmOperationsLedgerDigestPinned,
      true,
    ],
    [
      'phase11HL.viewerBootstrapOperationsLedgerReadPermissionsPresent',
      evidence.phase11HL?.viewerBootstrapOperationsLedgerReadPermissionsPresent,
      true,
    ],
    [
      'phase11HL.durableIamBootstrapReconciled',
      evidence.phase11HL?.durableIamBootstrapReconciled,
      true,
    ],
    [
      'phase11HL.terraformHelmSourceOfTruthPreserved',
      evidence.phase11HL?.terraformHelmSourceOfTruthPreserved,
      true,
    ],
    [
      'phase11HL.manualKubectlDriftIntroduced',
      evidence.phase11HL?.manualKubectlDriftIntroduced,
      false,
    ],
    [
      'phase11HL.operationsLedgerPrivateDbRuntimeOwnership',
      evidence.phase11HL?.operationsLedgerPrivateDbRuntimeOwnership,
      'metadata-only',
    ],
    [
      'phase11HL.operationsLedgerDataMigrationPerformed',
      evidence.phase11HL?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HL.operationsLedgerOutboxImplemented',
      evidence.phase11HL?.operationsLedgerOutboxImplemented,
      false,
    ],
    ['phase11HL.secretValuesPrinted', evidence.phase11HL?.secretValuesPrinted, false],
    ['phase11HL.tokensPrinted', evidence.phase11HL?.tokensPrinted, false],
    ['phase11HL.storageStatesCommitted', evidence.phase11HL?.storageStatesCommitted, false],
    ['phase11HL.productionReady', evidence.phase11HL?.productionReady, false],
    [
      'phase11HM.databaseAuthorityProvider',
      evidence.phase11HM?.databaseAuthorityProvider,
      'mongodb',
    ],
    [
      'phase11HM.databaseAuthorityCatalogReconciled',
      evidence.phase11HM?.databaseAuthorityCatalogReconciled,
      true,
    ],
    [
      'phase11HM.serviceDatabaseEnvSchemaMongo',
      evidence.phase11HM?.serviceDatabaseEnvSchemaMongo,
      true,
    ],
    [
      'phase11HM.operationsLedgerPrivateDbTarget',
      evidence.phase11HM?.operationsLedgerPrivateDbTarget,
      'veyviz_operations_ledger',
    ],
    [
      'phase11HM.operationsLedgerPrivateDbRuntimeCheckImplemented',
      evidence.phase11HM?.operationsLedgerPrivateDbRuntimeCheckImplemented,
      true,
    ],
    [
      'phase11HM.operationsLedgerPrivateDbRuntimeCheckMode',
      evidence.phase11HM?.operationsLedgerPrivateDbRuntimeCheckMode,
      'read-only-runtime',
    ],
    [
      'phase11HM.operationsLedgerPrivateDbRuntimeOwnership',
      evidence.phase11HM?.operationsLedgerPrivateDbRuntimeOwnership,
      'runtime-readonly-ping-pass-live-rollout-complete',
    ],
    [
      'phase11HM.operationsLedgerPrivateDbRuntimeOwnershipLive',
      evidence.phase11HM?.operationsLedgerPrivateDbRuntimeOwnershipLive,
      true,
    ],
    [
      'phase11HM.operationsLedgerDataMigrationPerformed',
      evidence.phase11HM?.operationsLedgerDataMigrationPerformed,
      false,
    ],
    [
      'phase11HM.operationsLedgerOutboxImplemented',
      evidence.phase11HM?.operationsLedgerOutboxImplemented,
      false,
    ],
    [
      'phase11HM.analyticsCompatibilityPreserved',
      evidence.phase11HM?.analyticsCompatibilityPreserved,
      true,
    ],
    ['phase11HM.tenantAuthPreserved', evidence.phase11HM?.tenantAuthPreserved, true],
    ['phase11HM.secretValuesPrinted', evidence.phase11HM?.secretValuesPrinted, false],
    ['phase11HM.tokensPrinted', evidence.phase11HM?.tokensPrinted, false],
    ['phase11HM.storageStatesCommitted', evidence.phase11HM?.storageStatesCommitted, false],
    ['phase11HM.productionReady', evidence.phase11HM?.productionReady, false],
    ['phase12H.policyAuditDbReady', evidence.phase12H?.policyAuditDbReady, 'pass'],
    ['phase12H.policyAuditDbTarget', evidence.phase12H?.policyAuditDbTarget, 'veyviz_policy_audit'],
    ['phase12H.policyAuditDbUserCreated', evidence.phase12H?.policyAuditDbUserCreated, true],
    [
      'phase12H.policyAuditDbUserName',
      evidence.phase12H?.policyAuditDbUserName,
      'veyviz_policy_audit_app',
    ],
    ['phase12H.policyAuditDeploymentReady', evidence.phase12H?.policyAuditDeploymentReady, true],
    ['phase12H.policyAuditServiceType', evidence.phase12H?.policyAuditServiceType, 'ClusterIP'],
    ['phase12H.policyAuditHealthLive', evidence.phase12H?.policyAuditHealthLive, 'pass'],
    ['phase12H.policyAuditHealthReady', evidence.phase12H?.policyAuditHealthReady, 'pass'],
    ['phase12H.policyAuditHealthDeep', evidence.phase12H?.policyAuditHealthDeep, 'pass'],
    ['phase12H.policyAuditTrafficSwitched', evidence.phase12H?.policyAuditTrafficSwitched, true],
    ['phase12H.runtimeConfigDbReady', evidence.phase12H?.runtimeConfigDbReady, 'pass'],
    [
      'phase12H.runtimeConfigDbTarget',
      evidence.phase12H?.runtimeConfigDbTarget,
      'veyviz_runtime_config',
    ],
    ['phase12H.deviceIdentityDbReady', evidence.phase12H?.deviceIdentityDbReady, 'pass'],
    [
      'phase12H.deviceIdentityDbTarget',
      evidence.phase12H?.deviceIdentityDbTarget,
      'veyviz_device_identity',
    ],
    [
      'phase12H.deviceIdentityDbProviderTarget',
      evidence.phase12H?.deviceIdentityDbProviderTarget,
      'postgresql',
    ],
    ['phase12H.deviceIdentityDbUserCreated', evidence.phase12H?.deviceIdentityDbUserCreated, true],
    [
      'phase12H.deviceIdentityDbUserTarget',
      evidence.phase12H?.deviceIdentityDbUserTarget,
      'veyviz_device_identity_app',
    ],
    [
      'phase12H.deviceIdentityDbRuntimeProbeSourceImplemented',
      evidence.phase12H?.deviceIdentityDbRuntimeProbeSourceImplemented,
      true,
    ],
    [
      'phase12H.deviceIdentityDbRuntimeProbeMode',
      evidence.phase12H?.deviceIdentityDbRuntimeProbeMode,
      'runtime-read-write-owner-proof',
    ],
    [
      'phase12H.deviceIdentityDbSourceStatus',
      evidence.phase12H?.deviceIdentityDbSourceStatus,
      'runtime-proof',
    ],
    [
      'phase12H.deviceIdentityDbDurablePostgresBackportRequired',
      evidence.phase12H?.deviceIdentityDbDurablePostgresBackportRequired,
      false,
    ],
    [
      'phase12H.deviceIdentityDbDurablePostgresBackportCompleted',
      evidence.phase12H?.deviceIdentityDbDurablePostgresBackportCompleted,
      true,
    ],
    [
      'phase12H.deviceIdentityDeploymentReady',
      evidence.phase12H?.deviceIdentityDeploymentReady,
      true,
    ],
    [
      'phase12H.deviceIdentityServicePackageExists',
      evidence.phase12H?.deviceIdentityServicePackageExists,
      true,
    ],
    [
      'phase12H.deviceIdentityServicePackageBuildPasses',
      evidence.phase12H?.deviceIdentityServicePackageBuildPasses,
      true,
    ],
    [
      'phase12H.deviceIdentityServicePackageTestsPass',
      evidence.phase12H?.deviceIdentityServicePackageTestsPass,
      true,
    ],
    [
      'phase12H.deviceIdentityDockerfileExists',
      evidence.phase12H?.deviceIdentityDockerfileExists,
      true,
    ],
    [
      'phase12H.deviceIdentityImageBuildSourceReady',
      evidence.phase12H?.deviceIdentityImageBuildSourceReady,
      true,
    ],
    [
      'phase12H.deviceIdentityLocalNoPushImageBuildPasses',
      evidence.phase12H?.deviceIdentityLocalNoPushImageBuildPasses,
      true,
    ],
    [
      'phase12H.deviceIdentityLocalNoPushImageTag',
      evidence.phase12H?.deviceIdentityLocalNoPushImageTag,
      'veyviz-local/device-identity-service:codex-source-check',
    ],
    ['phase12H.deviceIdentityImagePushed', evidence.phase12H?.deviceIdentityImagePushed, true],
    [
      'phase12H.deviceIdentityImageTag',
      evidence.phase12H?.deviceIdentityImageTag,
      'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres',
    ],
    [
      'phase12H.deviceIdentityImmutableDigestCaptured',
      evidence.phase12H?.deviceIdentityImmutableDigestCaptured,
      true,
    ],
    [
      'phase12H.deviceIdentityImageDigest',
      evidence.phase12H?.deviceIdentityImageDigest,
      'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a',
    ],
    [
      'phase12H.deviceIdentityLivePreflightExecuted',
      evidence.phase12H?.deviceIdentityLivePreflightExecuted,
      true,
    ],
    [
      'phase12H.deviceIdentitySecretProviderClassCrdAvailable',
      evidence.phase12H?.deviceIdentitySecretProviderClassCrdAvailable,
      true,
    ],
    [
      'phase12H.deviceIdentityExternalSecretCrdAvailable',
      evidence.phase12H?.deviceIdentityExternalSecretCrdAvailable,
      false,
    ],
    [
      'phase12H.deviceIdentityServiceAccountExists',
      evidence.phase12H?.deviceIdentityServiceAccountExists,
      true,
    ],
    [
      'phase12H.deviceIdentityInternalPkiSecretExists',
      evidence.phase12H?.deviceIdentityInternalPkiSecretExists,
      true,
    ],
    [
      'phase12H.deviceIdentityTerraformSecretSourceDefined',
      evidence.phase12H?.deviceIdentityTerraformSecretSourceDefined,
      true,
    ],
    [
      'phase12H.deviceIdentitySecretAccessBoundToWorkload',
      evidence.phase12H?.deviceIdentitySecretAccessBoundToWorkload,
      true,
    ],
    [
      'phase12H.deviceIdentityHelmWorkloadSourceDefined',
      evidence.phase12H?.deviceIdentityHelmWorkloadSourceDefined,
      true,
    ],
    [
      'phase12H.deviceIdentityHelmSecretProviderClassDefined',
      evidence.phase12H?.deviceIdentityHelmSecretProviderClassDefined,
      true,
    ],
    [
      'phase12H.deviceIdentityHelmServiceRendered',
      evidence.phase12H?.deviceIdentityHelmServiceRendered,
      true,
    ],
    [
      'phase12H.deviceIdentityRuntimeBundlesRegenerated',
      evidence.phase12H?.deviceIdentityRuntimeBundlesRegenerated,
      true,
    ],
    ['phase12H.leastPrivilegeUsersCreated', evidence.phase12H?.leastPrivilegeUsersCreated, true],
    ['phase12H.secretValuesPrinted', evidence.phase12H?.secretValuesPrinted, false],
    ['phase12H.secretValuesDecoded', evidence.phase12H?.secretValuesDecoded, false],
    ['phase12H.deviceMtlsBehaviorChanged', evidence.phase12H?.deviceMtlsBehaviorChanged, false],
    [
      'phase12H.serviceClientContractChanged',
      evidence.phase12H?.serviceClientContractChanged,
      false,
    ],
    [
      'phase12H.runtimeConfigBehaviorChanged',
      evidence.phase12H?.runtimeConfigBehaviorChanged,
      false,
    ],
    ['phase12H.productionReady', evidence.phase12H?.productionReady, false],
    ['phase12I.externalAiIngestValidated', evidence.phase12I?.externalAiIngestValidated, 'blocked'],
    [
      'phase12I.serviceClientRegistryValidated',
      evidence.phase12I?.serviceClientRegistryValidated,
      'pass',
    ],
    [
      'phase12I.serviceClientCertificateLifecycleValidated',
      evidence.phase12I?.serviceClientCertificateLifecycleValidated,
      'pass',
    ],
    ['phase12I.mtlsContractValidated', evidence.phase12I?.mtlsContractValidated, 'blocked'],
    ['phase12I.tenantScopingValidated', evidence.phase12I?.tenantScopingValidated, 'pass'],
    [
      'phase12I.durableTerraformHelmSecretPathAudited',
      evidence.phase12I?.durableTerraformHelmSecretPathAudited,
      true,
    ],
    [
      'phase12I.prodTerraformKeycloakBootstrapAdminSecretDefined',
      evidence.phase12I?.prodTerraformKeycloakBootstrapAdminSecretDefined,
      true,
    ],
    [
      'phase12I.prodTerraformServiceClientCaSecretsDefined',
      evidence.phase12I?.prodTerraformServiceClientCaSecretsDefined,
      true,
    ],
    [
      'phase12I.prodTfvarsSecretNamesPresent',
      evidence.phase12I?.prodTfvarsSecretNamesPresent,
      true,
    ],
    [
      'phase12I.prodTfvarsSecretAccessBindingsPresent',
      evidence.phase12I?.prodTfvarsSecretAccessBindingsPresent,
      true,
    ],
    [
      'phase12I.helmKeycloakRuntimeSecretsExternalSecretDefined',
      evidence.phase12I?.helmKeycloakRuntimeSecretsExternalSecretDefined,
      true,
    ],
    [
      'phase12I.helmKeycloakBootstrapJobUsesRuntimeSecretRefs',
      evidence.phase12I?.helmKeycloakBootstrapJobUsesRuntimeSecretRefs,
      true,
    ],
    [
      'phase12I.helmServiceClientCaSecretProviderClassDefined',
      evidence.phase12I?.helmServiceClientCaSecretProviderClassDefined,
      true,
    ],
    [
      'phase12I.prodSecretMetadataGcloudInspectable',
      evidence.phase12I?.prodSecretMetadataGcloudInspectable,
      false,
    ],
    [
      'phase12I.prodSecretMetadataGcloudBlocker',
      evidence.phase12I?.prodSecretMetadataGcloudBlocker,
      'BILLING_DISABLED',
    ],
    [
      'phase12I.qaTerraformHelmSourceWiringAdded',
      evidence.phase12I?.qaTerraformHelmSourceWiringAdded,
      true,
    ],
    [
      'phase12I.qaHelmPreonboardingValuesFile',
      evidence.phase12I?.qaHelmPreonboardingValuesFile,
      'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
    ],
    [
      'phase12I.qaHelmPreonboardingRenderValidated',
      evidence.phase12I?.qaHelmPreonboardingRenderValidated,
      true,
    ],
    [
      'phase12I.qaTerraformPreonboardingTfvarsFile',
      evidence.phase12I?.qaTerraformPreonboardingTfvarsFile,
      'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
    ],
    [
      'phase12I.qaTerraformPreonboardingTfvarsPresent',
      evidence.phase12I?.qaTerraformPreonboardingTfvarsPresent,
      true,
    ],
    [
      'phase12I.qaTerraformPreonboardingTfvarsValidated',
      evidence.phase12I?.qaTerraformPreonboardingTfvarsValidated,
      true,
    ],
    [
      'phase12I.qaTerraformPreonboardingSecretNamesDeclared',
      evidence.phase12I?.qaTerraformPreonboardingSecretNamesDeclared,
      true,
    ],
    [
      'phase12I.qaTerraformPreonboardingSecretAccessBindingsDeclared',
      evidence.phase12I?.qaTerraformPreonboardingSecretAccessBindingsDeclared,
      true,
    ],
    [
      'phase12I.qaTerraformHelmSecretPathSourceWired',
      evidence.phase12I?.qaTerraformHelmSecretPathSourceWired,
      true,
    ],
    [
      'phase12I.qaTerraformSecretPrefix',
      evidence.phase12I?.qaTerraformSecretPrefix,
      'veyviz-qa-premium-cell',
    ],
    [
      'phase12I.qaRenderedKeycloakExternalSecretPresent',
      evidence.phase12I?.qaRenderedKeycloakExternalSecretPresent,
      true,
    ],
    [
      'phase12I.qaRenderedKeycloakRuntimeSecretTarget',
      evidence.phase12I?.qaRenderedKeycloakRuntimeSecretTarget,
      'keycloak-runtime-secrets',
    ],
    [
      'phase12I.qaRenderedKeycloakBootstrapAdminSecretRef',
      evidence.phase12I?.qaRenderedKeycloakBootstrapAdminSecretRef,
      'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password',
    ],
    [
      'phase12I.qaRenderedServiceClientCaSecretProviderClassPresent',
      evidence.phase12I?.qaRenderedServiceClientCaSecretProviderClassPresent,
      true,
    ],
    [
      'phase12I.qaRenderedServiceClientCaCertSecretRef',
      evidence.phase12I?.qaRenderedServiceClientCaCertSecretRef,
      'veyviz-qa-premium-cell-topology-service-client-ca-cert',
    ],
    [
      'phase12I.qaRenderedServiceClientCaPrivateKeySecretRef',
      evidence.phase12I?.qaRenderedServiceClientCaPrivateKeySecretRef,
      'veyviz-qa-premium-cell-topology-service-client-ca-private-key',
    ],
    [
      'phase12I.qaTerraformSecretManagerSecretsPresent',
      evidence.phase12I?.qaTerraformSecretManagerSecretsPresent,
      false,
    ],
    [
      'phase12I.qaTerraformSecretManagerSecretVersionsPresent',
      evidence.phase12I?.qaTerraformSecretManagerSecretVersionsPresent,
      false,
    ],
    [
      'phase12I.qaTerraformServiceClientCaSecretsPresent',
      evidence.phase12I?.qaTerraformServiceClientCaSecretsPresent,
      true,
    ],
    [
      'phase12I.qaTerraformServiceClientCaSecretVersionsPresent',
      evidence.phase12I?.qaTerraformServiceClientCaSecretVersionsPresent,
      true,
    ],
    [
      'phase12I.qaTerraformKeycloakBootstrapAdminSecretPresent',
      evidence.phase12I?.qaTerraformKeycloakBootstrapAdminSecretPresent,
      false,
    ],
    ['phase12I.qaExternalSecretsCrdPresent', evidence.phase12I?.qaExternalSecretsCrdPresent, false],
    [
      'phase12I.qaSecretProviderClassCrdPresent',
      evidence.phase12I?.qaSecretProviderClassCrdPresent,
      true,
    ],
    ['phase12I.qaHelmReleasePresent', evidence.phase12I?.qaHelmReleasePresent, false],
    ['phase12I.qaHelmApplyAttempted', evidence.phase12I?.qaHelmApplyAttempted, false],
    [
      'phase12I.qaHelmApplyBlockedReason',
      evidence.phase12I?.qaHelmApplyBlockedReason,
      'QA Terraform tfvars now declare the missing Terraform-style secret shells and access bindings, SecretProviderClass CRDs are present, Terraform-style QA service-client CA Secret Manager versions exist, and topology-service now uses a live CA-only SecretProviderClass repair; ExternalSecret CRDs, Terraform apply for the remaining QA Secret Manager refs, the Helm release, full topology SecretProviderClass application, and public service-client mTLS ingress remain absent.',
    ],
    [
      'phase12I.qaTerraformHelmSecretPathWired',
      evidence.phase12I?.qaTerraformHelmSecretPathWired,
      false,
    ],
    ['phase12I.qaExternalSecretPresent', evidence.phase12I?.qaExternalSecretPresent, false],
    [
      'phase12I.qaSecretProviderClassPresent',
      evidence.phase12I?.qaSecretProviderClassPresent,
      false,
    ],
    [
      'phase12I.qaKubernetesBootstrapSecretsPresent',
      evidence.phase12I?.qaKubernetesBootstrapSecretsPresent,
      true,
    ],
    [
      'phase12I.keycloakBootstrapSecretPresent',
      evidence.phase12I?.keycloakBootstrapSecretPresent,
      true,
    ],
    [
      'phase12I.tenantReadOnlyPrincipalsPresent',
      evidence.phase12I?.tenantReadOnlyPrincipalsPresent,
      true,
    ],
    [
      'phase12I.productAdminCredentialRefPresent',
      evidence.phase12I?.productAdminCredentialRefPresent,
      false,
    ],
    [
      'phase12I.productAdminCredentialRefPresentInProdTerraformHelm',
      evidence.phase12I?.productAdminCredentialRefPresentInProdTerraformHelm,
      true,
    ],
    [
      'phase12I.productAdminCredentialRefPresentInQaHarness',
      evidence.phase12I?.productAdminCredentialRefPresentInQaHarness,
      false,
    ],
    [
      'phase12I.serviceClientCaSecretMetadataPresent',
      evidence.phase12I?.serviceClientCaSecretMetadataPresent,
      true,
    ],
    [
      'phase12I.serviceClientCaEnabledVersionPresent',
      evidence.phase12I?.serviceClientCaEnabledVersionPresent,
      true,
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaMounted',
      evidence.phase12I?.topologyRuntimeServiceClientCaMounted,
      true,
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaMountType',
      evidence.phase12I?.topologyRuntimeServiceClientCaMountType,
      'gke-secret-manager-csi-ca-only-runtime-repair',
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaDurableHelmCsiPathRendered',
      evidence.phase12I?.topologyRuntimeServiceClientCaDurableHelmCsiPathRendered,
      true,
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaSecretProviderClassPresent',
      evidence.phase12I?.topologyRuntimeServiceClientCaSecretProviderClassPresent,
      true,
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaSecretProviderClassName',
      evidence.phase12I?.topologyRuntimeServiceClientCaSecretProviderClassName,
      'topology-service-client-ca-secret-manager',
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaUsesKubernetesSecret',
      evidence.phase12I?.topologyRuntimeServiceClientCaUsesKubernetesSecret,
      false,
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaSecretAccessBoundToWorkload',
      evidence.phase12I?.topologyRuntimeServiceClientCaSecretAccessBoundToWorkload,
      true,
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaFullHelmPlaceholderApplied',
      evidence.phase12I?.topologyRuntimeServiceClientCaFullHelmPlaceholderApplied,
      false,
    ],
    [
      'phase12I.topologyRuntimeServiceClientCaFullHelmPlaceholderBlockedByMissingSecretRefs',
      evidence.phase12I
        ?.topologyRuntimeServiceClientCaFullHelmPlaceholderBlockedByMissingSecretRefs,
      true,
    ],
    ['phase12I.topologyRuntimeRolloutReady', evidence.phase12I?.topologyRuntimeRolloutReady, true],
    [
      'phase12I.syntheticServiceClientId',
      evidence.phase12I?.syntheticServiceClientId,
      'qa-ai-12i-1781125432342',
    ],
    [
      'phase12I.syntheticServiceClientTenant',
      evidence.phase12I?.syntheticServiceClientTenant,
      'qa-tenant-a',
    ],
    [
      'phase12I.syntheticServiceClientRegistryCreated',
      evidence.phase12I?.syntheticServiceClientRegistryCreated,
      true,
    ],
    [
      'phase12I.syntheticServiceClientBootstrapIssued',
      evidence.phase12I?.syntheticServiceClientBootstrapIssued,
      true,
    ],
    [
      'phase12I.syntheticServiceClientCertificateIssued',
      evidence.phase12I?.syntheticServiceClientCertificateIssued,
      true,
    ],
    [
      'phase12I.syntheticServiceClientCertificateRowsObserved',
      evidence.phase12I?.syntheticServiceClientCertificateRowsObserved,
      1,
    ],
    [
      'phase12I.syntheticServiceClientTenantBVisibility',
      evidence.phase12I?.syntheticServiceClientTenantBVisibility,
      false,
    ],
    [
      'phase12I.syntheticServiceClientCertificateMaterialPrinted',
      evidence.phase12I?.syntheticServiceClientCertificateMaterialPrinted,
      false,
    ],
    [
      'phase12I.publicIngestMtlsIngressPresent',
      evidence.phase12I?.publicIngestMtlsIngressPresent,
      false,
    ],
    [
      'phase12I.apiGatewayServiceClientRuntimeEnvObserved',
      evidence.phase12I?.apiGatewayServiceClientRuntimeEnvObserved,
      false,
    ],
    ['phase12I.liveMutationPerformed', evidence.phase12I?.liveMutationPerformed, true],
    ['phase12I.privateKeysCommitted', evidence.phase12I?.privateKeysCommitted, false],
    ['phase12I.secretValuesPrinted', evidence.phase12I?.secretValuesPrinted, false],
    ['phase12I.secretValuesDecoded', evidence.phase12I?.secretValuesDecoded, false],
    ['phase12I.tokensPrinted', evidence.phase12I?.tokensPrinted, false],
    ['phase12I.storageStatesCommitted', evidence.phase12I?.storageStatesCommitted, false],
    ['phase12I.tenantSemanticShortcutAdded', evidence.phase12I?.tenantSemanticShortcutAdded, false],
    ['phase12I.authDisabled', evidence.phase12I?.authDisabled, false],
    ['phase12I.productionReady', evidence.phase12I?.productionReady, false],
    ['phase12K.sagaOutboxDecisionCompleted', evidence.phase12K?.sagaOutboxDecisionCompleted, true],
    [
      'phase12K.cqrsReadModelDecisionCompleted',
      evidence.phase12K?.cqrsReadModelDecisionCompleted,
      true,
    ],
    ['phase12K.jetstreamDecisionCompleted', evidence.phase12K?.jetstreamDecisionCompleted, true],
    ['phase12K.alertsOutboxRequired', evidence.phase12K?.alertsOutboxRequired, true],
    ['phase12K.lprOutboxRequired', evidence.phase12K?.lprOutboxRequired, true],
    ['phase12K.legalOutboxRequired', evidence.phase12K?.legalOutboxRequired, false],
    ['phase12K.dashboardReadModelRequired', evidence.phase12K?.dashboardReadModelRequired, true],
    ['phase12K.jetstreamRequiredNow', evidence.phase12K?.jetstreamRequiredNow, false],
    ['phase12K.jetstreamImplemented', evidence.phase12K?.jetstreamImplemented, false],
    ['phase12K.outboxScaffoldImplemented', evidence.phase12K?.outboxScaffoldImplemented, true],
    [
      'phase12K.readModelScaffoldImplemented',
      evidence.phase12K?.readModelScaffoldImplemented,
      true,
    ],
    ['phase12K.alertsOutboxSourceAdopted', evidence.phase12K?.alertsOutboxSourceAdopted, true],
    [
      'phase12K.alertsOutboxWritePathSourceAdopted',
      evidence.phase12K?.alertsOutboxWritePathSourceAdopted,
      true,
    ],
    ['phase12K.lprOutboxSourceAdopted', evidence.phase12K?.lprOutboxSourceAdopted, true],
    ['phase12K.lprReadModelSourceAdopted', evidence.phase12K?.lprReadModelSourceAdopted, true],
    [
      'phase12K.runtimeOutboxAdoptionComplete',
      evidence.phase12K?.runtimeOutboxAdoptionComplete,
      false,
    ],
    [
      'phase12K.runtimeReadModelProjectionComplete',
      evidence.phase12K?.runtimeReadModelProjectionComplete,
      false,
    ],
    ['phase12K.sourceMutationPerformed', evidence.phase12K?.sourceMutationPerformed, true],
    ['phase12K.liveMutationPerformed', evidence.phase12K?.liveMutationPerformed, false],
    ['phase12K.tenantSemanticsChanged', evidence.phase12K?.tenantSemanticsChanged, false],
    ['phase12K.authDisabled', evidence.phase12K?.authDisabled, false],
    ['phase12K.tenantSemanticShortcutAdded', evidence.phase12K?.tenantSemanticShortcutAdded, false],
    ['phase12K.secretValuesPrinted', evidence.phase12K?.secretValuesPrinted, false],
    ['phase12K.productionReady', evidence.phase12K?.productionReady, false],
    [
      'phase12L.observabilityDecisionCompleted',
      evidence.phase12L?.observabilityDecisionCompleted,
      true,
    ],
    [
      'phase12L.serviceObservabilityCatalogCreated',
      evidence.phase12L?.serviceObservabilityCatalogCreated,
      true,
    ],
    ['phase12L.logsRequired', evidence.phase12L?.logsRequired, true],
    ['phase12L.metricsRequired', evidence.phase12L?.metricsRequired, true],
    ['phase12L.tracesRequired', evidence.phase12L?.tracesRequired, true],
    ['phase12L.alertsRequired', evidence.phase12L?.alertsRequired, true],
    ['phase12L.runbooksRequired', evidence.phase12L?.runbooksRequired, true],
    [
      'phase12L.tenantSafeTelemetryRulesDefined',
      evidence.phase12L?.tenantSafeTelemetryRulesDefined,
      true,
    ],
    [
      'phase12L.reportsObservabilityLiveEvidence',
      evidence.phase12L?.reportsObservabilityLiveEvidence,
      true,
    ],
    [
      'phase12L.apiGatewayObservabilityLiveEvidence',
      evidence.phase12L?.apiGatewayObservabilityLiveEvidence,
      true,
    ],
    [
      'phase12L.tenantSafeRuntimeHealthEvidenceCollected',
      evidence.phase12L?.tenantSafeRuntimeHealthEvidenceCollected,
      true,
    ],
    [
      'phase12L.runtimeHealthEvidenceScope',
      evidence.phase12L?.runtimeHealthEvidenceScope,
      'tenant-safe live/ready/deep health probes and deployment metadata only; no raw logs, tenant payloads, tokens, cookies, or secret values committed',
    ],
    [
      'phase12L.legalServiceRuntimeHealthEvidence',
      evidence.phase12L?.legalServiceRuntimeHealthEvidence,
      true,
    ],
    [
      'phase12L.lprServiceRuntimeHealthEvidence',
      evidence.phase12L?.lprServiceRuntimeHealthEvidence,
      true,
    ],
    [
      'phase12L.policyAuditServiceRuntimeHealthEvidence',
      evidence.phase12L?.policyAuditServiceRuntimeHealthEvidence,
      true,
    ],
    [
      'phase12L.operationsLedgerServiceRuntimeHealthEvidence',
      evidence.phase12L?.operationsLedgerServiceRuntimeHealthEvidence,
      true,
    ],
    [
      'phase12L.runtimeConfigControllerRuntimeHealthEvidence',
      evidence.phase12L?.runtimeConfigControllerRuntimeHealthEvidence,
      true,
    ],
    [
      'phase12L.deviceIdentityRuntimeDeploymentEvidence',
      evidence.phase12L?.deviceIdentityRuntimeDeploymentEvidence,
      true,
    ],
    [
      'phase12L.deviceIdentityTcpHealthProbeStatus',
      evidence.phase12L?.deviceIdentityTcpHealthProbeStatus,
      'not-counted-raw-frame-timeout',
    ],
    [
      'phase12L.fullRuntimeObservabilityComplete',
      evidence.phase12L?.fullRuntimeObservabilityComplete,
      false,
    ],
    [
      'phase12L.observabilityAlertsRuntimeComplete',
      evidence.phase12L?.observabilityAlertsRuntimeComplete,
      false,
    ],
    ['phase12L.liveMutationPerformed', evidence.phase12L?.liveMutationPerformed, false],
    ['phase12L.sourceMutationPerformed', evidence.phase12L?.sourceMutationPerformed, true],
    ['phase12L.secretValuesPrinted', evidence.phase12L?.secretValuesPrinted, false],
    ['phase12L.tokensPrinted', evidence.phase12L?.tokensPrinted, false],
    ['phase12L.rawLogsCommitted', evidence.phase12L?.rawLogsCommitted, false],
    ['phase12L.tenantPayloadsCommitted', evidence.phase12L?.tenantPayloadsCommitted, false],
    ['phase12L.productionReady', evidence.phase12L?.productionReady, false],
    [
      'phase12JR.runtimeConfigPrivateDbSourceHardened',
      evidence.phase12JR?.runtimeConfigPrivateDbSourceHardened,
      true,
    ],
    [
      'phase12JR.defaultPrivateDbTarget',
      evidence.phase12JR?.defaultPrivateDbTarget,
      'veyviz_runtime_config',
    ],
    [
      'phase12JR.runtimeConfigMongoUriFilePreferred',
      evidence.phase12JR?.runtimeConfigMongoUriFilePreferred,
      true,
    ],
    [
      'phase12JR.runtimeConfigMongoUriPreferred',
      evidence.phase12JR?.runtimeConfigMongoUriPreferred,
      true,
    ],
    [
      'phase12JR.runtimeConfigMongoDbPreferred',
      evidence.phase12JR?.runtimeConfigMongoDbPreferred,
      true,
    ],
    [
      'phase12JR.genericMongoFallbackPreserved',
      evidence.phase12JR?.genericMongoFallbackPreserved,
      true,
    ],
    [
      'phase12JR.runtimeConfigLiveDbExecutionCarriedForwardFrom12J',
      evidence.phase12JR?.runtimeConfigLiveDbExecutionCarriedForwardFrom12J,
      true,
    ],
    ['phase12JR.liveMutationPerformed', evidence.phase12JR?.liveMutationPerformed, false],
    ['phase12JR.dbMutationPerformed', evidence.phase12JR?.dbMutationPerformed, false],
    ['phase12JR.secretValuesPrinted', evidence.phase12JR?.secretValuesPrinted, false],
    ['phase12JR.productionReady', evidence.phase12JR?.productionReady, false],
  ];
  for (const [label, actual, expected] of checks) {
    if (actual !== expected) errors.push(`latestRoundEvidence.${label} must be ${expected}.`);
  }
  const topologyRuntimeServiceClientCaMissingHelmSecretRefs = [
    'veyviz-qa-premium-cell-topology-mongo-uri',
    'veyviz-qa-premium-cell-topology-redis-url',
    'veyviz-qa-premium-cell-live-video-device-ca-cert',
  ];
  if (
    JSON.stringify(evidence.phase12I?.topologyRuntimeServiceClientCaMissingHelmSecretRefs) !==
    JSON.stringify(topologyRuntimeServiceClientCaMissingHelmSecretRefs)
  ) {
    errors.push(
      `latestRoundEvidence.phase12I.topologyRuntimeServiceClientCaMissingHelmSecretRefs must be exactly ${topologyRuntimeServiceClientCaMissingHelmSecretRefs.join(
        ' | ',
      )}.`,
    );
  }
  const deviceIdentityDbEnvContract = [
    'DEVICE_IDENTITY_DB_URL_FILE',
    'DEVICE_IDENTITY_DB_PASSWORD_FILE',
    'DEVICE_IDENTITY_DB_NAME',
    'DEVICE_IDENTITY_DB_USER',
  ];
  if (
    JSON.stringify(evidence.phase12H?.deviceIdentityDbEnvContract) !==
    JSON.stringify(deviceIdentityDbEnvContract)
  ) {
    errors.push(
      `latestRoundEvidence.phase12H.deviceIdentityDbEnvContract must be exactly ${deviceIdentityDbEnvContract.join(
        ' | ',
      )}.`,
    );
  }
  const deviceIdentityTerraformSecretNames = [
    'veyviz-prod-premium-cell-device-identity-db-url',
    'veyviz-prod-premium-cell-device-identity-db-password',
  ];
  if (
    JSON.stringify(evidence.phase12H?.deviceIdentityTerraformSecretNames) !==
    JSON.stringify(deviceIdentityTerraformSecretNames)
  ) {
    errors.push(
      `latestRoundEvidence.phase12H.deviceIdentityTerraformSecretNames must be exactly ${deviceIdentityTerraformSecretNames.join(
        ' | ',
      )}.`,
    );
  }
  if (
    evidence.phase12H?.deviceIdentityDbExecutionProof !==
    'runtime-proof-postgresql-read-write-owner-proof'
  ) {
    errors.push(
      'latestRoundEvidence.phase12H.deviceIdentityDbExecutionProof must record runtime PostgreSQL read-write owner proof.',
    );
  }
  const phase12IBlockers = [
    'The QA pre-onboarding Helm overlay renders Terraform-style ExternalSecret and SecretProviderClass references, and deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json now declares the corresponding Secret Manager shells and access bindings; the current veyviz-qa namespace has not applied those resources as a Helm release. SecretProviderClass CRDs are present through the GKE Secret Manager CSI add-on; ExternalSecret CRDs remain absent.',
    'The QA cluster does not currently expose the ExternalSecret API resource needed by the Helm-rendered Keycloak secret sync.',
    'QA Terraform tfvars now declare the topology mongo, topology redis, live-video device CA, keycloak bootstrap admin, and topology service-client CA Secret Manager shells with least-privilege workload bindings, but Terraform has not applied the missing live Secret Manager refs yet.',
    'The QA cluster exposes the SecretProviderClass API resource through the GKE Secret Manager CSI add-on, and topology-service now uses a live CA-only SecretProviderClass repair backed by Terraform-style service-client CA Secret Manager versions and narrow secret-level IAM; however, the full Helm-rendered topology-service-secret-manager-placeholder has not been applied because required QA Secret Manager refs for topology mongo, topology redis, and live-video device CA are declared in source but absent live.',
    'GCP Secret Manager Terraform-style secret veyviz-qa-premium-cell-keycloak-bootstrap-admin-password is declared in QA Terraform tfvars but absent live, so the QA admin bootstrap path cannot drive 12I product-admin mutation.',
    'Production Secret Manager metadata for surveillance-demo-490508 could not be inspected with gcloud because the project returned BILLING_DISABLED.',
    'The veyviz-qa namespace exposes hub.veyviz.com only; no public ingest/service-client mTLS ingress or service is present for external AI ingest validation.',
  ];
  if (JSON.stringify(evidence.phase12I?.blockers) !== JSON.stringify(phase12IBlockers)) {
    errors.push(
      `latestRoundEvidence.phase12I.blockers must be exactly ${phase12IBlockers.join(' | ')}.`,
    );
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

requireExactValues(artifact);
requirePrerequisites(artifact);
requireLatestRoundEvidence(artifact);
requireExactArray(artifact, 'blockedUntil', REQUIRED_BLOCKED_UNTIL);
requireExactArray(artifact, 'forbiddenClaims', REQUIRED_FORBIDDEN_CLAIMS);
requireExactArray(artifact, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length > 0) {
  console.error('Phase 8S final production onboarding gate check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8S final production onboarding gate check passed.');
