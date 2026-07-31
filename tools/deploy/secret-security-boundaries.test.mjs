import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const chartPath = path.join(repoRoot, 'deploy/helm/veyviz-hub');
const productValuesPath = path.join(chartPath, 'veyviz-product-premium-shared-cost.yaml');
const tfvarsPath = path.join(
  repoRoot,
  'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
);
const terraformSourcePath = path.join(repoRoot, 'deploy/terraform/modules/tenant-cell/main.tf');
const secretProviderClassesPath = path.join(
  repoRoot,
  'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
);
const secretPrefix = 'veyviz-product-premium-cell-';

const disabledProviderSecrets = [
  'alerts-twilio-auth-token',
  'forensics-processor-bearer-token',
  'reports-summary-llm-api-key',
];

const materializers = {
  'secret-materializer-keycloak': {
    secretName: 'keycloak-runtime-secrets',
    secretProviderClass: 'keycloak-runtime-secret-provider',
    secretSuffixes: [
      'keycloak-admin-username',
      'keycloak-db-username',
      'keycloak-admin-password',
      'keycloak-db-password',
      'keycloak-smtp-password',
      'web-oidc-client-secret',
      'keycloak-api-client-secret',
      'keycloak-bridge-client-secret',
      'keycloak-e2e-client-secret',
      'keycloak-bootstrap-admin-password',
      'keycloak-bootstrap-viewer-password',
      'keycloak-bootstrap-lnpr-denied-password',
    ],
  },
  'secret-materializer-integrations': {
    secretName: 'integration-dispatcher-runtime-secrets',
    secretProviderClass: 'integration-dispatcher-runtime-secret-provider',
    secretSuffixes: [
      'integrations-mongo-uri',
      'integrations-redis-url',
      'integrations-webhook-signing-secret',
      'api-internal-service-token',
      'device-identity-internal-service-token',
    ],
  },
  'secret-materializer-web': {
    secretName: 'web-runtime-secrets',
    secretProviderClass: 'web-runtime-secret-provider',
    secretSuffixes: [
      'web-nextauth-secret',
      'live-video-turn-pass',
      'live-video-turn-static-auth-secret',
    ],
  },
  'secret-materializer-live-video': {
    secretName: 'live-video-runtime-secrets',
    secretProviderClass: 'live-video-runtime-secret-materializer',
    secretSuffixes: [
      'live-video-internal-service-token',
      'live-video-mqtt-password',
      'live-video-processor-ai-bearer-token',
      'live-video-turn-static-auth-secret',
    ],
  },
  'secret-materializer-forensics': {
    secretName: 'forensics-service-secrets-placeholder',
    secretProviderClass: 'forensics-runtime-secret-materializer',
    secretSuffixes: [
      'forensics-db-password',
      'forensics-service-jwt-secret',
      'forensics-service-jwt-secrets',
    ],
  },
};

function terraformLocalSet(source, name) {
  const block = source.match(new RegExp(`\\b${name}\\s*=\\s*toset\\(\\[([\\s\\S]*?)\\]\\)`, 'u'));
  assert.ok(block, `${name} must remain a Terraform set local`);
  return new Set(
    [...block[1].matchAll(/"\$\{local\.secret_prefix\}-([^"]+)"/gu)].map((match) =>
      match[1].replace(secretPrefix, ''),
    ),
  );
}

