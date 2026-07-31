#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-9i-public-oidc-api-audience-alignment.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-9i-public-oidc-api-audience-alignment.md';

const errors = [];

const requiredReportFragments = [
  'Phase 9I',
  'Public OIDC API Audience Alignment',
  '`KEYCLOAK_ISSUER`',
  '`KEYCLOAK_JWKS_URL`',
  '`KEYCLOAK_ALLOWED_TENANTS`',
  '`TOPOLOGY_HOST`',
  '`GET /api/alert-types`',
  'typed API Gateway `428`',
  'No auth bypass, tenant shortcut',
  'productionReady=false',
];

const forbiddenFragments = [
  '"authDisabled": true',
  '"tenantSemanticShortcutAdded": true',
  '"secretValuesPrinted": true',
  '"storageStatesCommitted": true',
  '"productionReady": true',
  'BEGIN PRIVATE KEY',
  '.eyJ',
  'Bearer ',
  'password=',
  'token=',
  'client_secret',
  'Set-Cookie',
  'mongodb://',
  'redis://',
];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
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

function exact(value, expected, path) {
  if (value !== expected) {
    errors.push(`${path} must be ${JSON.stringify(expected)}.`);
  }
}

function oneOf(value, expected, path) {
  if (!expected.includes(value)) {
    errors.push(
      `${path} must be one of ${expected.map((item) => JSON.stringify(item)).join(', ')}.`,
    );
  }
}

