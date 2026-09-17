import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const chart = 'deploy/helm/veyviz-hub';
const values = [
  '-f',
  `${chart}/values.yaml`,
  '-f',
  `${chart}/veyviz-product-premium-shared-cost.yaml`,
  '--namespace',
  'veyviz-product',
  '--set',
  'imagePolicy.requireDigestImages=false',
];

function render(phase, networkMode) {
  return execFileSync(
    'helm',
    [
      'template',
      'veyviz-product',
      chart,
      ...values,
      '--set-string',
      `mongodb.auth.phase=${phase}`,
      '--set-string',
      `mongodb.networkPolicy.mode=${networkMode}`,
    ],
    { encoding: 'utf8' },
  );
}

function policyDocument(output) {
  return output.slice(output.indexOf('name: mongodb-ingress')).split('---')[0];
}

function selectorPattern(component, name) {
  return new RegExp(
    `app\\.kubernetes\\.io/component: ${component}\\s+app\\.kubernetes\\.io/name: ${name}`,
  );
}

const bootstrapClients = [
  ['mongodb', 'mongodb'],
  ['mongodb', 'mongodb-init'],
  ['mongodb-user-reconcile', 'mongodb-user-reconcile'],
  ['iam', 'iam-service'],
];

const runtimeClients = [
  ['mongodb-authority-proof', 'mongodb-authority-proof'],
  ['mongodb-logical-backup', 'mongodb-logical-backup'],
  ['redis-publisher-lifecycle', 'redis-publisher-lifecycle-service'],
  ['legal', 'legal-service'],
  ['analytics', 'lpr-service'],
  ['alerts', 'alerts-service'],
  ['analytics', 'analytics-service'],
  ['integrations', 'integration-dispatcher'],
  ['platform-core', 'operations-ledger-service'],
  ['recordings', 'recordings-service'],
  ['reports', 'reports-service'],
  ['runtime-config', 'runtime-config-controller'],
  ['platform-core', 'topology-service'],
  ['platform-core', 'mobile-experience-service'],
  ['watchlist', 'watchlist-service'],
  // The fifteenth Mongo authority. It reached the NetworkPolicy and never reached this
  // list, and this file was in no script and no workflow, so the count assertion below
  // sat red for nobody. Same shape as the hardcoded `14` in the authority proof job.
  ['platform-core', 'tenancy-service'],
];

test('greenfield Mongo bootstrap is unauthenticated and admits only bootstrap authorities', () => {
  const output = render('bootstrap', 'closed');
  const policy = policyDocument(output);

  assert.doesNotMatch(output, /--keyFile=\/run\/mongodb-auth\/keyfile/);
  assert.doesNotMatch(output, /\r?\n\s+- --auth\r?\n/);
  for (const [component, name] of bootstrapClients) {
    assert.match(policy, selectorPattern(component, name));
  }
  for (const [component, name] of runtimeClients) {
    assert.doesNotMatch(policy, selectorPattern(component, name));
  }
  assert.equal((policy.match(/- podSelector:/g) || []).length, bootstrapClients.length);
  assert.doesNotMatch(policy, /- podSelector: \{\}/);
});

test('greenfield Mongo enforced state admits exact authenticated clients and proves anonymous denial', () => {
  const output = render('enforced', 'clients');
  const policy = policyDocument(output);
  const proof = readFileSync(`${chart}/templates/mongodb-auth-proof.yaml`, 'utf8');

  assert.match(output, /--keyFile=\/run\/mongodb-auth\/keyfile/);
  assert.match(output, /\r?\n\s+- --auth\r?\n/);
  for (const [component, name] of [...bootstrapClients, ...runtimeClients]) {
    assert.match(policy, selectorPattern(component, name));
  }
  assert.equal(
    (policy.match(/- podSelector:/g) || []).length,
    bootstrapClients.length + runtimeClients.length,
  );
  assert.doesNotMatch(policy, /- podSelector: \{\}/);
  assert.doesNotMatch(
    policy,
    /app\.kubernetes\.io\/name: (web|api-gateway-core|api-gateway-alerts)/,
  );
  assert.match(output, /name: mongodb-authority-proof/);
  assert.match(proof, /anonymous Mongo authority access unexpectedly succeeded/);
  assert.match(proof, /mongo-anonymous-access=denied/);
});

