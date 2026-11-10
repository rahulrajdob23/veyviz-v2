import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  normalizeEnvironmentInput,
  processEnvironment,
  renderEnvironmentProfile,
  renderGreenfieldTargetProfile,
  validateGreenfieldTargetProfile,
} from './render-greenfield-target-profile.mjs';

const target = {
  projectId: 'customer-vision-prod',
  region: 'us-central1',
  networkProfile: 'fixed-four-ip-private-cost-cell',
  baseDomain: 'vision.example.org',
  managedZone: 'vision-prod',
  operatorIamMember: 'group:platform@example.org',
  tailnetDomain: 'tailcustomer.ts.net',
  namespace: 'vision-prod',
  cluster: 'vision-prod-gke-us-central1',
  repository: 'release-images',
  projectName: 'Customer Vision Prod',
  billingAccountId: 'ABCDEF-123456-7890AB',
  organizationId: '123456789012',
};

async function temporary(run) {
  const directory = await mkdtemp(join(tmpdir(), 'veyviz-greenfield-target-'));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('renders deterministic portable Terraform and Helm target artifacts', async () => {
  await temporary(async (root) => {
    const firstDirectory = join(root, 'first');
    const secondDirectory = join(root, 'second');
    const first = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: firstDirectory,
    });
    const second = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: secondDirectory,
    });
    assert.deepEqual(first, second);
    for (const file of [
      'backend.hcl',
      'terraform.tfvars.json',
      'helm-values.yaml',
      'project-bootstrap.tfvars.json',
      'target-profile.json',
    ]) {
      assert.equal(
        await readFile(join(firstDirectory, file), 'utf8'),
        await readFile(join(secondDirectory, file), 'utf8'),
      );
    }
    const backend = await readFile(join(firstDirectory, first.backendPath), 'utf8');
    const tfvars = JSON.parse(await readFile(join(firstDirectory, first.tfvarsPath), 'utf8'));
    const helmSource = await readFile(join(firstDirectory, first.productValuesPath), 'utf8');
    const helm = yaml.load(helmSource);
    assert.match(backend, /customer-vision-prod-veyviz-tfstate/u);
    assert.equal(tfvars.gcp_project_id, target.projectId);
    assert.equal(tfvars.cluster_name, target.cluster);
    assert.equal(tfvars.kubernetes_namespace, target.namespace);
    assert.equal(tfvars.edge_dns_managed_zone, target.managedZone);
    assert.equal(tfvars.edge_create_dns_managed_zone, true);
    assert.equal(tfvars.edge_dns_managed_zone_dns_name, `${target.baseDomain}.`);
    assert.equal(
      tfvars.cloud_build_release_evidence_bucket_name,
      'customer-vision-prod-release-evidence',
    );
    assert.deepEqual(tfvars.edge_idp_admin_iap_members, [target.operatorIamMember]);
    assert.equal(helm.global.gcpProjectId, target.projectId);
    assert.equal(helm.tenant.namespace, target.namespace);
    assert.match(
      helmSource,
      /us-central1-docker\.pkg\.dev\/customer-vision-prod\/release-images\/web/u,
    );
    assert.match(helmSource, /app\.vision\.example\.org/u);
    assert.match(helmSource, /https:\/\/kgfaiservices\.veyviz\.com\/api/u);
    assert.match(helmSource, /product\.services@veyviz\.com/u);
    assert.match(helmSource, /kgf-studio-admin@veyviz\.com/u);
    assert.doesNotMatch(
      `${backend}${JSON.stringify(tfvars)}${helmSource}`,
      /veyviz-product|app\.veyviz\.com|tail4507f4/u,
    );
    assert.equal(first.release, target.namespace);
    assert.equal(first.registry, 'us-central1-docker.pkg.dev/customer-vision-prod/release-images');
    assert.equal(first.secretPrefix, 'customer-vision-prod-premium-cell');
    assert.match(first.releaseServiceAccountId, /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u);
    assert.ok(first.releaseServiceAccountId.length <= 30);
    assert.equal(first.releaseEvidenceBucket, 'customer-vision-prod-release-evidence');
    assert.deepEqual(
      await validateGreenfieldTargetProfile(join(firstDirectory, 'target-profile.json')),
      {
        ok: true,
        project: target.projectId,
        artifactCount: 4,
      },
    );
  });
});

test('derives stable optional identifiers', async () => {
  await temporary(async (directory) => {
    const config = Object.fromEntries(
      Object.entries(target).filter(
        ([key]) =>
          ![
            'namespace',
            'cluster',
            'repository',
            'projectName',
            'billingAccountId',
            'organizationId',
          ].includes(key),
      ),
    );
    const profile = await renderGreenfieldTargetProfile({ config, outputDirectory: directory });
    assert.equal(profile.namespace, target.projectId);
    assert.match(profile.cluster, /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/u);
    assert.ok(profile.cluster.length <= 40);
    assert.equal(profile.registry, 'us-central1-docker.pkg.dev/customer-vision-prod/veyviz');
  });
});

test('rejects secret-like input and repository-local output', async () => {
  await assert.rejects(
    renderGreenfieldTargetProfile({
      config: { ...target, password: 'not-accepted' },
      outputDirectory: tmpdir(),
    }),
    /unsupported fields: password/u,
  );
  await assert.rejects(
    renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: process.cwd(),
    }),
    /outside the Git repository/u,
  );
});

