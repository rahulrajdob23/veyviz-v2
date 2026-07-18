import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  DEFAULTS,
  evaluateSnapshot,
  formatHumanResult,
  parseArgs,
  parseRedisPublisherEvidenceFile,
  parseRedisPublisherGsaEmails,
  parseRedisPublisherNetworkPolicySummary,
  parseRedisPublisherRuntimeConfigSummary,
  parseRedisPublisherSecretProviderSummary,
  parseRedisPublisherServiceSummary,
  parseRedisPublisherWorkloadSecuritySummary,
} from './redis-publisher-activation-preflight.mjs';

const bridgeGsa = 'vevyiz-redis-publisher-ef5adf@vevyiz-tenants.iam.gserviceaccount.com';
const gatewayGsa = 'vevyiz-redis-publisher-20f41e@vevyiz-tenants.iam.gserviceaccount.com';

function readyWorkload() {
  return { desired: 1, ready: 1, available: 1, updated: 1 };
}

function completeSnapshot(overrides = {}) {
  return {
    helmStatusText: 'STATUS: deployed',
    helmValues: {
      redisPublisherBridgeEnabled: true,
      redisPublisherBridgeRuntimeRegistryEnabled: true,
      redisPublisherGatewayEnabled: true,
      redisPublisherGatewayTailscaleEnabled: true,
      redisPublisherGatewayTailscaleServiceTag: 'tag:veyviz-redis-publisher-prod',
      bridgeImage:
        'asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/redis-publisher-bridge@sha256:4870',
      gatewayImage: 'redis@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99',
    },
    terraformSource: {
      path: 'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
      workloadServiceAccounts: ['redis-publisher-bridge', 'redis-publisher-gateway'],
      secretNames: [...DEFAULTS.secrets],
      secretAccessBindings: {
        'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment': ['redis-publisher-bridge'],
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': [
          'redis-publisher-gateway',
        ],
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': ['redis-publisher-bridge'],
        'vevyiz-tenants-premium-cell-analytics-redis-url': [
          'analytics-service',
          'redis-publisher-bridge',
        ],
        'vevyiz-tenants-premium-cell-topology-redis-url': [
          'topology-service',
          'redis-publisher-bridge',
        ],
        'vevyiz-tenants-premium-cell-api-internal-service-token': [
          'api-gateway-core',
          'redis-publisher-bridge',
        ],
      },
    },
    secretVersions: Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
    gsaExists: {
      [bridgeGsa]: true,
      [gatewayGsa]: true,
    },
    redisPublisherGsaEmails: {
      bridge: bridgeGsa,
      gateway: gatewayGsa,
    },
    networkPolicies: {
      bridgePolicyRendered: true,
      bridgeEgressConstrained: true,
      gatewayPolicyRendered: true,
      gatewayEgressDenied: true,
    },
    secretProviders: {
      bridgeProviderRendered: true,
      bridgeRuntimeRegistrySecretPathsReady: true,
      bridgeStaticAclFragmentOmitted: true,
      gatewayProviderRendered: true,
      gatewaySecretPathsReady: true,
    },
    serviceExposure: {
      gatewayServiceRendered: true,
      gatewayServiceInternalOnly: true,
      tailnetServiceRendered: true,
      tailnetServiceTailscaleLoadBalancer: true,
      tailnetServiceMetadataReady: true,
    },
    workloadSecurity: {
      bridgeDeploymentRendered: true,
      bridgePodSecurityReady: true,
      bridgeContainerSecurityReady: true,
      gatewayStatefulSetRendered: true,
      gatewayPodSecurityReady: true,
      gatewayContainerSecurityReady: true,
    },
    runtimeConfig: {
      bridgeRuntimeFileEnvReady: true,
      gatewaySecretFileEnvReady: true,
      gatewayTlsOnlyRedisConfigReady: true,
      gatewayPkiMountsReady: true,
    },
    pkiSecretKeys: [
      'internal-http-ca.crt',
      'node-extra-ca-bundle.crt',
      'redis-publisher-gateway.crt',
      'redis-publisher-gateway.key',
    ],
    tailscale: {
      operatorReady: true,
      namespaceExists: true,
    },
    workloads: {
      deployments: {
        'redis-publisher-bridge': readyWorkload(),
      },
      statefulsets: {
        'redis-publisher-gateway': readyWorkload(),
      },
      services: {
        'redis-publisher-gateway': true,
        'redis-publisher-gateway-tailnet': true,
      },
      tailnetService: {
        ready: true,
        conditionStatus: 'True',
        reason: 'ProxyCreated',
        message: 'ProxyCreated',
        ingressCount: 2,
      },
    },
    externalConnectivityProof: {
      status: 'passed',
      artifact:
        'artifacts/redis-publisher/test-run/redis-publisher-external-connectivity-proof.json',
    },
    ...overrides,
  };
}

test('preflight proves Terraform source declares Redis publisher activation prerequisites', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.ok(
    result.checks.some(
      (check) => check.name === 'Terraform source declares Redis publisher workload identities',
    ),
  );
  assert.ok(
    result.checks.some(
      (check) => check.name === 'Terraform source declares Redis publisher secret shells',
    ),
  );
  assert.ok(
    result.checks.some(
      (check) => check.name === 'Terraform source grants Redis publisher secret access',
    ),
  );
});

test('preflight fails when Terraform source omits Redis publisher Secret Manager access', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      terraformSource: {
        ...completeSnapshot().terraformSource,
        secretAccessBindings: {
          'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': [
            'redis-publisher-gateway',
          ],
        },
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) => check.name === 'Terraform source grants Redis publisher secret access',
    ),
  );
});

test('preflight passes when Redis publisher runtime prerequisites and workloads are ready', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(result.failed.length, 0);
  assert.equal(result.pending.length, 0);
});

test('preflight requires Redis publisher runtime images to be digest pinned', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      helmValues: {
        ...completeSnapshot().helmValues,
        gatewayImage: 'redis:7-alpine',
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'redis-publisher-gateway image digest pinned'),
  );
});

test('preflight proves rendered Redis publisher NetworkPolicies constrain egress', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.ok(
    result.checks.some(
      (check) => check.name === 'redis publisher bridge NetworkPolicy egress constrained',
    ),
  );
  assert.ok(
    result.checks.some(
      (check) => check.name === 'redis publisher gateway NetworkPolicy egress denied',
    ),
  );
});

test('preflight fails when rendered Redis publisher NetworkPolicies allow broad egress', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      networkPolicies: {
        bridgePolicyRendered: true,
        bridgeEgressConstrained: false,
        gatewayPolicyRendered: true,
        gatewayEgressDenied: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) => check.name === 'redis publisher bridge NetworkPolicy egress constrained',
    ),
  );
  assert.ok(
    result.failed.some(
      (check) => check.name === 'redis publisher gateway NetworkPolicy egress denied',
    ),
  );
});

test('preflight proves rendered Redis publisher SecretProviderClasses mount activation secrets', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.ok(
    result.checks.some(
      (check) => check.name === 'redis publisher bridge SecretProviderClass runtime secrets ready',
    ),
  );
  assert.ok(
    result.checks.some(
      (check) => check.name === 'redis publisher gateway SecretProviderClass admin secret ready',
    ),
  );
});

test('preflight fails when rendered Redis publisher SecretProviderClasses drift', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretProviders: {
        bridgeProviderRendered: true,
        bridgeRuntimeRegistrySecretPathsReady: false,
        bridgeStaticAclFragmentOmitted: false,
        gatewayProviderRendered: true,
        gatewaySecretPathsReady: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) => check.name === 'redis publisher bridge SecretProviderClass runtime secrets ready',
    ),
  );
  assert.ok(
    result.failed.some(
      (check) => check.name === 'redis publisher gateway SecretProviderClass admin secret ready',
    ),
  );
});

test('preflight proves rendered Redis publisher services expose only the approved surfaces', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher gateway internal service ready'),
  );
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher gateway tailnet service ready'),
  );
});

test('preflight fails when rendered Redis publisher service exposure drifts', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      serviceExposure: {
        gatewayServiceRendered: true,
        gatewayServiceInternalOnly: false,
        tailnetServiceRendered: true,
        tailnetServiceTailscaleLoadBalancer: false,
        tailnetServiceMetadataReady: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher gateway internal service ready'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher gateway tailnet service ready'),
  );
});

test('preflight proves rendered Redis publisher workloads use hardened pod security', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher bridge workload security ready'),
  );
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher gateway workload security ready'),
  );
});

test('preflight fails when rendered Redis publisher workload security drifts', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      workloadSecurity: {
        bridgeDeploymentRendered: true,
        bridgePodSecurityReady: false,
        bridgeContainerSecurityReady: false,
        gatewayStatefulSetRendered: true,
        gatewayPodSecurityReady: false,
        gatewayContainerSecurityReady: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher bridge workload security ready'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher gateway workload security ready'),
  );
});

test('preflight proves rendered Redis publisher runtime config uses file-backed TLS wiring', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher bridge runtime file env ready'),
  );
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher gateway secret file env ready'),
  );
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher gateway TLS redis config ready'),
  );
  assert.ok(
    result.checks.some((check) => check.name === 'redis publisher gateway PKI mounts ready'),
  );
});

test('preflight fails when rendered Redis publisher runtime config drifts', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      runtimeConfig: {
        bridgeRuntimeFileEnvReady: false,
        gatewaySecretFileEnvReady: false,
        gatewayTlsOnlyRedisConfigReady: false,
        gatewayPkiMountsReady: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher bridge runtime file env ready'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher gateway secret file env ready'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher gateway TLS redis config ready'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher gateway PKI mounts ready'),
  );
  assert.ok(result.blockers.some((blocker) => blocker.category === 'runtime-config'));
});

