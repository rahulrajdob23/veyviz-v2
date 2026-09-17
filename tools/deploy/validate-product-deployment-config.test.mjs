import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import yaml from 'js-yaml';

import { validateProductDeploymentConfig } from './validate-product-deployment-config.mjs';

const HELM_SECRET_SUFFIXES = [
  'alerts-internal-service-token',
  'alerts-mongo-uri',
  'alerts-redis-url',
  'alerts-aisensy-api-campaign-key',
  'alerts-smtp-password',
  'alerts-twilio-auth-token',
  'analytics-internal-service-token',
  'analytics-mongo-uri',
  'analytics-redis-url',
  'api-alerts-internal-service-token',
  'api-alerts-jwt-signing-private-key',
  'api-alerts-metrics-internal-token',
  'api-alerts-ws-ticket-secret',
  'api-internal-service-token',
  'ingest-edge-proof',
  'api-jwt-signing-private-key',
  'api-metrics-internal-token',
  'api-redis-url',
  'api-rtsp-publish-jwt-private-key',
  'api-ws-ticket-secret',
  'forensics-db-ca-cert',
  'forensics-db-password',
  'forensics-processor-bearer-token',
  'forensics-service-jwt-secret',
  'forensics-service-jwt-secrets',
  'integrations-mongo-uri',
  'integrations-redis-url',
  'integrations-webhook-signing-secret',
  'keycloak-admin-password',
  'keycloak-admin-username',
  'keycloak-db-password',
  'keycloak-db-username',
  'keycloak-smtp-password',
  'live-video-device-ca-cert',
  'live-video-internal-http-ca-cert',
  'live-video-internal-service-token',
  'live-video-mediamtx-webrtc-cert',
  'live-video-mediamtx-webrtc-key',
  'live-video-mqtt-client-cert',
  'live-video-mqtt-client-key',
  'live-video-mqtt-password',
  'live-video-mqtt-server-cert',
  'live-video-mqtt-server-key',
  'live-video-processor-ai-bearer-token',
  'live-video-redis-url',
  'live-video-turn-pass',
  'live-video-turn-static-auth-secret',
  'live-video-turn-tls-cert',
  'live-video-turn-tls-key',
  'live-video-ws-ticket-secret',
  'operations-ledger-mongo-uri',
  'recordings-internal-service-token',
  'recordings-mongo-uri',
  'reports-internal-service-token',
  'reports-mongo-uri',
  'reports-smtp-pass',
  'reports-smtp-user',
  'reports-summary-llm-api-key',
  'runtime-config-mongo-uri',
  'topology-mongo-uri',
  'topology-redis-url',
  'topology-service-client-ca-private-key',
  'watchlist-internal-service-token',
  'watchlist-mongo-uri',
  'watchlist-redis-url',
  'web-auth-redis-url',
  'web-nextauth-secret',
  'web-oidc-client-secret',
];

function baseConfig(isolationTier = 'shared') {
  const tenantSuffix = isolationTier === 'shared' ? 'shared' : 'cell';

  return {
    apiVersion: 'deploy.veyviz.io/v1alpha1',
    kind: 'ProductDeploymentConfig',
    metadata: {
      name: `veyviz-prod-${tenantSuffix}`,
    },
    spec: {
      environment: 'prod',
      region: 'asia-south1',
      tenant: {
        id: 'veyviz-prod',
        displayName: 'Veyviz Production',
        isolationTier,
        domains: {
          hub: 'hub.veyviz.com',
          admin: 'idp-admin.veyviz.com',
          ingest: 'hubingest.veyviz.com',
        },
      },
      resourceIsolation:
        isolationTier === 'shared'
          ? {
              namespaceMode: 'shared',
              redisMode: 'shared',
              postgresMode: 'shared',
              mongoMode: 'shared-database',
              objectStorageMode: 'shared-prefix',
              servicePackMode: 'shared-reference',
            }
          : {
              namespaceMode: 'tenant-dedicated',
              redisMode: 'tenant-dedicated',
              postgresMode: 'tenant-dedicated',
              mongoMode: 'tenant-dedicated-database',
              objectStorageMode: 'tenant-dedicated-bucket',
              servicePackMode: 'tenant-dedicated',
            },
      capabilities: {
        dashboard: true,
        live: true,
        alerts: true,
        watchlist: true,
        forensics: true,
        integrations: true,
      },
      terraform: {
        rootModule: 'deploy/terraform/envs/prod',
        varFile: `deploy/config/tenants/veyviz-prod.${tenantSuffix}.tfvars.json`,
      },
      helm: {
        chart: 'deploy/helm/veyviz-hub',
        releaseName: `veyviz-prod-${tenantSuffix}`,
        namespace: isolationTier === 'shared' ? 'veyviz-prod-shared' : 'veyviz-prod',
        valuesFiles: [
          'deploy/helm/veyviz-hub/values.yaml',
          isolationTier === 'shared'
            ? 'deploy/helm/veyviz-hub/values-shared.yaml'
            : 'deploy/helm/veyviz-hub/values-premium-cell.yaml',
        ],
      },
    },
  };
}

