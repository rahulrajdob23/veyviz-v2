import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-authenticated-reports-smoke-result.mjs';
const artifactPath = 'artifacts/architecture/qa-authenticated-reports-smoke-result.json';
const reportPath = 'docs/architecture/qa-authenticated-reports-smoke-result.md';

const requiredCheckerFragments = [
  '3K-W-STD',
  'veyviz-qa',
  'veyviz-qa-gke-asia-south1',
  'internal-clusterip-authenticated-smoke',
  'qa-smoke-jwks',
  'KEYCLOAK_ISSUER',
  'KEYCLOAK_CLIENT_ID_API',
  'KEYCLOAK_JWKS_URL',
  'KEYCLOAK_BASE_URL',
  'KEYCLOAK_ALLOWED_TENANTS',
  'TENANT_HOST_SUFFIX',
  'IAM_ADMIN_PERMISSION_BYPASS',
  'iamAdminPermissionBypassEnabled',
  'apiGatewayAuthEnvironmentPatched',
  'keycloakAllowedTenantsUnset',
  'qaSmokePrincipalType',
  'temporaryPrivateKeyDeleted',
  'tokensStoredInRepo',
  'tokensPrinted',
  'publicHealthStatus',
  'missingTokenStatus',
  'validReportsSummaryStatus',
  'validReportsRecipientsStatus',
  'missingPermissionStatus',
  'tenantHostMismatchStatus',
  'gatewayClientSends',
  'messagePatterns',
  'sharedMongoDefaults',
  'unsafeEnvFallbacks',
  'requiredExternalDocsMissing',
  'productionConfigChanged',
  'serviceSourceChanged',
  'externalContractsChanged',
  'tenantSemanticsChanged',
];

const forbiddenSecretLookingFragments = [
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

function assertContains(source, expectedFragment, label) {
  assert.match(
    source,
    new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    `${label} must include ${expectedFragment}`,
  );
}

test('Phase 3K-W-STD authenticated smoke files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires authenticated smoke fields and resources', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('artifact records KEYCLOAK_ALLOWED_TENANTS as unset, not patched', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.keycloakAllowedTenantsUnset, true);
  assert.equal(artifact.apiGatewayAuthEnvPatchScope.includes('KEYCLOAK_ALLOWED_TENANTS'), false);
  assert.equal(artifact.apiGatewayAuthEnvUnset.includes('KEYCLOAK_ALLOWED_TENANTS'), true);
});

test('checker requires ClusterIP-only service model', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'loadBalancerServiceCreated', 'checker');
  assertContains(checkerSource, 'nodePortServiceCreated', 'checker');
  assertContains(checkerSource, 'ingressCreated', 'checker');
  assertContains(checkerSource, 'ClusterIP', 'checker');
});

test('checker requires the required HTTP status matrix', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'publicHealthStatus: 200', 'checker');
  assertContains(checkerSource, 'missingTokenStatus: 401', 'checker');
  assertContains(checkerSource, 'validReportsSummaryStatus: 201', 'checker');
  assertContains(checkerSource, 'validReportsRecipientsStatus: 200', 'checker');
  assertContains(checkerSource, 'missingPermissionStatus: 403', 'checker');
  assertContains(checkerSource, 'tenantHostMismatchStatus: 403', 'checker');
});

test('checker scans result docs and artifact for secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('artifact and report do not contain committed credential material', () => {
  for (const filePath of [artifactPath, reportPath]) {
    const source = readRequiredSource(filePath);
    for (const forbiddenFragment of forbiddenSecretLookingFragments) {
      assert.equal(
        source.includes(forbiddenFragment),
        false,
        `${filePath} must not include ${forbiddenFragment}`,
      );
    }
  }
});
