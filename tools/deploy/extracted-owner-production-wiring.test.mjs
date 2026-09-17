import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

const chart = 'deploy/helm/veyviz-hub';
const prodValues = 'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml';
const tfvarsPath = 'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json';
const digestA = `sha256:${'a'.repeat(64)}`;
const digestB = `sha256:${'b'.repeat(64)}`;

function renderProduction() {
  const output = execFileSync(
    'helm',
    [
      'template',
      'vevyiz-tenants',
      chart,
      '-f',
      `${chart}/values.yaml`,
      '-f',
      `${chart}/values-premium-cell.yaml`,
      '-f',
      prodValues,
      '--namespace',
      'vevyiz-tenants',
      '--set-string',
      `images.iam-service.digest=${digestA}`,
      '--set-string',
      `images.redis-publisher-lifecycle-service.digest=${digestB}`,
      '--set-string',
      'iamService.migration.enabled=true',
      '--set-string',
      'redisPublisherLifecycleService.migration.enabled=true',
    ],
    { encoding: 'utf8' },
  );
  return yaml.loadAll(output).filter((document) => document && document.kind);
}

function find(documents, kind, name) {
  const document = documents.find(
    (candidate) => candidate.kind === kind && candidate.metadata?.name === name,
  );
  assert.ok(document, `${kind}/${name} must render`);
  return document;
}

function envMap(container) {
  return Object.fromEntries((container.env ?? []).map((entry) => [entry.name, entry.value]));
}

test('focused Cloud Build configs reproducibly publish both extracted owner images', () => {
  for (const [file, image, dockerfile] of [
    ['cloudbuild.iam-service.yaml', 'iam-service', 'services/iam/Dockerfile'],
    [
      'cloudbuild.redis-publisher-lifecycle-service.yaml',
      'redis-publisher-lifecycle-service',
      'services/redis-publisher-lifecycle/Dockerfile',
    ],
  ]) {
    const config = yaml.load(fs.readFileSync(file, 'utf8'));
    assert.equal(config.options.requestedVerifyOption, 'VERIFIED');
    const imageStep = config.steps.find((step) => step.id === image);
    assert.ok(imageStep, `${file} must include the ${image} build step`);
    assert.ok(imageStep.args.includes(dockerfile));
    assert.match(imageStep.name, /@sha256:[a-f0-9]{64}$/);
    if (file === 'cloudbuild.iam-service.yaml') {
      assert.equal(config.serviceAccount, '${_RELEASE_SERVICE_ACCOUNT}');
      assert.equal(
        config.substitutions._REGISTRY,
        'asia-south1-docker.pkg.dev/veyviz-product/veyviz',
      );
      assert.equal(config.steps[0].id, 'verify-release-provenance');
      assert.match(JSON.stringify(config.steps[0].args), /_SOURCE_REVISION/);
    }
    assert.ok(config.images.some((entry) => entry.includes(`/${image}:`)));
  }

  const iamDockerfile = fs.readFileSync('services/iam/Dockerfile', 'utf8');
  const sharedBuild = iamDockerfile.indexOf('pnpm --filter @veyviz/shared build');
  const iamBuild = iamDockerfile.lastIndexOf('pnpm --filter @veyviz/iam build');
  assert.ok(sharedBuild >= 0, 'IAM clean image build must compile @veyviz/shared');
  assert.ok(sharedBuild < iamBuild, 'IAM image must compile @veyviz/shared before @veyviz/iam');
});