test('preflight fails when required Redis publisher Secret Manager versions are missing', () => {
  const snapshot = completeSnapshot({
    secretVersions: {
      ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
      'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
      'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': 0,
      'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment': 0,
    },
  });

  const result = evaluateSnapshot(snapshot);

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) =>
        check.name ===
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password has enabled version',
    ),
  );
  assert.ok(
    result.failed.some(
      (check) =>
        check.name ===
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url has enabled version',
    ),
  );
});

test('preflight groups activation blockers into operator action categories', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': 0,
      },
      gsaExists: {
        [bridgeGsa]: false,
        [gatewayGsa]: false,
      },
      pkiSecretKeys: ['internal-http-ca.crt', 'node-extra-ca-bundle.crt'],
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeEnabled: false,
        redisPublisherGatewayEnabled: false,
        redisPublisherGatewayTailscaleEnabled: false,
      },
    }),
  );

  assert.deepEqual(
    result.blockers.map((blocker) => blocker.category),
    ['secret-manager', 'workload-identity', 'gateway-pki', 'runtime-enable'],
  );
  assert.ok(
    result.blockers
      .find((blocker) => blocker.category === 'secret-manager')
      ?.items.includes(
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password has enabled version',
      ),
  );
  assert.match(
    result.blockers.find((blocker) => blocker.category === 'secret-manager')?.nextAction || '',
    /Terraform-generated secret material/i,
  );
  assert.match(
    result.blockers.find((blocker) => blocker.category === 'secret-manager')?.nextAction || '',
    /runtime_secret_value_overrides/i,
  );
  assert.match(
    result.blockers.find((blocker) => blocker.category === 'secret-manager')?.nextAction || '',
    /do not create the password and URL independently/i,
  );
  assert.match(
    result.blockers.find((blocker) => blocker.category === 'runtime-enable')?.nextAction || '',
    /Do not enable Helm runtime flags/i,
  );
});

test('preflight summarizes blocker resolution actions for status handoffs', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': 0,
      },
      gsaExists: {
        [bridgeGsa]: false,
        [gatewayGsa]: false,
      },
      pkiSecretKeys: ['internal-http-ca.crt', 'node-extra-ca-bundle.crt'],
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeEnabled: false,
        redisPublisherGatewayEnabled: false,
        redisPublisherGatewayTailscaleEnabled: false,
      },
    }),
  );

  assert.deepEqual(result.blockerResolutionSummary, {
    totalBlockerCategories: 4,
    firstBlockerCategory: 'secret-manager',
    nextActions: [
      {
        category: 'secret-manager',
        title: 'Secret Manager material',
        itemCount: 2,
        nextAction:
          'Create the two matching Redis gateway Secret Manager versions through either Terraform-generated secret material (`manage_secret_material=true`) or the operator-supplied `runtime_secret_value_overrides` helper; do not create the password and URL independently.',
      },
      {
        category: 'workload-identity',
        title: 'Redis publisher Workload Identity',
        itemCount: 2,
        nextAction:
          'Apply or repair Terraform-managed Redis publisher Google service accounts and Workload Identity bindings.',
      },
      {
        category: 'gateway-pki',
        title: 'Redis publisher gateway PKI',
        itemCount: 2,
        nextAction:
          'Rotate or recreate approved internal-http-pki material so the Redis publisher gateway cert and key exist.',
      },
      {
        category: 'runtime-enable',
        title: 'Redis publisher Helm activation flags',
        itemCount: 3,
        nextAction:
          'Do not enable Helm runtime flags until Secret Manager, Workload Identity, PKI, and preflight blockers are clear.',
      },
    ],
  });
});

test('preflight summarizes readiness percentages and blocker categories', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': 0,
      },
      gsaExists: {
        [bridgeGsa]: false,
        [gatewayGsa]: false,
      },
      pkiSecretKeys: ['internal-http-ca.crt', 'node-extra-ca-bundle.crt'],
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeEnabled: false,
        redisPublisherGatewayEnabled: false,
        redisPublisherGatewayTailscaleEnabled: false,
      },
    }),
  );

  assert.deepEqual(result.readinessSummary, {
    totalChecks: 37,
    passedChecks: 28,
    failedChecks: 9,
    passPercent: 76,
    pendingCount: 1,
    blockerCategories: ['secret-manager', 'workload-identity', 'gateway-pki', 'runtime-enable'],
    liveActivationReady: false,
  });
});

test('preflight summarizes readiness phases separately', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': 0,
      },
      gsaExists: {
        [bridgeGsa]: false,
        [gatewayGsa]: false,
      },
      pkiSecretKeys: ['internal-http-ca.crt', 'node-extra-ca-bundle.crt'],
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeEnabled: false,
        redisPublisherGatewayEnabled: false,
        redisPublisherGatewayTailscaleEnabled: false,
      },
    }),
  );

  assert.deepEqual(result.readinessPhaseSummary, {
    sourceEvidenceReady: true,
    externalDependenciesReady: false,
    runtimeActivationReady: false,
    unexpectedBlockersReady: true,
    sourceBlockerCategories: [],
    externalBlockerCategories: ['secret-manager', 'workload-identity', 'gateway-pki'],
    runtimeBlockerCategories: ['runtime-enable'],
    unexpectedBlockerCategories: [],
  });
});

test('preflight summarizes activation dependencies by missing live material', () => {
  const blocked = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': 0,
      },
      gsaExists: {
        [bridgeGsa]: false,
        [gatewayGsa]: false,
      },
      pkiSecretKeys: ['internal-http-ca.crt', 'node-extra-ca-bundle.crt'],
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeEnabled: false,
        redisPublisherGatewayEnabled: false,
        redisPublisherGatewayTailscaleEnabled: false,
      },
    }),
  );

  assert.deepEqual(blocked.activationDependencySummary, {
    secretVersionsReady: false,
    missingSecretVersions: [
      'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password',
      'vevyiz-tenants-premium-cell-redis-publisher-gateway-url',
    ],
    workloadIdentityReady: false,
    missingGsaEmails: [bridgeGsa, gatewayGsa],
    gatewayPkiReady: false,
    missingPkiKeys: ['redis-publisher-gateway.crt', 'redis-publisher-gateway.key'],
    tailscaleReady: true,
    runtimeFlagsReady: false,
    disabledRuntimeFlags: [
      'redisPublisherBridge.enabled',
      'redisPublisherGateway.enabled',
      'redisPublisherGateway.tailscale.enabled',
    ],
    externalDependenciesReady: false,
    runtimeEnableReady: false,
  });

  const ready = evaluateSnapshot(completeSnapshot());
  assert.deepEqual(ready.activationDependencySummary, {
    secretVersionsReady: true,
    missingSecretVersions: [],
    workloadIdentityReady: true,
    missingGsaEmails: [],
    gatewayPkiReady: true,
    missingPkiKeys: [],
    tailscaleReady: true,
    runtimeFlagsReady: true,
    disabledRuntimeFlags: [],
    externalDependenciesReady: true,
    runtimeEnableReady: true,
  });
});

test('preflight classifies rejected Redis Tailnet proxy as an external Tailscale dependency', () => {
  const base = completeSnapshot();
  const result = evaluateSnapshot(
    completeSnapshot({
      workloads: {
        ...base.workloads,
        tailnetService: {
          ready: false,
          conditionStatus: 'False',
          reason: 'ProxyFailed',
          message:
            'failed to provision: requested tags [tag:veyviz-redis-publisher-prod] are invalid or not permitted',
          ingressCount: 0,
        },
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.deepEqual(result.readinessSummary.blockerCategories, ['tailscale']);
  assert.equal(result.readinessPhaseSummary.externalDependenciesReady, false);
  assert.deepEqual(result.readinessPhaseSummary.externalBlockerCategories, ['tailscale']);
  assert.equal(result.readinessPhaseSummary.runtimeActivationReady, true);
  assert.equal(result.activationDependencySummary.tailscaleReady, false);
  assert.equal(result.activationDependencySummary.externalDependenciesReady, false);
  assert.deepEqual(result.tailnetTagPermissionSummary, {
    required: true,
    ready: false,
    configuredServiceTag: 'tag:veyviz-redis-publisher-prod',
    conditionStatus: 'False',
    reason: 'ProxyFailed',
    ingressCount: 0,
    tagPermissionRejected: true,
    rejectedRequestedTags: ['tag:veyviz-redis-publisher-prod'],
    operatorNamespaceReady: true,
    operatorDeploymentReady: true,
    nextAction:
      'Permit the Kubernetes Tailscale operator OAuth client to create devices with tag:veyviz-redis-publisher-prod.',
  });
  assert.match(
    result.blockers[0].nextAction,
    /Permit the Kubernetes Tailscale operator OAuth client/u,
  );
  assert.match(result.blockers[0].nextAction, /tag:veyviz-redis-publisher-prod/u);
  assert.match(
    formatHumanResult(result).join('\n'),
    /TAILNET_TAG required=true ready=false configured=tag:veyviz-redis-publisher-prod rejected=tag:veyviz-redis-publisher-prod permissionRejected=true/u,
  );
});

test('preflight carries target metadata for multi-tenant activation evidence', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      checkedAtUtc: '2026-06-27T10:15:00.000Z',
      target: {
        namespace: 'vevyiz-tenants',
        release: 'vevyiz-tenants',
        project: 'vevyiz-tenants',
        chart: 'deploy/helm/veyviz-hub',
        values: [
          'deploy/helm/veyviz-hub/values.yaml',
          'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
        ],
        tenantTfvars: 'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
      },
    }),
  );

  assert.deepEqual(result.targetSummary, {
    checkedAtUtc: '2026-06-27T10:15:00.000Z',
    namespace: 'vevyiz-tenants',
    release: 'vevyiz-tenants',
    project: 'vevyiz-tenants',
    chart: 'deploy/helm/veyviz-hub',
    values: [
      'deploy/helm/veyviz-hub/values.yaml',
      'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
    ],
    tenantTfvars: 'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
  });
});

