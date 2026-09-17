#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12o-admin-superadmin-rbac-readiness.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12o-admin-superadmin-rbac-readiness.md';
const SOURCE_ROOT = args.get('--source-root') ?? '.';
const PHASE_12I_R =
  'artifacts/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.json';
const PHASE_12I = 'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json';
const PHASE_12N = 'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json';
const QA_HELM_VALUES = 'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml';
const KEYCLOAK_BOOTSTRAP_TEMPLATE = 'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml';
const GKE_SECRET_SYNC_TEMPLATE = 'deploy/helm/veyviz-hub/templates/gke-secret-sync.yaml';

const REQUIRED_VALUES = {
  statusClass: 'production-gate-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: false,
  durableBackportRequired: false,
  blocker: '',
  liveMutationType: 'durable-source-backed-convergence',
  phase: '12O',
  objective: 'keycloak-admin-product-superadmin-rbac-admin-audit-proof',
  stream: 'A',
  streamBranch: 'codex/close-a-12o-admin-durable-recovery',
  domain: 'app.veyviz.com',
  keycloakBaseUrl: 'https://app.veyviz.com/keycloak',
  keycloakAdminUrl: 'https://app.veyviz.com/keycloak/admin/',
  productLoginUrl: 'https://app.veyviz.com/en/login',
  liveMutationPerformed: true,
  keycloakAdminAndProductSuperAdminSeparate: true,
  keycloakAdminSurfaceReachable: true,
  keycloakAdminSurfaceStatusCode: 302,
  keycloakOidcMetadataReachable: true,
  keycloakOidcMetadataStatusCode: 200,
  productLoginReachable: true,
  productLoginStatusCode: 200,
  keycloakAdminLoginProofPassed: true,
  keycloakAdminProofMode: 'in-pod-kcadm-master-admin-metadata-only',
  keycloakAdminProofRealmCount: 3,
  keycloakAdminProofTenantARealmVisible: true,
  keycloakAdminProofTenantBRealmVisible: true,
  keycloakAdminProofHubWebClientVisible: true,
  productSuperAdminLiveMetadataProofAttempted: true,
  productSuperAdminLiveMetadataProofPassed: true,
  tenantAProductAdminDesiredUsername: 'tenant-a-admin@veyviz.com',
  tenantBProductAdminDesiredUsername: 'tenant-b-admin@veyviz.com',
  productAdminDesiredUsernamesPresentInHelm: true,
  tenantAProductAdminUserVisible: true,
  tenantBProductAdminUserVisible: true,
  tenantAProductAdminRealmRoleAdminMapped: true,
  tenantBProductAdminRealmRoleAdminMapped: true,
  productAdminLiveBootstrapMissing: false,
  productAdminRuntimeRepairPerformed: true,
  productAdminRuntimeTemporaryCredentialCreated: true,
  productAdminTemporaryCredentialPrinted: false,
  iamPermissionCatalogRuntimeUpserted: true,
  iamPermissionCatalogRuntimePermissionCount: 132,
  tenantAProductAdminVeyvizRbacBindingUpserted: true,
  tenantBProductAdminVeyvizRbacBindingUpserted: true,
  productSuperAdminLoginProofAttempted: true,
  productSuperAdminLoginFailureClass: 'none',
  productSuperAdminLoginProofPassed: true,
  productSuperAdminLoginFinalUrlClass: 'veyviz-app',
  productSuperAdminLoginSessionHasUser: true,
  productSuperAdminLoginSessionHasRoles: true,
  productSuperAdminLoginRootCauseFixed: 'password-reset-stdin-cr-stripped',
  productSuperAdminRbacProofPassed: true,
  adminAuditTrailProofPassed: true,
  policyAuditAdminEventsObserved: true,
  adminAuditProofMode:
    'api-gateway-pod-to-topology-iam-audit-record-list-policy-audit-owner-service',
  adminAuditProofAction: 'admin.proof.phase12o',
  adminAuditProofActorId: 'tenant-a-admin@veyviz.com',
  adminAuditProofTenantId: 'qa-tenant-a',
  adminAuditProofRecordOk: true,
  adminAuditProofReadbackOk: true,
  adminAuditProofFoundEntryHash: true,
  adminAuditProofFoundCreatedAt: true,
  keycloakBootstrapAdminSecretShellPresent: true,
  keycloakBootstrapAdminSecretEnabledVersionPresent: true,
  keycloakSecretSyncObjectApplied: true,
  keycloakRuntimeSecretsFromSecretSyncPresent: true,
  keycloakRuntimeSecretProviderApplied: true,
  keycloakRuntimeSecretSyncApplied: true,
  keycloakRuntimeSyncedSecretPresent: true,
  keycloakRuntimeSecretManagerRefsEnabled: true,
  keycloakRuntimeSecretManagerRefsEnabledCount: 12,
  helmReleasePresentInQa: true,
  helmReleaseName: 'veyviz-qa',
  helmReleaseNamespace: 'veyviz-qa',
  helmReleaseRevision: 67,
  helmReleaseStatus: 'deployed',
  productAdminCredentialSourceAvailable: true,
  productAdminCredentialRefPresentInProdTerraformHelm: true,
  productAdminCredentialRefPresentInQaHarness: true,
  productAdminRbacBootstrapRepresentedInHelmSource: true,
  productAdminRbacBootstrapRecoveredThroughHelmManagedRuntime: true,
  adminAuditProofPassedThroughPolicyAudit: true,
  phase12NDurableConvergenceCarriedForward: true,
  secretDeliveryEvidenceScope: 'source-and-metadata-only-no-secret-values',
  adminProofBlockerCarriedFrom12I: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  secretValuesPrinted: false,
  secretValuesDecoded: false,
  tokensPrinted: false,
  cookiesPrinted: false,
  storageStatesCommitted: false,
  privateKeysCommitted: false,
  productionReady: false,
  productArchitectureReworkFullyComplete: false,
};