test('production chart renders digest owners, distinct DNS, TLS, token mounts, and scoped callers', () => {
  const documents = renderProduction();
  const iam = find(documents, 'Deployment', 'iam-service');
  const lifecycle = find(documents, 'Deployment', 'redis-publisher-lifecycle-service');
  const topology = find(documents, 'Deployment', 'topology-service');

  const iamContainer = iam.spec.template.spec.containers.find(
    (item) => item.name === 'iam-service',
  );
  const lifecycleContainer = lifecycle.spec.template.spec.containers.find(
    (item) => item.name === 'redis-publisher-lifecycle-service',
  );
  const iamBoundary = find(documents, 'NetworkPolicy', 'iam-service-boundary');
  const iamIngress = JSON.stringify(iamBoundary.spec.ingress);
  assert.match(iamIngress, /api-gateway-core/);
  assert.match(iamIngress, /api-gateway-alerts/);
  assert.match(iamIngress, /topology-service/);
  // Tenancy converges a new tenant's realm, clients and roles through IAM on 7013
  // (pack 03 steps 4 and 5). Without this caller on the boundary the identity steps of
  // every tenant provision fail retryably and no tenant reaches ACTIVE.
  assert.match(iamIngress, /tenancy-service/);
  assert.match(iamIngress, /7013/);
  assert.equal(
    iamContainer.image,
    `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/iam-service@${digestA}`,
  );
  assert.equal(
    lifecycleContainer.image,
    `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/redis-publisher-lifecycle-service@${digestB}`,
  );
  assert.equal(envMap(iamContainer).IAM_MONGO_URI_FILE, '/run/secrets/veyviz/IAM_MONGO_URI');
  assert.equal(
    envMap(lifecycleContainer).REDIS_PUBLISHER_LIFECYCLE_MONGO_URI_FILE,
    '/run/secrets/veyviz/REDIS_PUBLISHER_LIFECYCLE_MONGO_URI',
  );
  assert.equal(
    envMap(iamContainer).INTERNAL_SERVICE_TOKEN_FILE,
    '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN',
  );
  assert.equal(
    envMap(lifecycleContainer).INTERNAL_SERVICE_TOKEN_FILE,
    '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN',
  );
  assert.ok(iam.spec.template.spec.containers.some((item) => item.name === 'topology-tls-client'));
  assert.ok(topology.spec.template.spec.containers.some((item) => item.name === 'iam-tls-client'));

  for (const name of ['iam-service', 'redis-publisher-lifecycle-service']) {
    const service = find(documents, 'Service', name);
    assert.equal(service.spec.ports[0].port, 7013);
    assert.equal(service.spec.ports[0].targetPort, 'tcp');
  }

  const apiConfig = find(documents, 'ConfigMap', 'api-gateway-core-config').data;
  assert.equal(apiConfig.IAM_SERVICE_HOST, 'iam-service');
  assert.equal(apiConfig.IAM_SERVICE_PORT, '7013');
  assert.equal(apiConfig.IAM_SERVICE_TLS_ENABLED, 'true');
  assert.equal(
    apiConfig.REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST,
    'redis-publisher-lifecycle-service',
  );
  assert.equal(apiConfig.REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT, '7013');

  const topologyConfig = find(documents, 'ConfigMap', 'topology-service-config').data;
  assert.equal(topologyConfig.IAM_SERVICE_HOST, '127.0.0.1');
  assert.equal(topologyConfig.IAM_SERVICE_PORT, '17013');
  assert.equal(topologyConfig.IAM_SERVICE_TLS_ENABLED, 'false');

  const bridgeConfig = find(documents, 'ConfigMap', 'redis-publisher-bridge-config').data;
  assert.equal(
    bridgeConfig.REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST,
    'redis-publisher-lifecycle-service',
  );
  assert.equal(bridgeConfig.REDIS_PUBLISHER_LIFECYCLE_SERVICE_TLS_ENABLED, 'true');

  for (const policy of [
    'iam-service-boundary',
    'redis-publisher-lifecycle-service-boundary',
    'policy-audit-extracted-owner-ingress',
    'redis-publisher-bridge-boundary',
  ]) {
    find(documents, 'NetworkPolicy', policy);
  }
  assert.equal(
    documents.some(
      (document) =>
        document?.kind === 'NetworkPolicy' &&
        document?.metadata?.name === 'extracted-owner-callers-egress',
    ),
    false,
  );
  const bridgeBoundary = find(documents, 'NetworkPolicy', 'redis-publisher-bridge-boundary');
  assert.match(JSON.stringify(bridgeBoundary.spec.egress), /redis-publisher-lifecycle-service/);
  assert.match(JSON.stringify(bridgeBoundary.spec.egress), /7013/);
});