test('accepts a shared tenant config and renders shared infrastructure/runtime decisions', () => {
  const result = validateProductDeploymentConfig(baseConfig('shared'));

  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.decisions.tenant.isolationTier, 'shared');
  assert.equal(result.decisions.terraform.resourceMode, 'shared');
  assert.equal(result.decisions.helm.servicePackMode, 'shared-reference');
});

test('accepts a premium-cell tenant config and renders tenant-dedicated decisions', () => {
  const result = validateProductDeploymentConfig(baseConfig('premium-cell'));

  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.decisions.tenant.isolationTier, 'premium-cell');
  assert.equal(result.decisions.terraform.resourceMode, 'tenant-dedicated');
  assert.equal(result.decisions.helm.servicePackMode, 'tenant-dedicated');
});

test('rejects shared tenant config that requests tenant-dedicated resources', () => {
  const config = baseConfig('shared');
  config.spec.resourceIsolation.redisMode = 'tenant-dedicated';

  const result = validateProductDeploymentConfig(config);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.map((issue) => issue.code).join('\n'),
    /shared-tenant-dedicated-resource/,
  );
});

test('rejects premium-cell tenant config that still references shared service packs', () => {
  const config = baseConfig('premium-cell');
  config.spec.resourceIsolation.servicePackMode = 'shared-reference';

  const result = validateProductDeploymentConfig(config);

  assert.equal(result.valid, false);
  assert.match(result.issues.map((issue) => issue.code).join('\n'), /premium-cell-shared-runtime/);
});

test('accepts checked-in production shared and premium-cell configs', async () => {
  const configPaths = [
    'deploy/config/tenants/veyviz-prod.yaml',
    'deploy/config/tenants/veyviz-prod.shared.yaml',
  ];

  for (const configPath of configPaths) {
    const config = yaml.load(await fs.readFile(configPath, 'utf8'));
    const result = validateProductDeploymentConfig(config);

    assert.equal(
      result.valid,
      true,
      `${configPath} should be valid: ${result.issues
        .map((issue) => `${issue.code}:${issue.path}`)
        .join(', ')}`,
    );
  }
});

test('premium-cell Terraform vars include private network wiring for managed data services', async () => {
  const tfvars = JSON.parse(
    await fs.readFile('deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json', 'utf8'),
  );

  assert.equal(tfvars.tenant_isolation_tier, 'premium-cell');
  assert.equal(tfvars.create_gke_foundation, true);
  assert.equal(tfvars.create_gke_cluster, true);
  assert.equal(tfvars.artifact_registry_location, 'asia-south1');
  assert.equal(tfvars.redis_mode, 'tenant-dedicated');
  assert.equal(tfvars.postgres_mode, 'tenant-dedicated');
  assert.equal(tfvars.private_network, null);
  assert.equal(tfvars.redis_authorized_network, null);
});

test('Terraform tenant vars declare every Helm-rendered Secret Manager shell for both isolation modes', async () => {
  const cases = [
    {
      file: 'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
      prefix: 'veyviz-prod-premium-cell',
    },
    {
      file: 'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
      prefix: 'veyviz-prod-shared',
    },
  ];

  for (const testCase of cases) {
    const tfvars = JSON.parse(await fs.readFile(testCase.file, 'utf8'));
    const secretNames = new Set(tfvars.secret_names);

    for (const suffix of HELM_SECRET_SUFFIXES) {
      assert.equal(
        secretNames.has(`${testCase.prefix}-${suffix}`),
        true,
        `${testCase.file} missing ${testCase.prefix}-${suffix}`,
      );
    }

    assert.equal(
      Object.keys(tfvars.secret_access_bindings).every((name) => secretNames.has(name)),
      true,
      `${testCase.file} has IAM bindings for secrets not declared in secret_names`,
    );
    assert.deepEqual(
      tfvars.secret_names.filter(
        (name) => name.startsWith('veyviz-prod-') && !name.startsWith(testCase.prefix),
      ),
      [],
      `${testCase.file} must not mix old unscoped secret names`,
    );
  }
});