const REQUIRED_PHASE_12I_ARTIFACTS = [
  'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json',
  'artifacts/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.json',
  'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json',
];

const REQUIRED_SECRET_DELIVERY_PATHS = [
  'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
  'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  'deploy/helm/veyviz-hub/templates/external-secret-store.yaml',
  'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml',
  'deploy/terraform/envs/prod/main.tf',
  'deploy/terraform/modules/tenant-cell/main.tf',
  'deploy/terraform/modules/global-edge/main.tf',
];

const REQUIRED_VALIDATIONS = [
  'kubectl -n veyviz-qa exec deploy/keycloak -- sh -c <metadata-only kcadm proof>',
  'kubectl -n veyviz-qa exec -i deploy/keycloak -- sh < tmp/phase12o-product-admin-metadata-proof.sh',
  'helm status veyviz-qa -n veyviz-qa',
  'kubectl -n veyviz-qa get secretsync keycloak-runtime-secrets -o name',
  'kubectl -n veyviz-qa get secretproviderclass keycloak-runtime-secret-provider -o name',
  'kubectl -n veyviz-qa get secret keycloak-runtime-secrets -o name',
  'gcloud secrets describe <each rendered keycloak runtime Secret Manager ref> --project=veyviz-qa --format="value(name)"',
  'gcloud secrets versions list <each rendered keycloak runtime Secret Manager ref> --project=veyviz-qa --filter="state=enabled" --format="value(name)"',
  'node tools/architecture/phase12o-product-admin-login-diagnostic.cjs',
  'kubectl -n veyviz-qa exec deploy/api-gateway -- node /tmp/phase12o-admin-audit-proof.cjs',
  'node -e <status-only public reachability probe>',
  'node --test tools/architecture/check-phase-12o-admin-superadmin-rbac-readiness.test.mjs',
  'node tools/architecture/check-phase-12o-admin-superadmin-rbac-readiness.mjs',
  'node --test tools/architecture/check-phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.test.mjs',
  'node tools/architecture/check-phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.mjs',
  'node --test tools/architecture/check-phase-12i-ai-service-client-mtls-validation.test.mjs',
  'node tools/architecture/check-phase-12i-ai-service-client-mtls-validation.mjs',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REPORT_FRAGMENTS = [
  '# Phase 12O Admin, Super-Admin, RBAC, And Admin Audit Readiness',
  'Status: `production-gate-proof`',
  'Keycloak master/admin console access',
  'Product super-admin access',
  'Product login reachability: `200`',
  'Keycloak admin surface reachability: `302`',
  'Tenant A OIDC metadata reachability: `200`',
  'No secret value, token, cookie, storage state, or private key was printed or committed.',
  'Keycloak master admin login proof passed inside the running Keycloak pod with `kcadm.sh`.',
  'Metadata-only admin proof saw `realmCount=3`',
  'Product admin metadata proof returned tenant A user visible: `true`',
  'Product admin metadata proof returned tenant B user visible: `true`',
  'Veyviz IAM runtime repair upserted `prod.admin` bindings for tenant A and tenant B.',
  'Product super-admin UI login proof passed through the Veyviz UI.',
  'Policy-audit admin trail proof passed through topology to policy-audit owner-service.',
  'Stream A closure branch: `codex/close-a-12o-admin-durable-recovery`',
  'Secret-delivery evidence scope: `source-and-metadata-only-no-secret-values`',
  '`deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json`',
  '`deploy/helm/veyviz-hub/values-qa-preonboarding.yaml`',
  '`deploy/helm/veyviz-hub/templates/external-secret-store.yaml`',
  '`deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml`',
  '`deploy/terraform/envs/prod/main.tf`',
  '`deploy/terraform/modules/tenant-cell/main.tf`',
  '`deploy/terraform/modules/global-edge/main.tf`',
  'Manual drift remaining: `false`',
  'Durable backport required: `false`',
  'Helm release `veyviz-qa` is deployed at revision `67`.',
  'The Helm-rendered Keycloak `SecretSync` creates `keycloak-runtime-secrets` from 12 enabled Secret Manager refs.',
  'Product admin and RBAC bootstrap are represented in Helm source.',
  'Admin audit proof action: `admin.proof.phase12o`',
  'Product super-admin UI login root cause: `password-reset-stdin-cr-stripped`',
  '`productionReady=false`',
  '`productArchitectureReworkFullyComplete=false`',
];

const FORBIDDEN_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'secretPayload',
  'password=',
  'token=',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'private_key',
  'client_secret',
  '.eyJ',
];