test('rejects the approved source target as portability proof', async () => {
  await assert.rejects(
    renderGreenfieldTargetProfile({
      config: { ...target, projectId: 'veyviz-product' },
      outputDirectory: tmpdir(),
    }),
    /target project must differ/u,
  );
});

test('validation rejects an artifact changed after rendering', async () => {
  await temporary(async (directory) => {
    const profile = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: directory,
    });
    const tfvarsPath = join(directory, profile.tfvarsPath);
    const tfvars = JSON.parse(await readFile(tfvarsPath, 'utf8'));
    tfvars.gcp_project_id = 'tampered-project';
    const { writeFile } = await import('node:fs/promises');
    await writeFile(tfvarsPath, JSON.stringify(tfvars), 'utf8');
    await assert.rejects(
      validateGreenfieldTargetProfile(join(directory, 'target-profile.json')),
      /tfvars artifact hash or path does not match/u,
    );
  });
});

test('renders the fixed-four-IP private zonal baseline cluster shape', async () => {
  await temporary(async (directory) => {
    const profile = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: directory,
    });
    const tfvars = JSON.parse(await readFile(join(directory, profile.tfvarsPath), 'utf8'));
    const helm = yaml.load(await readFile(join(directory, profile.productValuesPath), 'utf8'));
    assert.equal(profile.zone, 'us-central1-a');
    assert.equal(tfvars.cluster_location, 'us-central1-a');
    assert.equal(tfvars.network_profile, 'fixed-four-ip-private-cost-cell');
    assert.equal(tfvars.enable_private_nodes, true);
    assert.equal(tfvars.create_cloud_nat, true);
    assert.equal(tfvars.create_turn_static_ip, false);
    assert.deepEqual(Object.keys(tfvars.node_pools), ['app-e2']);
    const pool = tfvars.node_pools['app-e2'];
    assert.equal(pool.machine_type, 'e2-standard-2');
    assert.equal(pool.disk_size_gb, 50);
    assert.deepEqual(pool.node_locations, ['us-central1-a']);
    assert.equal(pool.min_node_count, 1);
    assert.equal(pool.max_node_count, 3);
    assert.equal(pool.total_min_node_count, undefined);
    assert.equal(pool.total_max_node_count, undefined);
    assert.deepEqual(
      {
        minDomains: helm.availability.criticalWorkloads.minDomains,
        topologyKey: helm.availability.criticalWorkloads.topologyKey,
      },
      { minDomains: 1, topologyKey: 'topology.kubernetes.io/zone' },
    );
  });
});

test('honours an explicit target zone and rejects one outside the region', async () => {
  await temporary(async (directory) => {
    const profile = await renderGreenfieldTargetProfile({
      config: { ...target, zone: 'us-central1-c' },
      outputDirectory: directory,
    });
    const tfvars = JSON.parse(await readFile(join(directory, profile.tfvarsPath), 'utf8'));
    assert.equal(profile.zone, 'us-central1-c');
    assert.deepEqual(tfvars.node_pools['app-e2'].node_locations, ['us-central1-c']);
  });
  await assert.rejects(
    renderGreenfieldTargetProfile({
      config: { ...target, zone: 'asia-south1-a' },
      outputDirectory: tmpdir(),
    }),
    /zone must match a zone inside the target region/u,
  );
});

test('validation rejects a re-hashed profile that restores public nodes and no NAT', async () => {
  await temporary(async (directory) => {
    const profile = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: directory,
    });
    const tfvarsPath = join(directory, profile.tfvarsPath);
    const tfvars = JSON.parse(await readFile(tfvarsPath, 'utf8'));
    tfvars.enable_private_nodes = false;
    tfvars.create_cloud_nat = false;
    const source = JSON.stringify(tfvars, null, 2) + '\n';
    await writeFile(tfvarsPath, source, 'utf8');
    const descriptorPath = join(directory, 'target-profile.json');
    const descriptor = JSON.parse(await readFile(descriptorPath, 'utf8'));
    descriptor.artifacts.tfvars.sha256 = createHash('sha256').update(source).digest('hex');
    await writeFile(descriptorPath, JSON.stringify(descriptor, null, 2) + '\n', 'utf8');
    await assert.rejects(
      validateGreenfieldTargetProfile(descriptorPath),
      /private nodes with Cloud NAT/u,
    );
  });
});

/* -------------------------------------------------------------------------- *
 * Committed environment mode
 * -------------------------------------------------------------------------- */

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE_FILES = [
  'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
  'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
  // The renderer reads mongodb.storageSize out of the chart defaults so the
  // Terraform disk size cannot drift from the claim bound to it, so the sandbox
  // needs the real file rather than a stub that would only agree with itself.
  'deploy/helm/veyviz-hub/values.yaml',
];
const environmentInput = {
  environment: 'staging',
  gcpProjectId: 'veyviz-staging',
  region: 'asia-south1',
  zone: 'asia-south1-b',
  networkProfile: 'fixed-four-ip-private-cost-cell',
  hubDomain: 'staging.veyviz.com',
  ingestDomain: 'ingest-staging.veyviz.com',
  displayName: 'Veyviz Staging',
  tailnetDomain: 'tail4507f4.ts.net',
  zonalCluster: true,
  spotSurgePool: true,
};

test('staging tenant runtime advertises both browser and strict-mTLS ingest domains', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const helm = yaml.load(files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml']);

  assert.deepEqual(helm.tenant.domains, {
    hub: 'staging.veyviz.com',
    ingest: 'ingest-staging.veyviz.com',
  });
});

