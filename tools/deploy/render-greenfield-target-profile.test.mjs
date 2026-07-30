import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';
import {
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