test('preflight activation commands use the reported tenant target', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      target: {
        namespace: 'kgf-studio',
        release: 'kgf-studio',
        project: 'kgf-prod',
        chart: 'deploy/helm/veyviz-hub',
        values: [
          'deploy/helm/veyviz-hub/values.yaml',
          'deploy/helm/veyviz-hub/kgf-studio-premium-cell.yaml',
        ],
        tenantTfvars: 'deploy/config/tenants/kgf-studio.premium-cell.tfvars.json',
      },
    }),
  );

  const terraformStep = result.activationPlan.steps.find(
    (step) => step.name === 'plan Terraform tenant-cell repair',
  );
  const reportOnlyStep = result.activationPlan.steps.find(
    (step) => step.name === 'rerun report-only activation preflight',
  );
  const helmStep = result.activationPlan.steps.find(
    (step) => step.name === 'enable Redis publisher Helm runtime',
  );
  const dryRunStep = result.activationPlan.steps.find(
    (step) => step.name === 'server-side dry run Redis publisher Helm runtime',
  );
  const waitStep = result.activationPlan.steps.find(
    (step) => step.name === 'wait for Redis publisher runtime convergence',
  );
  const strictStep = result.activationPlan.steps.find(
    (step) => step.name === 'record strict activation preflight',
  );
  const canaryStep = result.activationPlan.steps.find(
    (step) => step.name === 'record Redis publisher tenant isolation canaries',
  );
  const rollbackPlan = result.activationPlan.rollbackPlan || {};

  assert.match(
    terraformStep?.command || '',
    /run-terraform-vevyiz-tenants-redis-publisher-repair\.ps1 plan .* -var-file=\.\.\/\.\.\/\.\.\/config\/tenants\/kgf-studio\.premium-cell\.tfvars\.json/u,
  );
  assert.doesNotMatch(terraformStep?.command || '', /\.\.\/\.\.\/\.\.\/deploy\/config/u);
  assert.match(reportOnlyStep?.command || '', /--report-only/u);
  for (const command of [reportOnlyStep?.command || '', strictStep?.command || '']) {
    assert.match(command, /--namespace kgf-studio/u);
    assert.match(command, /--release kgf-studio/u);
    assert.match(command, /--project kgf-prod/u);
    assert.match(command, /--chart deploy\/helm\/veyviz-hub/u);
    assert.match(
      command,
      /--tenant-tfvars deploy\/config\/tenants\/kgf-studio\.premium-cell\.tfvars\.json/u,
    );
    assert.match(command, /--values deploy\/helm\/veyviz-hub\/values\.yaml/u);
    assert.match(command, /--values deploy\/helm\/veyviz-hub\/kgf-studio-premium-cell\.yaml/u);
    assert.doesNotMatch(command, /vevyiz-tenants-premium-shared-cost/u);
  }
  assert.match(helmStep?.command || '', /^helm upgrade kgf-studio deploy\/helm\/veyviz-hub/u);
  assert.match(helmStep?.command || '', /-n kgf-studio/u);
  assert.match(helmStep?.command || '', /-f deploy\/helm\/veyviz-hub\/values\.yaml/u);
  assert.match(helmStep?.command || '', /--atomic/u);
  assert.match(helmStep?.command || '', /--wait --timeout 10m/u);
  assert.match(
    helmStep?.command || '',
    /-f deploy\/helm\/veyviz-hub\/kgf-studio-premium-cell\.yaml/u,
  );
  assert.doesNotMatch(helmStep?.command || '', /vevyiz-tenants-premium-shared-cost/u);
  assert.match(dryRunStep?.command || '', /^helm upgrade kgf-studio deploy\/helm\/veyviz-hub/u);
  assert.match(dryRunStep?.command || '', /--dry-run=server/u);
  assert.match(dryRunStep?.command || '', /--hide-secret/u);
  assert.match(
    dryRunStep?.command || '',
    /redisPublisherBridge\.enabled=true.*redisPublisherGateway\.enabled=true.*redisPublisherGateway\.tailscale\.enabled=true/s,
  );
  assert.equal(dryRunStep?.status, helmStep?.status);
  assert.deepEqual(dryRunStep?.blockedBy, helmStep?.blockedBy);
  assert.match(
    waitStep?.command || '',
    /kubectl -n kgf-studio rollout status deploy\/redis-publisher-bridge/u,
  );
  assert.match(
    waitStep?.command || '',
    /kubectl -n kgf-studio rollout status statefulset\/redis-publisher-gateway/u,
  );
  assert.match(canaryStep?.command || '', /docs\/redis-external-publisher-access\.md/u);
  assert.match(canaryStep?.command || '', /KGF valid LNPR write/u);
  assert.match(canaryStep?.command || '', /Pukalakkatt valid occupancy write/u);
  assert.match(canaryStep?.command || '', /Redis ACL denial/u);
  assert.match(canaryStep?.command || '', /bridge payload rejection/u);
  assert.equal(canaryStep?.status, strictStep?.status);
  assert.deepEqual(canaryStep?.blockedBy, strictStep?.blockedBy);
  assert.equal(rollbackPlan.mode, 'post-activation-fail-closed');
  assert.match(rollbackPlan.guard || '', /strict preflight or tenant-isolation canaries fail/u);
  assert.match(rollbackPlan.command || '', /^helm upgrade kgf-studio deploy\/helm\/veyviz-hub/u);
  assert.match(rollbackPlan.command || '', /-n kgf-studio/u);
  assert.match(rollbackPlan.command || '', /-f deploy\/helm\/veyviz-hub\/values\.yaml/u);
  assert.match(
    rollbackPlan.command || '',
    /-f deploy\/helm\/veyviz-hub\/kgf-studio-premium-cell\.yaml/u,
  );
  assert.match(
    rollbackPlan.command || '',
    /redisPublisherBridge\.enabled=false.*redisPublisherGateway\.enabled=false.*redisPublisherGateway\.tailscale\.enabled=false/s,
  );
  assert.match(rollbackPlan.command || '', /--atomic --wait --timeout 10m/u);
  assert.doesNotMatch(rollbackPlan.command || '', /vevyiz-tenants-premium-shared-cost/u);
  assert.match(rollbackPlan.verificationCommand || '', /--report-only/u);
  assert.match(rollbackPlan.verificationCommand || '', /--namespace kgf-studio/u);
  assert.match(rollbackPlan.verificationCommand || '', /--release kgf-studio/u);
});

test('preflight CLI values override defaults for replayed tenant targets', () => {
  const options = parseArgs([
    '--namespace',
    'kgf-studio',
    '--release',
    'kgf-studio',
    '--project',
    'kgf-prod',
    '--chart',
    'deploy/helm/veyviz-hub',
    '--values',
    'deploy/helm/veyviz-hub/values.yaml',
    '--values',
    'deploy/helm/veyviz-hub/kgf-studio-premium-cell.yaml',
    '--tenant-tfvars',
    'deploy/config/tenants/kgf-studio.premium-cell.tfvars.json',
    '--canary-evidence',
    'kgf-valid-lnpr-write=evidence://ops/redis/kgf-lnpr',
    '--canary-evidence',
    'wrong-tenant-redis-acl-denial=evidence://ops/redis/wrong-tenant-denial',
    '--external-load-proof-evidence',
    'evidence://ops/redis/external-load-proof',
  ]);

  assert.deepEqual(options.values, [
    'deploy/helm/veyviz-hub/values.yaml',
    'deploy/helm/veyviz-hub/kgf-studio-premium-cell.yaml',
  ]);
  assert.equal(options.namespace, 'kgf-studio');
  assert.equal(options.release, 'kgf-studio');
  assert.equal(options.project, 'kgf-prod');
  assert.equal(options.tenantTfvars, 'deploy/config/tenants/kgf-studio.premium-cell.tfvars.json');
  assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {
    'kgf-valid-lnpr-write': 'evidence://ops/redis/kgf-lnpr',
    'wrong-tenant-redis-acl-denial': 'evidence://ops/redis/wrong-tenant-denial',
  });
  assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, []);
  assert.equal(options.externalLoadProofEvidenceRef, 'evidence://ops/redis/external-load-proof');
  assert.deepEqual(options.externalLoadProofInputErrors, []);
});

test('preflight parses tenant canary and load proof evidence from a file', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'redis-publisher-evidence-'));
  const evidenceFile = path.join(tempDir, 'evidence.json');
  try {
    writeFileSync(
      evidenceFile,
      JSON.stringify({
        tenantIsolationCanaries: {
          'kgf-valid-lnpr-write': {
            evidenceRef: 'evidence://ops/redis/kgf-lnpr',
          },
          'wrong-tenant-redis-acl-denial': 'OPS-1234',
        },
        externalLoadProof: {
          evidenceRef: 'gs://veyviz-ops/redis/load-proof-20260627',
        },
      }),
    );

    const options = parseArgs(['--evidence-file', evidenceFile]);

    assert.equal(options.evidenceFile, evidenceFile);
    assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {
      'kgf-valid-lnpr-write': 'evidence://ops/redis/kgf-lnpr',
      'wrong-tenant-redis-acl-denial': 'OPS-1234',
    });
    assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, []);
    assert.equal(options.externalLoadProofEvidenceRef, 'gs://veyviz-ops/redis/load-proof-20260627');
    assert.deepEqual(options.externalLoadProofInputErrors, []);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('preflight rejects empty evidence-file placeholders', () => {
  const result = parseRedisPublisherEvidenceFile(
    JSON.stringify({
      tenantIsolationCanaries: {
        'kgf-valid-lnpr-write': {
          evidenceRef: '',
        },
      },
      externalLoadProof: {
        evidenceRef: '',
      },
    }),
    'redis-evidence.json',
  );

  assert.deepEqual(result.tenantIsolationCanaryEvidenceRefs, {});
  assert.deepEqual(result.tenantIsolationCanaryEvidenceInputErrors, [
    'redis-evidence.json tenantIsolationCanaries.kgf-valid-lnpr-write.evidenceRef must be a non-empty string',
  ]);
  assert.equal(result.externalLoadProofEvidenceRef, null);
  assert.deepEqual(result.externalLoadProofInputErrors, [
    'redis-evidence.json externalLoadProof.evidenceRef must be a non-empty string',
  ]);
});