test('cost counter-measurement states billing facts without ceiling guarantees', async () => {
  const source = await readFile(
    resolve(repositoryRoot, 'tools/deploy/render-greenfield-target-profile.mjs'),
    'utf8',
  );
  const start = source.indexOf('// Fixed-four-IP cost counter-measurement');
  const end = source.indexOf('const DAY_ONE_MACHINE_TYPES', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const comment = source.slice(start, end);

  for (const fact of [
    '$584/month',
    '$110.77/month',
    '2,476 GiB',
    '$21.82',
    '$18.19',
    '$40.01/month',
    '$24.76/month',
    '$7.20/month',
    'no resource name and no labels',
    'only VPC flow logs can attribute it',
    'at most about $79/month net',
    'does not reach $200',
  ]) {
    assert.match(comment, new RegExp(fact.replaceAll('$', '\\$'), 'u'));
  }
  assert.doesNotMatch(comment, /no-alert ceiling|bounded network slice|leaves at least/iu);
});

async function environmentSandbox() {
  const root = await mkdtemp(resolve(tmpdir(), 'veyviz-env-profile-'));
  for (const file of BASE_FILES) {
    await mkdir(resolve(root, dirname(file)), { recursive: true });
    await cp(resolve(repositoryRoot, file), resolve(root, file));
  }
  await mkdir(resolve(root, 'deploy/config/environments'), { recursive: true });
  await writeFile(
    resolve(root, 'deploy/config/environments/veyviz-staging.json'),
    `${JSON.stringify(environmentInput, null, 2)}\n`,
    'utf8',
  );
  return root;
}

test('an environment is the production profile with its own names', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );
  assert.equal(tfvars.cluster_name, 'veyviz-staging-gke-asia-south1');
  assert.equal(tfvars.network_name, 'veyviz-staging-vpc');
  assert.equal(tfvars.subnet_name, 'veyviz-staging-gke-subnet');
  assert.equal(tfvars.pods_secondary_range_name, 'veyviz-staging-gke-pods');
  assert.equal(tfvars.services_secondary_range_name, 'veyviz-staging-gke-services');
  assert.equal(tfvars.private_service_access_name, 'google-managed-services-veyviz-staging');
  assert.equal(tfvars.node_service_account_id, 'veyviz-staging-gke-node');
  assert.equal(tfvars.turn_static_ip_name, 'veyviz-veyviz-staging-turn-ip');
  assert.equal(tfvars.secret_prefix, 'veyviz-staging-premium-cell');
  assert.equal(tfvars.tenant_id, 'veyviz-staging');
  assert.equal(tfvars.kubernetes_namespace, 'veyviz-staging');
  assert.deepEqual(tfvars.edge_hub_domains, ['staging.veyviz.com']);
  assert.equal(tfvars.edge_backend_neg_names.web, 'veyviz-staging-web');
  assert.ok(tfvars.bucket_names.includes('veyviz-staging-recordings'));
  assert.ok(tfvars.secret_names.every((name) => name.startsWith('veyviz-staging-premium-cell-')));

  // Nothing the base profile declares may be dropped on the way through.
  const base = JSON.parse(await readFile(resolve(repositoryRoot, BASE_FILES[0]), 'utf8'));
  for (const key of Object.keys(base)) assert.ok(key in tfvars, `${key} missing`);

  const backend = files['deploy/terraform/envs/prod/backend-veyviz-staging.hcl'];
  assert.equal(
    backend,
    'bucket = "veyviz-tfstate-veyviz-staging"\nprefix = "premium-shared-cost"\n',
  );

  const helm = files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'];
  assert.match(helm, /^ {2}environment: staging$/mu);
  assert.match(helm, /imageRegistry: asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz/u);
  assert.match(helm, /^ {4}hub: staging\.veyviz\.com$/mu);
  assert.match(helm, /^ {4}ingest: ingest-staging\.veyviz\.com$/mu);
  assert.doesNotMatch(helm, /veyviz-product/u);
  // Production third-party account identities must not ride along.
  assert.match(helm, /^ {2}alerts-smtp-user: ''$/mu);
  assert.match(helm, /^ {2}forensics-processor-base-url: ''$/mu);
  assert.doesNotMatch(helm, /kgfaiservices\.veyviz\.com/u);
  assert.doesNotMatch(helm, /smtp-brevo\.com/u);
  assert.doesNotMatch(helm, /product\.services@veyviz\.com/u);
});

test('a copied environment sends WhatsApp for real instead of simulating it', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const helm = files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'];

  // Dry-run is not a safety setting. The AiSensy adapter answers a dry-run send
  // with submission: 'simulated', which the delivery outbox records as a
  // success - so the product tells an operator the WhatsApp went out when no
  // provider ever saw it. A copied environment must not inherit that.
  assert.match(helm, /^ {2}alerts-aisensy-dry-run: 'false'$/mu);
  assert.match(helm, /^ {2}alerts-notification-provider-mode: live$/mu);
  assert.doesNotMatch(helm, /IS SWITCHED OFF HERE/u);
});

