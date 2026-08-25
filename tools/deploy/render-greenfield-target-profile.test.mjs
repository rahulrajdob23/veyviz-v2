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

test('renders the day-one zonal single-node cluster shape', async () => {
  await temporary(async (directory) => {
    const profile = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: directory,
    });
    const tfvars = JSON.parse(await readFile(join(directory, profile.tfvarsPath), 'utf8'));
    assert.equal(profile.zone, 'us-central1-a');
    assert.equal(tfvars.cluster_location, 'us-central1-a');
    assert.equal(tfvars.enable_private_nodes, false);
    assert.equal(tfvars.create_cloud_nat, false);
    assert.deepEqual(Object.keys(tfvars.node_pools), ['app-e2']);
    const pool = tfvars.node_pools['app-e2'];
    assert.equal(pool.machine_type, 'e2-standard-2');
    assert.equal(pool.disk_size_gb, 50);
    assert.deepEqual(pool.node_locations, ['us-central1-a']);
    assert.equal(pool.min_node_count, 1);
    assert.equal(pool.max_node_count, 3);
    assert.equal(pool.total_min_node_count, undefined);
    assert.equal(pool.total_max_node_count, undefined);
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

test('validation rejects a re-hashed profile that restores the regional two-pool shape', async () => {
  await temporary(async (directory) => {
    const profile = await renderGreenfieldTargetProfile({
      config: target,
      outputDirectory: directory,
    });
    const tfvarsPath = join(directory, profile.tfvarsPath);
    const tfvars = JSON.parse(await readFile(tfvarsPath, 'utf8'));
    tfvars.node_pools['app-e2'] = {
      ...tfvars.node_pools['app-e2'],
      machine_type: 'e2-standard-4',
      node_locations: ['us-central1-a', 'us-central1-b'],
      min_node_count: undefined,
      max_node_count: undefined,
      total_min_node_count: 1,
      total_max_node_count: 6,
    };
    tfvars.node_pools['rollout-e2'] = { machine_type: 'e2-standard-2' };
    tfvars.enable_private_nodes = true;
    tfvars.create_cloud_nat = true;
    const source = JSON.stringify(tfvars, null, 2) + '\n';
    await writeFile(tfvarsPath, source, 'utf8');
    const descriptorPath = join(directory, 'target-profile.json');
    const descriptor = JSON.parse(await readFile(descriptorPath, 'utf8'));
    descriptor.artifacts.tfvars.sha256 = createHash('sha256').update(source).digest('hex');
    await writeFile(descriptorPath, JSON.stringify(descriptor, null, 2) + '\n', 'utf8');
    await assert.rejects(
      validateGreenfieldTargetProfile(descriptorPath),
      /public nodes with no Cloud NAT/u,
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
];
const environmentInput = {
  environment: 'staging',
  gcpProjectId: 'veyviz-staging',
  region: 'asia-south1',
  zone: 'asia-south1-a',
  hubDomain: 'staging.veyviz.com',
  ingestDomain: 'ingest-staging.veyviz.com',
  displayName: 'Veyviz Staging',
  tailnetDomain: 'tail4507f4.ts.net',
};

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
    smtpUser: 'staging-login@smtp.example.net',
    smtpFromAddress: 'staging-alerts@example.net',
  });
  const on = withIdentity.files['deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'];
  assert.match(on, /^ {2}alerts-email-enabled: 'true'$/mu);
  assert.match(on, /^ {2}report-email-enabled: 'true'$/mu);
  assert.match(on, /^ {2}alerts-smtp-user: staging-login@smtp\.example\.net$/mu);
  assert.match(on, /^ {2}smtp-from-address: staging-alerts@example\.net$/mu);

  // Half an identity switches the channel on and then throws on every delivery.
  assert.throws(
    () => normalizeEnvironmentInput({ ...environmentInput, smtpFromAddress: 'a@example.net' }),
    /must be supplied together or not at all/u,
  );
});

test('an environment keeps the production cluster, SQL and Redis shape', async () => {
  const { files } = await renderEnvironmentProfile(environmentInput);
  const tfvars = JSON.parse(
    files['deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],
  );
  const base = JSON.parse(await readFile(resolve(repositoryRoot, BASE_FILES[0]), 'utf8'));

  // Same machines, same pools, same zones as veyviz-product: this is not a
  // cheaper cut-down cell, it is the production shape on another project.
  assert.deepEqual(tfvars.node_pools, base.node_pools);
  assert.equal(tfvars.cluster_location, undefined, 'regional cluster, like production');
  assert.equal(tfvars.cloud_sql_instance_topology, base.cloud_sql_instance_topology);
  assert.equal(tfvars.cloud_sql_tier, base.cloud_sql_tier);
  assert.equal(tfvars.cloud_sql_availability_type, base.cloud_sql_availability_type);
  assert.equal(tfvars.redis_mode, base.redis_mode);
  assert.equal(tfvars.redis_instance_topology, base.redis_instance_topology);
  assert.equal(tfvars.mongo_mode, base.mongo_mode);

  // NEG zones follow the pools rather than the single input zone.
  assert.deepEqual(tfvars.edge_backend_neg_zones, ['asia-south1-a', 'asia-south1-b']);

  // The two things a copy must not inherit: undeletable resources, and a Cloud
  // NAT gateway measured at ~$251/month.
  assert.equal(tfvars.cluster_deletion_protection, false);
  assert.equal(tfvars.cloud_sql_deletion_protection, false);
  assert.equal(tfvars.enable_private_nodes, false);
  assert.equal(tfvars.create_cloud_nat, false);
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