test('preflight reports duplicate evidence-file and CLI canary ids', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'redis-publisher-evidence-dupe-'));
  const evidenceFile = path.join(tempDir, 'evidence.json');
  try {
    writeFileSync(
      evidenceFile,
      JSON.stringify({
        tenantIsolationCanaries: {
          'kgf-valid-lnpr-write': 'evidence://ops/redis/kgf-lnpr-file',
        },
      }),
    );

    const options = parseArgs([
      '--canary-evidence',
      'kgf-valid-lnpr-write=evidence://ops/redis/kgf-lnpr-cli',
      '--evidence-file',
      evidenceFile,
    ]);

    assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {
      'kgf-valid-lnpr-write': 'evidence://ops/redis/kgf-lnpr-cli',
    });
    assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, [
      'duplicate --evidence-file canary evidence id kgf-valid-lnpr-write',
    ]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('preflight reports malformed CLI tenant isolation canary evidence assignment', () => {
  const options = parseArgs(['--canary-evidence', 'kgf-valid-lnpr-write']);

  assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {});
  assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, [
    '--canary-evidence must use <id>=<reference>',
  ]);

  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const result = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryEvidenceRefs: evidenceRefs,
      tenantIsolationCanaryEvidenceInputErrors: options.tenantIsolationCanaryEvidenceInputErrors,
    }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.canaryEvidenceInputErrors, [
    '--canary-evidence must use <id>=<reference>',
  ]);
  assert.deepEqual(result.vendorCredentialReleaseSummary.blockedReasons, [
    'tenant isolation canary evidence input is invalid',
  ]);
});

test('preflight reports duplicate CLI tenant isolation canary evidence ids', () => {
  const options = parseArgs([
    '--canary-evidence',
    'kgf-valid-lnpr-write=evidence://ops/redis/kgf-lnpr-a',
    '--canary-evidence',
    'kgf-valid-lnpr-write=evidence://ops/redis/kgf-lnpr-b',
  ]);

  assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {
    'kgf-valid-lnpr-write': 'evidence://ops/redis/kgf-lnpr-a',
  });
  assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, [
    'duplicate --canary-evidence id kgf-valid-lnpr-write',
  ]);

  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const result = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryEvidenceRefs: evidenceRefs,
      tenantIsolationCanaryEvidenceInputErrors: options.tenantIsolationCanaryEvidenceInputErrors,
    }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.canaryEvidenceInputErrors, [
    'duplicate --canary-evidence id kgf-valid-lnpr-write',
  ]);
  assert.deepEqual(result.vendorCredentialReleaseSummary.blockedReasons, [
    'tenant isolation canary evidence input is invalid',
  ]);
});

test('preflight includes an ordered Redis publisher activation command plan', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.equal(result.activationPlan?.mode, 'non-mutating-until-helm-activation');
  assert.deepEqual(
    result.activationPlan.steps.map((step) => step.name),
    [
      'review WIF and Secret Manager command plan',
      'plan Terraform tenant-cell repair',
      'materialize approved runtime secret values',
      'materialize Redis publisher gateway PKI',
      'rerun report-only activation preflight',
      'server-side dry run Redis publisher Helm runtime',
      'enable Redis publisher Helm runtime',
      'wait for Redis publisher runtime convergence',
      'record strict activation preflight',
      'record Redis publisher tenant isolation canaries',
      'record external publisher load proof',
    ],
  );
  assert.match(
    result.activationPlan.steps[0].command,
    /generate-wif-secret-manager-commands\.mjs .*--mode plan/,
  );
  assert.match(
    result.activationPlan.steps[1].command,
    /run-terraform-vevyiz-tenants-redis-publisher-repair\.ps1 plan/,
  );
  assert.match(result.activationPlan.steps[1].command, /Redis publisher targets only/u);
  assert.doesNotMatch(
    result.activationPlan.steps[1].command,
    /terraform -chdir=deploy\/terraform\/envs\/prod plan/u,
  );
  assert.match(result.activationPlan.steps[2].command, /manage_secret_material=true/u);
  assert.match(
    result.activationPlan.steps[2].command,
    /run-terraform-vevyiz-tenants-redis-publisher-secrets\.ps1/u,
  );
  assert.match(result.activationPlan.steps[2].command, /runtime_secret_value_overrides/u);
  assert.match(
    result.activationPlan.steps[2].command,
    /do not create password and URL separately/u,
  );
  assert.doesNotMatch(
    result.activationPlan.steps[2].command,
    /approved operator secret-material flow/u,
  );
  assert.match(
    result.activationPlan.steps[3].command,
    /plan-redis-publisher-gateway-pki-repair\.ps1/u,
  );
  assert.match(result.activationPlan.steps[3].command, /full-rotation-required/u);
  assert.match(
    result.activationPlan.steps[3].command,
    /rotate-redis-publisher-internal-http-pki\.ps1/u,
  );
  assert.match(result.activationPlan.steps[3].command, /append-signed-gateway-cert/u);
  assert.match(
    result.activationPlan.steps[6].command,
    /redisPublisherBridge\.enabled=true.*redisPublisherGateway\.enabled=true.*redisPublisherGateway\.tailscale\.enabled=true/s,
  );
  assert.match(result.activationPlan.steps[5].command, /--dry-run=server.*--hide-secret/s);
  assert.equal(result.activationPlan.steps[5].status, 'blocked');
  assert.equal(result.activationPlan.steps[6].status, 'blocked');
  assert.ok(
    result.activationPlan.steps[6].blockedBy.includes(
      'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password has enabled version',
    ),
  );
  assert.match(result.activationPlan.steps[9].command, /wrong-tenant attempts/u);
  assert.match(result.activationPlan.steps[10].command, /external publisher load proof/u);
  assert.match(result.activationPlan.steps[10].command, /high-rate occupancy/u);
  assert.doesNotMatch(result.activationPlan.steps[3].command, /\.data/u);
});

test('preflight summarizes activation plan readiness', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
      },
    }),
  );

  assert.deepEqual(result.activationPlanSummary, {
    totalSteps: 11,
    readySteps: 4,
    blockedSteps: 7,
    firstBlockedStep: 'materialize approved runtime secret values',
    finalStep: 'record external publisher load proof',
    liveActivationPlanReady: false,
  });
});

test('preflight summarizes activation safety controls', () => {
  const result = evaluateSnapshot(completeSnapshot());

  assert.deepEqual(result.activationSafetySummary, {
    nonMutatingUntilHelmActivation: true,
    serverSideDryRunRequired: true,
    dryRunHidesSecrets: true,
    atomicActivationRequired: true,
    rollbackPlanAvailable: true,
    rollbackVerificationRequired: true,
    tenantIsolationCanariesRequired: true,
    vendorCredentialReleaseGuarded: true,
  });
});

test('preflight summarizes the vendor credential release gate', () => {
  const blocked = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': 0,
      },
      gsaExists: {
        [bridgeGsa]: false,
        [gatewayGsa]: false,
      },
      pkiSecretKeys: ['internal-http-ca.crt', 'node-extra-ca-bundle.crt'],
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeEnabled: false,
        redisPublisherGatewayEnabled: false,
        redisPublisherGatewayTailscaleEnabled: false,
      },
    }),
  );

  assert.deepEqual(blocked.vendorCredentialReleaseSummary, {
    preflightReady: false,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: ['secret-manager', 'workload-identity', 'gateway-pki', 'runtime-enable'],
    blockedReasons: [
      'live activation preflight has failed or pending checks',
      'activation plan still has blocked steps',
      'tenant isolation canary evidence references are missing or unsafe',
    ],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });

  const ready = evaluateSnapshot(completeSnapshot());
  assert.deepEqual(ready.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });

  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const canariesOnly = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );
  assert.deepEqual(canariesOnly.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: true,
    externalLoadProofReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['external publisher load proof evidence reference is missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'external Tailnet Redis connectivity proof recorded',
      'tenant isolation canaries recorded',
      'external publisher load proof recorded for high-rate occupancy path',
      'vendor credential release guard acknowledged',
    ],
  });

  const releaseReady = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryEvidenceRefs: evidenceRefs,
      externalLoadProofEvidenceRef: 'evidence://ops/redis/external-load-proof',
    }),
  );
  assert.deepEqual(releaseReady.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: true,
    externalLoadProofReady: true,
    status: 'release-ready',
    blockingCategories: [],
    blockedReasons: [],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'external Tailnet Redis connectivity proof recorded',
      'tenant isolation canaries recorded',
      'external publisher load proof recorded for high-rate occupancy path',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight summarizes external publisher load proof evidence', () => {
  const missing = evaluateSnapshot(completeSnapshot());
  assert.deepEqual(missing.externalLoadProofSummary, {
    status: 'missing',
    evidenceRef: null,
    evidenceReady: false,
    unsafeEvidenceRef: false,
    inputErrors: [],
    requirement:
      'high-rate occupancy or per-millisecond telemetry must have external publisher path load proof before vendor credential release',
  });

  const unsafe = evaluateSnapshot(
    completeSnapshot({
      externalLoadProofEvidenceRef:
        'https://ops.example.test/evidence/redis-load?token=secret-release-proof',
    }),
  );
  assert.deepEqual(unsafe.externalLoadProofSummary, {
    status: 'unsafe',
    evidenceRef: '[redacted unsafe evidence reference]',
    evidenceReady: false,
    unsafeEvidenceRef: true,
    inputErrors: [],
    requirement:
      'high-rate occupancy or per-millisecond telemetry must have external publisher path load proof before vendor credential release',
  });

  const ready = evaluateSnapshot(
    completeSnapshot({
      externalLoadProofEvidenceRef: 'evidence://ops/redis/external-load-proof',
    }),
  );
  assert.equal(ready.externalLoadProofSummary.status, 'recorded');
  assert.equal(ready.externalLoadProofSummary.evidenceReady, true);
});