test('Meta WhatsApp uses source-owned settings and mounted credentials', async () => {
  const { files } = await renderEnvironmentProfile({
    ...environmentInput,
    whatsappProvider: 'meta',
    attachImage: true,
    enableSecretManagerRotation: true,
  });
  const helmText = files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'];
  const helm = yaml.load(helmText);
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );
  const tokenName = 'veyviz-staging-premium-cell-alerts-meta-whatsapp-token';
  const phoneName = 'veyviz-staging-premium-cell-alerts-meta-phone-number-id';

  assert.deepEqual(helm.alertsRuntime, { whatsappProvider: 'meta', attachImage: 'true' });
  assert.equal(helm.runtimePlaceholders['alerts-whatsapp-provider'], 'meta');
  assert.equal(
    helm.runtimePlaceholders['reports-gateway-base-url'],
    `https://${environmentInput.hubDomain}`,
  );
  assert.equal(helm.runtimePlaceholders['lpr-operations-ledger-enabled'], undefined);
  assert.equal(tfvars.enable_secret_manager_rotation, true);
  assert.ok(tfvars.secret_names.includes(tokenName));
  assert.ok(tfvars.secret_names.includes(phoneName));
  assert.deepEqual(tfvars.secret_access_bindings[tokenName], ['alerts-service']);
  assert.deepEqual(tfvars.secret_access_bindings[phoneName], ['alerts-service']);
  assert.match(helmText, /Meta Cloud API and the approved image-header template/u);
  assert.throws(
    () =>
      normalizeEnvironmentInput({
        ...environmentInput,
        whatsappProvider: 'meta',
        attachImage: false,
      }),
    /requires image attachment/u,
  );
});

test('email stays off until the environment brings its own sender identity', async () => {
  const withoutIdentity = await renderEnvironmentProfile(environmentInput);
  const off =
    withoutIdentity.files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'];
  assert.match(off, /^ {2}alerts-email-enabled: 'false'$/mu);
  assert.match(off, /^ {2}report-email-enabled: 'false'$/mu);
  assert.match(off, /^ {2}alerts-smtp-user: ''$/mu);
  assert.match(off, /^ {2}smtp-from-address: ''$/mu);

  const withIdentity = await renderEnvironmentProfile({
    ...environmentInput,
    smtpFromAddress: 'staging-alerts@example.net',
  });
  const on = withIdentity.files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'];
  assert.match(on, /^ {2}alerts-email-enabled: 'true'$/mu);
  assert.match(on, /^ {2}report-email-enabled: 'true'$/mu);
  assert.match(on, /^ {2}smtp-from-address: staging-alerts@example\.net$/mu);
  // The From address turns email ON and still leaves the relay LOGIN empty. The login is
  // a credential, it is supplied per run from the operator's private config, and a real
  // one committed here would be a credential in Git.
  assert.match(on, /^ {2}alerts-smtp-user: ''$/mu);

  // smtpUser used to live in this file and held the From address, which is why the
  // rendered SMTP_USER could not authenticate. Supplying it now is refused by name.
  assert.throws(
    () => normalizeEnvironmentInput({ ...environmentInput, smtpUser: 'a@example.net' }),
    /relay ACCOUNT LOGIN/u,
  );
});

test('an environment may supply a tenancy plan catalogue without changing the base profile', async () => {
  const tenancyPlanCatalogue = [{ planId: 'starter', catalogueRevision: 1 }];
  const { files } = await renderEnvironmentProfile({
    ...environmentInput,
    tenancyPlanCatalogue,
  });
  const rendered = yaml.load(
    files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'],
  );
  const base = yaml.load(await readFile(resolve(repositoryRoot, BASE_FILES[1]), 'utf8'));

  assert.deepEqual(
    JSON.parse(rendered.runtimePlaceholders['tenancy-plan-catalogue']),
    tenancyPlanCatalogue,
  );
  assert.equal(base.runtimePlaceholders['tenancy-plan-catalogue'], undefined);
  assert.throws(
    () => normalizeEnvironmentInput({ ...environmentInput, tenancyPlanCatalogue: '{}' }),
    /tenancyPlanCatalogue must be an array/u,
  );
});

test('an environment applies the fixed-four-IP private cost-cell shape', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );
  const helm = yaml.load(files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml']);
  const base = JSON.parse(await readFile(resolve(repositoryRoot, BASE_FILES[0]), 'utf8'));

  assert.equal(tfvars.network_profile, 'fixed-four-ip-private-cost-cell');
  assert.equal(tfvars.cluster_location, 'asia-south1-b');
  assert.deepEqual(tfvars.node_pools['app-e2'].node_locations, ['asia-south1-b']);
  assert.equal(tfvars.node_pools['app-e2'].total_min_node_count, 1);
  assert.equal(tfvars.node_pools['rollout-e2'].spot, true);
  assert.equal(tfvars.node_pools['rollout-e2'].total_min_node_count, 0);
  assert.deepEqual(tfvars.node_pools['rollout-e2'].node_locations, ['asia-south1-b']);
  assert.equal(tfvars.cloud_sql_instance_topology, base.cloud_sql_instance_topology);
  assert.equal(tfvars.cloud_sql_tier, base.cloud_sql_tier);
  assert.equal(tfvars.cloud_sql_availability_type, base.cloud_sql_availability_type);
  assert.equal(tfvars.redis_mode, base.redis_mode);
  assert.equal(tfvars.redis_instance_topology, base.redis_instance_topology);
  assert.equal(tfvars.mongo_mode, base.mongo_mode);

  // NEG zones follow the pools rather than the single input zone.
  assert.deepEqual(tfvars.edge_backend_neg_zones, ['asia-south1-b']);

  // Destroyable staging keeps no retained data and replaces the TURN-only fifth
  // address with the shared media output consumed by Pack B.
  assert.equal(tfvars.cluster_deletion_protection, false);
  assert.equal(tfvars.cloud_sql_deletion_protection, false);
  assert.equal(tfvars.enable_private_nodes, true);
  assert.equal(tfvars.create_cloud_nat, true);
  assert.equal(tfvars.create_turn_static_ip, false);
  assert.equal(helm.availability.criticalWorkloads.minDomains, 1);
  assert.equal(helm.availability.criticalWorkloads.topologyKey, 'topology.kubernetes.io/zone');
});