function findHelm() {
  const candidates = [
    process.env.HELM_BIN,
    'helm',
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'Microsoft',
      'WinGet',
      'Packages',
      'Helm.Helm_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'windows-amd64',
      'helm.exe',
    ),
  ].filter(Boolean);

  for (const candidate of candidates) {
    const probe = childProcess.spawnSync(candidate, ['version', '--short'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    if (probe.status === 0) {
      return candidate;
    }
  }

  throw new Error('helm binary not found; set HELM_BIN or install Helm');
}

function renderMaterializer() {
  const result = childProcess.spawnSync(
    findHelm(),
    [
      'template',
      'veyviz-product',
      chartPath,
      '--namespace',
      'veyviz-product',
      '-f',
      productValuesPath,
      '--show-only',
      'templates/gke-csi-runtime-secret-materializer.yaml',
      '--show-only',
      'templates/gke-csi-runtime-secret-materializer-provider-classes.yaml',
      '--set',
      'imagePolicy.requireDigestImages=false',
    ],
    { cwd: repoRoot, encoding: 'utf8', shell: false },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return yaml.loadAll(result.stdout).filter((document) => document?.kind);
}

function expectedGsaEmail(serviceAccount) {
  const base = `veyviz-${serviceAccount}`.replaceAll('_', '-').slice(0, 23).replace(/-$/u, '');
  const hash = crypto.createHash('sha1').update(serviceAccount).digest('hex').slice(0, 6);
  return `${base}-${hash}@veyviz-product.iam.gserviceaccount.com`;
}

test('operator-owned Terraform secrets are disjoint from random generation', () => {
  const source = fs.readFileSync(terraformSourcePath, 'utf8');
  const operatorOwned = terraformLocalSet(source, 'operator_owned_runtime_secret_names');
  const random = terraformLocalSet(source, 'random_runtime_secret_names');
  const overlap = [...operatorOwned].filter((name) => random.has(name));

  assert.deepEqual(overlap, []);
  assert.match(
    source,
    /check "operator_owned_runtime_secrets_are_not_randomly_generated"[\s\S]*setintersection\(local\.operator_owned_runtime_secret_names, local\.random_runtime_secret_names\)/u,
  );
  for (const secret of disabledProviderSecrets) {
    assert.ok(operatorOwned.has(secret), `${secret} must remain operator-owned when enabled`);
  }
});

test('disabled provider secret shells and dormant IAM grants are absent', () => {
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));
  const productValues = yaml.load(fs.readFileSync(productValuesPath, 'utf8'));
  const secretNames = new Set(tfvars.secret_names);

  assert.equal(productValues.runtimePlaceholders['alerts-twilio-enabled'], 'false');
  assert.equal(productValues.runtimePlaceholders['forensics-processor-enabled'], 'false');
  assert.equal(productValues.runtimePlaceholders['report-summary-llm-enabled'], 'false');

  for (const suffix of disabledProviderSecrets) {
    const secretName = `${secretPrefix}${suffix}`;
    assert.equal(secretNames.has(secretName), false, `${secretName} shell must be absent`);
    assert.equal(
      Object.hasOwn(tfvars.secret_access_bindings, secretName),
      false,
      `${secretName} IAM binding must be absent`,
    );
  }
});

test('each CSI materializer GSA has only its exact Secret Manager grants', () => {
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));

  for (const [serviceAccount, expected] of Object.entries(materializers)) {
    assert.ok(tfvars.workload_service_accounts.includes(serviceAccount));
    const actualSecrets = Object.entries(tfvars.secret_access_bindings)
      .filter(([, readers]) => readers.includes(serviceAccount))
      .map(([secretName]) => secretName)
      .sort();
    const expectedSecrets = expected.secretSuffixes
      .map((suffix) => `${secretPrefix}${suffix}`)
      .sort();
    assert.deepEqual(actualSecrets, expectedSecrets, serviceAccount);
  }
});

test('web workload has exact IAM grants for every directly mounted CSI secret', () => {
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));
  const providerClasses = [];
  yaml.loadAll(fs.readFileSync(secretProviderClassesPath, 'utf8'), (document) => {
    if (document) providerClasses.push(document);
  });
  const provider = providerClasses.find(
    (document) =>
      document.kind === 'SecretProviderClass' &&
      document.metadata?.name === 'web-secret-manager-placeholder',
  );
  assert.ok(provider, 'web-secret-manager-placeholder must exist');

  const mountedSecrets = [
    ...provider.spec.parameters.secrets.matchAll(/\/secrets\/([^/]+)\/versions\//gu),
  ]
    .map((match) => match[1].replace('<secret-prefix>-', secretPrefix))
    .sort();
  const grantedSecrets = Object.entries(tfvars.secret_access_bindings)
    .filter(([, readers]) => readers.includes('web'))
    .map(([secretName]) => secretName)
    .sort();

  assert.deepEqual(grantedSecrets, mountedSecrets);
});

