import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => fs.readFileSync(resolve(repositoryRoot, path), 'utf8');

/**
 * Renders the chart and returns its documents. It renders — it never accepts one.
 *
 * An earlier revision of this helper carried a `VEYVIZ_STAGING_HELM_MANIFEST_STDIN=1` escape hatch
 * that read the manifest from stdin, added so the gate could run in a sandbox that cannot spawn
 * `helm`. It is removed, because it reintroduced the exact defect this whole test exists to close:
 * a gate whose facts come from something its own caller supplies rather than from the artifact
 * under test. That shape has shipped in this repo once already — the public-IP invariant validator
 * read an inventory the caller wrote, so omitting the offending entry reported all clear, and a
 * reviewer built ten violations that passed it (`delivery/03`, the second 2026-08-08 rule).
 *
 * If `helm` is missing the assertion below fails loudly, which is the correct outcome: an
 * environment that cannot render the chart cannot verify the chart, and saying so is worth more
 * than a green tick earned from a manifest somebody handed in.
 */
function renderStagingRuntime() {
  const args = [
    'template',
    'secret-access-boundary',
    'deploy/helm/veyviz-hub',
    '--namespace',
    'veyviz-staging',
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
    '-f',
    'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
  ];
  let result;
  for (const executable of process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm']) {
    result = childProcess.spawnSync(executable, args, {
      cwd: repositoryRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error?.code !== 'ENOENT') break;
  }
  assert.equal(
    result?.status,
    0,
    result?.stderr || result?.stdout || result?.error?.message || 'helm template failed',
  );
  return yaml.loadAll(result.stdout).filter(Boolean);
}

function podSpec(document) {
  if (document.kind === 'CronJob') return document.spec?.jobTemplate?.spec?.template?.spec;
  if (['DaemonSet', 'Deployment', 'Job', 'StatefulSet'].includes(document.kind)) {
    return document.spec?.template?.spec;
  }
  return undefined;
}

function mountedSecretPairs(documents) {
  const providers = new Map(
    documents
      .filter((document) => document.kind === 'SecretProviderClass')
      .map((document) => [document.metadata?.name, document]),
  );
  const mountsByWorkload = new Map();

  for (const document of documents) {
    const spec = podSpec(document);
    const providerNames = (spec?.volumes ?? [])
      .filter((volume) =>
        ['secrets-store-gke.csi.k8s.io', 'secrets-store.csi.k8s.io'].includes(volume.csi?.driver),
      )
      .map((volume) => volume.csi?.volumeAttributes?.secretProviderClass)
      .filter(Boolean);
    if (!providerNames.length) continue;

    const workload = spec.serviceAccountName;
    assert.ok(
      workload,
      `${document.kind}/${document.metadata?.name} mounts CSI secrets without a serviceAccountName`,
    );
    const secrets = mountsByWorkload.get(workload) ?? new Set();
    mountsByWorkload.set(workload, secrets);

    for (const providerName of providerNames) {
      const provider = providers.get(providerName);
      assert.ok(
        provider,
        `${document.kind}/${document.metadata?.name} references missing SecretProviderClass ${providerName}`,
      );
      const entries = yaml.load(String(provider.spec?.parameters?.secrets ?? '')) ?? [];
      assert.ok(Array.isArray(entries), `${providerName} parameters.secrets must be a YAML list`);
      for (const entry of entries) {
        const resourceName = String(entry?.resourceName ?? '');
        const match = resourceName.match(/\/secrets\/([^/]+)\/versions\//u);
        assert.ok(
          match,
          `${providerName} has an invalid Secret Manager resourceName: ${resourceName}`,
        );
        secrets.add(match[1]);
      }
    }
  }

  return mountsByWorkload;
}

const owners = [
  {
    env: 'IAM_INTERNAL_SERVICE_TOKEN',
    auth: 'services/iam/src/internal-auth.ts',
    callers: ['api-gateway-alerts', 'api-gateway-core', 'topology-service', 'iam-service'],
  },
  {
    env: 'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN',
    auth: 'services/redis-publisher-lifecycle/src/auth/internal-auth.ts',
    callers: ['api-gateway-core', 'redis-publisher-bridge', 'redis-publisher-lifecycle-service'],
  },
  {
    env: 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
    auth: 'services/device-identity/src/auth/internal-auth.ts',
    callers: [
      'api-gateway-core',
      'topology-service',
      'device-identity-service',
      'forensics-dependency-facade',
    ],
  },
  {
    env: 'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN',
    auth: 'services/signaling/src/live-control-http.ts',
    callers: ['api-gateway-core', 'device-identity-service', 'iam-service', 'signaling'],
  },
  {
    env: 'RUNTIME_CONFIG_INTERNAL_TOKEN',
    auth: 'services/runtime-config-controller/src/health.ts',
    callers: ['runtime-config-controller', 'topology-service'],
  },
  {
    env: 'LIVE_VIDEO_INTERNAL_SERVICE_TOKEN',
    auth: 'services/api-gateway/src/auth/live-transcoder-internal.guard.ts',
    callers: ['api-gateway-core', 'live-transcoder'],
  },
];

test('source owners and callers use dedicated tokens without generic fallback', () => {
  const sourceFiles = [
    'services/iam/src/internal-auth.ts',
    'services/iam/src/main.ts',
    'services/redis-publisher-lifecycle/src/auth/internal-auth.ts',
    'services/device-identity/src/auth/internal-auth.ts',
    'services/device-identity/src/main.ts',
    'services/signaling/src/index.ts',
    'services/api-gateway/src/api/iam/iam.service.ts',
    'services/api-gateway/src/auth/permissions-resolver.service.ts',
    'services/api-gateway/src/auth/revocations-resolver.service.ts',
    'services/api-gateway/src/api/redis-publishers/redis-publishers.service.ts',
    'services/api-gateway/src/api/device/device.service.ts',
    'services/api-gateway/src/api/service-clients/service-clients.service.ts',
    'services/api-gateway/src/auth/mtls-certificate-status.service.ts',
    'services/api-gateway/src/api/live/live-control.client.ts',
    'services/topology/src/services/iam-authorization.client.ts',
    'services/topology/src/services/runtime-config-device-identity.source.ts',
    'services/redis-publisher-bridge/src/runtime-config.ts',
    'services/device-identity/src/domain/signaling-publisher-control.client.ts',
    'services/forensics/src/dependencies/dependency-facade.service.ts',
    'services/runtime-config-controller/src/startup.ts',
    'services/topology/src/services/runtime-config-refresh.owner.ts',
    'services/api-gateway/src/auth/live-transcoder-internal.guard.ts',
  ];
  const source = sourceFiles.map(read).join('\n');
  for (const owner of owners) assert.match(source, new RegExp(owner.env, 'u'));

  for (const owner of [...owners.slice(0, 3), owners[4], owners[5]]) {
    const auth = read(owner.auth);
    assert.match(auth, /timingSafeEqual/u);
    assert.doesNotMatch(auth, /process\.env\.INTERNAL_SERVICE_TOKEN/u);
    assert.doesNotMatch(auth, /process\.env\.INTERNAL_SERVICE_TOKEN_FILE/u);
  }
  assert.match(read(owners[3].auth), /timingSafeEqual/u);

  const signalingStartup = read('services/signaling/src/index.ts');
  assert.doesNotMatch(signalingStartup, /fileKeys: \['INTERNAL_SERVICE_TOKEN_FILE'\]/u);
  assert.doesNotMatch(signalingStartup, /valueKeys: \['INTERNAL_SERVICE_TOKEN'\]/u);
});

test('Helm mounts each dedicated token only into its authorized callers', () => {
  const helm = [
    read('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml'),
    read('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml'),
    read('deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml'),
    read('deploy/helm/veyviz-hub/templates/redis-publisher-bridge.yaml'),
    read('deploy/helm/veyviz-hub/templates/forensics-dependency-facade.yaml'),
  ].join('\n');
  for (const owner of owners) {
    assert.match(helm, new RegExp(`${owner.env}_FILE`, 'u'));
    assert.match(helm, new RegExp(owner.env, 'u'));
  }

  const runtime = read('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml');
  assert.match(
    runtime,
    /name: signaling-owner-secret-manager-owner-v2[\s\S]*signaling-live-control-internal-service-token/u,
  );
  assert.match(
    runtime,
    /name: signaling[\s\S]*SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE/u,
  );
  assert.match(
    runtime,
    /SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE[\s\S]*\/run\/secrets\/veyviz\/signaling-owner\/SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN/u,
  );
  assert.match(
    runtime,
    /name: runtime-config-controller-secret-manager-owner-v2[\s\S]*runtime-config-internal-service-token[\s\S]*RUNTIME_CONFIG_INTERNAL_SERVICE_TOKEN/u,
  );
  assert.match(
    runtime,
    /name: runtime-config-controller[\s\S]*RUNTIME_CONFIG_INTERNAL_TOKEN_FILE[\s\S]*RUNTIME_CONFIG_INTERNAL_SERVICE_TOKEN/u,
  );
  for (const runtimePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const gatewayDeployment = read(runtimePath)
      .split(/\r?\n---\r?\n/u)
      .find(
        (document) =>
          /kind: Deployment/u.test(document) && /\n  name: api-gateway-core\r?\n/u.test(document),
      );
    assert.ok(gatewayDeployment, `${runtimePath} must define api-gateway-core`);
    for (const tokenFileEnv of [
      'IAM_INTERNAL_SERVICE_TOKEN_FILE',
      'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN_FILE',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
      'RUNTIME_CONFIG_INTERNAL_TOKEN_FILE',
      'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE',
      'LIVE_VIDEO_INTERNAL_SERVICE_TOKEN_FILE',
    ]) {
      assert.match(
        gatewayDeployment,
        new RegExp(`name: ${tokenFileEnv}`, 'u'),
        `${runtimePath} api-gateway-core must mount ${tokenFileEnv}`,
      );
    }
    const alertsGatewayDeployment = read(runtimePath)
      .split(/\r?\n---\r?\n/u)
      .find(
        (document) =>
          /kind: Deployment/u.test(document) && /\n  name: api-gateway-alerts\r?\n/u.test(document),
      );
    assert.ok(alertsGatewayDeployment, `${runtimePath} must define api-gateway-alerts`);
    assert.match(
      alertsGatewayDeployment,
      /name: IAM_INTERNAL_SERVICE_TOKEN_FILE[\s\S]*value: \/run\/secrets\/veyviz\/IAM_INTERNAL_SERVICE_TOKEN/u,
      `${runtimePath} api-gateway-alerts must receive the IAM owner token used for revocation checks`,
    );

    const liveVideoBoundary = read(runtimePath)
      .split(/\r?\n---\r?\n/u)
      .find(
        (document) =>
          /kind: NetworkPolicy/u.test(document) &&
          /\n  name: live-video-private-first-boundary\r?\n/u.test(document),
      );
    assert.ok(liveVideoBoundary, `${runtimePath} must define the live-video ingress boundary`);
    assert.match(
      liveVideoBoundary,
      /app\.kubernetes\.io\/name: device-identity-service[\s\S]*port: 5000/u,
      `${runtimePath} must allow Device Identity to call Signaling live control`,
    );
    assert.match(
      liveVideoBoundary,
      /app\.kubernetes\.io\/name: iam-service[\s\S]*port: 5000/u,
      `${runtimePath} must allow IAM to trigger durable reader-revocation draining`,
    );
  }
  const documents = runtime.split(/\r?\n---\r?\n/u);
  const topologySecrets = documents.find((document) =>
    /name: topology-service-secret-manager-owner-v2/u.test(document),
  );
  const gatewaySecrets = documents.find((document) =>
    /name: api-gateway-core-secret-manager-owner-v2/u.test(document),
  );
  const alertsGatewaySecrets = documents.find((document) =>
    /name: api-gateway-alerts-secret-manager-owner-v2/u.test(document),
  );
  assert.match(topologySecrets ?? '', /runtime-config-internal-service-token/u);
  assert.match(gatewaySecrets ?? '', /runtime-config-internal-service-token/u);
  assert.match(gatewaySecrets ?? '', /live-video-internal-service-token/u);
  assert.match(gatewaySecrets ?? '', /LIVE_VIDEO_INTERNAL_SERVICE_TOKEN/u);
  assert.doesNotMatch(gatewaySecrets ?? '', /iam-live-reader-security-signing-secret/u);
  assert.match(alertsGatewaySecrets ?? '', /iam-internal-service-token/u);
  assert.match(alertsGatewaySecrets ?? '', /IAM_INTERNAL_SERVICE_TOKEN/u);
  const signalingSecrets = documents.find((document) =>
    /name: signaling-owner-secret-manager-owner-v2/u.test(document),
  );
  assert.match(signalingSecrets ?? '', /iam-live-reader-security-signing-secret/u);
  assert.match(signalingSecrets ?? '', /IAM_LIVE_READER_SECURITY_SIGNING_SECRET/u);
  const iamHelm = read('deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml');
  assert.match(iamHelm, /iam-live-reader-security-signing-secret/u);
  assert.match(iamHelm, /IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE/u);
  assert.match(
    iamHelm,
    /name: iam-service-boundary[\s\S]*app\.kubernetes\.io\/name: signaling[\s\S]*port: 5000/u,
  );

  for (const versionedProvider of [
    'api-gateway-alerts-secret-manager-owner-v2',
    'api-gateway-core-secret-manager-owner-v2',
    'device-identity-service-secret-manager-owner-v2',
    'runtime-config-controller-secret-manager-owner-v2',
    'signaling-owner-secret-manager-owner-v2',
    'topology-service-secret-manager-owner-v2',
  ]) {
    assert.match(runtime, new RegExp(`name: ${versionedProvider}`, 'u'));
    assert.match(runtime, new RegExp(`secretProviderClass: ${versionedProvider}`, 'u'));
  }

  const bridge = read('deploy/helm/veyviz-hub/templates/redis-publisher-bridge.yaml');
  assert.match(bridge, /name: redis-publisher-bridge-secret-manager-owner-v2/u);
  assert.match(bridge, /secretProviderClass: redis-publisher-bridge-secret-manager-owner-v2/u);

  const forensicsFacade = read('deploy/helm/veyviz-hub/templates/forensics-dependency-facade.yaml');
  assert.match(forensicsFacade, /name: forensics-dependency-facade-secrets-owner-v2/u);
  assert.match(
    forensicsFacade,
    /secretProviderClass: forensics-dependency-facade-secrets-owner-v2/u,
  );
});

test('Terraform creates generated owner secrets with exact access and preserves operator secrets', () => {
  const tfvars = JSON.parse(
    read('deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json'),
  );
  const prefix = 'vevyiz-tenants-premium-cell-';
  const expected = new Map([
    [
      'iam-internal-service-token',
      [
        'iam-service',
        'api-gateway-alerts',
        'api-gateway-core',
        'device-identity-service',
        'topology-service',
      ],
    ],
    [
      'redis-publisher-lifecycle-internal-service-token',
      ['redis-publisher-lifecycle-service', 'api-gateway-core', 'redis-publisher-bridge'],
    ],
    [
      'device-identity-internal-service-token',
      [
        'device-identity-service',
        'api-gateway-alerts',
        'api-gateway-core',
        'topology-service',
        'forensics-dependency-facade',
      ],
    ],
    [
      'signaling-live-control-internal-service-token',
      [
        'runtime-config-controller',
        'signaling',
        'api-gateway-core',
        'device-identity-service',
        'iam-service',
      ],
    ],
    ['iam-live-reader-security-signing-secret', ['iam-service', 'signaling']],
    [
      'runtime-config-internal-service-token',
      ['api-gateway-core', 'runtime-config-controller', 'topology-service'],
    ],
  ]);
  for (const [suffix, callers] of expected) {
    const name = `${prefix}${suffix}`;
    assert.ok(tfvars.secret_names.includes(name));
    assert.deepEqual(tfvars.secret_access_bindings[name], callers);
  }

  const terraform = read('deploy/terraform/modules/tenant-cell/main.tf');
  for (const suffix of expected.keys()) assert.match(terraform, new RegExp(suffix, 'u'));
  const liveVideoCallers =
    tfvars.secret_access_bindings[`${prefix}live-video-internal-service-token`] ?? [];
  assert.ok(liveVideoCallers.includes('api-gateway-core'));
  assert.ok(liveVideoCallers.includes('live-transcoder'));
  for (const operatorSecret of [
    'alerts-smtp-password',
    'alerts-twilio-auth-token',
    'reports-smtp-pass',
    'reports-smtp-user',
  ]) {
    assert.match(
      terraform,
      new RegExp(`operator_owned_runtime_secret_names[\\s\\S]*${operatorSecret}`, 'u'),
    );
  }
});

test('staging CSI mounts have matching Terraform secretAccessor grants', () => {
  const tfvarsPath = 'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json';
  const tfvars = JSON.parse(read(tfvarsPath));
  const mountsByWorkload = mountedSecretPairs(renderStagingRuntime());
  assert.ok(mountsByWorkload.size > 0, 'staging render must contain CSI-mounted workloads');

  for (const [workload, secrets] of mountsByWorkload) {
    for (const secret of secrets) {
      const readers = tfvars.secret_access_bindings?.[secret] ?? [];
      assert.ok(
        readers.includes(workload),
        `${tfvarsPath}: ${workload} mounts ${secret}, but secret_access_bindings does not grant ${workload}`,
      );
    }
  }

  // Deliberately assert mount -> grant only. An unmounted grant is weaker over-provisioning and
  // belongs in a least-privilege audit; it cannot cause the FailedMount outage guarded here.
});

test('owner cutover reconciles runtime Mongo users before owner workloads start', () => {
  const helm = read('deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml');

  assert.match(helm, /mongodb-bootstrap-iam-uri[\s\S]*path: "IAM_RUNTIME_URI"/u);
  assert.match(
    helm,
    /mongodb-bootstrap-redis-publisher-lifecycle-uri[\s\S]*path: "REDIS_PUBLISHER_LIFECYCLE_RUNTIME_URI"/u,
  );
  assert.match(helm, /reconcile\(iamRuntime,[\s\S]*'veyviz_iam'/u);
  assert.match(
    helm,
    /reconcile\([\s\S]*redisPublisherRuntime[\s\S]*'veyviz_redis_publisher_lifecycle'/u,
  );
  assert.match(helm, /helm\.sh\/hook-weight: "-40"/u);
});

test('owner rollout packages Topology without isolating Gateway or Topology egress', () => {
  const topologyDockerfile = read('services/topology/Dockerfile');
  const ownerHelm = read('deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml');
  const bridgeHelm = read('deploy/helm/veyviz-hub/templates/redis-publisher-bridge.yaml');

  assert.match(topologyDockerfile, /CMD \["node", "dist\/main\.js"\]/u);
  assert.doesNotMatch(topologyDockerfile, /dist\/services\/topology\/src\/main\.js/u);
  assert.doesNotMatch(ownerHelm, /name: extracted-owner-callers-egress/u);
  assert.doesNotMatch(ownerHelm, /name: api-gateway-core-realtime-redis-egress/u);
  assert.match(bridgeHelm, /name: redis-publisher-lifecycle-service[\s\S]*port: 7013/u);
  assert.match(
    ownerHelm,
    /name: topology-tls-client[\s\S]*requests:[\s\S]*memory: 64Mi[\s\S]*limits:[\s\S]*memory: 128Mi/u,
  );
  assert.match(ownerHelm, /init-addr last,libc,none/u);
  for (const runtimeBundle of [
    read('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml'),
    read('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml'),
  ]) {
    assert.match(
      runtimeBundle,
      /name: iam-tls-client[\s\S]*resources:[\s\S]*limits:[\s\S]*memory: 128Mi[\s\S]*requests:[\s\S]*memory: 64Mi/u,
    );
  }
});