test('a zonal environment derives one critical-workload topology domain', async () => {
  const { files } = await renderEnvironmentProfile({
    ...environmentInput,
    zone: 'asia-south1-b',
    zonalCluster: true,
  });
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );
  const helm = yaml.load(files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml']);

  assert.equal(tfvars.cluster_location, 'asia-south1-b');
  assert.deepEqual(
    [...new Set(Object.values(tfvars.node_pools).flatMap((pool) => pool.node_locations))],
    ['asia-south1-b'],
  );
  assert.equal(helm.availability.criticalWorkloads.minDomains, 1);
});

test('an environment gets its own tailnet identity instead of production tags', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );
  const base = JSON.parse(await readFile(resolve(repositoryRoot, BASE_FILES[0]), 'utf8'));

  // The Terraform defaults for these three ARE production's live identity, so an
  // environment that omits them registers itself on the tailnet as production.
  assert.equal(tfvars.tailscale_operator_hostname, 'veyviz-staging-tailscale-operator');
  assert.deepEqual(tfvars.tailscale_operator_tags, ['tag:veyviz-k8s-staging-operator']);
  assert.equal(tfvars.tailscale_proxy_tag, 'tag:veyviz-k8s-staging-proxy');

  // Production's own tfvars must stay silent on all three: adding a hostname key
  // there would re-register the live operator as a new tailnet device.
  for (const key of [
    'tailscale_operator_hostname',
    'tailscale_operator_tags',
    'tailscale_proxy_tag',
  ]) {
    assert.equal(base[key], undefined, `${key} must not be pinned in the base profile`);
  }

  // Nothing production-shaped may survive anywhere in the rendered inputs.
  const all = Object.values(files).join('\n');
  assert.doesNotMatch(all, /tag:veyviz-k8s-prod-proxy/u);
  assert.doesNotMatch(all, /tag:veyviz-k8s-operator\b/u);
});

test('an environment owns its MongoDB disk, and Terraform and Helm agree on which one', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );
  const helm = yaml.load(files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml']);

  assert.equal(tfvars.mongodb_backup_mode, 'snapshot');
  assert.equal(tfvars.mongodb_data_disk_enabled, true);
  assert.deepEqual(tfvars.mongodb_snapshot_disk_names, [], 'retrofit list is for existing disks');

  // The whole point of the named disk is that the snapshot schedule can attach to
  // it at create time. If the StatefulSet does not adopt it, Terraform snapshots an
  // empty disk while the data sits on an anonymous CSI one - so these must agree,
  // and the disk name must be exactly what the module derives.
  assert.deepEqual(helm.mongodb.adoptDisk, {
    enabled: true,
    diskName: `${tfvars.cluster_name}-mongodb-data`,
    zone: tfvars.mongodb_snapshot_disk_zone,
    projectId: tfvars.gcp_project_id,
  });

  // The PV is provisioned at mongodb.storageSize, so the disk cannot be smaller.
  // 50 is the module default for mongodb_data_disk_size_gb.
  const storageSize = helm.mongodb.storageSize ?? '50Gi';
  assert.equal(storageSize, '50Gi');
});

