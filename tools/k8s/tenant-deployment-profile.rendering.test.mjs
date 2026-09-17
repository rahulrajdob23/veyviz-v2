import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  renderTenantDeploymentDecisions,
  TenantDeploymentRenderError,
} = require('../../libs/shared/dist/domain/tenant-deployment-rendering.js');

function baseProfile(overrides = {}) {
  const tier = overrides.tier ?? 'shared';
  const premium = tier === 'premium-cell';

  return {
    apiVersion: 'veyviz.io/v1alpha1',
    kind: 'TenantDeploymentProfile',
    metadata: {
      name: premium ? 'acme-premium-cell' : 'demo-shared',
    },
    spec: {
      tenant: {
        id: premium ? 'acme' : 'demo',
        keycloakRealm: premium ? 'acme' : 'demo',
        hosts: [premium ? 'acme.example' : 'demo.stage.example'],
      },
      environmentProfile: {
        name: premium ? 'prod' : 'stage',
        platform: 'gke-standard-regional',
        region: 'asia-south1',
        clusterRef: premium ? 'gke-prod-asia-south1' : 'gke-stage-asia-south1',
      },
      isolation: {
        tier,
        cellRef: premium ? 'cell-acme-prod' : 'shared-stage',
        namespace: premium ? 'veyviz-cell-acme-prod' : 'veyviz-shared-stage',
      },
      connectivity: {
        mode: premium ? 'dual' : 'tailscale',
        ingressClass: premium ? 'istio-selective' : 'gke',
      },
      security: {
        workloadIdentity: true,
        secretManager: true,
        humanAuthRealmRef: premium ? 'keycloak/acme' : 'keycloak/demo',
      },
      capabilityPacks: [
        {
          id: 'platform-core',
          version: 'v1',
          state: 'enabled',
          servicePackRefs: ['platform-core'],
        },
        {
          id: premium ? 'lnpr' : 'dashboard',
          version: 'v1',
          state: 'enabled',
          servicePackRefs: [premium ? 'lnpr' : 'dashboard'],
        },
        {
          id: 'forensics',
          version: 'v1',
          state: 'disabled',
          servicePackRefs: [],
        },
      ],
      servicePacks: overrides.servicePacks ?? [],
      menuProjection: {
        source: 'capabilityPacks',
        independentConfigAllowed: false,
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

function byId(entries, id) {
  const entry = entries.find((candidate) => candidate.id === id);
  assert.ok(entry, `missing entry ${id}`);
  return entry;
}

test('renders shared tenant decisions as shared references with generated menu projection', () => {
  const result = renderTenantDeploymentDecisions(baseProfile());

  assert.deepEqual(result.enabledCapabilityIds, ['platform-core', 'dashboard']);
  assert.deepEqual(
    result.menuProjection.items.map((item) => item.menuId),
    ['appShell', 'health', 'dashboard'],
  );

  assert.equal(byId(result.servicePacks, 'platform-core').state, 'shared-reference');
  assert.equal(byId(result.servicePacks, 'platform-core').placement, 'shared');
  assert.equal(byId(result.servicePacks, 'dashboard').state, 'shared-reference');
  assert.equal(byId(result.servicePacks, 'dashboard').placement, 'shared');
  assert.equal(byId(result.servicePacks, 'forensics').state, 'omitted');
});

test('renders premium-cell tenant decisions as tenant-dedicated deployments', () => {
  const result = renderTenantDeploymentDecisions(baseProfile({ tier: 'premium-cell' }));

  assert.deepEqual(result.enabledCapabilityIds, ['platform-core', 'lnpr']);
  // `/billing` joined `platform-core` when BILL-001's pay-only sign-in landed, and this expectation
  // was not updated with it -- so `k8s:tools:test` has been RED on trunk since that lane, for a
  // reason that has nothing to do with what it checks. Recorded rather than silently corrected: a
  // gate left red is a gate nobody reads, and the next real failure here would have been assumed to
  // be this one. `/settings/lnpr` is listed because the `lnpr` pack declares it; that route does not
  // exist as a page, which is a separate catalog-staleness defect and is NOT fixed by editing this
  // expectation.
  assert.deepEqual(
    result.menuProjection.routes.map((route) => route.route),
    ['/login', '/api/healthz', '/billing', '/lnpr', '/settings/lnpr'],
  );

  assert.equal(byId(result.servicePacks, 'platform-core').state, 'deployed');
  assert.equal(byId(result.servicePacks, 'platform-core').placement, 'tenant-dedicated');
  assert.equal(byId(result.servicePacks, 'lnpr').state, 'deployed');
  assert.equal(byId(result.servicePacks, 'lnpr').placement, 'tenant-dedicated');
  assert.equal(byId(result.servicePacks, 'forensics').state, 'omitted');
});

test('rejects shared tenant service packs rendered as tenant-dedicated deployments', () => {
  assert.throws(
    () =>
      renderTenantDeploymentDecisions(
        baseProfile({
          servicePacks: [
            {
              id: 'dashboard',
              version: 'v1',
              state: 'deployed',
              placement: 'tenant-dedicated',
              capabilityPackRefs: ['dashboard'],
            },
          ],
        }),
      ),
    TenantDeploymentRenderError,
  );
});

test('rejects premium-cell service packs rendered as shared references', () => {
  assert.throws(
    () =>
      renderTenantDeploymentDecisions(
        baseProfile({
          tier: 'premium-cell',
          servicePacks: [
            {
              id: 'lnpr',
              version: 'v1',
              state: 'shared-reference',
              placement: 'shared',
              capabilityPackRefs: ['lnpr'],
            },
          ],
        }),
      ),
    TenantDeploymentRenderError,
  );
});