test('preflight summarizes external Redis connectivity proof evidence', () => {
  const missing = evaluateSnapshot(
    completeSnapshot({
      externalConnectivityProof: null,
    }),
  );

  assert.deepEqual(missing.externalConnectivityProofSummary, {
    status: 'missing',
    artifact: null,
    evidenceReady: false,
    unsafeArtifact: false,
    inputErrors: [],
    requirement:
      'normal Tailnet client must prove Redis PING through the handoff rediss URL, Redis CA bundle, Tailnet hostname, and port before live vendor release',
  });
  assert.equal(missing.vendorCredentialReleaseSummary.externalConnectivityProofReady, false);
  assert.match(
    missing.vendorCredentialReleaseSummary.blockedReasons.join('\n'),
    /external Tailnet Redis connectivity proof/u,
  );

  const unsafe = evaluateSnapshot(
    completeSnapshot({
      externalConnectivityProof: {
        status: 'passed',
        artifact: 'https://ops.example.test/evidence?token=secret',
      },
    }),
  );
  assert.equal(unsafe.externalConnectivityProofSummary.status, 'unsafe');
  assert.equal(unsafe.externalConnectivityProofSummary.evidenceReady, false);
  assert.equal(
    unsafe.externalConnectivityProofSummary.artifact,
    '[redacted unsafe evidence reference]',
  );

  const ready = evaluateSnapshot(completeSnapshot());
  assert.equal(ready.externalConnectivityProofSummary.status, 'recorded');
  assert.equal(ready.externalConnectivityProofSummary.evidenceReady, true);
  assert.equal(ready.vendorCredentialReleaseSummary.externalConnectivityProofReady, undefined);
});

test('preflight summarizes required tenant isolation canary evidence', () => {
  const blocked = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': 0,
      },
    }),
  );

  assert.deepEqual(blocked.tenantIsolationCanarySummary, {
    status: 'blocked',
    blockedBy: [
      'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password has enabled version',
    ],
    evidenceReady: false,
    missingEvidence: [
      'kgf-valid-lnpr-write',
      'pukalakkatt-valid-occupancy-write',
      'wrong-tenant-redis-acl-denial',
      'raw-stream-redis-acl-denial',
      'bridge-payload-tenant-rejection',
      'dashboard-api-tenant-visibility-proof',
    ],
    unsafeEvidenceRefs: [],
    unknownEvidenceRefs: [],
    canaryEvidenceInputErrors: [],
    requiredCanaries: [
      {
        id: 'kgf-valid-lnpr-write',
        name: 'KGF valid LNPR write',
        evidence: 'tenant:kgf-studio:analytics:lnpr accepted and visible only to KGF',
        evidenceRef: null,
        recorded: false,
        unsafeEvidenceRef: false,
      },
      {
        id: 'pukalakkatt-valid-occupancy-write',
        name: 'Pukalakkatt valid occupancy write',
        evidence: 'tenant:pukalakkatt-builders:img:stream accepted and visible only to Pukalakkatt',
        evidenceRef: null,
        recorded: false,
        unsafeEvidenceRef: false,
      },
      {
        id: 'wrong-tenant-redis-acl-denial',
        name: 'wrong-tenant Redis ACL denial',
        evidence: 'KGF credentials cannot write tenant:pukalakkatt-builders:*',
        evidenceRef: null,
        recorded: false,
        unsafeEvidenceRef: false,
      },
      {
        id: 'raw-stream-redis-acl-denial',
        name: 'raw stream Redis ACL denial',
        evidence: 'publisher credentials cannot write raw analytics:* or img:stream keys',
        evidenceRef: null,
        recorded: false,
        unsafeEvidenceRef: false,
      },
      {
        id: 'bridge-payload-tenant-rejection',
        name: 'bridge payload tenant rejection',
        evidence: 'bridge rejects payload tenant mismatch before internal stream forwarding',
        evidenceRef: null,
        recorded: false,
        unsafeEvidenceRef: false,
      },
      {
        id: 'dashboard-api-tenant-visibility-proof',
        name: 'dashboard/API tenant visibility proof',
        evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
        evidenceRef: null,
        recorded: false,
        unsafeEvidenceRef: false,
      },
    ],
    requirementSource: 'default',
    credentialReleaseAllowedAfterCanaries: false,
  });

  const ready = evaluateSnapshot(completeSnapshot());
  assert.deepEqual(ready.tenantIsolationCanarySummary, {
    status: 'ready-to-record',
    blockedBy: [],
    evidenceReady: false,
    missingEvidence: blocked.tenantIsolationCanarySummary.missingEvidence,
    unsafeEvidenceRefs: [],
    unknownEvidenceRefs: [],
    canaryEvidenceInputErrors: [],
    requiredCanaries: blocked.tenantIsolationCanarySummary.requiredCanaries,
    requirementSource: 'default',
    credentialReleaseAllowedAfterCanaries: false,
  });

  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const recorded = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );
  assert.deepEqual(recorded.tenantIsolationCanarySummary, {
    status: 'recorded',
    blockedBy: [],
    evidenceReady: true,
    missingEvidence: [],
    unsafeEvidenceRefs: [],
    unknownEvidenceRefs: [],
    canaryEvidenceInputErrors: [],
    requiredCanaries: ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => ({
      ...canary,
      evidenceRef: `evidence://ops/redis/${canary.id}`,
      recorded: true,
    })),
    requirementSource: 'default',
    credentialReleaseAllowedAfterCanaries: true,
  });
});

test('preflight accepts evidence-file tenant matrix canary requirements', () => {
  const tenantIsolationCanaryRequirements = [
    {
      id: 'tenant-one-valid-lnpr-write',
      name: 'Tenant One valid LNPR write',
      evidence: 'tenant:tenant-one:analytics:lnpr accepted and visible only to Tenant One',
    },
    {
      id: 'tenant-two-valid-occupancy-write',
      name: 'Tenant Two valid occupancy write',
      evidence: 'tenant:tenant-two:img:stream accepted and visible only to Tenant Two',
    },
    {
      id: 'wrong-tenant-redis-acl-denial',
      name: 'wrong-tenant Redis ACL denial',
      evidence: 'Tenant One credentials cannot write tenant:tenant-two:*',
    },
    {
      id: 'raw-stream-redis-acl-denial',
      name: 'raw stream Redis ACL denial',
      evidence: 'publisher credentials cannot write raw stream keys',
    },
    {
      id: 'bridge-payload-tenant-rejection',
      name: 'bridge payload tenant rejection',
      evidence: 'bridge rejects payload tenant mismatch',
    },
    {
      id: 'dashboard-api-tenant-visibility-proof',
      name: 'dashboard/API tenant visibility proof',
      evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
    },
  ];
  const tenantIsolationCanaryEvidenceRefs = Object.fromEntries(
    tenantIsolationCanaryRequirements.map((canary) => [
      canary.id,
      `evidence://ops/redis/matrix/${canary.id}`,
    ]),
  );

  const result = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryRequirements,
      tenantIsolationCanaryEvidenceRefs,
      externalLoadProofEvidenceRef: 'evidence://ops/redis/matrix/external-load-proof',
    }),
  );

  assert.equal(result.tenantIsolationCanarySummary.status, 'recorded');
  assert.equal(result.tenantIsolationCanarySummary.requirementSource, 'evidence-file');
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.map((canary) => canary.id),
    tenantIsolationCanaryRequirements.map((canary) => canary.id),
  );
  assert.deepEqual(result.tenantIsolationCanarySummary.unknownEvidenceRefs, []);
  assert.equal(
    result.tenantIsolationCanarySummary.requiredCanaries.some(
      (canary) => canary.id === 'kgf-valid-lnpr-write',
    ),
    false,
  );
});