test('--check detects a hand edit to a generated environment file', async () => {
  const root = await environmentSandbox();
  try {
    const rendered = await processEnvironment('veyviz-staging.json', { root });
    assert.deepEqual(rendered.problems, []);
    assert.deepEqual(await processEnvironment('veyviz-staging.json', { root, check: true }), {
      environment: 'veyviz-staging',
      files: rendered.files,
      problems: [],
    });

    const edited = resolve(
      root,
      'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json',
    );
    const text = await readFile(edited, 'utf8');
    await writeFile(edited, text.replace('"veyviz-staging-vpc"', '"hand-edited-vpc"'), 'utf8');
    const drifted = await processEnvironment('veyviz-staging.json', { root, check: true });
    assert.equal(drifted.problems.length, 1);
    assert.match(
      drifted.problems[0],
      /veyviz-staging\.premium-shared-cost\.tfvars\.json: differs/u,
    );
    assert.match(drifted.problems[0], /hand-edited-vpc/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('environment input is rejected before it can render a half profile', () => {
  assert.throws(
    () => normalizeEnvironmentInput({ ...environmentInput, password: 'nope' }),
    /unsupported fields: password/u,
  );
  assert.throws(
    () => normalizeEnvironmentInput({ ...environmentInput, gcpProjectId: 'veyviz-product' }),
    /refusing to regenerate/u,
  );
  assert.throws(
    () => normalizeEnvironmentInput({ ...environmentInput, hubDomain: 'hub.veyviz.com' }),
    /must differ from the production hostnames/u,
  );
  const { ingestDomain, ...incomplete } = environmentInput;
  assert.equal(ingestDomain, 'ingest-staging.veyviz.com');
  assert.throws(() => normalizeEnvironmentInput(incomplete), /ingestDomain/u);
});

test('the committed veyviz-staging profile is in sync with its input', async () => {
  const result = await processEnvironment('veyviz-staging.json', {
    root: repositoryRoot,
    check: true,
  });
  assert.deepEqual(result.problems, []);
});

test('declared private upload and measurement scope preserve only the reviewed staging fields', async () => {
  const baseline = await renderEnvironmentProfile(environmentInput);
  const rendered = await renderEnvironmentProfile({
    ...environmentInput,
    cleanInstall: true,
    forensicsPrivateMediaUploadTenants: ['gated-community'],
    measurementV2: {
      ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: ['gated-community'],
    },
  });
  const inherited = await renderEnvironmentProfile({ ...environmentInput, cleanInstall: true });
  const tfvars = JSON.parse(inherited.files[inherited.config.outputs.tfvars]);
  const helm = yaml.load(inherited.files[inherited.config.outputs.helm]);
  const bucket = `${rendered.config.project}-forensics`;
  tfvars.bucket_iam_bindings[bucket] = {
    'roles/storage.objectCreator': ['api-gateway-core'],
    'roles/storage.objectViewer': ['api-gateway-core'],
    'roles/storage.legacyBucketReader': ['api-gateway-core'],
  };
  tfvars.bucket_object_expiration_rules = {
    [bucket]: [{ prefix: 'tenants/gated-community/forensics/uploads/', days: 30 }],
  };
  helm.measurementV2 = {
    ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: ['gated-community'],
  };
  assert.deepEqual(JSON.parse(rendered.files[rendered.config.outputs.tfvars]), tfvars);
  assert.deepEqual(yaml.load(rendered.files[rendered.config.outputs.helm]), helm);
  assert.equal(rendered.files[rendered.config.outputs.backend], inherited.files[inherited.config.outputs.backend]);
  assert.deepEqual((await renderEnvironmentProfile({
    ...environmentInput, forensicsPrivateMediaUploadTenants: [],
  })).files, baseline.files);
  const withoutCleanInstall = await renderEnvironmentProfile({
    ...environmentInput,
    measurementV2: { ingestEnabled: false, ruleEngineMode: 'off', tenantAllowlist: [] },
  });
  assert.deepEqual(yaml.load(withoutCleanInstall.files[withoutCleanInstall.config.outputs.helm]).measurementV2,
    { ingestEnabled: false, ruleEngineMode: 'off', tenantAllowlist: [] });
});

test('profile tenant scopes and measurement activation reject malformed or widened declarations', () => {
  for (const field of ['forensicsPrivateMediaUploadTenants', 'measurementV2']) {
    for (const tenants of [null, 'gated-community', ['../other'], ['a', 'a'], [1], ['tenant/other'], ['Upper']]) {
      const value = field === 'measurementV2'
        ? { ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: tenants } : tenants;
      assert.throws(() => normalizeEnvironmentInput({ ...environmentInput, [field]: value }));
    }
  }
  for (const measurementV2 of [
    null, [], {},
    { ingestEnabled: 'true', ruleEngineMode: 'active', tenantAllowlist: ['a'] },
    { ingestEnabled: true, ruleEngineMode: 'unknown', tenantAllowlist: ['a'] },
    { ingestEnabled: true, ruleEngineMode: 'off', tenantAllowlist: ['a'] },
    { ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: [] },
    { ingestEnabled: false, ruleEngineMode: 'active', tenantAllowlist: ['a'] },
    { ingestEnabled: false, ruleEngineMode: 'off', tenantAllowlist: ['a'] },
    { ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: ['a'], arbitrary: true },
  ]) assert.throws(() => normalizeEnvironmentInput({ ...environmentInput, measurementV2 }));
});

test('native staging declarations preserve all accepted settings, ordered scopes and public key bytes', async () => {
  const input = JSON.parse(await readFile(resolve(repositoryRoot, 'deploy/config/environments/veyviz-staging.json'), 'utf8'));
  const rendered = await renderEnvironmentProfile(input);
  assert.deepEqual(JSON.parse(rendered.files[rendered.config.outputs.tfvars]),
    JSON.parse(await readFile(resolve(repositoryRoot, rendered.config.outputs.tfvars), 'utf8')));
  const values = yaml.load(rendered.files[rendered.config.outputs.helm]);
  assert.deepEqual(values, yaml.load(await readFile(resolve(repositoryRoot, rendered.config.outputs.helm), 'utf8')));
  assert.equal(values.streamTicket.publicKeyPem, input.runtimeBindings.streamTicket.publicKeyPem);
  assert.deepEqual(JSON.parse(rendered.files[rendered.config.outputs.tfvars]).secret_names.slice(0, 2), [
    `${rendered.config.secretPrefix}-ledger-alerts-fact-token`,
    `${rendered.config.secretPrefix}-ledger-iam-task-role-reader-token`,
  ]);
  const { secretAccessBindings, additionalSecretNames, runtimeBindings, ...inherited } = input;
  assert.deepEqual((await renderEnvironmentProfile({
    ...inherited, secretAccessBindings: {}, additionalSecretNames: [], runtimeBindings: {},
  })).files, (await renderEnvironmentProfile(inherited)).files);
  assert.equal(Object.keys(secretAccessBindings).length, 13);
  assert.equal(additionalSecretNames.length, 4);
  assert.equal(Object.keys(runtimeBindings).length, 8);
});

test('native secret declarations replace scopes exactly and reject unknown identities or missing anchors', async () => {
  const rendered = await renderEnvironmentProfile({
    ...environmentInput, secretAccessBindings: { 'alerts-mongo-uri': ['alerts-service'] },
  });
  assert.deepEqual(JSON.parse(rendered.files[rendered.config.outputs.tfvars]).secret_access_bindings[
    `${rendered.config.secretPrefix}-alerts-mongo-uri`], ['alerts-service']);
  for (const input of [
    { secretAccessBindings: { 'alerts-mongo-uri': ['unknown-workload'] } },
    { secretAccessBindings: { 'ledger-alerts-fact-token': ['alerts-service'] } },
    { additionalSecretNames: [{ suffix: 'ledger-alerts-fact-token', before: 'alerts-aisensy-api-campaign-key' }] },
    { runtimeBindings: { workloadIdentity: { deriveGoogleServiceAccounts: ['unknown-workload'] } } },
  ]) await assert.rejects(() => renderEnvironmentProfile({ ...environmentInput, ...input }), /native/u);
});

test('native declaration schema rejects unknown fields, invalid scopes and private key material', () => {
  for (const value of [null, [], { unknown: ['alerts-service'] }, { 'alerts-mongo-uri': [] },
    { 'alerts-mongo-uri': ['alerts-service', 'alerts-service'] }, { 'alerts-mongo-uri': ['../outside'] }])
    assert.throws(() => normalizeEnvironmentInput({ ...environmentInput, secretAccessBindings: value }));
  for (const value of [null, {}, [{ suffix: 'unknown', before: 'alerts-aisensy-api-campaign-key' }],
    [{ suffix: 'ledger-alerts-fact-token', before: 'web-oidc-client-secret' }],
    [{ suffix: 'ledger-alerts-fact-token', before: 'alerts-aisensy-api-campaign-key', value: 'forbidden' }]])
    assert.throws(() => normalizeEnvironmentInput({ ...environmentInput, additionalSecretNames: value }));
  for (const runtimeBindings of [
    null, [], { runtimePlaceholders: {} }, { cloudProcessor: { replicas: 5 } },
    { cloudProcessor: { enabled: 'true' } }, { cloudProcessor: { readTicketEgressCidr: '8.233.188.49/24' } },
    { mobileApi: { allowedTenants: ['a', 'a'] } },
    { redisPublisherLifecycleService: { alertMappingAuthorization: { origin: 'https://other.example' } } },
    { redisPublisherLifecycleService: { alertMappingAuthorization: { edgeIpv4: 'invalid' } } },
    { streamTicket: { publicKeyPem: '-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----\n' } },
    { streamTicket: { publicKeyPem: '-----BEGIN PUBLIC KEY-----\nnot-a-key\n-----END PUBLIC KEY-----\n' } },
    { forensicsIntegration: { callbackClientIdsByTenantJson: '[]' } },
    { forensicsIntegration: { evidencePolicyBindingsJson: '{"gated-community":{}}' } },
    { tenantCatalog: { additionalMenuConfigs: { 'invalid/tenant': {} } } },
    { tenantCatalog: { additionalMenuConfigs: { 'gated-community': { unknown: true } } } },
  ]) assert.throws(() => normalizeEnvironmentInput({ ...environmentInput, runtimeBindings }));
});

test('native owner opt-ins are strict booleans and false preserves inherited output', async () => {
  const baseline = await renderEnvironmentProfile(environmentInput);
  const disabled = await renderEnvironmentProfile({
    ...environmentInput,
    enableReportsPrivateMediaSigning: false,
    enableForensicsMachineInbox: false,
  });
  assert.deepEqual(disabled.files, baseline.files);
  for (const key of ['enableReportsPrivateMediaSigning', 'enableForensicsMachineInbox']) {
    for (const value of [null, 'true', 1, [], {}])
      assert.throws(
        () => normalizeEnvironmentInput({ ...environmentInput, [key]: value }),
        new RegExp(`${key} must be a boolean`, 'u'),
      );
  }
});

test('native owner opt-ins change only the six reviewed authority and inbox fields', async () => {
  const baseline = await renderEnvironmentProfile(environmentInput);
  const tfvarsPath = baseline.config.outputs.tfvars,
    helmPath = baseline.config.outputs.helm;
  const baseTfvars = JSON.parse(baseline.files[tfvarsPath]),
    baseHelm = yaml.load(baseline.files[helmPath]);
  const prefix = baseline.config.secretPrefix;
  for (const [reports, forensics] of [
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const rendered = await renderEnvironmentProfile({
      ...environmentInput,
      enableReportsPrivateMediaSigning: reports,
      enableForensicsMachineInbox: forensics,
    });
    const expectedTfvars = structuredClone(baseTfvars),
      expectedHelm = structuredClone(baseHelm);
    if (reports)
      expectedTfvars.workload_private_media_signing_service_accounts.splice(
        expectedTfvars.workload_private_media_signing_service_accounts.indexOf(
          'recordings-service',
        ) + 1,
        0,
        'reports-service',
      );
    if (forensics) {
      const secret = `${prefix}-device-identity-forensics-validation-jwt-secret`;
      expectedTfvars.secret_names.splice(
        expectedTfvars.secret_names.indexOf(`${prefix}-device-identity-internal-service-token`) + 1,
        0,
        secret,
      );
      expectedTfvars.secret_access_bindings[secret] = [
        'device-identity-service',
        'forensics-service',
      ];
      expectedTfvars.secret_access_bindings[`${prefix}-iam-internal-service-token`].splice(
        1,
        0,
        'forensics-dependency-facade',
      );
      expectedHelm.runtimePlaceholders['forensics-service-tls-enabled'] = 'true';
      expectedHelm.runtimePlaceholders['forensics-ai-inbox-enabled'] = 'true';
    }
    assert.deepEqual(JSON.parse(rendered.files[tfvarsPath]), expectedTfvars);
    assert.deepEqual(yaml.load(rendered.files[helmPath]), expectedHelm);
    assert.equal(
      rendered.files[baseline.config.outputs.backend],
      baseline.files[baseline.config.outputs.backend],
    );
  }
});

test('validation rejects bootstrap semantics even when an artifact hash is recomputed', async () => {
  await temporary(async (directory) => {
    const profile = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: directory,
    });
    const bootstrapPath = join(directory, profile.projectBootstrapTfvarsPath);
    const bootstrap = JSON.parse(await readFile(bootstrapPath, 'utf8'));
    bootstrap.project_id = 'different-customer-project';
    const source = JSON.stringify(bootstrap, null, 2) + '\n';
    await writeFile(bootstrapPath, source, 'utf8');
    const descriptorPath = join(directory, 'target-profile.json');
    const descriptor = JSON.parse(await readFile(descriptorPath, 'utf8'));
    descriptor.artifacts.projectBootstrap.sha256 = createHash('sha256')
      .update(source)
      .digest('hex');
    await writeFile(descriptorPath, JSON.stringify(descriptor, null, 2) + '\n', 'utf8');
    await assert.rejects(
      validateGreenfieldTargetProfile(descriptorPath),
      /project bootstrap project_id disagrees/u,
    );
  });
});

test('a rendered environment runs the tenancy control plane; production does not', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const helm = files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'];
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );

  // Production stays off while the release verdict is NOT_READY; the copied
  // environment is where tenancy is actually exercised.
  const base = (await readFile(resolve(repositoryRoot, BASE_FILES[1]), 'utf8')).replace(
    /\r\n?/gu,
    '\n',
  );
  assert.match(base, /^tenancy:\n {2}enabled: false$/mu);
  assert.match(helm, /^tenancy:\n {2}enabled: true$/mu);

  // The image, the Mongo bootstrap user and the workload identity travel with it,
  // or the switch turns on a Deployment that cannot pull, connect or authenticate.
  const values = yaml.load(helm);
  assert.equal(
    values.images['tenancy-service'].repository,
    'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/tenancy-service',
  );
  assert.deepEqual(
    values.mongodb.userReconcile.users.find((user) => user.name === 'tenancy'),
    {
      name: 'tenancy',
      secretSuffix: 'mongodb-bootstrap-tenancy-uri',
      secretPath: 'TENANCY_URI',
    },
  );
  assert.ok(values.workloadIdentity.deriveGoogleServiceAccounts.includes('tenancy-service'));

  assert.ok(tfvars.workload_service_accounts.includes('tenancy-service'));
  for (const suffix of ['tenancy-mongo-uri', 'mongodb-bootstrap-tenancy-uri']) {
    assert.ok(
      tfvars.secret_names.includes(`veyviz-staging-premium-cell-${suffix}`),
      `${suffix} must be declared for the rendered environment`,
    );
  }
  assert.deepEqual(tfvars.secret_access_bindings['veyviz-staging-premium-cell-tenancy-mongo-uri'], [
    'tenancy-service',
    'mongodb',
  ]);
  assert.deepEqual(
    tfvars.secret_access_bindings['veyviz-staging-premium-cell-mongodb-bootstrap-tenancy-uri'],
    ['mongodb'],
  );
  assert.deepEqual(
    tfvars.secret_access_bindings['veyviz-staging-premium-cell-iam-keycloak-smtp-hash-key'],
    ['iam-service'],
  );
});

test('the Terraform data disk is at least as large as the claim the chart binds to it', async () => {
  // Both numbers are read out of the real artifacts and compared. Restating the
  // expected size here would only agree with whichever side was written second --
  // and that is exactly how they drifted: the chart went to 150Gi for the 90-day
  // retention window while the Terraform variable stayed at its module default of
  // 50, leaving a 150Gi claim bound to a 50GB disk. Nothing fails at deploy time.
  // It fails when WiredTiger runs out of space and aborts, and every service loses
  // its database at once because there is one volume and no secondary.
  const { files } = await renderEnvironmentProfile({
    environment: 'staging',
    gcpProjectId: 'veyviz-staging',
    region: 'asia-south1',
    zone: 'asia-south1-b',
    hubDomain: 'staging.veyviz.com',
    ingestDomain: 'ingest-staging.veyviz.com',
    displayName: 'Veyviz Staging',
    tailnetDomain: 'tail4507f4.ts.net',
  });
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );

  const chartValues = yaml.load(
    await readFile(resolve(repositoryRoot, 'deploy/helm/veyviz-hub/values.yaml'), 'utf8'),
  );
  const claim = /^(\d+)Gi$/u.exec(String(chartValues.mongodb.storageSize));
  assert.ok(claim, 'mongodb.storageSize must be a whole number of Gi for this comparison to hold');

  assert.ok(
    tfvars.mongodb_data_disk_size_gb >= Number(claim[1]),
    `the chart binds a ${claim[1]}Gi claim to a ${tfvars.mongodb_data_disk_size_gb}GB Terraform disk`,
  );
});