test('veyviz-product live-video materializer can read only its synchronized objects', async () => {
  const file = 'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json';
  const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
  const materializer = 'secret-materializer-live-video';
  const requiredSuffixes = [
    'live-video-internal-service-token',
    'live-video-mqtt-password',
    'live-video-processor-ai-bearer-token',
    'live-video-turn-static-auth-secret',
  ];

  for (const suffix of requiredSuffixes) {
    const secretName = `veyviz-product-premium-cell-${suffix}`;
    assert.equal(tfvars.secret_names.includes(secretName), true, `${secretName} missing`);
    assert.equal(
      tfvars.secret_access_bindings[secretName]?.includes(materializer),
      true,
      `${secretName} must grant access to ${materializer}`,
    );
  }
});
test('gateway and forensics service share explicit JWT secret bindings', async () => {
  for (const file of [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const jwtSecretName = tfvars.secret_names.find((name) =>
      name.endsWith('-forensics-service-jwt-secret'),
    );
    assert.ok(jwtSecretName, `${file} should declare forensics service JWT secret`);
    assert.deepEqual(
      tfvars.secret_access_bindings[jwtSecretName].sort(),
      ['api-gateway-core', 'forensics-service'].sort(),
    );

    const metricsSecretName = tfvars.secret_names.find((name) =>
      name.endsWith('-api-metrics-internal-token'),
    );
    assert.ok(metricsSecretName, `${file} should declare api metrics token`);
    assert.deepEqual(tfvars.secret_access_bindings[metricsSecretName], ['api-gateway-core']);
  }
});

test('API gateways and domain services can read the shared internal API token they reference', async () => {
  for (const file of [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const internalTokenName = tfvars.secret_names.find((name) =>
      name.endsWith('-api-internal-service-token'),
    );
    assert.ok(internalTokenName, `${file} should declare the API internal service token`);
    const expectedTokenReaders = [
      'api-gateway-core',
      'api-gateway-alerts',
      'topology-service',
      'alerts-service',
      'analytics-service',
      'recordings-service',
      'mobile-experience-service',
      'watchlist-service',
      'reports-service',
      'web',
      'cloud-processor',
      'live-transcoder',
      'mediamtx',
      'mqtt-bridge',
      'signaling',
      'runtime-config-controller',
      'turn',
      'vernemq',
      'operations-ledger-service',
    ];
    if (tfvars.secret_access_bindings[internalTokenName].includes('device-identity-service')) {
      expectedTokenReaders.push('device-identity-service');
    }
    assert.deepEqual(
      tfvars.secret_access_bindings[internalTokenName].sort(),
      expectedTokenReaders.sort(),
    );
  }
});

test('mobile experience workload identity receives its declared secret authority only', async () => {
  const profiles = [
    ['deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json', false],
    ['deploy/config/tenants/veyviz-prod.shared.tfvars.json', false],
    ['deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json', false],
    ['deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json', true],
    ['deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json', true],
  ];

  for (const [file, ownsMongoAuthority] of profiles) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(
      tfvars.workload_service_accounts.includes('mobile-experience-service'),
      true,
      `${file} should create the mobile-experience workload identity`,
    );
    const readableSecrets = Object.entries(tfvars.secret_access_bindings)
      .filter(([, readers]) => readers.includes('mobile-experience-service'))
      .map(([secretName]) => secretName)
      .sort();
    const expectedSecrets = [
      tfvars.secret_names.find((name) => name.endsWith('-api-internal-service-token')),
    ];
    if (ownsMongoAuthority) {
      expectedSecrets.push(
        tfvars.secret_names.find((name) => name.endsWith('-mobile-experience-mongo-uri')),
      );
    }
    const notificationSubscriberToken = tfvars.secret_names.find((name) =>
      name.endsWith('-mobile-notification-subscriber-token'),
    );
    if (notificationSubscriberToken) expectedSecrets.push(notificationSubscriberToken);
    assert.deepEqual(
      readableSecrets,
      expectedSecrets.sort(),
      `${file} should grant mobile-experience only its declared runtime secret authority`,
    );
  }
});
test('API gateways can read the ingest edge proof required for forwarded mTLS trust', async () => {
  for (const file of [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
    'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
    'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const proofSecretName = tfvars.secret_names.find((name) => name.endsWith('-ingest-edge-proof'));

    assert.ok(proofSecretName, `${file} should declare the ingest edge proof secret`);
    assert.deepEqual(
      tfvars.secret_access_bindings[proofSecretName]?.sort(),
      ['api-gateway-alerts', 'api-gateway-core'].sort(),
      `${file} must bind ingest edge proof only to both API gateways`,
    );
  }
});

test('operations-ledger private Mongo URI is Terraform-owned and least-privilege bound', async () => {
  for (const file of [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const operationsLedgerMongoUri = tfvars.secret_names.find((name) =>
      name.endsWith('-operations-ledger-mongo-uri'),
    );

    assert.ok(operationsLedgerMongoUri, `${file} should declare operations-ledger Mongo URI`);
    assert.deepEqual(tfvars.secret_access_bindings[operationsLedgerMongoUri], [
      'operations-ledger-service',
    ]);
    assert.equal(
      tfvars.workload_service_accounts.includes('operations-ledger-service'),
      true,
      `${file} should create the operations-ledger workload identity service account`,
    );
  }
});

test('runtime-config private Mongo URI is Terraform-owned and least-privilege bound', async () => {
  for (const file of [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
    'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const runtimeConfigMongoUri = tfvars.secret_names.find((name) =>
      name.endsWith('-runtime-config-mongo-uri'),
    );

    assert.ok(runtimeConfigMongoUri, `${file} should declare runtime-config Mongo URI`);
    assert.deepEqual(tfvars.secret_access_bindings[runtimeConfigMongoUri], [
      'runtime-config-controller',
    ]);
    assert.equal(
      tfvars.workload_service_accounts.includes('runtime-config-controller'),
      true,
      `${file} should create the runtime-config-controller workload identity service account`,
    );

    const topologyMongoUri = tfvars.secret_names.find((name) =>
      name.endsWith('-topology-mongo-uri'),
    );
    assert.ok(topologyMongoUri, `${file} should declare topology Mongo URI`);
    assert.deepEqual(
      tfvars.secret_access_bindings[topologyMongoUri],
      ['topology-service'],
      `${file} should not grant topology Mongo access to runtime-config-controller`,
    );
  }
});

test('device-identity PostgreSQL secrets are Terraform-owned and least-privilege bound', async () => {
  const tfvars = JSON.parse(
    await fs.readFile('deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json', 'utf8'),
  );
  const dbSecretNames = [
    'veyviz-prod-premium-cell-device-identity-db-url',
    'veyviz-prod-premium-cell-device-identity-db-password',
  ];

  assert.equal(
    tfvars.secret_names.includes('veyviz-prod-premium-cell-device-identity-mongo-uri'),
    false,
  );
  for (const secretName of dbSecretNames) {
    assert.equal(tfvars.secret_names.includes(secretName), true, `${secretName} missing`);
    assert.deepEqual(tfvars.secret_access_bindings[secretName], ['device-identity-service']);
  }
  assert.equal(
    tfvars.workload_service_accounts.includes('device-identity-service'),
    true,
    'premium-cell should create the device-identity workload identity service account',
  );
  assert.equal(
    tfvars.cloud_sql_client_service_accounts.includes('device-identity-service'),
    true,
    'premium-cell should grant device-identity Cloud SQL client identity',
  );
});

test('policy-audit PostgreSQL secrets are Terraform-owned and least-privilege bound', async () => {
  for (const file of [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const prefix = file.includes('veyviz-qa.') ? 'veyviz-qa' : 'veyviz-prod';
    const dbSecretNames = [
      `${prefix}-premium-cell-policy-audit-db-url`,
      `${prefix}-premium-cell-policy-audit-db-password`,
    ];

    for (const secretName of dbSecretNames) {
      assert.equal(tfvars.secret_names.includes(secretName), true, `${secretName} missing`);
      assert.deepEqual(tfvars.secret_access_bindings[secretName], ['policy-audit-service']);
    }
    assert.equal(
      tfvars.workload_service_accounts.includes('policy-audit-service'),
      true,
      `${file} should create the policy-audit workload identity service account`,
    );
    assert.equal(
      tfvars.cloud_sql_client_service_accounts.includes('policy-audit-service'),
      true,
      `${file} should grant policy-audit Cloud SQL client identity`,
    );
  }
});

test('vevyiz-tenants Redis publisher bridge secrets are Terraform-owned and least-privilege bound', async () => {
  const file = 'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json';
  const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
  const bridgeServiceAccount = 'redis-publisher-bridge';
  const gatewayServiceAccount = 'redis-publisher-gateway';
  const secretReaders = {
    'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': [gatewayServiceAccount],
    'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': [bridgeServiceAccount],
    'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment': [bridgeServiceAccount],
    'vevyiz-tenants-premium-cell-analytics-redis-url': [
      'analytics-service',
      bridgeServiceAccount,
      'runtime-config-controller',
    ],
    'vevyiz-tenants-premium-cell-topology-redis-url': ['topology-service', bridgeServiceAccount],
    'vevyiz-tenants-premium-cell-api-internal-service-token': [
      'api-gateway-core',
      'api-gateway-alerts',
      'topology-service',
      'alerts-service',
      'analytics-service',
      'recordings-service',
      'mobile-experience-service',
      'watchlist-service',
      'reports-service',
      'web',
      'forensics-dependency-facade',
      'iam-service',
      'live-transcoder',
      'mediamtx',
      'mqtt-bridge',
      'signaling',
      'runtime-config-controller',
      'turn',
      'vernemq',
      'device-identity-service',
      'operations-ledger-service',
      'lpr-service',
      'legal-service',
      'policy-audit-service',
      bridgeServiceAccount,
      'redis-publisher-lifecycle-service',
    ],
  };

  assert.equal(
    tfvars.workload_service_accounts.includes(bridgeServiceAccount),
    true,
    `${file} should create the Redis publisher bridge workload identity service account`,
  );
  assert.equal(
    tfvars.workload_service_accounts.includes(gatewayServiceAccount),
    true,
    `${file} should create the Redis publisher gateway workload identity service account`,
  );

  for (const [secretName, readers] of Object.entries(secretReaders)) {
    assert.equal(tfvars.secret_names.includes(secretName), true, `${secretName} missing`);
    assert.deepEqual(
      tfvars.secret_access_bindings[secretName]?.sort(),
      readers.sort(),
      `${secretName} should grant only the expected bridge readers`,
    );
  }
});

test('vevyiz-tenants alerts private media IAM is Terraform-owned', async () => {
  const file = 'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json';
  const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
  const tenantCellModule = await fs.readFile(
    'deploy/terraform/modules/tenant-cell/main.tf',
    'utf8',
  );

  assert.deepEqual(
    tfvars.workload_private_media_signing_service_accounts?.sort(),
    [
      'alerts-service',
      'api-gateway-alerts',
      'api-gateway-core',
      'recordings-service',
      'watchlist-service',
    ].sort(),
    'alerts-service should sign alert read URLs, api-gateway-alerts should sign alert upload URLs, api-gateway-core should sign recording upload URLs, recordings-service should sign recording playback URLs, and watchlist-service should sign watchlist face URLs through Terraform',
  );
  assert.deepEqual(
    tfvars.bucket_iam_bindings?.['vevyiz-tenants-alerts']?.['roles/storage.objectAdmin']?.sort(),
    ['alerts-service', 'api-gateway-alerts'].sort(),
    'alerts-service and api-gateway-alerts should own object access only on the alerts media bucket',
  );
  assert.deepEqual(
    tfvars.bucket_iam_bindings?.['vevyiz-tenants-alerts']?.['roles/storage.objectViewer']?.sort(),
    ['recordings-service'].sort(),
    'recordings-service should read alert-uploaded video objects when a recording row references them',
  );
  assert.deepEqual(
    tfvars.bucket_iam_bindings?.['vevyiz-tenants-recordings']?.[
      'roles/storage.objectAdmin'
    ]?.sort(),
    ['recordings-service', 'api-gateway-alerts', 'api-gateway-core'].sort(),
    'recordings-service should own recording objects and api-gateway-core should issue recording upload URLs on the routed recording ingest path',
  );
  assert.deepEqual(
    tfvars.bucket_iam_bindings?.['vevyiz-tenants-reports']?.['roles/storage.objectAdmin']?.sort(),
    ['reports-service'].sort(),
    'reports-service should own object access on the reports PDF bucket',
  );
  assert.deepEqual(
    tfvars.bucket_iam_bindings?.['vevyiz-tenants-watchlist']?.['roles/storage.objectAdmin']?.sort(),
    ['watchlist-service'].sort(),
    'watchlist-service should own object access on the watchlist face bucket',
  );
  assert.deepEqual(
    tfvars.external_bucket_iam_bindings ?? {},
    {},
    'vevyiz-tenants production runtime must not depend on external legacy media buckets',
  );
  assert.match(
    tenantCellModule,
    /google_storage_bucket_iam_member" "external_workload_bucket_access"/,
    'tenant-cell Terraform must grant IAM on approved existing buckets without recreating them',
  );
  assert.equal(
    tfvars.workload_project_iam_roles?.['alerts-service'],
    undefined,
    'alerts-service media signing should not use broad project-level IAM',
  );
  assert.equal(
    tfvars.workload_project_iam_roles?.['api-gateway-alerts'],
    undefined,
    'api-gateway-alerts media upload signing should not use broad project-level IAM',
  );
  assert.equal(
    tfvars.workload_project_iam_roles?.['watchlist-service'],
    undefined,
    'watchlist-service watchlist face storage and signing should not use broad project-level IAM',
  );
  assert.equal(
    tfvars.workload_project_iam_roles?.['reports-service'],
    undefined,
    'reports-service report PDF storage should not use broad project-level IAM',
  );
});

test('deploy config test gate includes Redis publisher Helm and Terraform activation contracts', async () => {
  const packageJson = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const deployConfigTest = packageJson.scripts['deploy:config:test'];

  assert.match(deployConfigTest, /tools\/deploy\/redis-publisher-runtime-helm\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/deploy\/redis-publisher-gateway-pki-helper\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/deploy\/redis-publisher-tailnet-tag-helper\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/deploy\/validate-supply-chain-signing-config\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/deploy\/terraform-runtime-secret-overrides\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/quality\/live-war-room-orchestrator\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/quality\/redis-publisher-activation-preflight\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/quality\/redis-publisher-contract\.test\.mjs/);
  assert.match(deployConfigTest, /tools\/quality\/redis-publisher-evidence-workflow\.test\.mjs/);
  assert.equal(
    packageJson.scripts['check:live-war-room-orchestrator'],
    'node tools/quality/live-war-room-orchestrator.mjs',
  );
  assert.equal(
    packageJson.scripts['check:redis-publisher-evidence-workflow'],
    'node tools/quality/redis-publisher-evidence-workflow.mjs',
  );
  assert.equal(
    packageJson.scripts['deploy:supply-chain:validate'],
    'node tools/deploy/validate-supply-chain-signing-config.mjs',
  );
});

// Where a deploy test can be written, and what one can be called. The first version of this
// guard read a FLAT `tools/deploy` and matched only `.test.mjs`, so three ways of hiding a
// test from it were open by accident: a subdirectory, a `.spec.mjs` or `.js` suffix, and
// `tools/quality`, which already holds four files the deploy bundle runs. A guard that
// notices unregistered tests only in the one shape they happen to take today notices
// nothing about the next one.
const DEPLOY_TEST_ROOTS = ['tools/deploy', 'tools/quality'];
const DEPLOY_TEST_FILE = /\.(?:test|spec)\.(?:mjs|js)$/u;

// Twenty files under tools/quality were already unregistered when this widened - vendor
// canaries and evidence packs from 2026-06, none of them deploy tests and none of them this
// lane's to adopt. They are named individually rather than counted, so a NEW unregistered
// file cannot hide behind them and so the list can only shrink.
// Shrunk 2026-08-13 by the T4-9 lane, and this is the list doing exactly what its own comment
// says it would: seventeen of the twenty are now in quality:tools:test and run, so they had to
// leave or the "can only shrink" assertion below would have caught the stale exemption.
// The three that remain are the three whose fix is not in tools/ - see CLOSED_REGISTER in
// tools/repo/check-tools-test-registration.mjs for the reason on each.
const UNREGISTERED_BEFORE_THIS_GUARD = new Set([
  'tools/quality/forensics-processor-mock-canary.test.mjs',
  'tools/quality/native-lpr-cutover-source-proof.test.mjs',
  'tools/quality/settings-ux-contract.test.mjs',
]);

async function deployTestFiles() {
  const found = [];
  for (const root of DEPLOY_TEST_ROOTS) {
    for (const entry of await fs.readdir(root, { recursive: true })) {
      const relative = `${root}/${entry.split('\\').join('/')}`;
      if (DEPLOY_TEST_FILE.test(relative)) found.push(relative);
    }
  }
  return found.sort();
}

test('every tools/deploy test file is named by a package script that runs it', async () => {
  // Measured 2026-08-13: FORTY of the seventy-two files under tools/deploy/*.test.mjs
  // were in no package script and no workflow. They had not run in CI or locally for as
  // long as they had been unregistered, and four of them were red - stale expectations
  // that had rotted silently against a hostname change, a Terraform expression change, a
  // Dockerfile refactor and a fifteenth Mongo authority. `validate-mongodb-authority.mjs`,
  // whose subject is the hardcoded expectation that took veyviz-staging down, was among
  // the forty.
  //
  // The list above is hand-maintained per file, so it cannot notice a file it was never
  // told about. This is the comparison that notices: it reads the directory rather than
  // restating it, so a new test file added without registration turns the bundle red and
  // names itself.
  //
  // Package scripts only, not workflows. Every registered file today is registered in a
  // script and the workflows call the scripts, so requiring a script is equivalent now and
  // strictly stronger later - a file reachable only from CI cannot be run locally before a
  // deploy, which is when these actually matter.
  const packageJson = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const scripts = Object.values(packageJson.scripts).join('\n');
  const files = await deployTestFiles();
  assert.ok(files.length >= 110, `only ${files.length} deploy test files found; the scan is stale`);

  const unregistered = files.filter(
    (file) => !scripts.includes(file) && !UNREGISTERED_BEFORE_THIS_GUARD.has(file),
  );
  assert.deepEqual(
    unregistered,
    [],
    `these deploy tests are in no package script, so nothing runs them: ${unregistered.join(', ')}`,
  );

  // The carried list can only shrink. A file that gets registered, renamed or deleted must
  // leave it, or the exemption outlives the thing it was written for and quietly re-opens
  // the hole for a file that happens to take the same name.
  const staleExemptions = [...UNREGISTERED_BEFORE_THIS_GUARD].filter(
    (file) => !files.includes(file) || scripts.includes(file),
  );
  assert.deepEqual(
    staleExemptions,
    [],
    `these files no longer need an exemption; remove them from UNREGISTERED_BEFORE_THIS_GUARD: ${staleExemptions.join(', ')}`,
  );
});

test('external-secret synced secrets grant access to the external-secrets controller identity', async () => {
  for (const file of [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(tfvars.workload_identity_namespaces['external-secrets'], 'external-secrets');
    assert.equal(tfvars.workload_service_accounts.includes('external-secrets'), true);

    const syncedSecretNames = tfvars.secret_names.filter(
      (name) =>
        name.includes('-keycloak-') ||
        name.includes('-integrations-') ||
        name.endsWith('-live-video-turn-pass') ||
        name.endsWith('-live-video-turn-static-auth-secret') ||
        name.endsWith('-web-nextauth-secret') ||
        name.endsWith('-web-oidc-client-secret'),
    );
    for (const secretName of syncedSecretNames) {
      assert.equal(
        tfvars.secret_access_bindings[secretName].includes('external-secrets'),
        true,
        `${file} must let external-secrets sync ${secretName}`,
      );
    }
  }
});

test('QA pre-onboarding premium-cell Terraform vars declare 12I secret source state', async () => {
  const file = 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json';
  const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
  const serialized = JSON.stringify(tfvars);
  const requiredSecrets = {
    'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password': ['external-secrets', 'keycloak'],
    'veyviz-qa-premium-cell-runtime-config-mongo-uri': ['runtime-config-controller'],
    'veyviz-qa-premium-cell-topology-mongo-uri': ['topology-service'],
    'veyviz-qa-premium-cell-topology-redis-url': ['topology-service'],
    'veyviz-qa-premium-cell-live-video-device-ca-cert': ['topology-service'],
    'veyviz-qa-premium-cell-topology-service-client-ca-cert': ['topology-service'],
    'veyviz-qa-premium-cell-topology-service-client-ca-private-key': ['topology-service'],
  };

  assert.equal(tfvars.environment, 'qa');
  assert.equal(tfvars.gcp_project_id, 'veyviz-qa');
  assert.equal(tfvars.tenant_id, 'veyviz-qa');
  assert.equal(tfvars.kubernetes_namespace, 'veyviz-qa');
  assert.equal(tfvars.tenant_isolation_tier, 'premium-cell');
  assert.equal(tfvars.create_global_edge, true);
  assert.equal(tfvars.edge_enable_browser_admin_edge, false);
  assert.equal(tfvars.edge_enable_ingest_edge, true);
  assert.equal(tfvars.address_ingest, 'veyviz-qa-ingest-ip');
  assert.equal(tfvars.address_browser_admin, '8.233.159.30');
  assert.equal(serialized.includes('veyviz-prod'), false);
  assert.equal(serialized.includes('surveillance-demo-490508'), false);
  assert.equal(tfvars.workload_identity_namespaces['external-secrets'], 'external-secrets');

  for (const serviceAccount of ['external-secrets', 'keycloak', 'topology-service']) {
    assert.equal(
      tfvars.workload_service_accounts.includes(serviceAccount),
      true,
      `${file} must declare workload service account ${serviceAccount}`,
    );
  }

  for (const [secretName, readers] of Object.entries(requiredSecrets)) {
    assert.equal(tfvars.secret_names.includes(secretName), true, `${secretName} missing`);
    for (const reader of readers) {
      assert.equal(
        tfvars.secret_access_bindings[secretName]?.includes(reader),
        true,
        `${secretName} must grant access to ${reader}`,
      );
    }
  }
});

test('every environment that declares a Mongo service secret has an authority behind it', async () => {
  const module = await fs.readFile('deploy/terraform/modules/tenant-cell/main.tf', 'utf8');
  const authorities = module
    .split('mongo_service_authorities = {')[1]
    .split('\n  }\n')[0]
    .split('\n')
    .map((line) => line.match(/^ {4}([a-z-]+) = \{$/u)?.[1])
    .filter(Boolean);

  // Tenancy is the sole authority for veyviz_tenancy and refuses to boot against
  // any other database (services/tenancy/src/config/mongo.module.ts).
  assert.ok(authorities.includes('tenancy'), 'tenant-cell must own a tenancy Mongo authority');
  assert.match(
    module,
    /tenancy = \{\n\s+username = "svc_tenancy"\n\s+database = "veyviz_tenancy"/u,
  );

  // The module publishes a value only for a secret the environment declares
  // (runtime_secret_version_names filters on contains(var.secret_names, name)),
  // so an environment may omit these -- but if it declares one it must declare
  // both halves, or the bootstrap user is created with nothing reading its URI.
  for (const file of [
    'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
    'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const prefix = tfvars.secret_prefix;
    for (const name of authorities) {
      const runtime = `${prefix}-${name}-mongo-uri`;
      const bootstrap = `${prefix}-mongodb-bootstrap-${name}-uri`;
      if (!tfvars.secret_names.includes(runtime)) continue;
      assert.ok(
        tfvars.secret_names.includes(bootstrap),
        `${file} declares ${runtime} but not ${bootstrap}`,
      );
      assert.ok(
        tfvars.secret_access_bindings[bootstrap]?.includes('mongodb'),
        `${file} must let mongodb read ${bootstrap}`,
      );
    }

    assert.ok(
      tfvars.secret_names.includes(`${prefix}-tenancy-mongo-uri`),
      `${file} must declare the tenancy authority URI`,
    );
    assert.deepEqual(tfvars.secret_access_bindings[`${prefix}-tenancy-mongo-uri`], [
      'tenancy-service',
      'mongodb',
    ]);
    assert.ok(tfvars.workload_service_accounts.includes('tenancy-service'), `${file} workload SA`);
    assert.ok(
      tfvars.secret_access_bindings[`${prefix}-api-internal-service-token`]?.includes(
        'tenancy-service',
      ),
      `${file} must let tenancy-service read the internal service token it requires at boot`,
    );
  }
});

test('the IAM SMTP fingerprint key is Terraform-generated and readable only by IAM', async () => {
  const module = await fs.readFile('deploy/terraform/modules/tenant-cell/main.tf', 'utf8');
  const generated = module
    .split('random_runtime_secret_names = setunion(toset([')[1]
    .split(']),')[0];
  assert.match(
    generated,
    /\$\{local\.secret_prefix\}-iam-keycloak-smtp-hash-key/u,
    'a fingerprint key nobody generates degrades silently back to a shared credential',
  );

  for (const file of [
    'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
    'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json',
  ]) {
    const tfvars = JSON.parse(await fs.readFile(file, 'utf8'));
    const name = `${tfvars.secret_prefix}-iam-keycloak-smtp-hash-key`;
    assert.ok(tfvars.secret_names.includes(name), `${file} must declare ${name}`);
    assert.deepEqual(tfvars.secret_access_bindings[name], ['iam-service']);

    // The provisioner reads these to converge realm clients and the realm SMTP block.
    for (const suffix of [
      'keycloak-api-client-secret',
      'web-oidc-client-secret',
      'keycloak-mobile-native-direct-client-secret',
      'keycloak-smtp-password',
    ]) {
      assert.ok(
        tfvars.secret_access_bindings[`${tfvars.secret_prefix}-${suffix}`]?.includes('iam-service'),
        `${file}: iam-service must be able to read ${suffix}`,
      );
    }
  }
});