test('preflight rejects secret-like tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['kgf-valid-lnpr-write'] = 'rediss://:redis-password@example.internal:6379/0';
  evidenceRefs['pukalakkatt-valid-occupancy-write'] =
    'https://ops.example.test/evidence/token/secret-release-proof';
  evidenceRefs['raw-stream-redis-acl-denial'] =
    'https://ops-reader:release-proof@example.test/evidence/raw-stream-denial';
  evidenceRefs['wrong-tenant-redis-acl-denial'] =
    'https://ops.example.test/evidence/wrong-tenant?authorization=BearerProof';
  evidenceRefs['bridge-payload-tenant-rejection'] =
    'https://ops.example.test/evidence/bridge-tenant-rejection\nX-Injected-Header: yes';
  evidenceRefs['dashboard-api-tenant-visibility-proof'] =
    'https://ops.example.test/evidence/dashboard visibility';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'kgf-valid-lnpr-write',
    'pukalakkatt-valid-occupancy-write',
    'wrong-tenant-redis-acl-denial',
    'raw-stream-redis-acl-denial',
    'bridge-payload-tenant-rejection',
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'kgf-valid-lnpr-write',
    'pukalakkatt-valid-occupancy-write',
    'wrong-tenant-redis-acl-denial',
    'raw-stream-redis-acl-denial',
    'bridge-payload-tenant-rejection',
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'kgf-valid-lnpr-write',
    ),
    {
      id: 'kgf-valid-lnpr-write',
      name: 'KGF valid LNPR write',
      evidence: 'tenant:kgf-studio:analytics:lnpr accepted and visible only to KGF',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'pukalakkatt-valid-occupancy-write',
    ),
    {
      id: 'pukalakkatt-valid-occupancy-write',
      name: 'Pukalakkatt valid occupancy write',
      evidence: 'tenant:pukalakkatt-builders:img:stream accepted and visible only to Pukalakkatt',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'wrong-tenant-redis-acl-denial',
    ),
    {
      id: 'wrong-tenant-redis-acl-denial',
      name: 'wrong-tenant Redis ACL denial',
      evidence: 'KGF credentials cannot write tenant:pukalakkatt-builders:*',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'raw-stream-redis-acl-denial',
    ),
    {
      id: 'raw-stream-redis-acl-denial',
      name: 'raw stream Redis ACL denial',
      evidence: 'publisher credentials cannot write raw analytics:* or img:stream keys',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'bridge-payload-tenant-rejection',
    ),
    {
      id: 'bridge-payload-tenant-rejection',
      name: 'bridge payload tenant rejection',
      evidence: 'bridge rejects payload tenant mismatch before internal stream forwarding',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'dashboard-api-tenant-visibility-proof',
    ),
    {
      id: 'dashboard-api-tenant-visibility-proof',
      name: 'dashboard/API tenant visibility proof',
      evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /redis-password/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /rediss:\/\//u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /secret-release-proof/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /ops-reader/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /release-proof/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /authorization/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /BearerProof/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /X-Injected-Header/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /dashboard visibility/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects empty approved-scheme tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['kgf-valid-lnpr-write'] = 'https://';
  evidenceRefs['pukalakkatt-valid-occupancy-write'] = 'evidence://';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'kgf-valid-lnpr-write',
    'pukalakkatt-valid-occupancy-write',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'kgf-valid-lnpr-write',
    'pukalakkatt-valid-occupancy-write',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'kgf-valid-lnpr-write',
    ),
    {
      id: 'kgf-valid-lnpr-write',
      name: 'KGF valid LNPR write',
      evidence: 'tenant:kgf-studio:analytics:lnpr accepted and visible only to KGF',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'pukalakkatt-valid-occupancy-write',
    ),
    {
      id: 'pukalakkatt-valid-occupancy-write',
      name: 'Pukalakkatt valid occupancy write',
      evidence: 'tenant:pukalakkatt-builders:img:stream accepted and visible only to Pukalakkatt',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(result.vendorCredentialReleaseSummary.blockedReasons, [
    'tenant isolation canary evidence references are missing or unsafe',
  ]);
});

test('preflight rejects signature-bearing tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['dashboard-api-tenant-visibility-proof'] =
    'https://ops.example.test/evidence/dashboard-visibility?sig=SignedProof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'dashboard-api-tenant-visibility-proof',
    ),
    {
      id: 'dashboard-api-tenant-visibility-proof',
      name: 'dashboard/API tenant visibility proof',
      evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /sig=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /SignedProof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects auth-bearing tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['wrong-tenant-redis-acl-denial'] =
    'https://ops.example.test/evidence/wrong-tenant?auth=ReleaseProof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'wrong-tenant-redis-acl-denial',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'wrong-tenant-redis-acl-denial',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'wrong-tenant-redis-acl-denial',
    ),
    {
      id: 'wrong-tenant-redis-acl-denial',
      name: 'wrong-tenant Redis ACL denial',
      evidence: 'KGF credentials cannot write tenant:pukalakkatt-builders:*',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /auth=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /ReleaseProof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects JWT-bearing tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['bridge-payload-tenant-rejection'] =
    'https://ops.example.test/evidence/bridge-tenant-rejection?jwt=eyJhbGciOiJIUzI1NiJ9';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'bridge-payload-tenant-rejection',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'bridge-payload-tenant-rejection',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'bridge-payload-tenant-rejection',
    ),
    {
      id: 'bridge-payload-tenant-rejection',
      name: 'bridge payload tenant rejection',
      evidence: 'bridge rejects payload tenant mismatch before internal stream forwarding',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /jwt=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /eyJhbGci/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects access-key tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['dashboard-api-tenant-visibility-proof'] =
    'https://ops.example.test/evidence/dashboard?AWSAccessKeyId=AKIARELEASEPROOF';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'dashboard-api-tenant-visibility-proof',
    ),
    {
      id: 'dashboard-api-tenant-visibility-proof',
      name: 'dashboard/API tenant visibility proof',
      evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /AWSAccessKeyId/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /AKIARELEASEPROOF/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects private-key tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['bridge-payload-tenant-rejection'] =
    'https://ops.example.test/evidence/bridge?private_key=operator-private-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'bridge-payload-tenant-rejection',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'bridge-payload-tenant-rejection',
    ),
    {
      id: 'bridge-payload-tenant-rejection',
      name: 'bridge payload tenant rejection',
      evidence: 'bridge rejects payload tenant mismatch before internal stream forwarding',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /private_key/u);
  assert.doesNotMatch(
    JSON.stringify(result.tenantIsolationCanarySummary),
    /operator-private-proof/u,
  );
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects authorization-code tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['dashboard-api-tenant-visibility-proof'] =
    'https://ops.example.test/evidence/dashboard?code=operator-oauth-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'dashboard-api-tenant-visibility-proof',
    ),
    {
      id: 'dashboard-api-tenant-visibility-proof',
      name: 'dashboard/API tenant visibility proof',
      evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /code=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /operator-oauth-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects SAML assertion tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['wrong-tenant-redis-acl-denial'] =
    'https://ops.example.test/evidence/wrong-tenant?SAMLResponse=operator-saml-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'wrong-tenant-redis-acl-denial',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'wrong-tenant-redis-acl-denial',
    ),
    {
      id: 'wrong-tenant-redis-acl-denial',
      name: 'wrong-tenant Redis ACL denial',
      evidence: 'KGF credentials cannot write tenant:pukalakkatt-builders:*',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /SAMLResponse/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /operator-saml-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects SAML request tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['raw-stream-redis-acl-denial'] =
    'https://ops.example.test/evidence/raw-stream?SAMLRequest=operator-saml-request-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'raw-stream-redis-acl-denial',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'raw-stream-redis-acl-denial',
    ),
    {
      id: 'raw-stream-redis-acl-denial',
      name: 'raw stream Redis ACL denial',
      evidence: 'publisher credentials cannot write raw analytics:* or img:stream keys',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /SAMLRequest/u);
  assert.doesNotMatch(
    JSON.stringify(result.tenantIsolationCanarySummary),
    /operator-saml-request-proof/u,
  );
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects session-bearing tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['kgf-valid-lnpr-write'] =
    'https://ops.example.test/evidence/kgf-lnpr?session=operator-login-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, ['kgf-valid-lnpr-write']);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'kgf-valid-lnpr-write',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'kgf-valid-lnpr-write',
    ),
    {
      id: 'kgf-valid-lnpr-write',
      name: 'KGF valid LNPR write',
      evidence: 'tenant:kgf-studio:analytics:lnpr accepted and visible only to KGF',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /session=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /operator-login-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects cookie-bearing tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['pukalakkatt-valid-occupancy-write'] =
    'https://ops.example.test/evidence/pukalakkatt-occupancy?cookie=release-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'pukalakkatt-valid-occupancy-write',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'pukalakkatt-valid-occupancy-write',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'pukalakkatt-valid-occupancy-write',
    ),
    {
      id: 'pukalakkatt-valid-occupancy-write',
      name: 'Pukalakkatt valid occupancy write',
      evidence: 'tenant:pukalakkatt-builders:img:stream accepted and visible only to Pukalakkatt',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /cookie=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /release-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects CSRF-bearing tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['raw-stream-redis-acl-denial'] =
    'https://ops.example.test/evidence/raw-stream-denial?csrf=operator-form-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'raw-stream-redis-acl-denial',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'raw-stream-redis-acl-denial',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'raw-stream-redis-acl-denial',
    ),
    {
      id: 'raw-stream-redis-acl-denial',
      name: 'raw stream Redis ACL denial',
      evidence: 'publisher credentials cannot write raw analytics:* or img:stream keys',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /csrf=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /operator-form-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects Basic-bearing tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['kgf-valid-lnpr-write'] =
    'https://ops.example.test/evidence/kgf-lnpr?basic=operator-basic-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, ['kgf-valid-lnpr-write']);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'kgf-valid-lnpr-write',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'kgf-valid-lnpr-write',
    ),
    {
      id: 'kgf-valid-lnpr-write',
      name: 'KGF valid LNPR write',
      evidence: 'tenant:kgf-studio:analytics:lnpr accepted and visible only to KGF',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /basic=/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /operator-basic-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects percent-encoded secret-like tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['bridge-payload-tenant-rejection'] =
    'https://ops.example.test/evidence/%74oken/release-proof';
  evidenceRefs['dashboard-api-tenant-visibility-proof'] =
    'https://ops.example.test/evidence/dashboard?%73ecret=encoded-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'bridge-payload-tenant-rejection',
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'bridge-payload-tenant-rejection',
    'dashboard-api-tenant-visibility-proof',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'bridge-payload-tenant-rejection',
    ),
    {
      id: 'bridge-payload-tenant-rejection',
      name: 'bridge payload tenant rejection',
      evidence: 'bridge rejects payload tenant mismatch before internal stream forwarding',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'dashboard-api-tenant-visibility-proof',
    ),
    {
      id: 'dashboard-api-tenant-visibility-proof',
      name: 'dashboard/API tenant visibility proof',
      evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /%74oken/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /%73ecret/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /encoded-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight rejects malformed percent-encoded tenant isolation canary evidence references', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['wrong-tenant-redis-acl-denial'] =
    'https://ops.example.test/evidence/%zz%74oken/release-proof';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, [
    'wrong-tenant-redis-acl-denial',
  ]);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, [
    'wrong-tenant-redis-acl-denial',
  ]);
  assert.deepEqual(
    result.tenantIsolationCanarySummary.requiredCanaries.find(
      (canary) => canary.id === 'wrong-tenant-redis-acl-denial',
    ),
    {
      id: 'wrong-tenant-redis-acl-denial',
      name: 'wrong-tenant Redis ACL denial',
      evidence: 'KGF credentials cannot write tenant:pukalakkatt-builders:*',
      evidenceRef: '[redacted unsafe evidence reference]',
      recorded: false,
      unsafeEvidenceRef: true,
    },
  );
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /%zz%74oken/u);
  assert.doesNotMatch(JSON.stringify(result.tenantIsolationCanarySummary), /release-proof/u);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references are missing or unsafe'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight reports unknown tenant isolation canary evidence ids', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['kgf-valid-lnpr-wirte'] = 'evidence://ops/redis/typo';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.unsafeEvidenceRefs, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.unknownEvidenceRefs, [
    'kgf-valid-lnpr-wirte',
  ]);
  assert.equal(result.tenantIsolationCanarySummary.credentialReleaseAllowedAfterCanaries, false);
  assert.deepEqual(result.vendorCredentialReleaseSummary, {
    preflightReady: true,
    canaryEvidenceReady: false,
    status: 'blocked',
    blockingCategories: [],
    blockedReasons: ['tenant isolation canary evidence references contain unknown canary ids'],
    requiredEvidenceBeforeRelease: [
      'strict activation preflight passes without report-only',
      'Redis publisher runtime workloads converged',
      'tenant isolation canaries recorded',
      'vendor credential release guard acknowledged',
    ],
  });
});