test('rendered materializer uses dedicated per-job RBAC without secret read/list', () => {
  const documents = renderMaterializer();
  const serviceAccounts = documents.filter((document) => document.kind === 'ServiceAccount');
  const roles = documents.filter((document) => document.kind === 'Role');
  const bindings = documents.filter((document) => document.kind === 'RoleBinding');
  const jobs = documents.filter((document) => document.kind === 'Job');
  const providerClasses = documents.filter((document) => document.kind === 'SecretProviderClass');

  assert.equal(serviceAccounts.length, 5);
  assert.equal(roles.length, 5);
  assert.equal(bindings.length, 5);
  assert.equal(jobs.length, 5);
  assert.equal(providerClasses.length, 2);

  for (const [serviceAccount, expected] of Object.entries(materializers)) {
    const account = serviceAccounts.find((document) => document.metadata.name === serviceAccount);
    assert.equal(
      account?.metadata?.annotations?.['iam.gke.io/gcp-service-account'],
      expectedGsaEmail(serviceAccount),
    );

    const job = jobs.find(
      (document) => document.spec.template.spec.serviceAccountName === serviceAccount,
    );
    assert.ok(job, `Job for ${serviceAccount} must render`);
    assert.equal(
      job.spec.template.spec.volumes[0].csi.volumeAttributes.secretProviderClass,
      expected.secretProviderClass,
    );

    const binding = bindings.find((document) => document.subjects?.[0]?.name === serviceAccount);
    assert.ok(binding, `RoleBinding for ${serviceAccount} must render`);
    const role = roles.find((document) => document.metadata.name === binding.roleRef.name);
    assert.ok(role, `Role for ${serviceAccount} must render`);
    assert.deepEqual(role.rules, [
      { apiGroups: [''], resources: ['secrets'], verbs: ['create'] },
      {
        apiGroups: [''],
        resources: ['secrets'],
        resourceNames: [expected.secretName],
        verbs: ['delete'],
      },
    ]);
  }

  for (const serviceAccount of [
    'secret-materializer-live-video',
    'secret-materializer-forensics',
  ]) {
    const expected = materializers[serviceAccount];
    const provider = providerClasses.find(
      (document) => document.metadata.name === expected.secretProviderClass,
    );
    assert.ok(provider, `${expected.secretProviderClass} must render`);
    const mountedSuffixes = [
      ...provider.spec.parameters.secrets.matchAll(/\/secrets\/([^/]+)\/versions\//gu),
    ]
      .map((match) => match[1].replace(secretPrefix, ''))
      .sort();
    assert.deepEqual(mountedSuffixes, [...expected.secretSuffixes].sort(), serviceAccount);
  }
  const grantedVerbs = roles.flatMap((role) => role.rules.flatMap((rule) => rule.verbs));
  assert.equal(grantedVerbs.includes('get'), false);
  assert.equal(grantedVerbs.includes('list'), false);
  assert.equal(
    bindings.some((binding) =>
      ['keycloak', 'integration-dispatcher', 'web', 'mediamtx', 'forensics-service'].includes(
        binding.subjects?.[0]?.name,
      ),
    ),
    false,
  );

  const forensicsJob = jobs.find(
    (job) => job.spec.template.spec.serviceAccountName === 'secret-materializer-forensics',
  );
  assert.doesNotMatch(JSON.stringify(forensicsJob), /FORENSICS_PROCESSOR_BEARER_TOKEN/u);
});