function nonEmptyString(value, path) {
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${path} must be a non-empty string.`);
  }
}

function includesAll(source, filePath, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbidden(source, filePath) {
  for (const fragment of forbiddenFragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function validation(artifact, key) {
  exact(artifact?.validations?.[key]?.passed, true, `validations.${key}.passed`);
  nonEmptyString(artifact?.validations?.[key]?.command, `validations.${key}.command`);
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  exact(artifact.phase, '9I', 'phase');
  exact(artifact.objective, 'public-oidc-api-audience-alignment', 'objective');
  exact(artifact.domain, 'hub.veyviz.com', 'domain');
  exact(artifact.namespace, 'veyviz-qa', 'namespace');
  exact(artifact.liveMutationPerformed, true, 'liveMutationPerformed');
  exact(artifact.apiGatewayOidcUpdated, true, 'apiGatewayOidcUpdated');
  exact(artifact.keycloakAudienceMapperConfigured, true, 'keycloakAudienceMapperConfigured');
  exact(artifact.apiAudience, 'veyviz-api', 'apiAudience');
  exact(artifact.webClient, 'hub-web', 'webClient');
  exact(artifact.tenantAIssuerAccepted, true, 'tenantAIssuerAccepted');
  exact(artifact.tenantBIssuerAccepted, true, 'tenantBIssuerAccepted');
  exact(artifact.tenantAAuthenticatedApiSmokeStatus, 'pass', 'tenantAAuthenticatedApiSmokeStatus');
  exact(artifact.tenantBAuthenticatedApiSmokeStatus, 'pass', 'tenantBAuthenticatedApiSmokeStatus');
  oneOf(
    artifact.alertTypesAuthenticatedStatusCode,
    [200, 403, 428],
    'alertTypesAuthenticatedStatusCode',
  );
  exact(artifact.oidcMismatchObservedAfterChange, false, 'oidcMismatchObservedAfterChange');
  exact(artifact.revocationCheckFailedAfterChange, false, 'revocationCheckFailedAfterChange');
  exact(artifact.authDisabled, false, 'authDisabled');
  exact(artifact.tenantSemanticShortcutAdded, false, 'tenantSemanticShortcutAdded');
  exact(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  exact(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  exact(artifact.apiGatewayRolloutReady, true, 'apiGatewayRolloutReady');
  exact(artifact.productionReady, false, 'productionReady');

  exact(
    artifact.keycloakChanges?.tenantAAudienceMapper?.accessTokenAudience,
    'veyviz-api',
    'keycloakChanges.tenantAAudienceMapper.accessTokenAudience',
  );
  exact(
    artifact.keycloakChanges?.tenantBAudienceMapper?.accessTokenAudience,
    'veyviz-api',
    'keycloakChanges.tenantBAudienceMapper.accessTokenAudience',
  );
  nonEmptyString(
    artifact.keycloakChanges?.tenantAAudienceMapper?.mapperId,
    'keycloakChanges.tenantAAudienceMapper.mapperId',
  );
  nonEmptyString(
    artifact.keycloakChanges?.tenantBAudienceMapper?.mapperId,
    'keycloakChanges.tenantBAudienceMapper.mapperId',
  );

  exact(
    artifact.apiGatewayEnvironment?.KEYCLOAK_ISSUER,
    'https://hub.veyviz.com/keycloak/realms/qa-tenant-a',
    'apiGatewayEnvironment.KEYCLOAK_ISSUER',
  );
  exact(
    artifact.apiGatewayEnvironment?.KEYCLOAK_CLIENT_ID_API,
    'veyviz-api',
    'apiGatewayEnvironment.KEYCLOAK_CLIENT_ID_API',
  );
  exact(
    artifact.apiGatewayEnvironment?.KEYCLOAK_ALLOWED_TENANTS,
    'qa-tenant-a,qa-tenant-b',
    'apiGatewayEnvironment.KEYCLOAK_ALLOWED_TENANTS',
  );
  exact(
    artifact.apiGatewayEnvironment?.TOPOLOGY_HOST,
    'topology-service',
    'apiGatewayEnvironment.TOPOLOGY_HOST',
  );
  exact(
    artifact.apiGatewayEnvironment?.TOPOLOGY_PORT,
    '7001',
    'apiGatewayEnvironment.TOPOLOGY_PORT',
  );

  exact(
    artifact.liveChecks?.tenantAOidcDiscovery?.jwksReachable,
    true,
    'liveChecks.tenantAOidcDiscovery.jwksReachable',
  );
  exact(
    artifact.liveChecks?.tenantBOidcDiscovery?.jwksReachable,
    true,
    'liveChecks.tenantBOidcDiscovery.jwksReachable',
  );
  exact(
    artifact.liveChecks?.tenantATokenClaims?.audienceIncludesApi,
    true,
    'liveChecks.tenantATokenClaims.audienceIncludesApi',
  );
  exact(
    artifact.liveChecks?.tenantBTokenClaims?.audienceIncludesApi,
    true,
    'liveChecks.tenantBTokenClaims.audienceIncludesApi',
  );
  exact(
    artifact.liveChecks?.tenantATokenClaims?.tenantDerivedFromIssuer,
    true,
    'liveChecks.tenantATokenClaims.tenantDerivedFromIssuer',
  );
  exact(
    artifact.liveChecks?.tenantBTokenClaims?.tenantDerivedFromIssuer,
    true,
    'liveChecks.tenantBTokenClaims.tenantDerivedFromIssuer',
  );

  for (const key of ['tenantAAlertTypes', 'tenantBAlertTypes']) {
    oneOf(artifact.liveChecks?.[key]?.statusCode, [200, 403, 428], `liveChecks.${key}.statusCode`);
    exact(
      artifact.liveChecks?.[key]?.typedApiGatewayBody,
      true,
      `liveChecks.${key}.typedApiGatewayBody`,
    );
    exact(artifact.liveChecks?.[key]?.notWebHtml404, true, `liveChecks.${key}.notWebHtml404`);
    exact(artifact.liveChecks?.[key]?.notOidc401, true, `liveChecks.${key}.notOidc401`);
  }

  exact(
    artifact.liveChecks?.apiGatewayTopologyRevocationDependency?.revocationCheckNoLongerFails,
    true,
    'liveChecks.apiGatewayTopologyRevocationDependency.revocationCheckNoLongerFails',
  );

  for (const key of [
    'phase9iCheckerTest',
    'phase9iChecker',
    'apiGatewayBuild',
    'contractsCheck',
    'contractsTest',
    'contractsGuardrails',
    'secretHygiene',
    'dockerBuildContext',
    'diffCheck',
    'cachedDiffCheck',
  ]) {
    validation(artifact, key);
  }
}

includesAll(reportSource, REPORT_PATH, requiredReportFragments);
scanForbidden(artifactSource, ARTIFACT_PATH);
scanForbidden(reportSource, REPORT_PATH);

if (errors.length > 0) {
  console.error('Phase 9I public OIDC API audience alignment check FAILED');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9I public OIDC API audience alignment check passed.');
