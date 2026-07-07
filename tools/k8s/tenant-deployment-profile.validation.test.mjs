import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  validateTenantDeploymentProfile,
} = require('../../libs/shared/dist/domain/tenant-deployment-profile.js');

function baseProfile() {
  return {
    apiVersion: 'veyviz.io/v1alpha1',
    kind: 'TenantDeploymentProfile',
    metadata: {
      name: 'demo-shared',
    },
    spec: {
      tenant: {
        id: 'demo',
        keycloakRealm: 'demo',
        hosts: ['demo.stage.example'],
      },
      environmentProfile: {
        name: 'stage',
        platform: 'gke-standard-regional',
        region: 'asia-south1',
        clusterRef: 'gke-stage-asia-south1',
      },
      isolation: {
        tier: 'shared',
        cellRef: 'shared-stage',
        namespace: 'veyviz-shared-stage',
      },
      connectivity: {
        mode: 'tailscale',
        ingressClass: 'gke',
      },
      security: {
        workloadIdentity: true,
        secretManager: true,
        humanAuthRealmRef: 'keycloak/demo',
      },
      capabilityPacks: [
        {
          id: 'platform-core',
          version: 'v1',
          state: 'enabled',
          servicePackRefs: ['platform-core'],
        },
        {
          id: 'dashboard',
          version: 'v1',
          state: 'enabled',
          servicePackRefs: ['dashboard'],
        },
      ],
      servicePacks: [
        {
          id: 'platform-core',
          version: 'v1',
          state: 'shared-reference',
          placement: 'shared',
          capabilityPackRefs: ['platform-core'],
        },
        {
          id: 'dashboard',
          version: 'v1',
          state: 'shared-reference',
          placement: 'shared',
          capabilityPackRefs: ['dashboard'],
        },
      ],
      menuProjection: {
        source: 'capabilityPacks',
        independentConfigAllowed: false,
        items: [
          {
            menuId: 'dashboard',
            capabilityPackId: 'dashboard',
            routes: ['/'],
          },
        ],
      },
      validation: {
        denyUnknownCapabilityPacks: true,
        denyUnknownServicePacks: true,
        denyIndependentMenuProjection: true,
        denyServicePackWithoutCapabilityPack: true,
        denyMenuProjectionWithoutCapabilityPack: true,
      },
    },
  };
}

function issueCodesFor(profile) {
  return validateTenantDeploymentProfile(profile).issues.map((issue) => issue.code);
}

test('accepts a capability-backed menu projection and shared service pack reference', () => {
  const result = validateTenantDeploymentProfile(baseProfile());

  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
});

test('rejects an unsupported connectivity mode', () => {
  const profile = baseProfile();
  profile.spec.connectivity.mode = 'direct-wire';

  assert.match(issueCodesFor(profile).join('\n'), /invalid-connectivity-mode/);
});

test('rejects an unsupported environment profile', () => {
  const profile = baseProfile();
  profile.spec.environmentProfile.name = 'qa';

  assert.match(issueCodesFor(profile).join('\n'), /invalid-environment-profile/);
});

test('rejects a menu projection whose capability pack is disabled', () => {
  const profile = baseProfile();
  profile.spec.capabilityPacks[1].state = 'disabled';

  assert.match(issueCodesFor(profile).join('\n'), /menu-without-enabled-capability-pack/);
});

test('rejects a deployed service pack without an enabled capability pack', () => {
  const profile = baseProfile();
  profile.spec.capabilityPacks[1].state = 'disabled';
  profile.spec.servicePacks[1].state = 'deployed';
  profile.spec.servicePacks[1].placement = 'tenant-dedicated';

  assert.match(issueCodesFor(profile).join('\n'), /service-pack-without-enabled-capability-pack/);
});

test('rejects a shared-reference service pack without an enabled capability pack', () => {
  const profile = baseProfile();
  profile.spec.capabilityPacks[1].state = 'disabled';

  assert.match(issueCodesFor(profile).join('\n'), /service-pack-without-enabled-capability-pack/);
});

test('rejects a shared tenant service pack with tenant-dedicated placement', () => {
  const profile = baseProfile();
  profile.spec.servicePacks[1].state = 'deployed';
  profile.spec.servicePacks[1].placement = 'tenant-dedicated';

  assert.match(issueCodesFor(profile).join('\n'), /invalid-service-pack-placement-for-isolation/);
});

test('rejects a premium-cell tenant service pack with shared-reference placement', () => {
  const profile = baseProfile();
  profile.metadata.name = 'acme-premium-cell';
  profile.spec.environmentProfile.name = 'prod';
  profile.spec.tenant.id = 'acme';
  profile.spec.tenant.keycloakRealm = 'acme';
  profile.spec.tenant.hosts = ['acme.example'];
  profile.spec.isolation.tier = 'premium-cell';
  profile.spec.isolation.cellRef = 'cell-acme-prod';
  profile.spec.isolation.namespace = 'veyviz-cell-acme-prod';
  profile.spec.connectivity.mode = 'dual';
  profile.spec.connectivity.ingressClass = 'istio-selective';

  assert.match(issueCodesFor(profile).join('\n'), /invalid-service-pack-placement-for-isolation/);
});