test('disabled Forensics and report LLM features do not mount unavailable provider secrets', () => {
  const output = render('enforced', 'clients');

  assert.doesNotMatch(output, /alerts-twilio-auth-token/);
  assert.doesNotMatch(output, /TWILIO_AUTH_TOKEN/);
  assert.doesNotMatch(output, /forensics-processor-bearer-token/);
  assert.doesNotMatch(output, /FORENSICS_PROCESSOR_BEARER_TOKEN/);
  assert.doesNotMatch(output, /reports-summary-llm-api-key/);
  assert.doesNotMatch(output, /REPORT_SUMMARY_LLM_API_KEY/);
});

test('greenfield orchestrator never re-enters bootstrap from an enforced release', () => {
  const source = readFileSync('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1', 'utf8');

  assert.match(source, /Get-HelmMongoState/);
  assert.match(source, /Phase -eq 'bootstrap'.*NetworkMode -eq 'closed'/s);
  assert.match(source, /Phase -ne 'enforced'/);
  assert.match(source, /refuses unsupported Mongo release state/);
  assert.doesNotMatch(source, /MongoAuthorityPromotion/);
});

test('greenfield Mongo establishes a writable primary before dependent bootstrap hooks', () => {
  const mongoTemplate = readFileSync(`${chart}/templates/mongodb.yaml`, 'utf8');
  const keycloakTemplate = readFileSync(`${chart}/templates/keycloak-prod-bootstrap.yaml`, 'utf8');

  assert.match(mongoTemplate, /name: .*mongodb.*-init[\s\S]*?helm\.sh\/hook-weight.*"10"/);
  assert.match(
    mongoTemplate,
    /name: .*mongodb.*-user-reconcile[\s\S]*?helm\.sh\/hook-weight.*"15"/,
  );
  assert.match(
    keycloakTemplate,
    /name: keycloak-prod-bootstrap[\s\S]*?helm\.sh\/hook-weight.*"20"/,
  );
  assert.match(mongoTemplate, /initialized = rs\.status\(\)\.ok === 1/);
  assert.match(mongoTemplate, /result\.ok !== 1/);
  assert.match(mongoTemplate, /db\.hello\(\)\.isWritablePrimary/);
  assert.doesNotMatch(mongoTemplate, /try \{\s*rs\.status\(\)\.ok\s*\}/);
});

test('greenfield IAM seeds the global permission catalog before tenant roles and bindings', () => {
  const ownerTemplate = readFileSync(`${chart}/templates/extracted-owner-services.yaml`, 'utf8');
  const keycloakTemplate = readFileSync(`${chart}/templates/keycloak-prod-bootstrap.yaml`, 'utf8');

  assert.match(
    ownerTemplate,
    /name: iam-service-config[\s\S]*?IAM_CATALOG_GOVERNANCE_TENANT: "platform"[\s\S]*?IAM_CATALOG_MUTATION_ENABLED: "true"/,
  );

  assert.match(ownerTemplate, /checksum\.veyviz\.com\/iam-catalog-governance: v2/);

  const catalogSeed = keycloakTemplate.indexOf("tenantId: 'platform'");
  const tenantBootstrap = keycloakTemplate.indexOf('tenantId: realm', catalogSeed);
  assert.ok(catalogSeed > 0, 'global IAM permission catalog seed is missing');
  assert.ok(tenantBootstrap > catalogSeed, 'tenant roles must be created after the catalog seed');

  const catalogRequest = keycloakTemplate.slice(catalogSeed, tenantBootstrap);
  assert.match(catalogRequest, /permissions: permissions\.map\(permissionInput\)/);
  assert.match(catalogRequest, /roles: \[\]/);
  assert.match(catalogRequest, /bindings: \[\]/);

  const tenantRequest = keycloakTemplate.slice(
    tenantBootstrap,
    keycloakTemplate.indexOf('}, [200, 201]);', tenantBootstrap),
  );
  assert.match(tenantRequest, /permissions: \[\]/);
  assert.match(tenantRequest, /roles,/);
  assert.match(tenantRequest, /bindings,/);
});