test('preflight reports malformed tenant isolation canary evidence input', () => {
  const originalEnv = process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
  process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = '{not-json';
  try {
    const options = parseArgs([]);
    assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {});
    assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, [
      'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON is not valid JSON',
    ]);
  } finally {
    if (originalEnv === undefined) {
      delete process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
    } else {
      process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = originalEnv;
    }
  }

  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const result = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryEvidenceRefs: evidenceRefs,
      tenantIsolationCanaryEvidenceInputErrors: [
        'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON is not valid JSON',
      ],
    }),
  );
  const output = formatHumanResult(result).join('\n');

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.canaryEvidenceInputErrors, [
    'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON is not valid JSON',
  ]);
  assert.equal(result.tenantIsolationCanarySummary.credentialReleaseAllowedAfterCanaries, false);
  assert.deepEqual(result.vendorCredentialReleaseSummary.blockedReasons, [
    'tenant isolation canary evidence input is invalid',
  ]);
  assert.match(
    output,
    /CANARIES status=ready-to-record required=6 blockedBy=0 missing=0 unsafe=0 unknown=0 inputErrors=1/u,
  );
  assert.match(
    output,
    /CANARY_INPUT_ERROR canaryEvidenceInputErrors=VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON is not valid JSON/u,
  );
});

test('preflight reports non-string tenant isolation canary evidence JSON values', () => {
  const originalEnv = process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
  process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = JSON.stringify({
    'kgf-valid-lnpr-write': { ticket: 'OPS-1234' },
  });
  try {
    const options = parseArgs([]);
    assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {});
    assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, [
      'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON values must be non-empty strings: kgf-valid-lnpr-write',
    ]);
  } finally {
    if (originalEnv === undefined) {
      delete process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
    } else {
      process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = originalEnv;
    }
  }

  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const result = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryEvidenceRefs: evidenceRefs,
      tenantIsolationCanaryEvidenceInputErrors: [
        'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON values must be non-empty strings: kgf-valid-lnpr-write',
      ],
    }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.canaryEvidenceInputErrors, [
    'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON values must be non-empty strings: kgf-valid-lnpr-write',
  ]);
  assert.deepEqual(result.vendorCredentialReleaseSummary.blockedReasons, [
    'tenant isolation canary evidence input is invalid',
  ]);
});

test('preflight reports duplicate trimmed tenant isolation canary evidence JSON ids', () => {
  const originalEnv = process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
  process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = JSON.stringify({
    ' kgf-valid-lnpr-write ': 'evidence://ops/redis/kgf-lnpr-a',
    'kgf-valid-lnpr-write': 'evidence://ops/redis/kgf-lnpr-b',
  });
  try {
    const options = parseArgs([]);
    assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {
      'kgf-valid-lnpr-write': 'evidence://ops/redis/kgf-lnpr-a',
    });
    assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, [
      'duplicate VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON id kgf-valid-lnpr-write',
    ]);
  } finally {
    if (originalEnv === undefined) {
      delete process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
    } else {
      process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = originalEnv;
    }
  }

  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const result = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryEvidenceRefs: evidenceRefs,
      tenantIsolationCanaryEvidenceInputErrors: [
        'duplicate VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON id kgf-valid-lnpr-write',
      ],
    }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.canaryEvidenceInputErrors, [
    'duplicate VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON id kgf-valid-lnpr-write',
  ]);
  assert.deepEqual(result.vendorCredentialReleaseSummary.blockedReasons, [
    'tenant isolation canary evidence input is invalid',
  ]);
});

test('preflight reports blank tenant isolation canary evidence JSON ids', () => {
  const originalEnv = process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
  process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = JSON.stringify({
    '   ': 'evidence://ops/redis/blank-id',
  });
  try {
    const options = parseArgs([]);
    assert.deepEqual(options.tenantIsolationCanaryEvidenceRefs, {});
    assert.deepEqual(options.tenantIsolationCanaryEvidenceInputErrors, [
      'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON ids must be non-empty after trimming',
    ]);
  } finally {
    if (originalEnv === undefined) {
      delete process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON;
    } else {
      process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON = originalEnv;
    }
  }

  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  const result = evaluateSnapshot(
    completeSnapshot({
      tenantIsolationCanaryEvidenceRefs: evidenceRefs,
      tenantIsolationCanaryEvidenceInputErrors: [
        'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON ids must be non-empty after trimming',
      ],
    }),
  );

  assert.equal(result.tenantIsolationCanarySummary.evidenceReady, false);
  assert.deepEqual(result.tenantIsolationCanarySummary.missingEvidence, []);
  assert.deepEqual(result.tenantIsolationCanarySummary.canaryEvidenceInputErrors, [
    'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON ids must be non-empty after trimming',
  ]);
  assert.deepEqual(result.vendorCredentialReleaseSummary.blockedReasons, [
    'tenant isolation canary evidence input is invalid',
  ]);
});

test('human preflight output reports tenant isolation canary evidence exceptions', () => {
  const ready = evaluateSnapshot(completeSnapshot());
  const evidenceRefs = Object.fromEntries(
    ready.tenantIsolationCanarySummary.requiredCanaries.map((canary) => [
      canary.id,
      `evidence://ops/redis/${canary.id}`,
    ]),
  );
  evidenceRefs['kgf-valid-lnpr-wirte'] = 'evidence://ops/redis/typo';

  const result = evaluateSnapshot(
    completeSnapshot({ tenantIsolationCanaryEvidenceRefs: evidenceRefs }),
  );
  const output = formatHumanResult(result).join('\n');

  assert.match(
    output,
    /CANARIES status=ready-to-record required=6 blockedBy=0 missing=0 unsafe=0 unknown=1/u,
  );
  assert.match(output, /unknownEvidenceRefs=kgf-valid-lnpr-wirte/u);
  assert.doesNotMatch(output, /evidence:\/\/ops\/redis\/typo/u);
});

test('preflight does not require static ACL fragment when bridge runtime registry is enabled', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment': 0,
      },
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeRuntimeRegistryEnabled: true,
      },
    }),
  );

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(
    result.checks.some(
      (check) =>
        check.name ===
        'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment has enabled version',
    ),
    false,
  );
});

test('preflight requires static ACL fragment when bridge runtime registry is disabled', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment': 0,
      },
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeRuntimeRegistryEnabled: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) =>
        check.name ===
        'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment has enabled version',
    ),
  );
});

test('preflight fails when bridge runtime registry is disabled for production activation', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      helmValues: {
        ...completeSnapshot().helmValues,
        redisPublisherBridgeRuntimeRegistryEnabled: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'redis publisher bridge runtime registry enabled'),
  );
});

test('preflight fails when rendered Redis publisher Google service accounts are missing', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      gsaExists: {
        [bridgeGsa]: false,
        [gatewayGsa]: false,
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === `${bridgeGsa} exists`));
  assert.ok(result.failed.some((check) => check.name === `${gatewayGsa} exists`));
});

test('preflight fails when Redis publisher gateway PKI material is absent', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      pkiSecretKeys: ['internal-http-ca.crt', 'node-extra-ca-bundle.crt'],
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'internal-http-pki redis-publisher-gateway.crt'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'internal-http-pki redis-publisher-gateway.key'),
  );
});

test('preflight fails closed while Redis publisher runtime is disabled', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      helmValues: {
        redisPublisherBridgeEnabled: false,
        redisPublisherGatewayEnabled: false,
        redisPublisherGatewayTailscaleEnabled: false,
        bridgeImage:
          'asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/redis-publisher-bridge@sha256:4870',
        gatewayImage:
          'redis@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99',
      },
      workloads: {
        deployments: {},
        statefulsets: {},
        services: {},
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'redis publisher bridge enabled'));
  assert.ok(result.failed.some((check) => check.name === 'redis publisher gateway enabled'));
  assert.ok(result.pending.some((item) => item.name === 'Redis publisher runtime activation'));
});

