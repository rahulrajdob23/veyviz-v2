import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { validateServicePackCatalog } from './validate-service-pack-catalog.mjs';

const capabilityCatalog = [
  {
    id: 'platform-core',
    version: 'v1',
    menuIds: ['appShell'],
    routes: ['/login'],
    permissions: ['iam.permissions.read'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['platform-core'],
    connectivityModes: ['tailscale'],
    validationChecks: ['platform-core-present'],
  },
  {
    id: 'lnpr',
    version: 'v1',
    menuIds: ['lnpr'],
    routes: ['/lnpr'],
    permissions: ['lpr.policies.read'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['lnpr'],
    connectivityModes: ['tailscale'],
    validationChecks: ['lnpr-present'],
  },
];

const serviceCatalog = [
  {
    id: 'platform-core',
    version: 'v1',
    services: ['web'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: [],
    tenantDedicatedResources: [],
    validationChecks: ['platform-core-present'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'lnpr',
    version: 'v1',
    services: ['analytics-service'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: [],
    tenantDedicatedResources: [],
    validationChecks: ['lnpr-present'],
    sharedReferenceAllowed: true,
  },
];

test('reports catalog packs missing from deploy/k8s/base and rendered decisions', async () => {
  const fixture = await makeFixture();
  await writePack(fixture.baseDir, 'platform-core');
  await writeTenantProfile(fixture.profilesDir, { lnprState: 'enabled' });
  await writeRenderedDecision(fixture.renderedDir, {
    id: 'lnpr',
    state: 'deployed',
    placement: 'tenant-dedicated',
    capabilityPackRefs: ['lnpr'],
  });

  const result = await validateFixture(fixture);

  assert.equal(result.valid, false);
  assertIssue(result, 'missing-service-pack-directory', 'deploy/k8s/base/lnpr');
  assertIssue(
    result,
    'rendered-missing-service-pack',
    'rendered/k8s/prod/cell/acme/service-pack-decisions.json',
  );
});

test('rejects a rendered deployed service pack backed only by a disabled capability', async () => {
  const fixture = await makeFixture();
  await writePack(fixture.baseDir, 'platform-core');
  await writePack(fixture.baseDir, 'lnpr');
  await writeTenantProfile(fixture.profilesDir, { lnprState: 'disabled' });
  await writeRenderedDecision(fixture.renderedDir, {
    id: 'lnpr',
    state: 'deployed',
    placement: 'tenant-dedicated',
    capabilityPackRefs: ['lnpr'],
  });

  const result = await validateFixture(fixture);

  assert.equal(result.valid, false);
  assertIssue(
    result,
    'disabled-capability-rendered',
    'spec.servicePacks[id=lnpr].capabilityPackRefs',
  );
});

test('accepts complete pack files and omitted disabled capabilities', async () => {
  const fixture = await makeFixture();
  await writePack(fixture.baseDir, 'platform-core');
  await writePack(fixture.baseDir, 'lnpr');
  await writeTenantProfile(fixture.profilesDir, { lnprState: 'disabled' });
  await writeRenderedDecision(fixture.renderedDir, {
    id: 'lnpr',
    state: 'omitted',
    placement: 'shared',
    capabilityPackRefs: [],
  });

  const result = await validateFixture(fixture);

  assert.deepEqual(result.issues, []);
  assert.equal(result.valid, true);
});

async function validateFixture(fixture) {
  return validateServicePackCatalog({
    baseDir: fixture.baseDir,
    profilesDir: fixture.profilesDir,
    renderedDir: fixture.renderedDir,
    repoRoot: fixture.repoRoot,
    capabilityCatalog,
    serviceCatalog,
  });
}

async function makeFixture() {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'veyviz-service-pack-catalog-'));
  const baseDir = path.join(repoRoot, 'deploy', 'k8s', 'base');
  const profilesDir = path.join(repoRoot, 'deploy', 'k8s', 'profiles', 'tenants');
  const renderedDir = path.join(repoRoot, 'rendered', 'k8s');
  await fs.mkdir(baseDir, { recursive: true });
  await fs.mkdir(profilesDir, { recursive: true });
  await fs.mkdir(renderedDir, { recursive: true });
  await fs.writeFile(
    path.join(baseDir, 'kustomization.yaml'),
    [
      'apiVersion: kustomize.config.k8s.io/v1beta1',
      'kind: Kustomization',
      'resources:',
      '  - platform-core',
      '  - lnpr',
      '',
    ].join('\n'),
  );
  return { repoRoot, baseDir, profilesDir, renderedDir };
}

async function writePack(baseDir, id) {
  const packDir = path.join(baseDir, id);
  await fs.mkdir(packDir, { recursive: true });
  await fs.writeFile(
    path.join(packDir, 'kustomization.yaml'),
    [
      'apiVersion: kustomize.config.k8s.io/v1beta1',
      'kind: Kustomization',
      'resources:',
      '  - capability-pack.yaml',
      '  - service-pack.yaml',
      '',
    ].join('\n'),
  );
  await fs.writeFile(
    path.join(packDir, 'capability-pack.yaml'),
    [
      'apiVersion: veyviz.io/v1alpha1',
      'kind: CapabilityPack',
      'metadata:',
      `  name: ${id}`,
      'spec:',
      `  id: ${id}`,
      '  version: v1',
      '  servicePackRefs:',
      `    - ${id}`,
      '',
    ].join('\n'),
  );
  await fs.writeFile(
    path.join(packDir, 'service-pack.yaml'),
    [
      'apiVersion: veyviz.io/v1alpha1',
      'kind: ServicePack',
      'metadata:',
      `  name: ${id}`,
      'spec:',
      `  id: ${id}`,
      '  version: v1',
      '  capabilityPackRefs:',
      `    - ${id}`,
      '',
    ].join('\n'),
  );
  await fs.writeFile(path.join(packDir, 'README.md'), `# ${id}\n`);
}

async function writeTenantProfile(profilesDir, { lnprState }) {
  await fs.writeFile(
    path.join(profilesDir, 'acme-premium-cell.yaml'),
    [
      'apiVersion: veyviz.io/v1alpha1',
      'kind: TenantDeploymentProfile',
      'metadata:',
      '  name: acme-premium-cell',
      'spec:',
      '  capabilityPacks:',
      '    - id: platform-core',
      '      version: v1',
      '      state: enabled',
      '      servicePackRefs:',
      '        - platform-core',
      '    - id: lnpr',
      '      version: v1',
      `      state: ${lnprState}`,
      '      servicePackRefs:',
      '        - lnpr',
      '',
    ].join('\n'),
  );
}

async function writeRenderedDecision(renderedDir, servicePack) {
  const outputDir = path.join(renderedDir, 'prod', 'cell', 'acme');
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(
    path.join(outputDir, 'service-pack-decisions.json'),
    `${JSON.stringify(
      {
        kind: 'TenantServicePackDecisions',
        metadata: {
          annotations: {
            'veyviz.io/source-profile': 'deploy/k8s/profiles/tenants/acme-premium-cell.yaml',
          },
        },
        spec: {
          servicePacks: [
            {
              id: 'platform-core',
              state: 'deployed',
              placement: 'tenant-dedicated',
              capabilityPackRefs: ['platform-core'],
            },
            servicePack,
          ],
        },
      },
      null,
      2,
    )}\n`,
  );
}

function assertIssue(result, code, pathFragment) {
  assert.ok(
    result.issues.some((issue) => issue.code === code && issue.path.includes(pathFragment)),
    `expected ${code} at ${pathFragment}\n${JSON.stringify(result.issues, null, 2)}`,
  );
}