test('migration hooks read Topology, write only owner targets, verify readback, and preserve source', () => {
  const documents = renderProduction();
  const prod = yaml.load(fs.readFileSync(prodValues, 'utf8'));

  const bootstrapSecrets = find(
    documents,
    'SecretProviderClass',
    'mongodb-owner-migration-bootstrap-secrets',
  );
  const bootstrapJob = find(documents, 'Job', 'mongodb-owner-migration-bootstrap');
  const bootstrapEgress = find(
    documents,
    'NetworkPolicy',
    'mongodb-owner-migration-bootstrap-egress',
  );
  assert.equal(bootstrapSecrets.metadata.annotations['helm.sh/hook-weight'], '-50');
  assert.equal(bootstrapJob.metadata.annotations['helm.sh/hook-weight'], '-40');
  assert.equal(bootstrapJob.spec.template.spec.serviceAccountName, 'mongodb');
  assert.match(JSON.stringify(bootstrapSecrets), /mongodb-admin-uri/);
  assert.match(JSON.stringify(bootstrapSecrets), /mongodb-iam-migration-uri/);
  assert.match(JSON.stringify(bootstrapSecrets), /mongodb-redis-publisher-lifecycle-migration-uri/);
  assert.match(JSON.stringify(bootstrapJob), /veyviz_iam/);
  assert.match(JSON.stringify(bootstrapJob), /veyviz_redis_publisher_lifecycle/);
  assert.match(JSON.stringify(bootstrapEgress), /kube-system/);
  assert.match(JSON.stringify(bootstrapEgress), /"port":53/);
  assert.match(JSON.stringify(bootstrapEgress), /"port":27017/);
  assert.doesNotMatch(
    JSON.stringify(bootstrapJob),
    /dropDatabase|dropCollection|deleteMany|deleteOne/,
  );

  for (const [name, sourceDb, targetDb] of [
    ['iam', 'veyviz_prod_topology', 'veyviz_iam'],
    ['redis-publisher-lifecycle', 'veyviz_prod_topology', 'veyviz_redis_publisher_lifecycle'],
  ]) {
    const job = find(documents, 'Job', `${name}-authority-migration`);
    assert.equal(job.metadata.annotations['helm.sh/hook'], 'pre-upgrade');
    assert.equal(job.metadata.annotations['migration.veyviz.com/source-preserved'], 'true');
    assert.doesNotMatch(JSON.stringify(job), /dropDatabase|dropCollection|deleteMany|deleteOne/);
    assert.match(JSON.stringify(job), /MIGRATION_URI/);
    const migration = prod.mongodb.userReconcile.users.find(
      (candidate) => candidate.name === `${name}-migration`,
    );
    assert.deepEqual(migration.roles, [
      { role: 'read', db: sourceDb },
      { role: 'readWrite', db: targetDb },
    ]);
  }

  const iamSource = fs.readFileSync('services/iam/src/migration/migrate-topology-iam.ts', 'utf8');
  const lifecycleSource = fs.readFileSync(
    'services/redis-publisher-lifecycle/src/migration/redis-publisher-migration.ts',
    'utf8',
  );
  assert.match(iamSource, /readback mismatch/);
  assert.match(lifecycleSource, /readback digest mismatch/);
  assert.doesNotMatch(`${iamSource}\n${lifecycleSource}`, /dropDatabase|dropCollection/);
});

test('Terraform bindings isolate authorities and leave operator provider versions operator-owned', () => {
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));
  for (const service of ['iam', 'redis-publisher-lifecycle']) {
    const runtimeSecret = `vevyiz-tenants-premium-cell-${service}-mongo-uri`;
    const bootstrapSecret = `vevyiz-tenants-premium-cell-mongodb-bootstrap-${service}-uri`;
    assert.deepEqual(
      tfvars.secret_access_bindings[runtimeSecret].sort(),
      [`${service}-service`, 'mongodb'].sort(),
    );
    assert.deepEqual(tfvars.secret_access_bindings[bootstrapSecret], ['mongodb']);
  }
  assert.deepEqual(
    tfvars.secret_access_bindings['vevyiz-tenants-premium-cell-mongodb-iam-migration-uri'],
    ['mongodb', 'iam-migration'],
  );
  assert.deepEqual(
    tfvars.secret_access_bindings[
      'vevyiz-tenants-premium-cell-mongodb-redis-publisher-lifecycle-migration-uri'
    ],
    ['mongodb', 'redis-publisher-lifecycle-migration'],
  );

  for (const suffix of [
    'alerts-smtp-password',
    'alerts-twilio-auth-token',
    'reports-smtp-pass',
    'reports-smtp-user',
  ]) {
    const bindings = tfvars.secret_access_bindings[`vevyiz-tenants-premium-cell-${suffix}`];
    assert.ok(!bindings.includes('iam-service'));
    assert.ok(!bindings.includes('redis-publisher-lifecycle-service'));
    assert.ok(!bindings.includes('mongodb'));
  }
});