const errors = [];

function resolvePath(filePath) {
  return path.isAbsolute(filePath) ? filePath : path.join(SOURCE_ROOT, filePath);
}

function readRequired(filePath) {
  const resolved = resolvePath(filePath);
  if (!existsSync(resolved)) {
    errors.push(`Missing required file: ${filePath}`);
    return '';
  }
  return readFileSync(resolved, 'utf8');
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

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of FORBIDDEN_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const phase12IrSource = readRequired(PHASE_12I_R);
const phase12ISource = readRequired(PHASE_12I);
const phase12NSource = readRequired(PHASE_12N);
const qaHelmValuesSource = readRequired(QA_HELM_VALUES);
const keycloakBootstrapSource = readRequired(KEYCLOAK_BOOTSTRAP_TEMPLATE);
const gkeSecretSyncSource = readRequired(GKE_SECRET_SYNC_TEMPLATE);
const artifact = readJson(ARTIFACT_PATH);
const phase12Ir = readJson(PHASE_12I_R);
const phase12I = readJson(PHASE_12I);
const phase12N = readJson(PHASE_12N);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  if (!Array.isArray(artifact.remainingBlockers) || artifact.remainingBlockers.length !== 0) {
    errors.push('remainingBlockers must be an empty array for 12O durable recovery closure.');
  }
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
  requireArrayIncludes(
    artifact.dependsOnPhase12IArtifacts,
    REQUIRED_PHASE_12I_ARTIFACTS,
    'dependsOnPhase12IArtifacts',
  );
  requireArrayIncludes(
    artifact.terraformHelmSecretDeliveryPathsInspected,
    REQUIRED_SECRET_DELIVERY_PATHS,
    'terraformHelmSecretDeliveryPathsInspected',
  );
}

if (phase12Ir) {
  if (phase12Ir.qaSecretMetadataPresent !== true) {
    errors.push(`${PHASE_12I_R} must carry QA admin secret metadata proof.`);
  }
  if (phase12Ir.qaSecretEnabledVersionPresent !== true) {
    errors.push(`${PHASE_12I_R} must prove the admin bootstrap secret has an enabled version.`);
  }
  if (phase12Ir.productAdminRbacProofPassed !== true) {
    errors.push(`${PHASE_12I_R} must carry product admin RBAC proof forward from 12O.`);
  }
  if (phase12Ir.adminAuditProofPassed !== true) {
    errors.push(`${PHASE_12I_R} must carry admin audit proof forward from 12O.`);
  }
  if (phase12Ir.qaRenderedKeycloakRuntimeSecretRefsTotal !== 12) {
    errors.push(`${PHASE_12I_R} must prove exactly 12 rendered Keycloak runtime secret refs.`);
  }
  if (phase12Ir.qaRenderedKeycloakRuntimeSecretRefsWithSecretPresent !== 12) {
    errors.push(`${PHASE_12I_R} must prove all 12 rendered Keycloak runtime secret shells exist.`);
  }
  if (phase12Ir.qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion !== 12) {
    errors.push(`${PHASE_12I_R} must prove all 12 Keycloak runtime secret versions are enabled.`);
  }
  if (phase12Ir.qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersion?.length !== 0) {
    errors.push(`${PHASE_12I_R} must prove no metadata-only Keycloak runtime refs remain.`);
  }
  if (phase12Ir.qaSecretSyncObjectPresent !== true) {
    errors.push(`${PHASE_12I_R} must prove the QA Keycloak SecretSync object is present.`);
  }
  if (phase12Ir.keycloakRuntimeSyncedSecretPresent !== true) {
    errors.push(`${PHASE_12I_R} must prove the synced Keycloak runtime secret is present.`);
  }
  if (phase12Ir.qaHelmReleasePresent !== true) {
    errors.push(`${PHASE_12I_R} must prove the QA Helm release is present.`);
  }
  if (phase12Ir.qaHelmReleaseRevision !== 67) {
    errors.push(`${PHASE_12I_R} must prove QA Helm release revision 67.`);
  }
  if (phase12Ir.qaSecretSyncLiveProbeResult !== 'create-succeeded') {
    errors.push(`${PHASE_12I_R} must prove the Keycloak SecretSync create succeeded.`);
  }
  if (phase12Ir.liveKeycloakUsesHelmSecretSync !== true) {
    errors.push(`${PHASE_12I_R} must prove live Keycloak uses the Helm SecretSync path.`);
  }
}