test('preflight fails when runtime is enabled but Redis publisher workloads are absent', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      workloads: {
        deployments: {},
        statefulsets: {},
        services: {},
      },
    }),
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'redis-publisher-bridge deployment ready'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'redis-publisher-gateway statefulset ready'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'redis-publisher-gateway-tailnet service exists'),
  );
});

test('preflight messages expose metadata only, not supplied secret values', () => {
  const result = evaluateSnapshot(
    completeSnapshot({
      secretVersions: {
        ...Object.fromEntries(DEFAULTS.secrets.map((name) => [name, 1])),
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url':
          'rediss://redis_kgf_ai_writer:super-secret@example.internal:16379',
      },
    }),
  );

  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /super-secret/u);
  assert.doesNotMatch(serialized, /redis_kgf_ai_writer/u);
  assert.doesNotMatch(serialized, /shown-once-password/u);
});

test('rendered Helm manifest parser extracts Redis publisher workload identity emails', () => {
  const emails = parseRedisPublisherGsaEmails(`
apiVersion: v1
kind: ServiceAccount
metadata:
  name: redis-publisher-bridge
  annotations:
    iam.gke.io/gcp-service-account: ${bridgeGsa}
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: redis-publisher-gateway
  annotations:
    iam.gke.io/gcp-service-account: ${gatewayGsa}
`);

  assert.deepEqual(emails, {
    bridge: bridgeGsa,
    gateway: gatewayGsa,
  });
});

test('rendered Helm manifest parser summarizes Redis publisher egress boundaries', () => {
  const summary = parseRedisPublisherNetworkPolicySummary(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: redis-publisher-bridge-boundary
spec:
  policyTypes:
    - Ingress
    - Egress
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
          podSelector:
            matchLabels:
              k8s-app: kube-dns
      ports:
        - protocol: UDP
          port: 53
        - protocol: TCP
          port: 53
    - to:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: topology-service
      ports:
        - protocol: TCP
          port: 7001
    - to:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: redis-publisher-gateway
      ports:
        - protocol: TCP
          port: 6379
    - to:
        - ipBlock:
            cidr: 10.176.202.147/32
      ports:
        - protocol: TCP
          port: 6379
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: redis-publisher-gateway-boundary
spec:
  policyTypes:
    - Ingress
    - Egress
  egress: []
`);

  assert.equal(summary.bridgePolicyRendered, true);
  assert.equal(summary.bridgeEgressConstrained, true);
  assert.equal(summary.gatewayPolicyRendered, true);
  assert.equal(summary.gatewayEgressDenied, true);
});

test('rendered Helm manifest parser summarizes Redis publisher SecretProviderClass paths', () => {
  const summary = parseRedisPublisherSecretProviderSummary(`
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: redis-publisher-bridge-secret-manager-owner-v2
spec:
  provider: gke
  parameters:
    secrets: |
      - resourceName: "projects/vevyiz-tenants/secrets/vevyiz-tenants-premium-cell-redis-publisher-gateway-url/versions/latest"
        path: "REDIS_PUBLISHER_GATEWAY_URL"
      - resourceName: "projects/vevyiz-tenants/secrets/vevyiz-tenants-premium-cell-topology-redis-url/versions/latest"
        path: "REDIS_INTERNAL_URL"
      - resourceName: "projects/vevyiz-tenants/secrets/vevyiz-tenants-premium-cell-analytics-redis-url/versions/latest"
        path: "REDIS_ANALYTICS_URL"
      - resourceName: "projects/vevyiz-tenants/secrets/vevyiz-tenants-premium-cell-api-internal-service-token/versions/latest"
        path: "INTERNAL_SERVICE_TOKEN"
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: redis-publisher-gateway-secret-manager-placeholder
spec:
  provider: gke
  parameters:
    secrets: |
      - resourceName: "projects/vevyiz-tenants/secrets/vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password/versions/latest"
        path: "REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD"
`);

  assert.equal(summary.bridgeProviderRendered, true);
  assert.equal(summary.bridgeRuntimeRegistrySecretPathsReady, true);
  assert.equal(summary.bridgeStaticAclFragmentOmitted, true);
  assert.equal(summary.gatewayProviderRendered, true);
  assert.equal(summary.gatewaySecretPathsReady, true);
});

test('rendered Helm manifest parser summarizes Redis publisher service exposure', () => {
  const summary = parseRedisPublisherServiceSummary(`
apiVersion: v1
kind: Service
metadata:
  name: redis-publisher-gateway
  labels:
    app.kubernetes.io/name: redis-publisher-gateway
    connectivity.veyviz.com/public-service: "false"
spec:
  type: ClusterIP
  selector:
    app.kubernetes.io/component: integration
    app.kubernetes.io/name: redis-publisher-gateway
    app.kubernetes.io/part-of: veyviz-hub
  ports:
    - name: redis
      protocol: TCP
      port: 6379
      targetPort: redis
---
apiVersion: v1
kind: Service
metadata:
  name: redis-publisher-gateway-tailnet
  labels:
    app.kubernetes.io/name: redis-publisher-gateway
    connectivity.veyviz.com/public-service: "false"
    connectivity.veyviz.com/redis-publisher-surface: tailscale
  annotations:
    tailscale.com/hostname: veyviz-tenants-redis-publisher
    tailscale.com/tags: tag:veyviz-redis-publisher-prod
spec:
  type: LoadBalancer
  loadBalancerClass: tailscale
  allocateLoadBalancerNodePorts: false
  selector:
    app.kubernetes.io/component: integration
    app.kubernetes.io/name: redis-publisher-gateway
    app.kubernetes.io/part-of: veyviz-hub
  ports:
    - name: redis
      protocol: TCP
      port: 16379
      targetPort: redis
`);

  assert.equal(summary.gatewayServiceRendered, true);
  assert.equal(summary.gatewayServiceInternalOnly, true);
  assert.equal(summary.tailnetServiceRendered, true);
  assert.equal(summary.tailnetServiceTailscaleLoadBalancer, true);
  assert.equal(summary.tailnetServiceMetadataReady, true);
});

test('rendered Helm manifest parser summarizes Redis publisher workload security', () => {
  const summary = parseRedisPublisherWorkloadSecuritySummary(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-publisher-bridge
spec:
  template:
    spec:
      automountServiceAccountToken: false
      serviceAccountName: redis-publisher-bridge
      securityContext:
        runAsNonRoot: true
        runAsUser: 10001
        seccompProfile:
          type: RuntimeDefault
      containers:
        - name: redis-publisher-bridge
          securityContext:
            allowPrivilegeEscalation: false
            capabilities:
              drop:
                - ALL
            readOnlyRootFilesystem: true
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: redis-publisher-gateway
spec:
  template:
    spec:
      automountServiceAccountToken: false
      serviceAccountName: redis-publisher-gateway
      securityContext:
        fsGroup: 999
        seccompProfile:
          type: RuntimeDefault
      containers:
        - name: redis
          securityContext:
            allowPrivilegeEscalation: false
            capabilities:
              drop:
                - ALL
`);

  assert.equal(summary.bridgeDeploymentRendered, true);
  assert.equal(summary.bridgePodSecurityReady, true);
  assert.equal(summary.bridgeContainerSecurityReady, true);
  assert.equal(summary.gatewayStatefulSetRendered, true);
  assert.equal(summary.gatewayPodSecurityReady, true);
  assert.equal(summary.gatewayContainerSecurityReady, true);
});

test('rendered Helm manifest parser summarizes Redis publisher runtime config', () => {
  const summary = parseRedisPublisherRuntimeConfigSummary(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-publisher-bridge
spec:
  template:
    spec:
      containers:
        - name: redis-publisher-bridge
          env:
            - name: REDIS_PUBLISHER_GATEWAY_URL_FILE
              value: /run/secrets/veyviz/REDIS_PUBLISHER_GATEWAY_URL
            - name: REDIS_INTERNAL_URL_FILE
              value: /run/secrets/veyviz/REDIS_INTERNAL_URL
            - name: REDIS_ANALYTICS_URL_FILE
              value: /run/secrets/veyviz/REDIS_ANALYTICS_URL
            - name: REDIS_PUBLISHER_DEAD_LETTER_URL_FILE
              value: /run/secrets/veyviz/REDIS_INTERNAL_URL
            - name: INTERNAL_SERVICE_TOKEN_FILE
              value: /run/secrets/veyviz/INTERNAL_SERVICE_TOKEN
            - name: NODE_EXTRA_CA_CERTS
              value: /run/internal-http-pki/node-extra-ca-bundle.crt
          volumeMounts:
            - name: internal-http-pki
              mountPath: /run/internal-http-pki
              readOnly: true
            - name: secret-manager-csi
              mountPath: /run/secrets/veyviz
              readOnly: true
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: redis-publisher-gateway
spec:
  template:
    spec:
      containers:
        - name: redis
          args:
            - |
              password="$(cat /run/secrets/veyviz/REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD)"
              exec redis-server \
                --appendonly yes \
                --protected-mode yes \
                --port 0 \
                --tls-port 6379 \
                --tls-auth-clients no \
                --tls-ca-cert-file /run/internal-http-pki/internal-http-ca.crt \
                --tls-cert-file /run/internal-http-pki/redis-publisher-gateway.crt \
                --tls-key-file /run/internal-http-pki/redis-publisher-gateway.key \
                --requirepass "$password"
          env:
            - name: REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD_FILE
              value: /run/secrets/veyviz/REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD
          volumeMounts:
            - name: internal-http-pki
              mountPath: /run/internal-http-pki
              readOnly: true
            - name: secret-manager-csi
              mountPath: /run/secrets/veyviz
              readOnly: true
`);

  assert.equal(summary.bridgeRuntimeFileEnvReady, true);
  assert.equal(summary.gatewaySecretFileEnvReady, true);
  assert.equal(summary.gatewayTlsOnlyRedisConfigReady, true);
  assert.equal(summary.gatewayPkiMountsReady, true);
});