if (phase12I) {
  if (phase12I.productionReady !== false) {
    errors.push(`${PHASE_12I} must keep productionReady=false.`);
  }
}

if (phase12N) {
  const requiredPhase12NValues = {
    statusClass: 'production-gate-proof',
    liveProofPassed: true,
    manualDriftRemaining: false,
    durableBackportRequired: false,
    adminSecretDeliverySourceReconciled: true,
    adminSecretDeliveryRuntimeReconciled: true,
    terraformPlanPassed: true,
    terraformApplyPassed: true,
    finalDriftProofPassed: true,
    helmReleasePresentInQa: true,
    helmReleaseName: 'veyviz-qa',
    helmReleaseNamespace: 'veyviz-qa',
    helmReleaseRevision: 67,
    helmReleaseStatus: 'deployed',
    secretSyncRuntimeReconciled: true,
    productionReady: false,
  };
  for (const [key, expected] of Object.entries(requiredPhase12NValues)) {
    if (phase12N[key] !== expected)
      errors.push(`${PHASE_12N}.${key} must be ${JSON.stringify(expected)}.`);
  }
  if (phase12N.carriedForwardCheckerStatus?.phase12oAdminSuperadminRbacReadiness !== 'passed') {
    errors.push(`${PHASE_12N} must carry Phase 12O checker status as passed.`);
  }
  if (phase12N.sourceEvidence?.helmReleaseAppliedRevision67 !== true) {
    errors.push(`${PHASE_12N}.sourceEvidence.helmReleaseAppliedRevision67 must be true.`);
  }
  if (phase12N.sourceEvidence?.gkeSecretSyncRuntimeHealthy !== true) {
    errors.push(`${PHASE_12N}.sourceEvidence.gkeSecretSyncRuntimeHealthy must be true.`);
  }
}

for (const fragment of [
  'keycloakRuntime:',
  'enabled: true',
  'serviceAccountName: keycloak',
  'adminUsername: tenant-a-admin@veyviz.com',
  'viewerUsername: tenant-a-read-only-user@veyviz.com',
  'realm: qa-tenant-b',
  'adminUsername: tenant-b-admin@veyviz.com',
  'viewerUsername: tenant-b-read-only-user@veyviz.com',
]) {
  if (!qaHelmValuesSource.includes(fragment))
    errors.push(`${QA_HELM_VALUES} must include: ${fragment}`);
}

for (const fragment of [
  'kind: SecretProviderClass',
  'name: keycloak-runtime-secret-provider',
  'kind: SecretSync',
  'name: keycloak-runtime-secrets',
  'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
  'KEYCLOAK_BOOTSTRAP_VIEWER_PASSWORD',
  'KEYCLOAK_BOOTSTRAP_LNPR_DENIED_PASSWORD',
]) {
  if (!gkeSecretSyncSource.includes(fragment))
    errors.push(`${GKE_SECRET_SYNC_TEMPLATE} must include: ${fragment}`);
}

for (const fragment of [
  'const bootstrapAdminUsername = requiredEnv',
  // The password moved from an env var to a mounted secret file (requiredSecret) when the
  // operator-realm bootstrap landed. The assertion still says the same thing - the bootstrap
  // password has a REQUIRED source and no default - it just names the stronger one.
  'const bootstrapAdminPassword = requiredSecret',
  "id: 'prod.admin'",
  "roleId: 'prod.admin'",
  '/internal/iam/demo-access-bootstrap',
  'KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME',
  'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
  'keycloak-runtime-secrets',
]) {
  if (!keycloakBootstrapSource.includes(fragment)) {
    errors.push(`${KEYCLOAK_BOOTSTRAP_TEMPLATE} must include: ${fragment}`);
  }
}

for (const fragment of REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);
scanForbidden(PHASE_12I_R, phase12IrSource);
scanForbidden(PHASE_12I, phase12ISource);
scanForbidden(PHASE_12N, phase12NSource);

if (errors.length) {
  console.error('Phase 12O admin/super-admin/RBAC readiness check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12O admin/super-admin/RBAC readiness check passed.');
