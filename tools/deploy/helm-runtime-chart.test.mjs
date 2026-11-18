import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';

import {
  analyzeRenderedManifests,
  buildHelmTemplateArgs,
  countTargetZones,
  parseArgs,
  resolveDeclaredDigestPolicy,
  validateGcpTurnForwardingRuleCoverage,
  validateTopologySpreadConstraints,
  validateMeasurementOwnerBindings,
} from './validate-helm-runtime-chart.mjs';
import {
  filterRuntimeDocuments,
  materializeRuntimePlaceholders,
  renderBundle,
} from './render-helm-runtime-bundle.mjs';
import { detectTurnTcpOwnership } from './detect-turn-tcp-ownership.mjs';

const MQTT_BRIDGE_BASELINE_RULES = [
  'topic read tenants/+/agents/+/cameras/+/ai-sessions/ack',
  'topic read tenants/+/agents/+/heartbeats',
  'topic read tenants/+/agents/+/cameras/+/state',
  'topic read tenants/+/agents/+/cameras/+/proc/state',
  'topic read tenants/+/agents/+/cameras/+/sd/frame',
];

const CONTROLLER_OWNED_RUNTIME_CONFIGMAPS = [
  'runtime-config-live-transcoder-cameras',
  'runtime-config-mqtt-acl',
  'runtime-config-processor-cameras',
  'runtime-config-request',
  'runtime-config-status',
];

const helmRenderCache = new Map();

function renderHelmChart({
  chart = 'deploy/helm/veyviz-hub',
  production = false,
  staging = false,
  upgrade = false,
  cloudProcessorEnabled,
  set,
  valuesFile,
} = {}) {
  assert.equal(production && staging, false, 'choose one product values profile');
  const cacheKey =
    `${chart}-${production ? 'production' : staging ? 'staging' : 'default'}-${upgrade ? 'upgrade' : 'install'}-` +
    `${cloudProcessorEnabled === undefined ? 'profile' : cloudProcessorEnabled}-` +
    `${(set ?? []).join(',')}-${valuesFile ?? ''}`;
  if (helmRenderCache.has(cacheKey)) return helmRenderCache.get(cacheKey);

  const args = [
    'template',
    'runtime-config-lifecycle',
    chart,
    '--namespace',
    staging ? 'veyviz-staging' : 'veyviz-product',
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
  ];
  if (production) {
    args.push('-f', 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml');
  }
  if (staging) {
    args.push('-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml');
  }
  if (upgrade) args.push('--is-upgrade');
  if (valuesFile) args.push('-f', valuesFile);
  if (cloudProcessorEnabled !== undefined) {
    args.push('--set', `cloudProcessor.enabled=${cloudProcessorEnabled}`);
  }
  for (const entry of set ?? []) args.push('--set', entry);

  let result;
  for (const executable of process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm']) {
    result = childProcess.spawnSync(executable, args, {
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
  const documents = yaml.loadAll(result.stdout).filter(Boolean);
  helmRenderCache.set(cacheKey, documents);
  return documents;
}

function renderedRuntimeConfigMaps(options) {
  return renderHelmChart(options).filter(
    (document) =>
      document.kind === 'ConfigMap' &&
      CONTROLLER_OWNED_RUNTIME_CONFIGMAPS.includes(document.metadata?.name),
  );
}

test('configured measurement owners have matched transports, private DID mounts and declared staging access in both profiles', () => {
  const target = JSON.parse(fs.readFileSync('deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json', 'utf8'));
  for (const profile of ['default', 'cost-cell']) {
    const documents = renderHelmChart({ staging: true, set: [`runtimeBundle.profile=${profile}`] });
    const find = (kind, name) => documents.find(document => document.kind === kind && document.metadata?.name === name);
    assert.deepEqual(validateMeasurementOwnerBindings(documents, target), []);
    for (const owner of ['analytics-service', 'alerts-service']) {
      const pod = find('Deployment', owner).spec.template.spec;
      assert.equal(pod.containers.find(item => item.name === owner).env.find(item => item.name === 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE')?.value,
        '/run/secrets/veyviz/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN');
      const missingAccess = structuredClone(target);
      const secret = `${target.secret_prefix}-device-identity-internal-service-token`;
      missingAccess.secret_access_bindings[secret] = missingAccess.secret_access_bindings[secret].filter(item => item !== owner);
      assert.deepEqual(validateMeasurementOwnerBindings(documents, missingAccess), [`MEASUREMENT_OWNER_DID_SECRET_ACCESS_MISSING:${owner}`]);
      const missingMount = structuredClone(documents);
      missingMount.find(item => item.kind === 'Deployment' && item.metadata?.name === owner).spec.template.spec.containers
        .find(item => item.name === owner).volumeMounts.find(item => item.name === 'secret-manager-csi').readOnly = false;
      assert.ok(validateMeasurementOwnerBindings(missingMount, target).includes(`MEASUREMENT_OWNER_DID_CREDENTIAL_MOUNT_REQUIRED:${owner}`));
      const writer = find('ConfigMap', 'device-identity-config').data;
      const prefix = owner === 'analytics-service' ? 'ANALYTICS' : 'ALERTS';
      assert.equal(writer[`${prefix}_SERVICE_HOST`], owner);
      assert.equal(writer[`${prefix}_SERVICE_PORT`], '7001');
      assert.equal(writer[`${prefix}_SERVICE_TLS_ENABLED`], find('ConfigMap', `${owner}-config`).data[`${prefix}_SERVICE_TLS_ENABLED`]);
    }
    const did = find('NetworkPolicy', 'device-identity-measurement-owner-ingress').spec;
    assert.deepEqual(did.podSelector.matchLabels, { 'app.kubernetes.io/name': 'device-identity-service' });
    assert.deepEqual(did.ingress, [{ from: ['analytics-service', 'alerts-service'].map(owner => ({ podSelector: { matchLabels: { 'app.kubernetes.io/name': owner } } })), ports: [{ protocol: 'TCP', port: 7012 }] }]);
    const alerts = find('NetworkPolicy', 'device-identity-to-alerts-measurement-projection').spec;
    assert.deepEqual(alerts.podSelector.matchLabels, { 'app.kubernetes.io/name': 'alerts-service' });
    assert.deepEqual(alerts.ingress, [{ from: [{ podSelector: { matchLabels: { 'app.kubernetes.io/name': 'device-identity-service' } } }], ports: [{ protocol: 'TCP', port: 7001 }] }]);
    const analytics = find('NetworkPolicy', 'analytics-ingress-boundary').spec;
    assert.equal(analytics.podSelector.matchLabels['app.kubernetes.io/name'], 'analytics-service');
    assert.ok(analytics.ingress.some(rule => rule.ports?.some(port => port.port === 7001 && port.protocol === 'TCP') &&
      rule.from?.some(peer => peer.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'device-identity-service' && !peer.namespaceSelector && !peer.ipBlock)));
  }
});

test('committed staging workloads never demand more strict zone domains than staging has', () => {
  const tfvars = JSON.parse(
    fs.readFileSync('deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json', 'utf8'),
  );
  const targetZoneCount = countTargetZones(tfvars);
  assert.equal(targetZoneCount, 1);
  assert.deepEqual(
    validateTopologySpreadConstraints(renderHelmChart({ staging: true }), targetZoneCount),
    [],
  );
});

test('topology MQTT wake notices stay opt-in and reach topology plus the bridge', () => {
  const defaults = renderHelmChart({ staging: true });
  const enabled = renderHelmChart({
    staging: true,
    set: ['runtimePlaceholders.topology-sync-mqtt-enabled=true'],
  });
  for (const [documents, expected] of [
    [defaults, 'false'],
    [enabled, 'true'],
  ]) {
    for (const name of ['topology-service-config', 'mqtt-bridge-config']) {
      const config = documents.find(
        (document) => document.kind === 'ConfigMap' && document.metadata?.name === name,
      );
      assert.equal(config?.data?.TOPOLOGY_SYNC_MQTT_ENABLED, expected, `${name} default/override`);
    }
  }
});

test('topology uses the Alerts transport setting and rolls when it changes in both chart profiles', () => {
  for (const options of [{}, { staging: true }]) {
    const render = (enabled) => renderHelmChart({
      ...options,
      set: [`runtimePlaceholders.alerts-service-tls-enabled=${enabled}`],
    });
    const resources = (enabled) => {
      const documents = render(enabled);
      return {
        config: documents.find(
          (document) => document.kind === 'ConfigMap' && document.metadata?.name === 'topology-service-config',
        ),
        deployment: documents.find(
          (document) => document.kind === 'Deployment' && document.metadata?.name === 'topology-service',
        ),
      };
    };
    const disabled = resources('false');
    const enabled = resources('true');

    assert.equal(disabled.config?.data?.ALERTS_SERVICE_TLS_ENABLED, 'false');
    assert.equal(enabled.config?.data?.ALERTS_SERVICE_TLS_ENABLED, 'true');
    const annotation = 'checksum.veyviz.com/alerts-service-tls-enabled';
    assert.ok(disabled.deployment?.spec?.template?.metadata?.annotations?.[annotation]);
    assert.notEqual(
      disabled.deployment.spec.template.metadata.annotations[annotation],
      enabled.deployment?.spec?.template?.metadata?.annotations?.[annotation],
      'changing Alerts transport must change the Topology pod template',
    );
  }
});

test('reports can read analytics owner facts in the committed staging chart', () => {
  const documents = renderHelmChart({ staging: true });
  const reportsConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'reports-service-config',
  );
  assert.equal(reportsConfig?.data?.ANALYTICS_SERVICE_HOST, 'analytics-service');
  assert.equal(reportsConfig?.data?.ANALYTICS_SERVICE_PORT, '7001');
  assert.equal(reportsConfig?.data?.REPORTS_GATEWAY_BASE_URL, 'https://staging.veyviz.com');

  const analyticsPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'analytics-ingress-boundary',
  );
  const reportRules = analyticsPolicy?.spec?.ingress?.filter((rule) =>
    rule.from?.some(
      (source) => source.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'reports-service',
    ),
  );
  assert.equal(reportRules?.length, 1);
  assert.deepEqual(reportRules[0].ports, [{ protocol: 'TCP', port: 7001 }]);
});

test('topology reaches analytics on TCP 7001 without widening other staging ingress peers', () => {
  const peers = [
    'topology-service',
    'api-gateway-core',
    'mobile-experience-service',
    'operations-ledger-service',
    'reports-service',
    'alerts-service',
    'lpr-service',
    'tenancy-service',
  ];
  for (const profile of ['default', 'cost-cell']) {
    const documents = renderHelmChart({ staging: true, set: [`runtimeBundle.profile=${profile}`] });
    const analytics = documents.find(
      (document) => document.kind === 'Deployment' && document.metadata?.name === 'analytics-service',
    );
    assert.ok(analytics, `${profile}: analytics workload must render`);
    const policies = ingressPoliciesGuarding(documents, analytics.spec.template.metadata.labels);
    assert.deepEqual(policies.map((policy) => policy.metadata.name), ['analytics-ingress-boundary']);
    assert.equal(policies[0].spec.podSelector.matchExpressions, undefined);
    const sources = [];
    for (const rule of policies[0].spec.ingress) {
      assert.deepEqual(rule.ports, [{ port: 7001, protocol: 'TCP' }]);
      assert.ok(rule.from?.length, `${profile}: no unrestricted ingress rule`);
      for (const source of rule.from) {
        const name = source.podSelector?.matchLabels?.['app.kubernetes.io/name'];
        assert.deepEqual(source, { podSelector: { matchLabels: { 'app.kubernetes.io/name': name } } });
        sources.push(name);
      }
    }
    assert.deepEqual(sources.sort(), [...peers].sort());
  }
});

test('reports owner facts have matching staging transports, scoped ingress, and mounted credentials', () => {
  for (const profile of ['default', 'cost-cell']) {
    const documents = renderHelmChart({ staging: true, set: [`runtimeBundle.profile=${profile}`] });
    const find = (kind, name) =>
      documents.find((document) => document.kind === kind && document.metadata?.name === name);
    const config = find('ConfigMap', 'reports-service-config').data;
    assert.equal(config.REPORTS_GATEWAY_BASE_URL, 'https://staging.veyviz.com');
    for (const owner of ['alerts', 'lpr', 'recordings', 'watchlist']) {
      const prefix = owner.toUpperCase();
      assert.equal(config[`${prefix}_SERVICE_HOST`], `${owner}-service`);
      assert.equal(config[`${prefix}_SERVICE_PORT`], '7001');
      assert.equal(config[`${prefix}_SERVICE_TLS_ENABLED`], 'false');
      const service = find('Service', `${owner}-service`);
      assert.ok(service.spec.ports.some((port) => port.port === 7001 && port.targetPort === 'tcp'));
      if (owner === 'lpr') continue; // LPR currently has no ingress isolation policy or TLS listener.
      assert.equal(
        config[`${prefix}_SERVICE_TLS_ENABLED`],
        find('ConfigMap', `${owner}-service-config`).data[`${prefix}_SERVICE_TLS_ENABLED`],
      );
      const policy = find('NetworkPolicy', `${owner}-ingress-boundary`);
      const rules = policy.spec.ingress.filter((rule) =>
        rule.from?.some(
          (source) =>
            source.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'reports-service',
        ),
      );
      assert.equal(rules.length, 1);
      assert.deepEqual(rules[0].ports, [{ port: 7001, protocol: 'TCP' }]);
      assert.ok(
        rules[0].from.every(
          (source) => source.podSelector && !source.namespaceSelector && !source.ipBlock,
        ),
      );
    }
    const pod = find('Deployment', 'reports-service').spec.template.spec;
    const reports = pod.containers.find((container) => container.name === 'reports-service');
    assert.equal(
      reports.env.find((item) => item.name === 'INTERNAL_SERVICE_TOKEN_FILE')?.value,
      '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN',
    );
    assert.equal(
      config.INTERNAL_SERVICE_CA_CERT_FILE,
      '/run/internal-http-pki/internal-http-ca.crt',
    );
    assert.ok(
      reports.volumeMounts.some(
        (mount) => mount.mountPath === '/run/internal-http-pki' && mount.readOnly,
      ),
    );
    assert.ok(
      reports.volumeMounts.some(
        (mount) => mount.mountPath === '/run/secrets/veyviz' && mount.readOnly,
      ),
    );
    assert.ok(pod.volumes.some((volume) => volume.name === 'secret-manager-csi' && volume.csi));
    const tokenProvider = find('SecretProviderClass', 'reports-service-secret-manager-placeholder');
    assert.match(tokenProvider.spec.parameters.secrets, /api-internal-service-token\/versions\//);
    assert.match(tokenProvider.spec.parameters.secrets, /path: "INTERNAL_SERVICE_TOKEN"/);
  }
});

test('runtime validator forwards staging namespace for qualified Reports rendering', () => {
  const parsed = parseArgs(['--release', 'veyviz-staging', '--namespace', 'veyviz-staging',
    '-f', 'deploy/helm/veyviz-hub/values.yaml', '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
    '--set', 'reportsPrinter.enabled=true', '--set', 'reportsSeccomp.enabled=true']);
  assert.deepEqual(parsed.errors, []);
  const args = buildHelmTemplateArgs(parsed);
  assert.equal(args[args.indexOf('--namespace') + 1], 'veyviz-staging');
  const rendered = childProcess.spawnSync('helm', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(rendered.status, 0, rendered.stderr || rendered.stdout);
  const reports = yaml.loadAll(rendered.stdout).find(x => x?.kind === 'Deployment' && x.metadata?.name === 'reports-service');
  assert.ok(reports.spec.template.spec.containers.some(x => x.name === 'reports-printer'));
  assert.deepEqual(parseArgs(['--namespace']).errors, ['--namespace requires a value']);
});

test('Reports contained printer preserves the combined cost-cell budget and sibling boundary', () => {
  const settings = ['runtimeBundle.profile=cost-cell', 'reportsSeccomp.enabled=true', 'internalHttpPki.enabled=false'];
  const baseline = renderHelmChart({ staging: true, set: settings });
  const installerBoundary = baseline.find(document => document.kind === 'NetworkPolicy' && document.metadata?.name === 'reports-profile-installer-deny-all');
  assert.deepEqual(installerBoundary?.spec, { podSelector: {}, policyTypes: ['Ingress', 'Egress'] },
    'installer keeps both directions isolated with the API-canonical empty-rule representation');
  assert.deepEqual(renderHelmChart({ staging: true, set: [...settings, 'reportsPrinter.enabled=false'] }), baseline);
  const enabled = renderHelmChart({ staging: true, set: [...settings, 'reportsPrinter.enabled=true'] });
  const report = documents => documents.find(document => document.kind === 'Deployment' && document.metadata?.name === 'reports-service');
  const original = report(baseline).spec.template.spec;
  const pod = report(enabled).spec.template.spec;
  const owner = pod.containers.find(container => container.name === 'reports-service');
  const printer = pod.containers.find(container => container.name === 'reports-printer');
  assert.equal(pod.containers.length, original.containers.length + 1);
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(printer.image, owner.image);
  assert.deepEqual(printer.command, ['/app/printer/launcher']);
  assert.deepEqual(printer.env, []);
  assert.deepEqual(printer.envFrom, []);
  assert.equal(printer.stdin, false);
  assert.equal(printer.tty, false);
  assert.equal(printer.ports, undefined);
  assert.deepEqual(printer.securityContext, {
    runAsNonRoot: true, runAsUser: 10001, runAsGroup: 10001,
    allowPrivilegeEscalation: false, readOnlyRootFilesystem: true,
    capabilities: { drop: ['ALL'] },
    seccompProfile: { type: 'Localhost', localhostProfile: 'veyviz-reports/1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044.json' },
  });
  assert.deepEqual(printer.securityContext.seccompProfile, owner.securityContext.seccompProfile);
  assert.deepEqual(owner.resources, { requests: { cpu: '10m', memory: '64Mi' }, limits: { cpu: '250m', memory: '256Mi' } });
  assert.deepEqual(printer.resources, { requests: { cpu: '15m', memory: '64Mi' }, limits: { cpu: '500m', memory: '512Mi' } });
  for (const [group, unit, key] of [['requests', 'm', 'cpu'], ['requests', 'Mi', 'memory'], ['limits', 'm', 'cpu'], ['limits', 'Mi', 'memory']]) {
    const quantity = container => Number(container.resources[group][key].replace(unit, ''));
    assert.equal(quantity(owner) + quantity(printer), quantity(original.containers.find(container => container.name === 'reports-service')));
  }
  assert.deepEqual(printer.volumeMounts, [
    { name: 'reports-printer-tmp', mountPath: '/tmp' },
    { name: 'reports-printer-no-token', mountPath: '/var/run/secrets/kubernetes.io/serviceaccount', readOnly: true },
  ]);
  assert.deepEqual(pod.volumes.filter(volume => volume.name.startsWith('reports-printer-')), [
    { name: 'reports-printer-tmp', emptyDir: { medium: 'Memory', sizeLimit: '128Mi' } },
    { name: 'reports-printer-no-token', emptyDir: { medium: 'Memory', sizeLimit: '1Mi' } },
  ]);
  const restored = structuredClone(enabled);
  const restoredPod = report(restored).spec.template.spec;
  restoredPod.containers = restoredPod.containers.filter(container => container.name !== 'reports-printer');
  restoredPod.containers.find(container => container.name === 'reports-service').resources = original.containers.find(container => container.name === 'reports-service').resources;
  restoredPod.volumes = restoredPod.volumes.filter(volume => !volume.name.startsWith('reports-printer-'));
  assert.deepEqual(restored, baseline, 'only the resource partition and private printer sibling may change');
  assert.throws(() => renderHelmChart({ staging: true, set: ['reportsPrinter.enabled=true', 'reportsSeccomp.enabled=false'] }), /Reports printer requires qualified Reports seccomp/);
  assert.throws(() => renderHelmChart({ staging: true, set: ['runtimeBundle.profile=default', 'reportsPrinter.enabled=true'] }), /Reports printer requires the cost-cell resource budget/);
});

test('staging Meta WhatsApp settings render and roll only the alerts service', () => {
  const stagingDocuments = renderHelmChart({ staging: true });
  const alertsConfig = stagingDocuments.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'alerts-service-config',
  );
  assert.equal(alertsConfig?.data?.ALERTS_WHATSAPP_PROVIDER, 'meta');
  assert.equal(alertsConfig?.data?.ATTACH_IMAGE, 'true');

  const alertsDeployment = stagingDocuments.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'alerts-service',
  );
  const gatewayDeployment = stagingDocuments.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'api-gateway-core',
  );
  const alertsAnnotations = alertsDeployment?.spec?.template?.metadata?.annotations;
  const gatewayAnnotations = gatewayDeployment?.spec?.template?.metadata?.annotations;
  assert.ok(alertsAnnotations?.['checksum.veyviz.com/alerts-runtime']);
  assert.equal(gatewayAnnotations?.['checksum.veyviz.com/alerts-runtime'], undefined);
  assert.equal(
    alertsAnnotations?.['checksum.veyviz.com/runtime-placeholders'],
    gatewayAnnotations?.['checksum.veyviz.com/runtime-placeholders'],
  );

  const defaults = renderHelmChart();
  const defaultAlertsConfig = defaults.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'alerts-service-config',
  );
  assert.equal(defaultAlertsConfig?.data?.ALERTS_WHATSAPP_PROVIDER, 'disabled');
  const defaultAlertsDeployment = defaults.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'alerts-service',
  );
  assert.notEqual(
    alertsAnnotations?.['checksum.veyviz.com/alerts-runtime'],
    defaultAlertsDeployment?.spec?.template?.metadata?.annotations?.[
      'checksum.veyviz.com/alerts-runtime'
    ],
  );
});

test('Meta delivery callbacks mount secret files only when enabled and never render secret values', () => {
  const find = (documents, kind, name) =>
    documents.find((document) => document?.kind === kind && document?.metadata?.name === name);
  const alerts = (documents) =>
    find(documents, 'Deployment', 'alerts-service').spec.template.spec.containers.find(
      (container) => container.name === 'alerts-service',
    );
  const provider = (documents) =>
    find(documents, 'SecretProviderClass', 'alerts-service-secret-manager-placeholder');
  const config = (documents) => find(documents, 'ConfigMap', 'alerts-service-config').data;
  const secretCanaries = ['META_APP_SECRET_CANARY_VALUE', 'META_WEBHOOK_VERIFY_TOKEN_CANARY_VALUE'];

  for (const profile of ['default', 'cost-cell']) {
    const disabled = renderHelmChart({
      staging: true,
      set: [`runtimeBundle.profile=${profile}`],
    });
    const enabled = renderHelmChart({
      staging: true,
      set: [
        `runtimeBundle.profile=${profile}`,
        'runtimePlaceholders.meta-webhook-enabled=true',
        `runtimePlaceholders.meta-app-secret=${secretCanaries[0]}`,
        `runtimePlaceholders.meta-webhook-verify-token=${secretCanaries[1]}`,
      ],
    });

    assert.equal(config(disabled).META_WEBHOOK_ENABLED, 'false');
    assert.equal(config(enabled).META_WEBHOOK_ENABLED, 'true');
    for (const [documents, present] of [
      [disabled, false],
      [enabled, true],
    ]) {
      const container = alerts(documents);
      const fileEnv = (name) => container.env.find((entry) => entry.name === name)?.value;
      const secretList = provider(documents).spec.parameters.secrets;
      for (const [name, path, secretName] of [
        ['META_APP_SECRET_FILE', 'META_APP_SECRET', 'alerts-meta-app-secret'],
        [
          'META_WEBHOOK_VERIFY_TOKEN_FILE',
          'META_WEBHOOK_VERIFY_TOKEN',
          'alerts-meta-webhook-verify-token',
        ],
      ]) {
        if (present) {
          assert.equal(fileEnv(name), `/run/secrets/veyviz/${path}`);
          assert.match(secretList, new RegExp(`${secretName}\\/versions\\/`));
          assert.match(secretList, new RegExp(`path: "${path}"`));
        } else {
          assert.equal(fileEnv(name), undefined);
          assert.doesNotMatch(secretList, new RegExp(secretName));
        }
      }
    }
    for (const canary of secretCanaries) {
      assert.doesNotMatch(JSON.stringify(enabled), new RegExp(canary));
    }
  }
});

test('production keeps strict two-zone spread because its app pool spans two zones', () => {
  const tfvars = JSON.parse(
    fs.readFileSync('deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json', 'utf8'),
  );
  const targetZoneCount = countTargetZones(tfvars);
  const documents = renderHelmChart({ production: true });
  assert.equal(targetZoneCount, 2);
  assert.deepEqual(validateTopologySpreadConstraints(documents, targetZoneCount), []);

  const strict = documents
    .filter((document) => document?.kind === 'Deployment')
    .flatMap((document) => document?.spec?.template?.spec?.topologySpreadConstraints ?? [])
    .filter((constraint) => constraint?.topologyKey === 'topology.kubernetes.io/zone');
  assert.ok(strict.length > 0, 'production must retain strict zone spreading');
  assert.ok(
    strict.every(
      (constraint) =>
        constraint.minDomains === 2 && constraint.whenUnsatisfiable === 'DoNotSchedule',
    ),
  );
});

test('strict two-zone scheduling goes red for a one-zone target', () => {
  const documents = yaml.loadAll(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          minDomains: 2
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: DoNotSchedule
      containers:
        - name: web
          image: example.invalid/web:test
`);
  const issues = validateTopologySpreadConstraints(documents, 1);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /requires 2 .* target node pools span only 1 zone/u);
});

test('QA pre-onboarding values reject degraded outbox fallback and historical prod Cloud SQL refs', () => {
  const values = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/values-qa-preonboarding.yaml', 'utf8'),
  );
  const placeholders = values.runtimePlaceholders ?? {};

  assert.equal(placeholders['topology-sync-outbox-non-transactional-fallback'], 'false');
  assert.equal(placeholders['gcs-project-id'], 'veyviz-qa');
  assert.equal(placeholders['alerts-gcs-bucket'], 'veyviz-qa-alerts');
  assert.equal(placeholders['recordings-gcs-bucket'], 'veyviz-qa-recordings');
  assert.equal(placeholders['reports-gcs-bucket'], 'veyviz-qa-reports');
  assert.equal(placeholders['watchlist-gcs-bucket'], 'veyviz-qa-watchlist');
  assert.equal(
    placeholders['keycloak-cloudsql-connection-name'],
    'veyviz-qa:asia-south1:veyviz-veyviz-qa-keycloak-pg',
  );
  assert.equal(
    placeholders['forensics-cloudsql-connection-name'],
    'veyviz-qa:asia-south1:veyviz-veyviz-qa-forensics-pg',
  );

  const serialized = JSON.stringify(placeholders);
  assert.doesNotMatch(serialized, /surveillance-demo-490508/);
  assert.doesNotMatch(serialized, /veyviz-prod/);
});

test('seeded Keycloak passwords can be preserved across a Helm upgrade', () => {
  // The bootstrap Job carries post-install AND post-upgrade hooks and PUTs
  // /reset-password with temporary:false for every seeded account, so an
  // operator who changes their own password loses it on the next upgrade.
  const bootstrap = fs
    .readFileSync('deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml', 'utf8')
    .replace(/\r\n/g, '\n');
  assert.match(
    bootstrap,
    /if \(created \|\| !preserveExistingPasswords\) \{\n\s*await adminFetch\([^\n]*reset-password/,
    'reset-password must be guarded by the preserve switch',
  );

  const envOf = (documents) =>
    documents
      .filter((document) => document.kind === 'Job')
      .filter((document) => String(document.metadata?.name).startsWith('keycloak-prod-bootstrap'))
      .map(
        (document) =>
          document.spec.template.spec.containers[0].env.find(
            (entry) => entry.name === 'KEYCLOAK_BOOTSTRAP_PRESERVE_EXISTING_PASSWORDS',
          )?.value,
      );

  // Pack 04 WI-6 (2026-08-05): every committed environment preserves operator
  // passwords across upgrades - an upgrade must never reset a password a
  // customer set themselves. The re-seed-every-upgrade default is history.
  const byDefault = envOf(renderHelmChart({ production: true }));
  assert.ok(byDefault.length >= 1, 'no keycloak bootstrap Job rendered');
  assert.deepEqual(new Set(byDefault), new Set(['true']));

  // The bare values.yaml default deliberately stays false: local/dev flows
  // re-seed demo accounts on purpose, and real environments opt in explicitly.
  const bareDefault = envOf(renderHelmChart({}));
  assert.ok(bareDefault.length >= 1, 'no keycloak bootstrap Job rendered for bare defaults');
  assert.deepEqual(new Set(bareDefault), new Set(['false']));

  // The switch still changes behaviour in both directions (not a decoy key),
  // and every bootstrap Job honours it, not just the default realm's.
  const reseeding = envOf(
    renderHelmChart({
      production: true,
      set: ['keycloakBootstrap.preserveExistingPasswords=false'],
    }),
  );
  assert.deepEqual(new Set(reseeding), new Set(['false']));
});

test('production-candidate Helm values reject standalone Mongo outbox fallback', () => {
  const productionCandidateValues = [
    'deploy/helm/veyviz-hub/values.yaml',
    'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
    'deploy/helm/veyviz-hub/values-premium-cell.yaml',
    'deploy/helm/veyviz-hub/values-shared.yaml',
    'deploy/helm/veyviz-hub/values-uat-golden.yaml',
    'deploy/helm/veyviz-hub/values-uat-live-proof.yaml',
  ];

  for (const filePath of productionCandidateValues) {
    const values = yaml.load(fs.readFileSync(filePath, 'utf8')) ?? {};
    const placeholders = values.runtimePlaceholders ?? {};
    assert.notEqual(
      placeholders['topology-sync-outbox-non-transactional-fallback'],
      'true',
      `${filePath} must not enable standalone Mongo non-transactional outbox fallback`,
    );
  }
});

test('mobile API and Keycloak public client stay disabled by default', () => {
  const values = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  assert.deepEqual(values.mobileApi, {
    enabled: false,
    allowedTenants: [],
    nativeCredentialClientEnabled: false,
    nativeCredentialLoginEnabled: false,
    nativeCredentialLoginAllowedTenants: [],
    streamEnabled: false,
    recordingExportEnabled: false,
    lnprEnabled: false,
    pushEnabled: false,
    pushProviderMode: 'no-send',
    pushDispatchScope: '',
    alertFactConsumerEnabled: false,
    pushKeySecretEnabled: false,
    pushKeySecretResource: '',
    pushKeyVersion: '',
    pushTrialPolicySecretEnabled: false,
    pushTrialPolicySecretResource: '',
    pushRegistrationMigrationEnabled: false,
    pushRegistrationMigrationEmptyOnly: false,
    pushBootstrapStrategyBridgeEnabled: false,
    pushRegistrationMigrationSourceSecretResource: '',
    pushRegistrationAuthority: 'alerts',
  });

  const bootstrap = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml',
    'utf8',
  );
  assert.match(bootstrap, /mobileApiEnabled = env\('MOBILE_API_V1_ENABLED', 'false'\)/);
  assert.match(
    bootstrap,
    /if \(mobileApiEnabled\) \{\s*await ensureClient\('hub-mobile', undefined, \{\s*publicClient: true,\s*directAccessGrantsEnabled: false,/,
  );
  assert.match(
    bootstrap,
    /optionalClientScopes: isMobile \|\| isNativeMobile \? \['offline_access'\] : \[\]/,
  );
  assert.match(
    bootstrap,
    /defaultClientScopes: \['basic', 'profile', 'email', 'roles', 'web-origins'\]/,
  );
  assert.match(bootstrap, /async function ensureClientScopes/);
  assert.match(bootstrap, /\$\{kind\}-client-scopes\/\$\{encodeURIComponent\(scope\.id\)\}/);
  assert.match(
    bootstrap,
    /ensureClientScopes\(matches\[0\]\.id, 'default', representation\.defaultClientScopes\)/,
  );
  const uatBootstrap = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/uat-golden-data-job.yaml',
    'utf8',
  );
  assert.match(
    uatBootstrap,
    /await ensureClient\(tenant\.id, 'hub-mobile', undefined, \{\s*publicClient: true,\s*directAccessGrantsEnabled: false,/,
  );
  assert.match(uatBootstrap, /optionalClientScopes: isMobile \? \['offline_access'\] : \[\]/);
  assert.match(uatBootstrap, /async function ensureOptionalClientScopes/);
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const template = fs.readFileSync(templatePath, 'utf8').replace(/\r\n/g, '\n');
    for (const key of [
      'MOBILE_API_V1_ENABLED',
      'MOBILE_API_V1_ALLOWED_TENANTS',
      'MOBILE_STREAM_TOKEN_ENABLED',
      'MOBILE_RECORDING_EXPORT_ENABLED',
      'MOBILE_LNPR_ENABLED',
    ]) {
      assert.match(template, new RegExp(`^  ${key}:`, 'm'));
    }
    assert.match(template, /name: mobile-experience-service-config/);
    assert.match(template, /name: mobile-experience-service\r?\n/);
    assert.match(template, /MOBILE_EXPERIENCE_SERVICE_HOST: mobile-experience-service/);
    assert.match(template, /REPORTS_SERVICE_HOST: reports-service/);
    assert.match(template, /^  REPORTS_SERVICE_TLS_ENABLED:/m);
    assert.match(template, /RECORDINGS_INTERNAL_HTTP_HOST: recordings-service/);
    assert.match(
      template,
      /name: recordings-service[\s\S]*?- name: internal-http\n\s+port: 3000\n\s+targetPort: internal-http/,
    );
    assert.match(
      template,
      /name: recordings-ingress-boundary[\s\S]*?app\.kubernetes\.io\/name: api-gateway-core[\s\S]*?- port: 3000/,
    );
    const reportsIngress = template
      .split(/\r?\n---\r?\n/)
      .find(
        (document) =>
          /kind: NetworkPolicy/.test(document) && /name: reports-ingress-boundary/.test(document),
      );
    assert.ok(reportsIngress, `${templatePath} should render Reports ingress policy`);
    assert.match(
      reportsIngress,
      /connectivity\.veyviz\.com\/internal-routes:.*reports\.notification-facts\.claim.*reports\.notification-facts\.ack.*reports\.notification-facts\.fail/,
    );
    assert.match(
      reportsIngress,
      /app\.kubernetes\.io\/name: mobile-experience-service[\s\S]*?- port: 7001/,
    );
    assert.doesNotMatch(template, /kind: Ingress[\s\S]*?mobile-experience-service/);
  }
});

test('Topology pins the recording owner TCP endpoint instead of ambient Service ports', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const config = fs.readFileSync(templatePath, 'utf8').split(/\r?\n---\r?\n/).find(
      (document) => /kind: ConfigMap/.test(document) && /name: topology-service-config/.test(document),
    );
    assert.ok(config, templatePath);
    assert.match(config, /^  RECORDINGS_SERVICE_HOST: recordings-service$/m);
    assert.match(config, /^  RECORDINGS_SERVICE_PORT: '7001'$/m);
    assert.match(config, /^  RECORDINGS_SERVICE_TLS_ENABLED:.*"recordings-service-tls-enabled"/m);
    assert.match(fs.readFileSync(templatePath, 'utf8'), /^        checksum\.veyviz\.com\/recordings-owner:.*"RECORDINGS_SERVICE_HOST".*"RECORDINGS_SERVICE_PORT".*"RECORDINGS_SERVICE_TLS_ENABLED".*sha256sum/m);
  }
});

test('camera stream policy runtime belongs to runtime config and admits only scoped callers', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const documents = rendered.split(/\r?\n---\r?\n/);
    const topologyConfig = documents.find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: topology-service-config/.test(document),
    );
    const gatewayConfig = documents.find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: api-gateway-core-config/.test(document),
    );
    const livePolicy = documents.find(
      (document) =>
        /kind: NetworkPolicy/.test(document) &&
        /name: live-video-private-first-boundary/.test(document),
    );

    const runtimeConfigDeployment = documents.find(
      (document) =>
        /kind: Deployment/.test(document) && /name: runtime-config-controller/.test(document),
    );
    assert.doesNotMatch(topologyConfig ?? '', /CAMERA_STREAM_POLICY_/);
    assert.doesNotMatch(gatewayConfig ?? '', /CAMERA_STREAM_POLICY_BACKGROUND_RETRIES/);
    assert.match(
      gatewayConfig ?? '',
      /RUNTIME_CONFIG_OWNER_BASE_URL: http:\/\/runtime-config-controller:4012/,
    );
    assert.match(runtimeConfigDeployment ?? '', /AI_REDIS_URL_FILE/);
    assert.match(runtimeConfigDeployment ?? '', /MQTT_BRIDGE_INTERNAL_TOKEN_FILE/);
    assert.match(
      livePolicy ?? '',
      /app\.kubernetes\.io\/name: runtime-config-controller[\s\S]*?- port: 4000/,
    );
  }
});

test('analytics camera online threshold is supplied and matches topology in both profiles', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const documents = fs.readFileSync(templatePath, 'utf8').split(/\r?\n---\r?\n/);
    const analyticsConfig = documents.find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: analytics-service-config/.test(document),
    );
    const topologyConfig = documents.find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: topology-service-config/.test(document),
    );
    assert.ok(analyticsConfig, `${templatePath} should render analytics-service-config`);
    assert.match(analyticsConfig, /^  CAMERA_ONLINE_THRESHOLD_MS: '60000'$/m);
    // Not a shared value by construction (topology's source does not read this key today),
    // but the two committed literals must not drift apart silently - see the fix commit.
    assert.match(topologyConfig ?? '', /^  CAMERA_ONLINE_THRESHOLD_MS: '60000'$/m);
  }
});

test('production Helm values expose integration webhook allowlist placeholders', () => {
  const values = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8')) ?? {};
  const placeholders = values.runtimePlaceholders ?? {};

  assert.equal(typeof placeholders['integration-sync-allowed-webhook-base-urls'], 'string');
  assert.equal(typeof placeholders['watchlist-sync-allowed-webhook-base-urls'], 'string');
  assert.equal(typeof placeholders['topology-sync-allowed-webhook-base-urls'], 'string');
});

test('runtime bundle renders sync webhook allowlists into topology and dispatcher configs', () => {
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');

  const topologyConfig = rendered
    .split(/\r?\n---\r?\n/)
    .find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: topology-service-config/.test(document),
    );
  const dispatcherConfig = rendered
    .split(/\r?\n---\r?\n/)
    .find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: integration-dispatcher-config/.test(document),
    );

  assert.ok(topologyConfig, 'topology-service-config should render');
  assert.ok(dispatcherConfig, 'integration-dispatcher-config should render');
  for (const key of [
    'INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    'WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    'TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
  ]) {
    assert.match(topologyConfig, new RegExp(key));
    assert.match(dispatcherConfig, new RegExp(key));
  }
});

test('runtime bundles wire service-client lifecycle policy only to the device-identity owner', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const documents = fs.readFileSync(templatePath, 'utf8').split(/\r?\n---\r?\n/);
    const ownerConfig = documents.find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: device-identity-config/.test(document),
    );
    const gatewayConfig = documents.find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: api-gateway-core-config/.test(document),
    );
    assert.ok(ownerConfig, `${templatePath} should render device-identity-config`);
    assert.ok(gatewayConfig, `${templatePath} should render api-gateway-core-config`);
    assert.match(ownerConfig, /^  INGEST_API_BASE:/m);
    assert.match(gatewayConfig, /^  INGEST_API_BASE:/m);
    for (const key of [
      'INGEST_BOOTSTRAP_BASE',
      'SERVICE_CLIENT_BOOTSTRAP_CERT_ENDPOINT',
      'INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
      'WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
      'TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
      'FORENSICS_ALLOWED_PROCESSOR_BASE_URLS',
      'FORENSICS_PROCESSOR_ENABLED',
    ]) {
      assert.match(ownerConfig, new RegExp(`^  ${key}:`, 'm'));
      assert.doesNotMatch(gatewayConfig, new RegExp(`^  ${key}:`, 'm'));
    }
  }
});

test('api-gateway-alerts mounts the device-identity token file required by media ingest mTLS', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const documents = fs.readFileSync(templatePath, 'utf8').split(/\r?\n---\r?\n/);
    const deployment = documents.find(
      (document) =>
        /kind: Deployment/.test(document) && /^  name: api-gateway-alerts$/m.test(document),
    );
    const secretProvider = documents.find(
      (document) =>
        /kind: SecretProviderClass/.test(document) &&
        /^  name: api-gateway-alerts-secret-manager-owner-v2$/m.test(document),
    );

    assert.ok(deployment, `${templatePath} should render api-gateway-alerts Deployment`);
    assert.match(
      deployment,
      /- name: DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE\r?\n\s+value: \/run\/secrets\/veyviz\/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN/,
    );
    assert.ok(
      secretProvider,
      `${templatePath} should render api-gateway-alerts SecretProviderClass`,
    );
    assert.match(
      secretProvider,
      /-device-identity-internal-service-token\/versions\/[^\r\n]+\r?\n\s+path: "DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN"/,
    );
  }
});

test('signaling owner receives the Terraform-managed RTSP signing key', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const documents = fs.readFileSync(templatePath, 'utf8').split(/\r?\n---\r?\n/);
    const signaling = documents.find(
      (document) => /kind: Deployment/.test(document) && /name: signaling/.test(document),
    );
    const signalingConfig = documents.find(
      (document) => /kind: ConfigMap/.test(document) && /name: signaling-config/.test(document),
    );
    const signalingSecrets = documents.find(
      (document) =>
        /kind: SecretProviderClass/.test(document) &&
        /name: signaling-owner-secret-manager-owner-v2/.test(document),
    );

    assert.ok(signaling, `${templatePath} should render signaling`);
    assert.ok(signalingConfig, `${templatePath} should render signaling config`);
    assert.ok(signalingSecrets, `${templatePath} should render signaling owner secrets`);
    assert.match(signaling, /RTSP_PUBLISH_JWT_PRIVATE_KEY_FILE/);
    assert.match(signaling, /signaling-owner\/RTSP_PUBLISH_JWT_PRIVATE_KEY/);
    assert.match(signalingSecrets, /api-rtsp-publish-jwt-private-key/);
    assert.match(signalingSecrets, /path: "RTSP_PUBLISH_JWT_PRIVATE_KEY"/);
    assert.match(
      signalingConfig,
      /RTSP_PUBLISH_PUBLIC_BASE: \{\{ include "veyviz-hub\.machineIngressRtspPublicBase" \. \| quote \}\}/,
    );
    assert.match(signalingConfig, /KEYCLOAK_BASE_URL: http:\/\/keycloak:8080\/keycloak/);
    assert.match(
      signalingConfig,
      /KEYCLOAK_ISSUER: https:\/\/\{\{ include "veyviz-hub\.runtimeValue".*"hub-domain-overlay".*\/keycloak\/realms\//,
    );
    assert.match(
      signalingConfig,
      /KEYCLOAK_JWKS_URL: http:\/\/keycloak:8080\/keycloak\/realms\/.*\/protocol\/openid-connect\/certs/,
    );
    const keycloakIngress = documents.find(
      (document) =>
        /kind: NetworkPolicy/.test(document) &&
        /name: platform-core-keycloak-token-ingress-from-mqtt-bridge/.test(document),
    );
    assert.ok(keycloakIngress, `${templatePath} should render Keycloak token ingress`);
    assert.match(keycloakIngress, /app\.kubernetes\.io\/name: signaling[\s\S]*port: 8080/);
  }

  const production = JSON.parse(
    fs.readFileSync('deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json', 'utf8'),
  );
  assert.deepEqual(
    production.secret_access_bindings[
      'vevyiz-tenants-premium-cell-api-rtsp-publish-jwt-private-key'
    ],
    ['api-gateway-core', 'signaling'],
  );
});

test('runtime bundle gives topology ACL refresh enough time for broker reload', () => {
  const bundleFiles = [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ];

  for (const filePath of bundleFiles) {
    const rendered = fs.readFileSync(filePath, 'utf8');
    const topologyConfig = rendered
      .split(/\r?\n---\r?\n/)
      .find(
        (document) =>
          /kind: ConfigMap/.test(document) && /name: topology-service-config/.test(document),
      );
    const topologyDeployment = rendered
      .split(/\r?\n---\r?\n/)
      .find(
        (document) => /kind: Deployment/.test(document) && /name: topology-service/.test(document),
      );

    assert.ok(topologyConfig, `${filePath} must render topology-service-config`);
    assert.match(topologyConfig, /RUNTIME_CONFIG_REFRESH_WAIT_POLL_MS:/);
    assert.match(topologyConfig, /RUNTIME_CONFIG_REFRESH_WAIT_TIMEOUT_MS:/);
    assert.ok(topologyDeployment, `${filePath} must render topology-service deployment`);
    assert.match(
      topologyDeployment,
      /checksum\.veyviz\.com\/configmap-topology-service-config: '\{\{ if eq \(include "veyviz-hub\.runtimeFeatureEnabled" \(dict "root" \. "name" "topologyAlerts"\)\) "true" \}\}sha256:[a-f0-9]{64}\{\{ else \}\}sha256:[a-f0-9]{64}\{\{ end \}\}'/,
    );
    assert.doesNotMatch(
      topologyDeployment,
      /checksum\.veyviz\.com\/configmap-topology-service-config: sha256:538480684a3b8c7f33a5c667d69cd0a04fbf480d1a55f758421998c149ef1a99/,
    );
  }
});

test('runtime bundle exposes notification and report delivery provider knobs', () => {
  const values = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8')) ?? {};
  const placeholders = values.runtimePlaceholders ?? {};
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');

  for (const key of [
    'alerts-email-enabled',
    'alerts-twilio-enabled',
    'alerts-smtp-user',
    'alerts-twilio-account-sid',
    'alerts-twilio-whatsapp-from',
    'report-email-enabled',
    'report-email-to',
  ]) {
    assert.equal(typeof placeholders[key], 'string', `${key} must be runtime-configurable`);
  }

  assert.match(rendered, /ALERTS_EMAIL_ENABLED: \{\{ include "veyviz-hub\.runtimeValue"/);
  assert.match(rendered, /ALERTS_TWILIO_ENABLED: \{\{ include "veyviz-hub\.runtimeValue"/);
  assert.match(rendered, /TWILIO_ACCOUNT_SID: \{\{ include "veyviz-hub\.runtimeValue"/);
  assert.match(rendered, /SMTP_USER: \{\{ include "veyviz-hub\.runtimeValue"/);
  assert.match(rendered, /REPORT_EMAIL_ENABLED: \{\{ include "veyviz-hub\.runtimeValue"/);
  assert.doesNotMatch(rendered, /REPORT_EMAIL_ENABLED: 'false'/);
});

test('operations ledger supports a service-scoped Helm rollout nonce', () => {
  const values = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8')) ?? {};
  assert.equal(values.operationsLedger?.rolloutNonce, '');

  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const deployment = rendered
      .split(/\r?\n---\r?\n/)
      .find(
        (entry) => /kind: Deployment/.test(entry) && /name: operations-ledger-service/.test(entry),
      );
    assert.ok(deployment, `${templatePath} must contain operations-ledger-service`);
    assert.match(
      deployment,
      /rollout\.veyviz\.com\/nonce: '\{\{ \.Values\.operationsLedger\.rolloutNonce/,
    );
  }
});

test('operations ledger owner receives tenant bootstrap config from canonical sources', () => {
  const source = fs.readFileSync(
    'deploy/k8s/base/platform-core/operations-ledger/configmap.yaml',
    'utf8',
  );
  assert.match(
    source,
    /OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: <operations-ledger-bootstrap-enabled>/,
  );
  assert.match(source, /OPERATIONS_LEDGER_TENANT_IDS: <keycloak-allowed-tenants-overlay>/);
  assert.match(
    source,
    /OPERATIONS_LEDGER_TENANT_CONFIG_JSON: <operations-ledger-tenant-config-json>/,
  );

  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const config = rendered
      .split(/\r?\n---\r?\n/)
      .find(
        (entry) => /kind: ConfigMap/.test(entry) && /name: operations-ledger-config/.test(entry),
      );
    assert.ok(config, `${templatePath} must contain operations-ledger-config`);
    assert.match(config, /^  OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: \{\{ include /m);
    assert.match(
      config,
      /^  OPERATIONS_LEDGER_TENANT_IDS: \{\{ include "veyviz-hub\.allowedTenants"/m,
    );
    assert.match(
      config,
      /^  OPERATIONS_LEDGER_TENANT_CONFIG_JSON: \{\{ include "veyviz-hub\.operationsLedgerTenantConfigJson"/m,
    );

    const deployment = rendered
      .split(/\r?\n---\r?\n/)
      .find(
        (entry) => /kind: Deployment/.test(entry) && /name: operations-ledger-service/.test(entry),
      );
    assert.ok(deployment, `${templatePath} must contain operations-ledger-service`);
    assert.match(deployment, /checksum\.veyviz\.com\/tenant-catalog:/);
    assert.match(deployment, /checksum\.veyviz\.com\/configmap-operations-ledger-config:/);
  }
});
test('API Gateway supports a Helm-owned internal client refresh', () => {
  const values = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8')) ?? {};
  assert.equal(values.apiGateway?.rolloutNonce, '');

  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    for (const deploymentName of ['api-gateway-alerts', 'api-gateway-core']) {
      const deployment = rendered
        .split(/\r?\n---\r?\n/)
        .find(
          (entry) =>
            /kind: Deployment/.test(entry) && new RegExp(`name: ${deploymentName}`).test(entry),
        );
      assert.ok(deployment, `${templatePath} must contain ${deploymentName}`);
      assert.match(
        deployment,
        /rollout\.veyviz\.com\/nonce: '\{\{ \.Values\.apiGateway\.rolloutNonce/,
      );
    }
  }
});

test('watchlist permits Alerts to persist accepted match events', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const policyStart = rendered.indexOf('name: watchlist-ingress-boundary');
    assert.notEqual(policyStart, -1);
    const policy = rendered.slice(policyStart, rendered.indexOf('---', policyStart));
    assert.ok(policy.includes('app.kubernetes.io/name: alerts-service'));
    assert.ok(policy.includes('port: 7001'));
    assert.ok(policy.includes('protocol: TCP'));
  }
});
test('Alerts TCP permits only its named service callers in both generated profiles', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const start = rendered.indexOf('name: alerts-ingress-boundary');
    assert.notEqual(start, -1);
    const policy = rendered.slice(start, rendered.indexOf('---', start));
    const serviceRule = policy.slice(
      policy.indexOf('app.kubernetes.io/name: api-gateway-alerts'),
      policy.indexOf('port: 7001'),
    );
    for (const name of [
      'api-gateway-alerts',
      'api-gateway-core',
      'analytics-service',
      'mobile-experience-service',
      'reports-service',
      'watchlist-service',
      'lpr-service',
    ]) {
      assert.ok(serviceRule.includes(`app.kubernetes.io/name: ${name}`), name);
    }
    assert.equal((serviceRule.match(/app.kubernetes.io\/name:/g) ?? []).length, 7);
    assert.doesNotMatch(serviceRule, /namespaceSelector|ipBlock|podSelector: \{\}/);
  }
});

test('platform core permits only managed prometheus collectors to scrape metrics', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const documents = rendered.split(/\r?\n---\r?\n/);
    const platformPolicy = documents.find(
      (entry) =>
        /kind: NetworkPolicy/.test(entry) && /name: platform-core-ingress-boundary/.test(entry),
    );
    const alertsPolicy = documents.find(
      (entry) => /kind: NetworkPolicy/.test(entry) && /name: alerts-ingress-boundary/.test(entry),
    );
    assert.match(platformPolicy, /kubernetes\.io\/metadata\.name: gmp-system/);
    assert.match(platformPolicy, /app: managed-prometheus-collector/);
    assert.match(platformPolicy, /port: 3000/);
    assert.doesNotMatch(alertsPolicy, /managed-prometheus-collector/);
  }
});

test('turn relays public media as a non-root container with no privilege escalation', () => {
  const documents = renderHelmChart({ production: true });
  const turn = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'turn',
  );
  assert.ok(turn, 'turn Deployment must render');

  const pod = turn.spec.template.spec;
  assert.equal(pod.securityContext?.runAsNonRoot, true);
  // 65534 is the coturn image's own nobody:nogroup identity, and the only non-root
  // uid this repo has ever proven against it -- the compose profile chowns
  // turn-webrtc.key to 65534 and tools/security/asvs/v17-media-transport-proof.mjs
  // checks coturn reads it there. Any other uid risks unreadable TLS material,
  // which coturn survives by dropping its TLS/DTLS listeners while the 3478
  // readiness probe stays green.
  assert.equal(pod.securityContext?.runAsUser, 65534);
  assert.equal(pod.securityContext?.runAsGroup, 65534);

  const container = pod.containers.find((entry) => entry.name === 'turn');
  assert.ok(container, 'turn container must render');
  assert.equal(container.securityContext?.allowPrivilegeEscalation, false);
  assert.equal(container.securityContext?.readOnlyRootFilesystem, true);
  assert.deepEqual(container.securityContext?.capabilities?.drop, ['ALL']);
  // NET_BIND_SERVICE is an exec precondition here, not a port grant, and this
  // assertion exists because the opposite one shipped and broke TURN.
  //
  // It USED to read `capabilities.add === undefined`, reasoning that coturn binds
  // 3478/5349 and relays 49152-50175, all above 1024, so nothing needs adding
  // back. Every word of that is true and the conclusion is still wrong:
  // coturn/coturn ships /usr/bin/turnserver carrying a cap_net_bind_service file
  // capability xattr, and Linux refuses to execve such a binary when the
  // requested capability is outside the bounding set. Dropping ALL alone kills
  // the container at exec with EPERM (exit 126) before turnserver parses its
  // config, so nothing in the logs points at capabilities.
  //
  // Established on GKE 2026-08-05 by a five-pod matrix in veyviz-staging that
  // varied one securityContext field at a time against the same image: this add
  // is the only field that changes the outcome. allowPrivilegeEscalation: true
  // did not rescue it and readOnlyRootFilesystem: false did not rescue it, which
  // is why both stay hardened above. It does not reproduce under Docker Desktop,
  // so a passing local run is not evidence -- if you are about to remove this,
  // deploy it to a real cluster first.
  assert.deepEqual(container.securityContext?.capabilities?.add, ['NET_BIND_SERVICE']);
});

test('both Redis stores run as the image redis user, not root', () => {
  const documents = renderHelmChart({ production: true });
  for (const name of ['redis-core', 'redis-publisher-gateway']) {
    const store = documents.find(
      (document) => document?.kind === 'StatefulSet' && document?.metadata?.name === name,
    );
    assert.ok(store, `${name} StatefulSet must render`);

    const pod = store.spec.template.spec;
    // Both stores replace the redis image entrypoint with /bin/sh, which is what
    // would otherwise have dropped to the redis user -- the image itself carries
    // no USER directive, so an unset runAsUser means uid 0.
    assert.equal(pod.securityContext?.runAsNonRoot, true, `${name} must not run as root`);
    assert.equal(pod.securityContext?.runAsUser, 999, `${name} must run as the redis user`);
    assert.equal(pod.securityContext?.fsGroup, 999);

    const container = pod.containers.find((entry) => entry.name === 'redis');
    assert.ok(container, `${name} redis container must render`);
    assert.equal(container.securityContext?.allowPrivilegeEscalation, false);
    // Redis writes only into `dir`, which is the /data volume claim.
    assert.equal(container.securityContext?.readOnlyRootFilesystem, true);
    assert.deepEqual(container.securityContext?.capabilities?.drop, ['ALL']);
  }
});

test('both Redis stores publish Ready endpoints only after an authenticated PONG', () => {
  const documents = renderHelmChart({ production: true });
  const stores = new Map(
    documents
      .filter((document) => document?.kind === 'StatefulSet')
      .map((document) => [document.metadata?.name, document]),
  );

  for (const [name, secretFile] of [
    ['redis-core', 'REDIS_CORE_ADMIN_PASSWORD_FILE'],
    ['redis-publisher-gateway', 'REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD_FILE'],
  ]) {
    const container = stores
      .get(name)
      ?.spec.template.spec.containers.find((entry) => entry.name === 'redis');
    assert.ok(container, `${name} redis container must render`);

    for (const probeName of ['startupProbe', 'readinessProbe', 'livenessProbe']) {
      const probe = container[probeName];
      assert.ok(probe?.exec?.command, `${name} must render an exec ${probeName}`);
      const command = probe.exec.command.join(' ');
      assert.match(command, new RegExp(`REDISCLI_AUTH=.*\\$${secretFile}`));
      assert.match(command, /redis-cli .*--raw ping/);
      assert.match(command, /grep -qx PONG/);
    }

    assert.ok(
      container.startupProbe.failureThreshold * container.startupProbe.periodSeconds >= 600,
      `${name} must allow a persisted store up to ten minutes to load before restart`,
    );
  }

  const coreCommand = stores
    .get('redis-core')
    .spec.template.spec.containers[0].readinessProbe.exec.command.join(' ');
  assert.doesNotMatch(coreCommand, /--tls/);

  const gatewayCommand = stores
    .get('redis-publisher-gateway')
    .spec.template.spec.containers[0].readinessProbe.exec.command.join(' ');
  assert.match(gatewayCommand, /--tls/);
  assert.match(gatewayCommand, /--cacert \/run\/internal-http-pki\/internal-http-ca\.crt/);
  assert.match(gatewayCommand, /--sni redis-publisher-gateway/);
});

test('runtime config owner can create missing ConfigMaps and mutate only named ConfigMaps', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const role = rendered
      .split(/\r?\n---\r?\n/)
      .find((entry) => /kind: Role/.test(entry) && /name: runtime-config-controller/.test(entry));
    assert.ok(role);
    assert.match(
      role,
      /resourceNames:\s+\- runtime-config-request[\s\S]*verbs:\s+\- update\s+\- patch/,
    );
    assert.match(role, /resources:\s+\- configmaps\s+verbs:\s+\- create/);
  }
});

test('runtime config install render seeds only missing controller-owned ConfigMaps as hooks', () => {
  const configMaps = renderedRuntimeConfigMaps();
  assert.deepEqual(
    configMaps.map((document) => document.metadata.name).sort(),
    [...CONTROLLER_OWNED_RUNTIME_CONFIGMAPS].sort(),
  );

  for (const configMap of configMaps) {
    assert.equal(configMap.metadata.annotations['helm.sh/hook'], 'pre-install');
    assert.equal(configMap.metadata.annotations['helm.sh/hook-weight'], '-20');
    assert.equal(configMap.metadata.annotations['helm.sh/resource-policy'], 'keep');
  }

  assert.ok(configMaps.find((item) => item.metadata.name === 'runtime-config-request').data);
  assert.ok(configMaps.find((item) => item.metadata.name === 'runtime-config-mqtt-acl').data);
  assert.ok(
    configMaps.find((item) => item.metadata.name === 'runtime-config-processor-cameras').data,
  );
  assert.ok(
    configMaps.find((item) => item.metadata.name === 'runtime-config-live-transcoder-cameras').data,
  );
  assert.equal(
    configMaps.find((item) => item.metadata.name === 'runtime-config-status').data,
    undefined,
  );
});

test('staging fresh install clears only retained controller-owned runtime ConfigMaps before seeding', () => {
  const rendered = renderHelmChart({ staging: true });
  const role = rendered.find(
    (document) =>
      document.kind === 'Role' &&
      document.metadata?.name === 'runtime-config-lifecycle-veyviz-hub-clean-install',
  );
  const job = rendered.find(
    (document) =>
      document.kind === 'Job' &&
      document.metadata?.name === 'runtime-config-lifecycle-veyviz-hub-clean-install',
  );

  assert.deepEqual(role.rules[0].apiGroups, ['']);
  assert.deepEqual(role.rules[0].resources, ['configmaps']);
  assert.deepEqual(role.rules[0].verbs, ['delete']);
  assert.deepEqual(
    role.rules[0].resourceNames.sort(),
    CONTROLLER_OWNED_RUNTIME_CONFIGMAPS.filter((name) => name !== 'runtime-config-status').sort(),
  );
  assert.equal(job.metadata.annotations['helm.sh/hook'], 'pre-install');
  assert.equal(job.metadata.annotations['helm.sh/hook-weight'], '-38');
  const deleteArgs = job.spec.template.spec.containers[0].args.slice(3, 8);
  assert.equal(deleteArgs[0], 'configmap');
  assert.deepEqual(
    deleteArgs.slice(1).sort(),
    CONTROLLER_OWNED_RUNTIME_CONFIGMAPS.filter((name) => name !== 'runtime-config-status').sort(),
  );
});

test('runtime config upgrade render never reapplies controller-owned ConfigMap data', () => {
  const configMaps = renderedRuntimeConfigMaps({ upgrade: true });
  assert.deepEqual(
    configMaps.map((document) => document.metadata.name).sort(),
    [...CONTROLLER_OWNED_RUNTIME_CONFIGMAPS].sort(),
  );

  for (const configMap of configMaps) {
    assert.equal(
      configMap.data,
      undefined,
      `${configMap.metadata.name} must not render mutable data`,
    );
    assert.equal(configMap.metadata.annotations['helm.sh/hook'], undefined);
    assert.equal(configMap.metadata.annotations['helm.sh/hook-weight'], undefined);
    assert.equal(configMap.metadata.annotations['helm.sh/resource-policy'], 'keep');
  }
});

test('veyviz-product upgrade leaves absent status creation to the runtime config controller', () => {
  const configMaps = renderedRuntimeConfigMaps({ production: true, upgrade: true });
  assert.deepEqual(
    configMaps.map((document) => document.metadata.name).sort(),
    CONTROLLER_OWNED_RUNTIME_CONFIGMAPS.filter((name) => name !== 'runtime-config-status').sort(),
  );
  assert.ok(configMaps.every((configMap) => configMap.data === undefined));

  const role = renderHelmChart({ production: true, upgrade: true }).find(
    (document) =>
      document.kind === 'Role' && document.metadata?.name === 'runtime-config-controller',
  );
  assert.ok(
    role.rules.some(
      (rule) =>
        rule.apiGroups?.length === 1 &&
        rule.apiGroups[0] === '' &&
        rule.resources?.length === 1 &&
        rule.resources[0] === 'configmaps' &&
        rule.verbs?.length === 1 &&
        rule.verbs[0] === 'create' &&
        rule.resourceNames === undefined,
    ),
  );
});

test('rendered runtime config RBAC limits broad ConfigMap access to create', () => {
  const role = renderHelmChart({ upgrade: true }).find(
    (document) =>
      document.kind === 'Role' && document.metadata?.name === 'runtime-config-controller',
  );
  assert.ok(role);

  const configMapRules = role.rules.filter((rule) => rule.resources?.includes('configmaps'));
  const createRules = configMapRules.filter((rule) => rule.verbs?.includes('create'));
  assert.deepEqual(createRules, [
    { apiGroups: [''], resources: ['configmaps'], verbs: ['create'] },
  ]);

  for (const rule of configMapRules.filter((item) => !item.verbs?.includes('create'))) {
    assert.deepEqual(
      [...rule.resourceNames].sort(),
      [...CONTROLLER_OWNED_RUNTIME_CONFIGMAPS].sort(),
    );
    assert.ok(rule.verbs.every((verb) => ['get', 'update', 'patch'].includes(verb)));
  }
});

test('runtime config RBAC authorizes exact optional processor lookup when processor is disabled', () => {
  const role = renderHelmChart({ production: true, upgrade: true }).find(
    (document) =>
      document.kind === 'Role' && document.metadata?.name === 'runtime-config-controller',
  );
  assert.ok(role);

  const deploymentRule = role.rules.find(
    (rule) => rule.apiGroups?.includes('apps') && rule.resources?.includes('deployments'),
  );
  assert.deepEqual([...deploymentRule.resourceNames].sort(), [
    'cloud-processor',
    'live-transcoder',
  ]);
  assert.deepEqual([...deploymentRule.verbs].sort(), ['get', 'patch']);
});

test('runtime bundles expose alert media upload GCS config to API gateways', () => {
  const templatePaths = [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ];

  for (const templatePath of templatePaths) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    for (const configName of ['api-gateway-alerts-config', 'api-gateway-core-config']) {
      const document = rendered
        .split(/\r?\n---\r?\n/)
        .find(
          (entry) => /kind: ConfigMap/.test(entry) && new RegExp(`name: ${configName}`).test(entry),
        );
      assert.ok(document, `${templatePath} should render ${configName}`);
      assert.match(document, /GCS_ALERTS_BUCKET: \{\{ include "veyviz-hub\.runtimeValue"/);
      assert.match(document, /GCS_PROJECT_ID: \{\{ include "veyviz-hub\.runtimeValue"/);
      assert.match(document, /GCS_SIGNED_URL_TTL_SEC: '300'/);
    }
    for (const deploymentName of ['api-gateway-alerts', 'api-gateway-core']) {
      const deployment = rendered
        .split(/\r?\n---\r?\n/)
        .find(
          (entry) =>
            /kind: Deployment/.test(entry) && new RegExp(`name: ${deploymentName}`).test(entry),
        );
      assert.ok(deployment, `${templatePath} should render ${deploymentName}`);
      assert.match(deployment, /checksum\.veyviz\.com\/alert-media-upload-gcs-config:/);
    }
  }
});

test('vevyiz tenant uses AiSensy as the live WhatsApp provider and keeps Twilio disabled', () => {
  const values =
    yaml.load(
      fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
    ) ?? {};
  const placeholders = values.runtimePlaceholders ?? {};

  assert.equal(placeholders['alerts-whatsapp-provider'], 'aisensy');
  assert.equal(placeholders['alerts-aisensy-dry-run'], 'false');
  assert.equal(placeholders['alerts-twilio-enabled'], 'false');
  assert.equal(placeholders['alerts-twilio-whatsapp-from'], '');
  assert.equal(placeholders['notification-delivery-retention-days'], '180');
  assert.equal(placeholders['topology-service-tls-enabled'], 'true');
});

test('vevyiz live proof tenants expose Operations Ledger through Helm tenant catalog', () => {
  const values =
    yaml.load(
      fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
    ) ?? {};
  const tenants = new Map(
    (values.tenantCatalog?.tenants ?? []).map((tenant) => [tenant.realm, tenant]),
  );

  for (const tenantId of ['kgf-studio', 'pukalakkatt-builders']) {
    const tenant = tenants.get(tenantId);
    assert.ok(tenant, `${tenantId} must be in the live tenant catalog`);
    assert.equal(
      tenant.modules?.operationsLedger,
      true,
      `${tenantId} must expose Operations Ledger for two-tenant live proof`,
    );
    assert.notEqual(
      tenant.services?.operationsLedger?.enabled,
      false,
      `${tenantId} must not disable the Operations Ledger backend gate`,
    );
  }
});

test('Mongo logical backup stays enabled after the one-time vevyiz restore proof', () => {
  const defaultValues = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  assert.equal(defaultValues.mongodb?.backup?.enabled, false);
  assert.equal(defaultValues.mongodb?.backup?.proofJob?.enabled, false);

  const vevyizValues = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
  );
  assert.equal(vevyizValues.mongodb?.backup?.enabled, true);
  assert.equal(vevyizValues.mongodb?.backup?.bucket, 'vevyiz-tenants-mongodb-backups');
  assert.equal(vevyizValues.mongodb?.backup?.serviceAccountName, 'mongodb');
  assert.match(vevyizValues.mongodb?.backup?.prefix ?? '', /^ops-backups\/mongodb/);
  assert.deepEqual(vevyizValues.mongodb?.backup?.restoreDatabases, [
    'veyviz_prod_alerts',
    'veyviz_prod_analytics',
    'veyviz_prod_integrations',
    'veyviz_iam',
    'veyviz_legal',
    'veyviz_lpr',
    'veyviz_mobile_experience',
    'veyviz_operations_ledger',
    'veyviz_prod_recordings',
    'veyviz_prod_reports',
    'veyviz_redis_publisher_lifecycle',
    'veyviz_runtime_config',
    'veyviz_prod_topology',
    'veyviz_prod_watchlist',
  ]);
  assert.equal(vevyizValues.mongodb?.backup?.proofJob?.enabled, false);
  assert.equal(vevyizValues.mongodb?.backup?.proofJob?.runId, 'tpc-restore-20260710');
});

test('MongoDB pins a wiredTiger cache cap and an honest CPU request in production', () => {
  const defaultValues = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  assert.equal(defaultValues.mongodb?.wiredTigerCacheSizeGB, 0.5);
  assert.equal(defaultValues.mongodb?.resources?.requests?.cpu, '250m');

  const prodValues = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml', 'utf8'),
  );
  assert.equal(prodValues.mongodb?.wiredTigerCacheSizeGB, 0.5);
  assert.equal(prodValues.mongodb?.resources?.requests?.cpu, '300m');

  const documents = renderHelmChart({ production: true });
  const statefulSet = documents.find(
    (document) => document.kind === 'StatefulSet' && document.metadata?.name === 'mongodb',
  );
  assert.ok(statefulSet, 'mongodb StatefulSet must render');
  const container = statefulSet.spec.template.spec.containers.find(
    (candidate) => candidate.name === 'mongodb',
  );
  assert.ok(container?.args?.includes('--wiredTigerCacheSizeGB=0.5'));
  assert.equal(container?.resources?.requests?.cpu, '300m');
});

test('disabled cloud processor is absent instead of rendered as a misleading zero-replica workload', () => {
  const defaultValues = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  const vevyizValues = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
  );
  const templates = [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ].map((filePath) => fs.readFileSync(filePath, 'utf8'));
  const terraformValues = JSON.parse(
    fs.readFileSync('deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json', 'utf8'),
  );

  assert.equal(defaultValues.cloudProcessor?.enabled, false);
  assert.equal(vevyizValues.cloudProcessor?.enabled, false);
  for (const template of templates) {
    assert.match(template, /if \.Values\.cloudProcessor\.enabled/);
    assert.match(template, /replicas: \{\{ \.Values\.cloudProcessor\.replicas \}\}/);
    assert.doesNotMatch(template, /name: cloud-processor[\s\S]{0,300}replicas: 0/);
  }
  for (const [secretName, identities] of Object.entries(
    terraformValues.secret_access_bindings ?? {},
  )) {
    assert.equal(
      identities.includes('cloud-processor'),
      false,
      `${secretName} must not remain readable by the disabled cloud processor`,
    );
  }
});

test('Mongo logical backup chart renders scheduled backup and proof restore jobs', () => {
  const template = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/mongodb-logical-backup.yaml',
    'utf8',
  );

  assert.match(template, /kind: CronJob/);
  assert.match(template, /kind: Job/);
  assert.match(template, /mongodump/);
  assert.match(template, /mongorestore/);
  assert.match(template, /gcloud storage cp/);
  assert.match(template, /serviceAccountName: \{\{ \$backup\.serviceAccountName \| quote \}\}/);
  assert.match(template, /restore_smoke/);
  assert.match(template, /RESTORE_DATABASES/);
  assert.match(template, /databaseCount/);
  assert.doesNotMatch(template, /kubectl apply|kubectl patch|kubectl edit|kubectl delete/);
});

test('nightly Mongo dump under enforced auth dumps the whole server, not the admin database', () => {
  const cronJob = renderHelmChart({ production: true }).find(
    (document) =>
      document.kind === 'CronJob' && document.metadata?.name === 'mongodb-logical-backup',
  );
  assert.ok(cronJob, 'nightly mongodb-logical-backup CronJob must render for production values');

  const dump = cronJob.spec.jobTemplate.spec.template.spec.initContainers.find(
    (candidate) => candidate.name === 'mongodump',
  );
  const script = (dump?.args ?? []).join('\n');

  // The backup user's URI carries an explicit /admin path, and mongodump reads a
  // URI database path as --db. Dumping it raw produced ~5 KB archives that held
  // no product data. The pathname must be stripped before the dump.
  assert.match(script, /uri\.pathname = "\/"/);
  assert.match(script, /mongodump --uri "\$MONGO_SERVER_URI"/);
  assert.doesNotMatch(script, /mongodump --uri "\$MONGO_URI"/);
});

test('every Helm hook Job bounds the containers it puts on the node', () => {
  // Hook Jobs run automatically during a production upgrade, alongside the surge
  // pods of the rollout itself and, for the Mongo ones, alongside the database
  // they are dumping and reloading. A container with no memory limit there can
  // take the node down with it, and one with no request is scheduled BestEffort
  // and is the first thing evicted under pressure.
  //
  // The restore proof is off in the production values, so it is switched on here
  // deliberately: it is a post-upgrade hook, and the day an operator enables it
  // the automatic path gains four more containers.
  const documents = renderHelmChart({
    production: true,
    set: ['mongodb.backup.proofJob.enabled=true'],
  });
  const hookJobs = documents.filter(
    (document) => document.kind === 'Job' && document.metadata?.annotations?.['helm.sh/hook'],
  );
  assert.ok(
    hookJobs.length >= 15,
    `expected the production hook Jobs to render, saw ${hookJobs.length}`,
  );

  const restoreProof = hookJobs.find((job) => job.metadata.name === 'mongodb-backup-restore-proof');
  assert.ok(
    restoreProof,
    'restore proof Job must render when mongodb.backup.proofJob.enabled=true',
  );
  assert.equal(restoreProof.metadata.annotations['helm.sh/hook'], 'post-install,post-upgrade');
  assert.equal(
    (restoreProof.spec.template.spec.initContainers ?? []).length +
      (restoreProof.spec.template.spec.containers ?? []).length,
    4,
  );

  for (const job of hookJobs) {
    const spec = job.spec.template.spec;
    for (const container of [...(spec.initContainers ?? []), ...(spec.containers ?? [])]) {
      const where = `${job.metadata.name}/${container.name}`;
      assert.ok(container.resources?.limits?.memory, `${where} must declare a memory limit`);
      assert.ok(container.resources?.limits?.cpu, `${where} must declare a CPU limit`);
      assert.ok(
        container.resources?.requests?.memory,
        `${where} must request memory so it is not scheduled BestEffort`,
      );
    }
  }
});

test('QA pre-onboarding values derive GSAs for CSI-mounted runtime services', () => {
  const values = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/values-qa-preonboarding.yaml', 'utf8'),
  );
  const derived = new Set(values.workloadIdentity?.deriveGoogleServiceAccounts ?? []);

  assert.equal(derived.has('recordings-service'), true);
  assert.equal(derived.has('topology-service'), true);
  assert.equal(derived.has('operations-ledger-service'), true);
  assert.equal(derived.has('keycloak'), true);
});

test('runtime bundle removes legacy secret subpath mounts nested under CSI mounts', () => {
  const [deployment] = filterRuntimeDocuments([
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'alerts-service' },
      spec: {
        template: {
          spec: {
            containers: [
              {
                name: 'alerts-service',
                image: 'alerts-service:phase-1-scaffold',
                volumeMounts: [
                  { name: 'secret-manager-csi', mountPath: '/run/secrets/veyviz', readOnly: true },
                  {
                    name: 'internal-token',
                    mountPath: '/run/secrets/veyviz/internal-service-token',
                    subPath: 'internal-service-token',
                    readOnly: true,
                  },
                  { name: 'tmp', mountPath: '/tmp' },
                ],
              },
            ],
            volumes: [
              {
                name: 'secret-manager-csi',
                csi: {
                  driver: 'secrets-store-gke.csi.k8s.io',
                  volumeAttributes: {
                    secretProviderClass: 'alerts-service-secret-manager-placeholder',
                  },
                },
              },
              { name: 'internal-token', secret: { secretName: 'qa-runtime-internal-token' } },
              { name: 'tmp', emptyDir: {} },
            ],
          },
        },
      },
    },
  ]);

  const [container] = deployment.spec.template.spec.containers;
  assert.deepEqual(
    container.volumeMounts.map((mount) => mount.name),
    ['secret-manager-csi', 'tmp'],
  );
  assert.deepEqual(
    deployment.spec.template.spec.volumes.map((volume) => volume.name),
    ['secret-manager-csi', 'tmp'],
  );
});

test('runtime bundle rolls pods when mounted SecretProviderClass content changes', () => {
  const [deployment] = filterRuntimeDocuments([
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'api-gateway-core' },
      spec: {
        template: {
          metadata: {},
          spec: {
            containers: [{ name: 'api-gateway-core', image: 'api-gateway:phase-1-scaffold' }],
            volumes: [
              {
                name: 'secret-manager-csi',
                csi: {
                  driver: 'secrets-store-gke.csi.k8s.io',
                  volumeAttributes: {
                    secretProviderClass: 'api-gateway-core-secret-manager-owner-v2',
                  },
                },
              },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'secrets-store.csi.x-k8s.io/v1',
      kind: 'SecretProviderClass',
      metadata: { name: 'api-gateway-core-secret-manager-owner-v2' },
      spec: {
        provider: 'gke',
        parameters: {
          secrets: [
            '- resourceName: "projects/example/secrets/example-api-internal-service-token/versions/latest"',
            '  path: "INTERNAL_SERVICE_TOKEN"',
            '- resourceName: "projects/example/secrets/example-ingest-edge-proof/versions/latest"',
            '  path: "INGEST_EDGE_PROOF"',
          ].join('\n'),
        },
      },
    },
  ]);

  const annotations = deployment.spec.template.metadata.annotations ?? {};
  assert.match(
    annotations['checksum.veyviz.com/secretproviderclass-api-gateway-core-secret-manager-owner-v2'],
    /^sha256:[a-f0-9]{64}$/,
  );
});

test('rendered manifest analysis rejects CSI pods without SecretProviderClass checksum', () => {
  const rendered = [
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'api-gateway-core' },
      spec: {
        template: {
          metadata: { annotations: {} },
          spec: {
            containers: [{ name: 'api-gateway-core', image: 'api-gateway:phase-1-scaffold' }],
            volumes: [
              {
                name: 'secret-manager-csi',
                csi: {
                  driver: 'secrets-store-gke.csi.k8s.io',
                  volumeAttributes: {
                    secretProviderClass: 'api-gateway-core-secret-manager-owner-v2',
                  },
                },
              },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'secrets-store.csi.x-k8s.io/v1',
      kind: 'SecretProviderClass',
      metadata: { name: 'api-gateway-core-secret-manager-owner-v2' },
      spec: {
        provider: 'gke',
        parameters: {
          secrets: [
            '- resourceName: "projects/example/secrets/example-api-internal-service-token/versions/latest"',
            '  path: "INTERNAL_SERVICE_TOKEN"',
            '- resourceName: "projects/example/secrets/example-ingest-edge-proof/versions/latest"',
            '  path: "INGEST_EDGE_PROOF"',
          ].join('\n'),
        },
      },
    },
  ]
    .map((document) => yaml.dump(document))
    .join('---\n');

  const report = analyzeRenderedManifests(rendered);
  assert.deepEqual(report.issues, [
    'api-gateway-core must include checksum.veyviz.com/secretproviderclass-api-gateway-core-secret-manager-owner-v2 so CSI SecretProviderClass changes roll pods',
  ]);
});

test('chart validator rejects enforced device mTLS without ingest proof startup guard', () => {
  const rendered = [
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'api-gateway-core-config' },
      data: {
        API_GATEWAY_ROUTE_GROUPS: 'all',
        DEVICE_MTLS_ENFORCE: 'true',
      },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'api-gateway-core' },
      spec: {
        template: {
          spec: {
            containers: [
              {
                name: 'api-gateway-core',
                image: 'api-gateway:phase-1-scaffold',
                env: [
                  {
                    name: 'INGEST_EDGE_PROOF_FILE',
                    value: '/run/secrets/veyviz/INGEST_EDGE_PROOF',
                  },
                ],
              },
            ],
          },
        },
      },
    },
  ]
    .map((document) => yaml.dump(document))
    .join('---\n');

  const report = analyzeRenderedManifests(rendered);
  assert.equal(
    report.issues.includes(
      'api-gateway-core must gate startup on INGEST_EDGE_PROOF_FILE when DEVICE_MTLS_ENFORCE=true',
    ),
    true,
  );
});

test('runtime config skeleton grants only the bridge baseline reads before authority generation', () => {
  const skeleton = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml',
    'utf8',
  );

  assert.match(skeleton, /user veyviz-bridge/);
  const tenantWildcardRules = Array.from(
    skeleton.matchAll(/topic (?:read|write) tenants\/\+\/[^\\"]+/g),
    (match) => match[0],
  );
  assert.deepEqual(tenantWildcardRules, MQTT_BRIDGE_BASELINE_RULES);
  assert.doesNotMatch(skeleton, /topic write tenants\/\+/);
  assert.doesNotMatch(skeleton, /topic (?:read|write) agents\//);
  assert.match(skeleton, /user veyviz-signaling/);
  assert.match(skeleton, /topic read signaling\/offer\/results/);
  assert.match(skeleton, /user veyviz-processor/);
  assert.match(skeleton, /no internal service write topics generated before runtime topology/);
  assert.match(
    skeleton,
    /lookup "v1" "ConfigMap" \$root\.Release\.Namespace \$item\.name/,
    'Helm checks for controller-owned ConfigMaps before writing bootstrap data',
  );
  assert.match(skeleton, /helm\.sh\/resource-policy: keep/);
  assert.match(
    skeleton,
    /or \$root\.Release\.IsUpgrade \(and \$root\.Release\.IsInstall \(not \$existing\)\)/,
    'Helm must seed only a missing ConfigMap during install',
  );
  assert.match(skeleton, /helm\.sh\/hook: pre-install/);
  assert.match(skeleton, /if \$root\.Release\.IsInstall/);
});

test('the install-time skeleton hooks carry the ownership metadata the next pass adopts them by', () => {
  // The skeletons install as pre-install hooks and survive (resource-policy: keep), then the
  // second helm pass renders them as ordinary release members. Helm does not write ownership
  // annotations onto hook resources, so without these the second pass of every fresh install
  // dies on "exists and cannot be imported into the current release" -- observed on the
  // veyviz-staging install, not reasoned about.
  const installed = renderHelmChart({ production: true }).filter(
    (document) =>
      document.kind === 'ConfigMap' &&
      document.metadata?.annotations?.['runtime.veyviz.com/helm-skeleton'] === 'true',
  );
  assert.ok(installed.length >= 3, 'the three runtime-config skeletons must render on install');

  for (const skeleton of installed) {
    const annotations = skeleton.metadata.annotations;
    assert.equal(annotations['helm.sh/hook'], 'pre-install', `${skeleton.metadata.name} is a hook`);
    assert.ok(
      annotations['meta.helm.sh/release-name'],
      `${skeleton.metadata.name} needs meta.helm.sh/release-name or the next pass cannot adopt it`,
    );
    assert.ok(
      annotations['meta.helm.sh/release-namespace'],
      `${skeleton.metadata.name} needs meta.helm.sh/release-namespace or the next pass cannot adopt it`,
    );
    assert.equal(
      skeleton.metadata.labels['app.kubernetes.io/managed-by'],
      'Helm',
      'adoption also requires the managed-by label',
    );
  }

  // On upgrade they are plain members: Helm stamps the annotations itself, and carrying the
  // hook annotation there would take them back out of the release.
  const upgraded = renderHelmChart({ production: true, upgrade: true }).filter(
    (document) =>
      document.kind === 'ConfigMap' &&
      document.metadata?.annotations?.['runtime.veyviz.com/helm-skeleton'] === 'true',
  );
  for (const skeleton of upgraded) {
    assert.equal(
      skeleton.metadata.annotations['helm.sh/hook'],
      undefined,
      `${skeleton.metadata.name} must not be a hook on upgrade`,
    );
  }
});

test('operations ledger SecretProviderClass only mounts ledger DB and internal token', () => {
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');
  const operationsLedgerSpc = rendered.match(
    /name: operations-ledger-service-secret-manager-placeholder[\s\S]*?---/,
  );

  assert.ok(operationsLedgerSpc, 'operations-ledger SecretProviderClass should render');
  assert.match(operationsLedgerSpc[0], /operations-ledger-mongo-uri/);
  assert.match(operationsLedgerSpc[0], /api-internal-service-token/);
  assert.doesNotMatch(operationsLedgerSpc[0], /live-video-turn-pass/);
  assert.doesNotMatch(operationsLedgerSpc[0], /live-video-turn-static-auth-secret/);
});

test('runtime bundle keeps analytics probes and secrets tenant-scoped', () => {
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');
  const analyticsDeployment = rendered
    .split(/\r?\n---\r?\n/)
    .find(
      (document) => /kind: Deployment/.test(document) && /name: analytics-service/.test(document),
    );

  assert.ok(analyticsDeployment, 'analytics-service Deployment should render');
  assert.match(analyticsDeployment, /livenessProbe:[\s\S]*tcpSocket:[\s\S]*port: tcp/);
  assert.match(analyticsDeployment, /readinessProbe:[\s\S]*tcpSocket:[\s\S]*port: tcp/);
  assert.doesNotMatch(analyticsDeployment, /livenessProbe:[\s\S]*httpGet:[\s\S]*port: http/);
  assert.doesNotMatch(analyticsDeployment, /readinessProbe:[\s\S]*httpGet:[\s\S]*port: http/);
  assert.doesNotMatch(analyticsDeployment, /qa-analytics-mongo-auth/);
  assert.doesNotMatch(analyticsDeployment, /\/run\/secrets\/qa-runtime/);
  assert.doesNotMatch(analyticsDeployment, /\/run\/secrets\/qa-analytics-mongo/);
});

/**
 * Pack-14 ADR-009 decision 6: the four measurement-V2 switches must be off IN THE MANIFEST THAT
 * SHIPS, not merely in the source constant that describes them.
 *
 * Round-1 counterexample, measured by the reviewer rather than argued: flipping
 * `MEASUREMENT_V2_INGEST_ENABLED` to `'true'` in the kustomize base and regenerating both bundles
 * left every gate green — parity, this file, both contract suites — because the only tests naming
 * these flags pinned `MEASUREMENT_V2_FLAG_DEFAULTS` in SOURCE and nothing connected that constant
 * to the RENDERED value. That is this repository's dominant defect class: a control that pins what
 * the author believes instead of what deploys.
 *
 * The expected values are DERIVED from the constant. A restated literal here would be the same
 * defect wearing a different hat — it would agree with the author and say nothing about the render.
 */
function measurementV2ExpectedConfigMapEntries() {
  const source = fs.readFileSync('libs/shared/src/domain/measurement-v2-flags.ts', 'utf8');
  const objectLiteral = (marker) => {
    const start = source.indexOf(marker);
    assert.notEqual(start, -1, `measurement-v2-flags.ts no longer declares ${marker}`);
    const end = source.indexOf('\n}', start);
    assert.notEqual(end, -1, `${marker} is unterminated`);
    return source.slice(start + marker.length, end);
  };

  const names = Object.fromEntries(
    [
      ...objectLiteral('export const MEASUREMENT_V2_FLAG_NAMES = {').matchAll(
        /^ {2}(\w+): '([^']+)',$/gm,
      ),
    ].map((match) => [match[1], match[2]]),
  );
  const entries = [
    ...objectLiteral('export const MEASUREMENT_V2_FLAG_DEFAULTS: MeasurementV2Flags = {').matchAll(
      /^ {2}(\w+): (.+),$/gm,
    ),
  ].map(([, flag, literal]) => {
    assert.ok(names[flag], `${flag} declares a default but no environment variable name`);
    // The literal read as data: `false` -> 'false', `'off'` -> 'off', `[]` -> '' (an empty
    // allowlist admits nobody). A ConfigMap carries strings, so this is the conversion the render
    // has to perform, never a second opinion about what the default is.
    const value = JSON.parse(literal.replace(/'/g, '"'));
    return [names[flag], Array.isArray(value) ? value.join(',') : String(value)];
  });

  // Guard the guard: a parse that silently found nothing would make every assertion below vacuous.
  assert.equal(
    entries.length,
    Object.keys(names).length,
    'every measurement-V2 flag must declare both a name and a default',
  );
  assert.ok(entries.length >= 4, `parsed only ${entries.length} measurement-V2 flags`);
  return entries;
}

/**
 * WHICH SERVICE GETS WHICH SWITCH, and `null` means all four.
 *
 * `topology-service` gates every projection-outbox write on `isMeasurementV2EnabledForTenant`,
 * which reads exactly two of the four. It had NONE of them until 2026-08-20 and the effect was
 * total rather than cosmetic: the process read an unset environment, admitted no tenant, and wrote
 * no handover for anyone — while the switch that was supposed to turn it on sat on the analytics
 * ConfigMap, which cannot reach it. Nothing compared a service's flag READS against its rendered
 * env, so nothing failed.
 *
 * The other two flags are deliberately NOT shipped to topology: it never consults them, and a
 * switch a service ignores is a decoy for whoever throws it next.
 */
const MEASUREMENT_V2_CONFIGMAP_SCOPE = {
  'analytics-service-config': null,
  'topology-service-config': ['MEASUREMENT_V2_INGEST_ENABLED', 'MEASUREMENT_V2_TENANT_ALLOWLIST', 'MEASUREMENT_V2_COUNT_ONLY_ENABLED', 'MEASUREMENT_V2_REDIS_INGEST_ENABLED'],
};

for (const [profile, options] of [
  ['default', {}],
  ['cost-cell', { staging: true }],
]) {
  test(`the ${profile} runtime bundle ships every measurement-V2 switch at its declared default`, () => {
    const rendered = renderHelmChart({ ...options, set: ['measurementV2.ingestEnabled=false', 'measurementV2.ruleEngineMode=off', 'measurementV2.tenantAllowlist=null'] });
    const declared = measurementV2ExpectedConfigMapEntries();

    for (const [name, only] of Object.entries(MEASUREMENT_V2_CONFIGMAP_SCOPE)) {
      const configMap = rendered.find(
        (document) => document.kind === 'ConfigMap' && document.metadata?.name === name,
      );
      assert.ok(configMap?.data, `${name} should render for the ${profile} profile`);

      // The subset is named, so guard it: a renamed flag must fail here rather than silently
      // shrink what this test checks to nothing.
      const expected = only ? declared.filter(([key]) => only.includes(key)) : declared;
      assert.equal(
        expected.length,
        only ? only.length : declared.length,
        `${name} names a measurement-V2 flag that MEASUREMENT_V2_FLAG_NAMES no longer declares`,
      );

      for (const [key, value] of expected) {
        // Presence first, and separately: a key DROPPED from the render leaves the service on its
        // compiled-in default, which happens to match today and would stop matching the moment one
        // of them changes. A value-only assertion would call that absence a pass.
        assert.ok(
          Object.prototype.hasOwnProperty.call(configMap.data, key),
          `${key} is missing from the rendered ${name} (${profile} profile)`,
        );
        assert.equal(
          configMap.data[key],
          value,
          `${key} must ship at the default MEASUREMENT_V2_FLAG_DEFAULTS declares in ${name} (${profile} profile)`,
        );
      }
    }
  });
}

test('runtime bundle keeps runtime-config-controller probes TCP-only', () => {
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');
  const runtimeConfigDeployment = rendered
    .split(/\r?\n---\r?\n/)
    .find(
      (document) =>
        /kind: Deployment/.test(document) && /name: runtime-config-controller/.test(document),
    );

  assert.ok(runtimeConfigDeployment, 'runtime-config-controller Deployment should render');
  assert.match(runtimeConfigDeployment, /RUNTIME_CONFIG_ACL_ROLLOUT_TIMEOUT_MS/);
  assert.match(runtimeConfigDeployment, /value: '300000'/);
  assert.match(runtimeConfigDeployment, /livenessProbe:[\s\S]*tcpSocket:[\s\S]*port: health/);
  assert.match(runtimeConfigDeployment, /readinessProbe:[\s\S]*tcpSocket:[\s\S]*port: health/);
  assert.doesNotMatch(
    runtimeConfigDeployment,
    /livenessProbe:[\s\S]*httpGet:[\s\S]*path: \/healthz/,
  );
  assert.doesNotMatch(
    runtimeConfigDeployment,
    /readinessProbe:[\s\S]*httpGet:[\s\S]*path: \/healthz/,
  );
});

test('runtime-config controller receives profile-owned optional processor workload policy', () => {
  const productionDeployment = renderHelmChart({ production: true }).find(
    (document) =>
      document.kind === 'Deployment' && document.metadata?.name === 'runtime-config-controller',
  );
  const enabledProcessorDeployment = renderHelmChart({
    cloudProcessorEnabled: true,
    set: ['cloudProcessor.readTicketEgressCidr=192.0.2.10/32'],
  }).find(
    (document) =>
      document.kind === 'Deployment' && document.metadata?.name === 'runtime-config-controller',
  );
  const envValue = (deployment, name) =>
    deployment?.spec?.template?.spec?.containers
      ?.find((container) => container.name === 'runtime-config-controller')
      ?.env?.find((entry) => entry.name === name)?.value;

  assert.ok(productionDeployment, 'production runtime-config-controller Deployment should render');
  assert.ok(
    enabledProcessorDeployment,
    'enabled-processor runtime-config-controller Deployment should render',
  );
  assert.equal(
    envValue(productionDeployment, 'RUNTIME_CONFIG_PROCESSOR_WORKLOAD_OPTIONAL'),
    'true',
  );
  assert.equal(
    envValue(enabledProcessorDeployment, 'RUNTIME_CONFIG_PROCESSOR_WORKLOAD_OPTIONAL'),
    'false',
  );
});

test('SD on demand is switchable through Helm, and OFF everywhere until it is switched', () => {
  // Both toggles shipped with no env var and no token mount at all, so they
  // were operational decoys: nothing an operator could set through the approved
  // Helm path reached the container. This asserts the values actually arrive.
  const envOf = (documents) =>
    documents
      .find(
        (document) =>
          document.kind === 'Deployment' && document.metadata?.name === 'runtime-config-controller',
      )
      ?.spec?.template?.spec?.containers?.find(
        (container) => container.name === 'runtime-config-controller',
      )?.env ?? [];
  const value = (env, name) => env.find((entry) => entry.name === name)?.value;

  for (const production of [false, true]) {
    const env = envOf(renderHelmChart({ production }));
    assert.equal(
      value(env, 'RUNTIME_CONFIG_SD_DEMAND_ENABLED'),
      'false',
      'the master switch must ship OFF, including in the production values',
    );
    assert.equal(value(env, 'RUNTIME_CONFIG_SD_SEED_ON_DEMAND'), 'false');
    assert.equal(value(env, 'RUNTIME_CONFIG_SD_DEMAND_TENANTS'), '');
    assert.equal(
      value(env, 'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE'),
      '/run/secrets/veyviz/SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN',
      'without the token the demand source refuses to construct and the toggle does nothing',
    );
  }

  const switchedOn = envOf(
    renderHelmChart({
      set: [
        'runtime.sdDemandEnabled=true',
        'runtime.sdDemandSeedOnDemand=true',
        'runtime.sdDemandTenants=kgf-studio\\,sparemate',
      ],
    }),
  );
  assert.equal(value(switchedOn, 'RUNTIME_CONFIG_SD_DEMAND_ENABLED'), 'true');
  assert.equal(value(switchedOn, 'RUNTIME_CONFIG_SD_SEED_ON_DEMAND'), 'true');
  assert.equal(value(switchedOn, 'RUNTIME_CONFIG_SD_DEMAND_TENANTS'), 'kgf-studio,sparemate');

  // The token has to be delivered too, or the switch is still a decoy.
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const secretProvider = fs
      .readFileSync(templatePath, 'utf8')
      .split(/\r?\n---\r?\n/)
      .find(
        (document) =>
          /kind: SecretProviderClass/.test(document) &&
          /name: runtime-config-controller-secret-manager-owner-v2/.test(document),
      );
    assert.match(secretProvider, /signaling-live-control-internal-service-token/);
    assert.match(secretProvider, /SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN/);
  }
});

test('every environment grants runtime-config-controller the signaling token it now mounts', () => {
  // The CSI volume is all-or-nothing at pod start, so a mounted secret without
  // its secretAccessor binding is a ContainerCreating outage, not a disabled
  // feature. Terraform runs before Helm in the sanctioned pipeline; this keeps
  // the two halves from drifting apart.
  for (const tenantFile of fs
    .readdirSync('deploy/config/tenants')
    .filter((name) => name.endsWith('.tfvars.json'))) {
    const tfvars = JSON.parse(fs.readFileSync(`deploy/config/tenants/${tenantFile}`, 'utf8'));
    const secret = Object.keys(tfvars.secret_access_bindings ?? {}).find((name) =>
      name.endsWith('-signaling-live-control-internal-service-token'),
    );
    if (!secret) continue;
    assert.ok(
      tfvars.secret_access_bindings[secret].includes('runtime-config-controller'),
      `${tenantFile} must grant runtime-config-controller ${secret}`,
    );
  }
});

test('runtime bundles expose the runtime-config owner through a least-privilege internal contract', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const rendered = fs.readFileSync(templatePath, 'utf8');
    const documents = rendered.split(/\r?\n---\r?\n/);
    const deployment = documents.find(
      (document) =>
        /kind: Deployment/.test(document) && /name: runtime-config-controller/.test(document),
    );
    const service = documents.find(
      (document) =>
        /kind: Service(?:\r?\n|$)/.test(document) &&
        /name: runtime-config-controller(?:\r?\n|$)/.test(document),
    );
    const ingress = documents.find(
      (document) =>
        /kind: NetworkPolicy/.test(document) &&
        /name: runtime-config-controller-ingress/.test(document),
    );
    const secretProvider = documents.find(
      (document) =>
        /kind: SecretProviderClass/.test(document) &&
        /name: runtime-config-controller-secret-manager-owner-v2/.test(document),
    );
    const gatewayConfig = documents.find(
      (document) =>
        /kind: ConfigMap/.test(document) && /name: api-gateway-core-config/.test(document),
    );

    assert.ok(deployment, `${templatePath} should deploy the runtime-config owner`);
    assert.match(
      deployment,
      /RUNTIME_CONFIG_MONGO_URI_FILE[\s\S]*\/run\/secrets\/veyviz\/MONGO_URI/,
    );
    assert.match(deployment, /RUNTIME_CONFIG_MONGO_DB[\s\S]*veyviz_runtime_config/);
    assert.match(
      deployment,
      /RUNTIME_CONFIG_INTERNAL_TOKEN_FILE[\s\S]*\/run\/secrets\/veyviz\/RUNTIME_CONFIG_INTERNAL_SERVICE_TOKEN/,
    );
    assert.doesNotMatch(deployment, /export MONGO_URI=/);
    assert.ok(service, `${templatePath} should expose runtime-config-controller by ClusterIP`);
    assert.match(service, /port: 4012/);
    assert.ok(ingress, `${templatePath} should restrict runtime-config owner ingress`);
    assert.match(ingress, /app\.kubernetes\.io\/name: topology-service/);
    assert.match(ingress, /app\.kubernetes\.io\/name: api-gateway-core/);
    assert.ok(secretProvider, `${templatePath} should mount runtime-config owner secrets`);
    assert.match(secretProvider, /runtime-config-mongo-uri/);
    assert.match(secretProvider, /runtime-config-internal-service-token/);
    assert.match(secretProvider, /RUNTIME_CONFIG_INTERNAL_SERVICE_TOKEN/);
    assert.doesNotMatch(secretProvider, /api-internal-service-token/);
    assert.ok(gatewayConfig, `${templatePath} should render the core gateway config`);
    assert.match(gatewayConfig, /SIGNALING_INTERNAL_BASE_URL: http:\/\/signaling:5000/);
    assert.match(gatewayConfig, /SIGNALING_INTERNAL_ALLOWED_BASE_URLS: http:\/\/signaling:5000/);
  }
});

test('runtime bundle gives reports-service tcpSocket probes like its siblings', () => {
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');
  const reportsDeployment = rendered
    .split(/\r?\n---\r?\n/)
    .find(
      (document) => /kind: Deployment/.test(document) && /name: reports-service/.test(document),
    );

  assert.ok(reportsDeployment, 'reports-service Deployment should render');
  assert.match(reportsDeployment, /livenessProbe:[\s\S]*tcpSocket:[\s\S]*port: tcp/);
  assert.match(reportsDeployment, /readinessProbe:[\s\S]*tcpSocket:[\s\S]*port: tcp/);
  assert.doesNotMatch(reportsDeployment, /ClientProxyFactory/);
});
test('runtime bundle keeps public ingress Services on ingress-managed NEGs only', () => {
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');
  const documents = rendered.split(/\r?\n---\r?\n/);
  const publicIngressServices = ['api-gateway-alerts', 'api-gateway-core', 'keycloak', 'web'];

  for (const serviceName of publicIngressServices) {
    const service = documents.find(
      (document) =>
        /kind: Service(?:\r?\n|$)/.test(document) &&
        new RegExp(`name: ${serviceName}(?:\\r?\\n|$)`).test(document),
    );

    assert.ok(service, `${serviceName} Service should render`);
    assert.match(service, /cloud\.google\.com\/neg: '\{"ingress":true\}'/);
    assert.doesNotMatch(service, /exposed_ports/);
    if (['api-gateway-alerts', 'api-gateway-core'].includes(serviceName)) {
      assert.match(
        service,
        /cloud\.google\.com\/backend-config: '\{"default":"api-gateway-health"\}'/,
      );
    } else if (serviceName === 'web') {
      assert.match(
        service,
        /cloud\.google\.com\/backend-config: '\{"default":"web-public-edge"\}'/,
      );
    }
  }

  for (const serviceName of ['mqtt-bridge', 'signaling']) {
    const service = documents.find(
      (document) =>
        /kind: Service(?:\r?\n|$)/.test(document) &&
        new RegExp(`name: ${serviceName}(?:\\r?\\n|$)`).test(document),
    );

    assert.ok(service, `${serviceName} Service should render`);
    assert.doesNotMatch(service, /cloud\.google\.com\/neg:/);
  }
});

test('public edge BackendConfigs allow long control-plane bootstrap requests', () => {
  const template = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/api-gateway-backendconfig.yaml',
    'utf8',
  );

  assert.match(template, /name: api-gateway-health[\s\S]*timeoutSec: 120/);
  assert.match(template, /name: web-public-edge[\s\S]*timeoutSec: 120/);
});

test('Terraform edge Services render standalone named GKE NEGs', () => {
  const template = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/terraform-edge-services.yaml',
    'utf8',
  );
  for (const placeholder of [
    'neg-api-alerts-name',
    'neg-api-core-name',
    'neg-keycloak-name',
    'neg-mqtt-bridge-name',
    'neg-signaling-name',
    'neg-web-name',
  ]) {
    assert.match(template, new RegExp(placeholder));
  }
  for (const serviceName of [
    'api-gateway-alerts-terraform-edge',
    'api-gateway-core-terraform-edge',
    'keycloak-terraform-edge',
    'mqtt-bridge-terraform-edge',
    'signaling-terraform-edge',
    'web-terraform-edge',
  ]) {
    assert.match(template, new RegExp(serviceName));
  }
  assert.match(template, /exposed_ports/);
  assert.doesNotMatch(template, /"ingress":true/);
});

test('runtime bundle filters non-deployable profile resources and keeps workloads', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'veyviz.io/v1alpha1',
      kind: 'EnvironmentProfile',
      metadata: { name: 'prod' },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'web' },
      spec: {
        template: {
          spec: {
            containers: [{ name: 'web', image: 'web:phase-1-scaffold' }],
          },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'runtime-config-request' },
      data: { 'request.json': '{"generation":1}' },
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'runtime-config-status' },
      data: { 'status.json': '{"observedGeneration":0}' },
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'runtime-config-mqtt-acl' },
      data: { 'vmq.acl': '' },
    },
  ]);

  assert.equal(documents.length, 1);
  assert.equal(documents[0].kind, 'Deployment');
  assert.match(documents[0].spec.template.spec.containers[0].image, /veyviz-hub\.image/);
});

test('runtime bundle keeps public edge service selectors aligned with adopted deployments', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'web' },
      spec: {
        selector: {
          'app.kubernetes.io/component': 'platform-core',
          'app.kubernetes.io/name': 'web',
        },
        ports: [{ port: 3000, targetPort: 3000 }],
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'keycloak' },
      spec: {
        selector: {
          'app.kubernetes.io/component': 'platform-core',
          'app.kubernetes.io/name': 'keycloak',
        },
        ports: [{ port: 8080, targetPort: 8080 }],
      },
    },
  ]);

  const [web, keycloak] = documents;
  assert.deepEqual(web.spec.selector, {
    'app.kubernetes.io/component': 'phase-8jk-y-auth-bootstrap',
    'app.kubernetes.io/name': 'web',
  });
  assert.deepEqual(JSON.parse(web.metadata.annotations['cloud.google.com/neg']), {
    ingress: true,
  });
  assert.deepEqual(keycloak.spec.selector, {
    'app.kubernetes.io/component': 'phase-8jk-z-auth-bootstrap',
    'app.kubernetes.io/name': 'keycloak',
  });
  assert.deepEqual(JSON.parse(keycloak.metadata.annotations['cloud.google.com/neg']), {
    ingress: true,
  });
});

test('runtime bundle prunes runtime-controller-owned workload annotations', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'apps/v1',
      kind: 'StatefulSet',
      metadata: {
        name: 'vernemq',
        annotations: {
          'runtime.veyviz.com/expected-acl-hash': 'sha256:pending',
          kept: 'yes',
        },
      },
      spec: {
        template: {
          spec: {
            serviceAccountName: 'vernemq',
            containers: [{ name: 'vernemq', image: 'vernemq/vernemq:1.13.0' }],
          },
        },
      },
    },
  ]);

  assert.equal(
    documents[0].metadata.annotations['runtime.veyviz.com/expected-acl-hash'],
    undefined,
  );
  assert.equal(documents[0].metadata.annotations.kept, 'yes');
});

test('runtime bundle rewrites Cloud SQL proxy sidecar images', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'keycloak' },
      spec: {
        template: {
          spec: {
            containers: [
              {
                name: 'cloud-sql-proxy',
                image: 'gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3',
              },
            ],
          },
        },
      },
    },
  ]);

  assert.match(documents[0].spec.template.spec.containers[0].image, /cloud-sql-proxy/);
  assert.match(documents[0].spec.template.spec.containers[0].image, /veyviz-hub\.image/);
});

test('runtime bundle removes legacy topology patch container and degraded fallback', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'topology-service' },
      spec: {
        template: {
          spec: {
            containers: [
              {
                name: 'topology-service',
                image: 'topology-service:current',
                volumeMounts: [{ name: 'secret-manager-csi', mountPath: '/run/secrets/veyviz' }],
              },
              {
                name: 'topology',
                image: 'topology:legacy-runtime-patch',
                env: [
                  {
                    name: 'TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK',
                    value: 'true',
                  },
                ],
                volumeMounts: [
                  { name: 'qa-mongo-uri', mountPath: '/run/secrets/veyviz/reports-mongo-uri' },
                ],
              },
            ],
            volumes: [
              { name: 'secret-manager-csi', csi: { driver: 'secrets-store-gke.csi.k8s.io' } },
              { name: 'qa-mongo-uri', secret: { secretName: 'qa-reports-mongo-auth' } },
            ],
          },
        },
      },
    },
  ]);

  const containers = documents[0].spec.template.spec.containers;
  assert.deepEqual(
    containers.map((container) => container.name),
    ['topology-service'],
  );
  assert.equal(
    JSON.stringify(documents[0]).includes('TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK'),
    false,
  );
  assert.deepEqual(
    documents[0].spec.template.spec.volumes.map((volume) => volume.name),
    ['secret-manager-csi'],
  );
});

test('rendered bundle is gated by runtimeBundle.enabled', () => {
  const bundle = renderBundle([
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'web' },
      spec: { ports: [{ port: 3000 }] },
    },
  ]);

  assert.match(bundle, /runtimeBundle\.enabled/);
  assert.match(bundle, /kind: Service/);
});

test('standalone TURN TCP Service supports an explicit ownership-transition gap', () => {
  const bundle = renderBundle([
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: {
        name: 'turn-tcp',
        labels: { 'veyviz.io/service-pack': 'live-video' },
      },
      spec: { type: 'LoadBalancer', ports: [{ name: 'turn-tcp', port: 3478 }] },
    },
  ]);

  assert.match(
    bundle,
    /if and \.Values\.machineIngress\.turnTcpProxy\.standaloneServiceEnabled \(not \(\.Values\.machineIngress\.turnTcpProxy\.enabled \| default false\)\)/u,
  );
  assert.match(bundle, /name: turn-tcp/u);
});

test('TURN TCP ingress ownership follows the selected public listener', () => {
  const bundle = renderBundle([
    {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: { name: 'live-video-turn-ingress' },
      spec: {
        ingress: [
          {
            from: [{ ipBlock: { cidr: '0.0.0.0/0' } }],
            ports: [
              { port: 3478, protocol: 'UDP' },
              { port: 5349, protocol: 'UDP' },
            ],
          },
          {
            from: [{ ipBlock: { cidr: '0.0.0.0/0' } }],
            ports: [
              { port: 3478, protocol: 'TCP' },
              { port: 5349, protocol: 'TCP' },
            ],
          },
          {
            from: [
              {
                podSelector: {
                  matchLabels: {
                    'app.kubernetes.io/name': 'machine-ingress-tcp-gateway',
                    'app.kubernetes.io/part-of': 'veyviz-hub',
                  },
                },
              },
            ],
            ports: [
              { port: 3478, protocol: 'TCP' },
              { port: 5349, protocol: 'TCP' },
            ],
          },
        ],
      },
    },
  ]);

  assert.match(
    bundle,
    /if and \.Values\.machineIngress\.turnTcpProxy\.standaloneServiceEnabled \(not \(\.Values\.machineIngress\.turnTcpProxy\.enabled \| default false\)\)[\s\S]*cidr: 0\.0\.0\.0\/0[\s\S]*protocol: TCP/u,
  );
  assert.match(
    bundle,
    /if \.Values\.machineIngress\.turnTcpProxy\.enabled \| default false[\s\S]*app\.kubernetes\.io\/name: machine-ingress-tcp-gateway[\s\S]*protocol: TCP/u,
  );
});

function turnOwnershipService(name, ports) {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name },
    spec: { ports: ports.map((port) => ({ port, protocol: 'TCP' })) },
  };
}

test('detects each valid TURN TCP owner and the declarative transition gap', () => {
  assert.equal(
    detectTurnTcpOwnership([
      turnOwnershipService('machine-ingress-public', [8555, 8883, 3478, 5349]),
    ]).owner,
    'machine-ingress',
  );
  assert.equal(
    detectTurnTcpOwnership([turnOwnershipService('turn-tcp', [3478, 5349])]).owner,
    'standalone',
  );
  assert.equal(
    detectTurnTcpOwnership([turnOwnershipService('machine-ingress-public', [8555, 8883])]).owner,
    'none',
  );
});

test('refuses dual or partial TURN TCP ownership', () => {
  assert.throws(
    () =>
      detectTurnTcpOwnership([
        turnOwnershipService('machine-ingress-public', [8555, 8883, 3478, 5349]),
        turnOwnershipService('turn-tcp', [3478, 5349]),
      ]),
    /both machine-ingress-public and turn-tcp/u,
  );
  assert.throws(
    () =>
      detectTurnTcpOwnership([turnOwnershipService('machine-ingress-public', [8555, 8883, 3478])]),
    /partial TURN TCP ownership/u,
  );
});

test('staging consolidates TURN TCP onto the protected machine-ingress TCP door', () => {
  const documents = renderHelmChart({ staging: true });
  const machineIngress = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'machine-ingress-public',
  );
  const standaloneTurnTcp = documents.find(
    (document) => document?.kind === 'Service' && document?.metadata?.name === 'turn-tcp',
  );
  const config = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' &&
      document?.metadata?.name === 'machine-ingress-tcp-gateway-config',
  );
  const gateway = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'machine-ingress-tcp-gateway',
  );
  const turnIngress = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' && document?.metadata?.name === 'live-video-turn-ingress',
  );

  assert.ok(machineIngress);
  assert.equal(standaloneTurnTcp, undefined);
  assert.ok(
    machineIngress.spec.ports.some((entry) => entry.port === 3478 && entry.protocol === 'TCP'),
  );
  assert.ok(
    machineIngress.spec.ports.some((entry) => entry.port === 5349 && entry.protocol === 'TCP'),
  );
  assert.match(config.data['haproxy.cfg'], /bind \*:3478[\s\S]*turn\.[^\s:]+:3478/u);
  assert.match(config.data['haproxy.cfg'], /bind \*:5349[\s\S]*turn\.[^\s:]+:5349/u);
  assert.equal(
    machineIngress.metadata.annotations['connectivity.veyviz.com/turn-tcp-forwarding-owner'],
    'machine-ingress-tcp-gateway',
  );
  assert.equal(
    machineIngress.metadata.annotations['connectivity.veyviz.com/turn-tcp-reconcile-nonce'],
    'unspecified',
  );
  assert.equal(gateway.spec.template.metadata.labels['veyviz.io/service-pack'], undefined);
  const publicTurnPorts = turnIngress.spec.ingress
    .filter((rule) => rule.from?.some((peer) => peer.ipBlock?.cidr === '0.0.0.0/0'))
    .flatMap((rule) => rule.ports ?? []);
  assert.equal(
    publicTurnPorts.some((entry) => entry.protocol === 'TCP'),
    false,
  );
  assert.equal(
    publicTurnPorts.some((entry) => entry.protocol === 'UDP' && entry.port === 3478),
    true,
  );
  for (const port of [3478, 5349]) {
    assert.equal(
      turnIngress.spec.ingress.some(
        (rule) =>
          rule.from?.some(
            (peer) =>
              peer.podSelector?.matchLabels?.['app.kubernetes.io/name'] ===
                'machine-ingress-tcp-gateway' &&
              peer.podSelector?.matchLabels?.['app.kubernetes.io/part-of'] === 'veyviz-hub',
          ) && rule.ports?.some((entry) => entry.protocol === 'TCP' && entry.port === port),
      ),
      true,
    );
    assert.equal(
      turnIngress.spec.ingress.some(
        (rule) =>
          rule.from?.some(
            (peer) => peer.podSelector?.matchLabels?.['veyviz.io/service-pack'] === 'live-video',
          ) && rule.ports?.some((entry) => entry.protocol === 'TCP' && entry.port === port),
      ),
      false,
    );
  }
  assert.equal(
    turnIngress.spec.ingress.some(
      (rule) =>
        rule.from?.some(
          (peer) =>
            peer.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'mediamtx' &&
            peer.podSelector?.matchLabels?.['app.kubernetes.io/component'] === 'live-video' &&
            peer.podSelector?.matchLabels?.['app.kubernetes.io/part-of'] === 'veyviz-hub',
        ) && rule.ports?.some((entry) => entry.protocol === 'TCP' && entry.port === 3478),
    ),
    true,
  );
  assert.equal(
    turnIngress.spec.ingress.some(
      (rule) =>
        rule.from?.some(
          (peer) => peer.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'mediamtx',
        ) && rule.ports?.some((entry) => entry.protocol === 'TCP' && entry.port === 5349),
    ),
    false,
  );
  assert.deepEqual(
    analyzeRenderedManifests(
      documents.map((document) => yaml.dump(document)).join('---\n'),
    ).issues.filter((issue) => /machine-ingress-public|TURN TCP|turn-tcp/u.test(issue)),
    [],
  );
  const unsafeTurnTcpRules = [
    {
      name: 'whole live-video service pack',
      rule: {
        from: [{ podSelector: { matchLabels: { 'veyviz.io/service-pack': 'live-video' } } }],
        ports: [{ protocol: 'TCP', port: 3478 }],
      },
      expectedPort: 3478,
    },
    {
      name: 'empty pod selector',
      rule: {
        from: [{ podSelector: {} }],
        ports: [{ protocol: 'TCP', port: 3478 }],
      },
      expectedPort: 3478,
    },
    {
      name: 'missing from allowlist',
      rule: { ports: [{ protocol: 'TCP', port: 3478 }] },
      expectedPort: 3478,
    },
    {
      name: 'MediaMTX on TURNS',
      rule: {
        from: [
          {
            podSelector: {
              matchLabels: {
                'app.kubernetes.io/name': 'mediamtx',
                'app.kubernetes.io/component': 'live-video',
                'app.kubernetes.io/part-of': 'veyviz-hub',
              },
            },
          },
        ],
        ports: [{ protocol: 'TCP', port: 5349 }],
      },
      expectedPort: 5349,
    },
    {
      name: 'namespace-wide source',
      rule: {
        from: [{ namespaceSelector: {} }],
        ports: [{ protocol: 'TCP', port: 'turn-tcp' }],
      },
      expectedPort: 3478,
    },
    {
      name: 'alternate public source while HAProxy owns TCP',
      rule: {
        from: [{ ipBlock: { cidr: '203.0.113.0/24' } }],
        ports: [{ protocol: 'TCP', port: 3478 }],
      },
      expectedPort: 3478,
    },
    {
      name: 'approved machine-ingress source with all ports',
      rule: {
        from: [
          {
            podSelector: {
              matchLabels: {
                'app.kubernetes.io/name': 'machine-ingress-tcp-gateway',
                'app.kubernetes.io/part-of': 'veyviz-hub',
              },
            },
          },
        ],
      },
      expectedPort: 3478,
      expectedIssue: /must name each approved TURN TCP port explicitly/u,
    },
    {
      name: 'approved machine-ingress source with all TCP ports',
      rule: {
        from: [
          {
            podSelector: {
              matchLabels: {
                'app.kubernetes.io/name': 'machine-ingress-tcp-gateway',
                'app.kubernetes.io/part-of': 'veyviz-hub',
              },
            },
          },
        ],
        ports: [{ protocol: 'TCP' }],
      },
      expectedPort: 3478,
      expectedIssue: /must name each approved TURN TCP port explicitly/u,
    },
    {
      name: 'approved machine-ingress source with a TCP range',
      rule: {
        from: [
          {
            podSelector: {
              matchLabels: {
                'app.kubernetes.io/name': 'machine-ingress-tcp-gateway',
                'app.kubernetes.io/part-of': 'veyviz-hub',
              },
            },
          },
        ],
        ports: [{ protocol: 'TCP', port: 3478, endPort: 5349 }],
      },
      expectedPort: 3478,
      expectedIssue: /must name TURN TCP 3478 and 5349 individually/u,
    },
  ];
  for (const unsafe of unsafeTurnTcpRules) {
    const mutatedDocuments = structuredClone(documents);
    const mutatedTurnIngress = mutatedDocuments.find(
      (document) =>
        document?.kind === 'NetworkPolicy' &&
        document?.metadata?.name === 'live-video-turn-ingress',
    );
    mutatedTurnIngress.spec.ingress.push(unsafe.rule);
    assert.match(
      analyzeRenderedManifests(
        mutatedDocuments.map((document) => yaml.dump(document)).join('---\n'),
      ).issues.join('\n'),
      unsafe.expectedIssue ??
        new RegExp(
          `not approved for TURN TCP ${unsafe.expectedPort}|allows TURN TCP ${unsafe.expectedPort} from every source`,
          'u',
        ),
      unsafe.name,
    );
  }

  const standaloneDocuments = structuredClone(documents);
  standaloneDocuments.push({
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: 'turn-tcp' },
    spec: { type: 'LoadBalancer', ports: [{ name: 'turn-tcp', protocol: 'TCP', port: 3478 }] },
  });
  const standaloneTurnIngress = standaloneDocuments.find(
    (document) =>
      document?.kind === 'NetworkPolicy' && document?.metadata?.name === 'live-video-turn-ingress',
  );
  standaloneTurnIngress.spec.ingress.push({
    from: [{ ipBlock: { cidr: '0.0.0.0/0' } }],
  });
  assert.match(
    analyzeRenderedManifests(
      standaloneDocuments.map((document) => yaml.dump(document)).join('---\n'),
    ).issues.join('\n'),
    /must name each approved TURN TCP port explicitly/u,
    'approved standalone public owner with all ports',
  );
});

test('runtime bundle gates forensics migration hook behind explicit migration flag', () => {
  const bundle = renderBundle([
    {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: {
        name: 'forensics-migrate',
        labels: {
          'veyviz.io/service-pack': 'forensics-migrate',
        },
      },
      spec: {
        template: {
          spec: {
            serviceAccountName: 'forensics-service',
            restartPolicy: 'Never',
            containers: [
              { name: 'forensics-migrate', image: 'forensics-service:phase-1-scaffold' },
            ],
          },
        },
      },
    },
  ]);

  assert.match(bundle, /Values\.runtime\.forensicsRunMigrations/);
  assert.match(bundle, /"servicePack" "forensics-migrate"/);
  assert.match(bundle, /kind: Job/);
});

test('device identity authority migration supports safe schema-only pre-install and pre-upgrade execution', () => {
  const template = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/device-identity-authority-migration.yaml',
    'utf8',
  );
  const prodValues = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
  );
  const terraformValues = JSON.parse(
    fs.readFileSync('deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json', 'utf8'),
  );

  assert.equal(prodValues.deviceIdentityMigration.enabled, true);
  assert.equal(prodValues.deviceIdentityMigration.schemaOnly, true);
  assert.equal(
    prodValues.deviceIdentityMigration.nonce,
    'device-identity-runtime-projection-outbox-20260713',
  );
  assert.match(template, /pre-install,pre-upgrade/);
  assert.match(template, /deviceIdentityMigration\.schemaOnly/);
  assert.match(template, /apply-device-identity-schema\.js/);
  assert.match(template, /--mode dry-run[\s\S]*--mode apply/);
  assert.match(template, /SOURCE_MONGO_URI_FILE=\/tmp\/topology-mongo-uri/);
  assert.match(template, /SOURCE_MONGO_URI_FILE=\/run\/secrets\/veyviz\/TOPOLOGY_MONGO_URI/);
  assert.match(template, /serviceAccountName: device-identity-migration/);
  assert.match(template, /topology-mongo-uri/);
  assert.match(template, /device-identity-db-url/);
  assert.ok(terraformValues.workload_service_accounts.includes('device-identity-migration'));
  assert.ok(
    terraformValues.cloud_sql_client_service_accounts.includes('device-identity-migration'),
  );
  assert.deepEqual(
    terraformValues.secret_access_bindings[
      'vevyiz-tenants-premium-cell-device-identity-db-url'
    ].sort(),
    ['device-identity-migration', 'device-identity-service'],
  );
  assert.ok(
    terraformValues.secret_access_bindings[
      'vevyiz-tenants-premium-cell-topology-mongo-uri'
    ].includes('device-identity-migration'),
  );
});

test('runtime bundle rewrites WIF annotations and removes scaffold template annotations', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'v1',
      kind: 'ServiceAccount',
      metadata: {
        name: 'web',
        annotations: {
          'iam.gke.io/gcp-service-account':
            'veyviz-env-cell-web@project-id.iam.gserviceaccount.com',
          'workload-identity.veyviz.com/template':
            'veyviz-<env>-<cell-or-tier>-web@<project-id>.iam.gserviceaccount.com',
        },
      },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'web' },
      spec: {
        template: {
          spec: {
            serviceAccountName: 'web',
            containers: [{ name: 'web', image: 'web:phase-1-scaffold' }],
          },
        },
      },
    },
  ]);

  assert.equal(
    documents[0].metadata.annotations['iam.gke.io/gcp-service-account'],
    '{{ include "veyviz-hub.gsaEmail" (dict "root" . "name" "web") }}',
  );
  assert.equal(
    documents[0].metadata.annotations['workload-identity.veyviz.com/template'],
    undefined,
  );
});

test('runtime bundle removes unused service accounts, unused secret syncs, and deferred ingest scaffold resources', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'v1',
      kind: 'ServiceAccount',
      metadata: {
        name: 'unused',
        annotations: { 'iam.gke.io/gcp-service-account': 'placeholder' },
      },
    },
    {
      apiVersion: 'external-secrets.io/v1',
      kind: 'ExternalSecret',
      metadata: { name: 'unused-secret-sync' },
      spec: {
        target: { name: 'unused-runtime-secrets' },
      },
    },
    {
      apiVersion: 'external-secrets.io/v1',
      kind: 'ExternalSecret',
      metadata: { name: 'web-secret-sync' },
      spec: {
        target: { name: 'web-runtime-secrets' },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'ingest-api' },
      spec: { ports: [{ port: 8080 }] },
    },
    {
      apiVersion: 'v1',
      kind: 'ServiceAccount',
      metadata: { name: 'web', annotations: { 'iam.gke.io/gcp-service-account': 'placeholder' } },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'web' },
      spec: {
        template: {
          spec: {
            serviceAccountName: 'web',
            containers: [
              {
                name: 'web',
                image: 'web:phase-1-scaffold',
                env: [
                  {
                    name: 'NEXTAUTH_SECRET',
                    valueFrom: {
                      secretKeyRef: {
                        name: 'web-runtime-secrets',
                        key: 'NEXTAUTH_SECRET',
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    },
  ]);

  assert.deepEqual(
    documents.map((document) => `${document.kind}/${document.metadata.name}`),
    ['ServiceAccount/web', 'Deployment/web'],
  );
});

test('runtime bundle annotates workloads with ConfigMap dependency checksums', () => {
  const documents = filterRuntimeDocuments([
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'mediamtx-config' },
      data: {
        'mediamtx.yml': 'api: yes\napiAddress: :9997\n',
      },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'mediamtx' },
      spec: {
        template: {
          spec: {
            serviceAccountName: 'mediamtx',
            containers: [
              {
                name: 'mediamtx',
                image: 'bluenviron/mediamtx:1.15.5',
                envFrom: [{ configMapRef: { name: 'mediamtx-config' } }],
              },
            ],
            volumes: [{ name: 'config', configMap: { name: 'mediamtx-config' } }],
          },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'ServiceAccount',
      metadata: { name: 'mediamtx' },
    },
  ]);

  const deployment = documents.find(
    (document) => document.kind === 'Deployment' && document.metadata.name === 'mediamtx',
  );
  const checksum =
    deployment.spec.template.metadata.annotations['checksum.veyviz.com/configmap-mediamtx-config'];
  assert.match(checksum, /^sha256:[a-f0-9]{64}$/);
});

test('runtime placeholders become Helm value lookups', () => {
  const rendered = materializeRuntimePlaceholders(
    [
      '  MONGO_HOST: <topology-mongodb-host>',
      '  KC_DB_URL: jdbc:postgresql://<keycloak-postgres-host>:<keycloak-postgres-port>/<keycloak-postgres-database>',
      '  KEYCLOAK_ALLOWED_TENANTS: <keycloak-allowed-tenants-overlay>',
      '  VV_TENANT_MENU_CONFIG_JSON: <tenant-menu-config-json>',
      '  TENANT_DISCOVERY_CONFIG_JSON: <tenant-discovery-config-json>',
      '  TENANT_WORKSPACE_CATALOG_JSON: <tenant-workspace-catalog-json>',
      '  RTSP_PUBLISH_PUBLIC_BASE: <rtsp-publish-public-base>',
      '  CONNECTOR_MQTT_PUBLIC_URL: <connector-mqtt-public-url>',
      '  INGEST_API_BASE: <tenant-ingest-api-base>',
      '  CONNECTOR_API_BASE: <tenant-connector-api-base>',
      '  CONNECTOR_BOOTSTRAP_BASE: <tenant-connector-bootstrap-base>',
      '  INGEST_BOOTSTRAP_BASE: <tenant-ingest-bootstrap-base>',
    ].join('\n'),
  );

  assert.match(
    rendered,
    /runtimeValue" \(dict "root" \. "name" "topology-mongodb-host"\) \| quote/,
  );
  assert.match(rendered, /runtimeValue" \(dict "root" \. "name" "keycloak-postgres-host"\)/);
  assert.match(rendered, /runtimeValue" \(dict "root" \. "name" "keycloak-postgres-port"\)/);
  assert.match(rendered, /runtimeValue" \(dict "root" \. "name" "keycloak-postgres-database"\)/);
  assert.match(rendered, /veyviz-hub\.allowedTenants" \. \| quote/);
  assert.match(rendered, /veyviz-hub\.tenantMenuConfigJson" \. \| quote/);
  assert.match(rendered, /veyviz-hub\.tenantDiscoveryConfigJson" \. \| quote/);
  assert.match(rendered, /veyviz-hub\.tenantWorkspaceCatalogJson" \. \| quote/);
  assert.match(rendered, /veyviz-hub\.machineIngressRtspPublicBase" \. \| quote/);
  assert.match(rendered, /veyviz-hub\.machineIngressMqttPublicUrl" \. \| quote/);
  assert.match(
    rendered,
    /INGEST_API_BASE: \{\{ printf "https:\/\/%s\/ingest-api" \.Values\.tenant\.domains\.ingest/,
  );
  assert.match(
    rendered,
    /CONNECTOR_API_BASE: \{\{ printf "https:\/\/%s\/connector-api" \.Values\.tenant\.domains\.ingest/,
  );
  assert.match(
    rendered,
    /CONNECTOR_BOOTSTRAP_BASE: \{\{ printf "https:\/\/%s\/connector-bootstrap" \.Values\.tenant\.domains\.ingest/,
  );
  assert.match(
    rendered,
    /INGEST_BOOTSTRAP_BASE: \{\{ printf "https:\/\/%s\/ingest-bootstrap" \.Values\.tenant\.domains\.ingest/,
  );
});

test('staging derives ingest URLs and targeted rollouts from its declared ingest domain', () => {
  const staging = renderHelmChart({ staging: true });
  const canary = renderHelmChart({
    staging: true,
    set: ['tenant.domains.ingest=ingest-canary.veyviz.com'],
  });

  const config = (documents, name) =>
    documents.find(
      (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === name,
    );
  const deployment = (documents, name) =>
    documents.find(
      (document) => document?.kind === 'Deployment' && document?.metadata?.name === name,
    );

  assert.equal(
    config(staging, 'api-gateway-alerts-config')?.data?.INGEST_API_BASE,
    'https://ingest-staging.veyviz.com/ingest-api',
  );
  assert.deepEqual(
    {
      INGEST_API_BASE: config(staging, 'api-gateway-core-config')?.data?.INGEST_API_BASE,
      CONNECTOR_API_BASE: config(staging, 'api-gateway-core-config')?.data?.CONNECTOR_API_BASE,
      CONNECTOR_BOOTSTRAP_BASE: config(staging, 'api-gateway-core-config')?.data
        ?.CONNECTOR_BOOTSTRAP_BASE,
    },
    {
      INGEST_API_BASE: 'https://ingest-staging.veyviz.com/ingest-api',
      CONNECTOR_API_BASE: 'https://ingest-staging.veyviz.com/connector-api',
      CONNECTOR_BOOTSTRAP_BASE: 'https://ingest-staging.veyviz.com/connector-bootstrap',
    },
  );
  assert.deepEqual(
    {
      INGEST_API_BASE: config(staging, 'device-identity-config')?.data?.INGEST_API_BASE,
      INGEST_BOOTSTRAP_BASE: config(staging, 'device-identity-config')?.data?.INGEST_BOOTSTRAP_BASE,
    },
    {
      INGEST_API_BASE: 'https://ingest-staging.veyviz.com/ingest-api',
      INGEST_BOOTSTRAP_BASE: 'https://ingest-staging.veyviz.com/ingest-bootstrap',
    },
  );

  const checksumKey = 'checksum.veyviz.com/tenant-ingest-domain';
  for (const name of ['api-gateway-alerts', 'api-gateway-core', 'device-identity-service']) {
    const before = deployment(staging, name)?.spec?.template?.metadata?.annotations?.[checksumKey];
    const after = deployment(canary, name)?.spec?.template?.metadata?.annotations?.[checksumKey];
    assert.match(before ?? '', /^[a-f0-9]{64}$/u, `${name} must hash the ingest domain`);
    assert.notEqual(after, before, `${name} must roll when the ingest domain changes`);
  }
  assert.equal(
    deployment(staging, 'web')?.spec?.template?.metadata?.annotations?.[checksumKey],
    undefined,
    'unrelated workloads must not roll for an ingest-domain-only change',
  );
});

test('chart validator rejects config-only Helm output', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: tenant-contract
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /renders no Deployment/);
});

test('chart validator rejects non-digest images when production digest mode is required', () => {
  const result = analyzeRenderedManifests(
    `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web:phase-1-scaffold
`,
    { requireDigests: true },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /requires @sha256 images/);
});

test('chart validator rejects unresolved runtime placeholders when strict mode is required', () => {
  const result = analyzeRenderedManifests(
    `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  annotations:
    iam.gke.io/gcp-service-account: web-<env>@<project-id>.iam.gserviceaccount.com
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`,
    { rejectPlaceholders: true },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /unresolved placeholders/);
  assert.deepEqual(result.placeholders, ['<env>', '<project-id>']);
});

test('chart validator rejects the Terraform output sentinel in strict mode', () => {
  const result = analyzeRenderedManifests(
    `
apiVersion: v1
kind: ConfigMap
metadata:
  name: media-runtime
data:
  turn-external-ip: TERRAFORM_OUTPUT_REQUIRED
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`,
    { rejectPlaceholders: true },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /unresolved placeholders/);
  assert.deepEqual(result.placeholders, ['TERRAFORM_OUTPUT_REQUIRED']);
});

test('chart validator rejects api-gateway-core without day-one product route groups', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,topology
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /analytics/);
  assert.match(result.issues.join('\n'), /reports/);
});

test('chart validator requires operations-ledger owner workload when API Gateway targets ledger routes', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  MQTT_BRIDGE_INTERNAL_BASE: http://mqtt-bridge:4000
  CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS: "1000"
  CAMERA_STREAM_POLICY_BACKGROUND_RETRIES: "30"
  CAMERA_STREAM_POLICY_BACKGROUND_RETRY_DELAY_MS: "1000"
  CAMERA_STREAM_POLICY_BACKGROUND_TIMEOUT_MS: "5000"
  OPERATIONS_LEDGER_SERVICE_HOST: operations-ledger-service
  OPERATIONS_LEDGER_SERVICE_PORT: "7001"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /operations-ledger-service Deployment/);
  assert.match(result.issues.join('\n'), /operations-ledger-service Service/);
});

test('chart validator requires Helm-owned media proof publisher when enabled', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  MEDIA_PROOF_PUBLISHER_ENABLED: "true"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /requires media-proof-publisher Deployment/);
});

test('chart validator rejects media proof publisher Deployment when API Gateway flag is not enabled', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  MEDIA_PROOF_PUBLISHER_ENABLED: "false"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: media-proof-publisher
spec:
  template:
    spec:
      serviceAccountName: live-transcoder
      containers:
        - name: media-proof-publisher
          image: live-transcoder@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /MEDIA_PROOF_PUBLISHER_ENABLED=true/);
});

test('chart validator accepts media proof publisher using live-video token contract', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  MEDIA_PROOF_PUBLISHER_ENABLED: "true"
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: media-proof-publisher
data:
  media-proof-publisher.py: "print('ok')"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: media-proof-publisher
spec:
  template:
    metadata:
      labels:
        veyviz.io/service-pack: live-video
    spec:
      serviceAccountName: live-transcoder
      containers:
        - name: media-proof-publisher
          image: live-transcoder@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: INTERNAL_SERVICE_TOKEN_FILE
              value: /run/secrets/veyviz/live-video/INTERNAL_SERVICE_TOKEN
            - name: MEDIA_PROOF_TICKET_URL
              value: http://api-gateway-core:3001/api/internal/media-proof/publish-tickets
            - name: MEDIA_PROOF_VARIANTS
              value: sd,hd_source
      volumes:
        - name: secret-manager-csi
          csi:
            volumeAttributes:
              secretProviderClass: live-video-secret-manager-placeholder
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.issues.filter((issue) => issue.includes('media-proof-publisher')).length, 0);
});

test('chart validator rejects split internal RPC tokens for shared API callers', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: analytics-service
spec:
  template:
    spec:
      containers:
        - name: analytics-service
          image: analytics-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: analytics-service-secret-manager-placeholder
spec:
  provider: gcp
  parameters:
    secrets: |
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-analytics-internal-service-token/versions/latest"
        path: "INTERNAL_SERVICE_TOKEN"
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /must mount -api-internal-service-token\/versions/);
});

test('chart validator accepts separate MQTT Bridge inbound caller and outbound telemetry tokens', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mqtt-bridge
spec:
  template:
    spec:
      containers:
        - name: mqtt-bridge
          image: mqtt-bridge@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE
              value: /run/secrets/veyviz/mqtt-bridge-callers/INTERNAL_SERVICE_TOKEN
            - name: INTERNAL_SERVICE_TOKEN_FILE
              value: /run/secrets/veyviz/live-video/INTERNAL_SERVICE_TOKEN
          volumeMounts:
            - name: mqtt-bridge-inbound-token
              mountPath: /run/secrets/veyviz/mqtt-bridge-callers
              readOnly: true
            - name: secret-manager-csi
              mountPath: /run/secrets/veyviz/live-video
              readOnly: true
      volumes:
        - name: mqtt-bridge-inbound-token
          csi:
            volumeAttributes:
              secretProviderClass: mqtt-bridge-inbound-secret-manager-placeholder
        - name: secret-manager-csi
          csi:
            volumeAttributes:
              secretProviderClass: live-video-secret-manager-placeholder
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: mqtt-bridge-inbound-secret-manager-placeholder
spec:
  provider: gcp
  parameters:
    secrets: |
      - resourceName: projects/example/secrets/veyviz-prod-premium-cell-api-internal-service-token/versions/latest
        path: INTERNAL_SERVICE_TOKEN
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: live-video-secret-manager-placeholder
spec:
  provider: gcp
  parameters:
    secrets: |
      - resourceName: projects/example/secrets/veyviz-prod-premium-cell-live-video-internal-service-token/versions/latest
        path: INTERNAL_SERVICE_TOKEN
`);
  assert.equal(
    result.issues.some((issue) => issue.includes('mqtt-bridge must')),
    false,
  );
});

test('chart validator rejects MQTT Bridge without a separate inbound caller token', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mqtt-bridge
spec:
  template:
    spec:
      containers:
        - name: mqtt-bridge
          image: mqtt-bridge@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: INTERNAL_SERVICE_TOKEN_FILE
              value: /run/secrets/veyviz/live-video/INTERNAL_SERVICE_TOKEN
          volumeMounts:
            - name: secret-manager-csi
              mountPath: /run/secrets/veyviz/live-video
              readOnly: true
      volumes:
        - name: secret-manager-csi
          csi:
            volumeAttributes:
              secretProviderClass: live-video-secret-manager-placeholder
`);
  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /mqtt-bridge must mount the shared API internal token/);
});
test('chart validator rejects MQTT Bridge heartbeat auth wired to the API token', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mqtt-bridge
spec:
  template:
    spec:
      containers:
        - name: mqtt-bridge
          image: mqtt-bridge@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: INTERNAL_SERVICE_TOKEN_FILE
              value: /run/secrets/veyviz/mqtt-bridge-internal/INTERNAL_SERVICE_TOKEN
          volumeMounts:
            - name: mqtt-bridge-internal-token
              mountPath: /run/secrets/veyviz/mqtt-bridge-internal
              readOnly: true
      volumes:
        - name: mqtt-bridge-internal-token
          csi:
            volumeAttributes:
              secretProviderClass: mqtt-bridge-secret-manager-placeholder
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: mqtt-bridge-secret-manager-placeholder
spec:
  provider: gcp
  parameters:
    secrets: |
      - resourceName: projects/example/secrets/veyviz-prod-premium-cell-api-internal-service-token/versions/latest
        path: INTERNAL_SERVICE_TOKEN
`);
  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /mqtt-bridge must use the live-video internal token/);
});

test('chart validator accepts the dedicated live-video internal RPC token', () => {
  const result = analyzeRenderedManifests(`
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: live-video-secret-manager-placeholder
spec:
  provider: gcp
  parameters:
    secrets: |
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-live-video-internal-service-token/versions/latest"
        path: "INTERNAL_SERVICE_TOKEN"
`);

  assert.equal(
    result.issues.some((issue) =>
      issue.includes('live-video-secret-manager-placeholder must mount'),
    ),
    false,
  );
});

test('chart validator rejects mismatched forensics service JWT claims between gateway and service', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  MQTT_BRIDGE_INTERNAL_BASE: http://mqtt-bridge:4000
  CAMERA_STREAM_POLICY_PUBLISH_RETRIES: "1"
  CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS: "1000"
  CAMERA_STREAM_POLICY_BACKGROUND_RETRIES: "30"
  CAMERA_STREAM_POLICY_BACKGROUND_RETRY_DELAY_MS: "1000"
  CAMERA_STREAM_POLICY_BACKGROUND_TIMEOUT_MS: "5000"
  FORENSICS_SERVICE_JWT_AUDIENCE: veyviz-forensics-service
  FORENSICS_SERVICE_JWT_ISSUER: veyviz-api-gateway
  FORENSICS_SERVICE_JWT_SUBJECT: api-gateway
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: forensics-service-config
data:
  FORENSICS_SERVICE_JWT_AUDIENCE: veyviz-forensics-service
  FORENSICS_SERVICE_JWT_ISSUER: api-gateway-core
  FORENSICS_SERVICE_JWT_SUBJECT: api-gateway
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /api-gateway-core-config FORENSICS_SERVICE_JWT_ISSUER must match forensics-service-config/,
  );
});

test('chart validator rejects topology-service without durable device CA wiring', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: topology-service
spec:
  template:
    spec:
      containers:
        - name: topology-service
          image: topology-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: SERVICE_CLIENT_CA_CERT_PATH
              value: /run/secrets/veyviz/SERVICE_CLIENT_CA_CERT
            - name: SERVICE_CLIENT_CA_KEY_PATH
              value: /run/secrets/veyviz/SERVICE_CLIENT_CA_PRIVATE_KEY
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: topology-service-secret-manager-owner-v2
spec:
  provider: gcp
  parameters:
    secrets: |
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-api-internal-service-token/versions/latest"
        path: "INTERNAL_SERVICE_TOKEN"
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-topology-service-client-ca-cert/versions/latest"
        path: "SERVICE_CLIENT_CA_CERT"
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-topology-service-client-ca-private-key/versions/latest"
        path: "SERVICE_CLIENT_CA_PRIVATE_KEY"
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /DEVICE_CA_CERT_PATH/);
  assert.match(result.issues.join('\n'), /DEVICE_CA_KEY_PATH/);
  assert.match(result.issues.join('\n'), /live-video-device-ca-cert/);
  assert.match(result.issues.join('\n'), /live-video-device-ca-private-key/);
});

test('chart validator accepts topology-service durable device CA wiring', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: topology-service
spec:
  template:
    spec:
      containers:
        - name: topology-service
          image: topology-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: DEVICE_CA_CERT_PATH
              value: /run/secrets/veyviz/DEVICE_CA_CERT
            - name: DEVICE_CA_KEY_PATH
              value: /run/secrets/veyviz/DEVICE_CA_PRIVATE_KEY
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: topology-service-secret-manager-owner-v2
spec:
  provider: gcp
  parameters:
    secrets: |
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-api-internal-service-token/versions/latest"
        path: "INTERNAL_SERVICE_TOKEN"
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-live-video-device-ca-cert/versions/latest"
        path: "DEVICE_CA_CERT"
      - resourceName: "projects/example/secrets/veyviz-prod-premium-cell-live-video-device-ca-private-key/versions/latest"
        path: "DEVICE_CA_PRIVATE_KEY"
`);

  assert.equal(result.valid, true, result.issues.join('\n'));
});

test('chart validator rejects alerts gateway without topology-service network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-alerts
spec:
  template:
    spec:
      containers:
        - name: api-gateway-alerts
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-alerts
      ports:
        - protocol: TCP
          port: 8080
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /api-gateway-alerts.*topology-service.*7001/);
});

test('chart validator rejects Alerts Gateway without Device Identity certificate-status access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector: { matchLabels: { veyviz.io/service-pack: platform-core } }
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-alerts
      ports:
        - { protocol: TCP, port: 7001 }
`);
  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /api-gateway-alerts.*device-identity-service.*7012/);
});

test('chart validator rejects Device Identity without topology inventory network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: device-identity-service
      ports:
        - protocol: TCP
          port: 7012
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /device-identity-service.*topology-service.*7001/);
});

test('chart validator rejects Topology without Device Identity snapshot network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: topology-service
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /topology-service.*device-identity-service.*7012/);
});

test('chart validator rejects Device Identity without IAM runtime authorization access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: iam-service-boundary
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/name: iam-service
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: device-identity-service
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /device-identity-service.*iam-service.*7013/);
});

test('chart validator rejects IAM without authoritative topology camera references', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: iam-service
      ports:
        - protocol: TCP
          port: 7013
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /iam-service.*topology-service.*7001/);
});

test('chart validator rejects native LPR without analytics summary-fact transport', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: analytics-ingress-boundary
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/name: analytics-service
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-core
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /lpr-service.*analytics-service.*7001/);
});

test('chart validator rejects analytics without topology-service discovery config', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: analytics-service-config
data:
  ALERTS_SERVICE_HOST: alerts-service
  ALERTS_SERVICE_PORT: "7001"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: analytics-service
spec:
  template:
    spec:
      containers:
        - name: analytics-service
          image: analytics-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /analytics-service-config.*TOPOLOGY_SERVICE_HOST/);
  assert.match(result.issues.join('\n'), /analytics-service-config.*TOPOLOGY_SERVICE_PORT/);
  assert.match(result.issues.join('\n'), /analytics-service-config.*TOPOLOGY_SERVICE_TLS_ENABLED/);
  assert.match(result.issues.join('\n'), /analytics-service-config.*ALERTS_SERVICE_TLS_ENABLED/);
  assert.match(result.issues.join('\n'), /analytics-service-config.*LPR_SERVICE_AUTHORITY_ENABLED/);
  assert.match(result.issues.join('\n'), /analytics-service-config.*LPR_SERVICE_HOST/);
  assert.match(result.issues.join('\n'), /analytics-service-config.*LPR_SERVICE_PORT/);
  assert.match(result.issues.join('\n'), /analytics-service-config.*LPR_SERVICE_TLS_ENABLED/);
  assert.match(
    result.issues.join('\n'),
    /analytics-service-config.*OPERATIONS_LEDGER_SERVICE_HOST/,
  );
  assert.match(
    result.issues.join('\n'),
    /analytics-service-config.*OPERATIONS_LEDGER_SERVICE_PORT/,
  );
  assert.match(
    result.issues.join('\n'),
    /analytics-service-config.*OPERATIONS_LEDGER_SERVICE_TLS_ENABLED/,
  );
});

test('chart validator rejects analytics without operations-ledger discovery config', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: analytics-service-config
data:
  TOPOLOGY_SERVICE_HOST: topology-service
  TOPOLOGY_SERVICE_PORT: "7001"
  TOPOLOGY_SERVICE_TLS_ENABLED: "false"
  ALERTS_SERVICE_TLS_ENABLED: "false"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: analytics-service
spec:
  template:
    spec:
      containers:
        - name: analytics-service
          image: analytics-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: TOPOLOGY_SERVICE_HOST
              valueFrom:
                configMapKeyRef:
                  name: analytics-service-config
                  key: TOPOLOGY_SERVICE_HOST
            - name: TOPOLOGY_SERVICE_PORT
              valueFrom:
                configMapKeyRef:
                  name: analytics-service-config
                  key: TOPOLOGY_SERVICE_PORT
`);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /analytics-service-config.*OPERATIONS_LEDGER_SERVICE_HOST/,
  );
  assert.match(
    result.issues.join('\n'),
    /analytics-service-config.*OPERATIONS_LEDGER_SERVICE_PORT/,
  );
  assert.match(
    result.issues.join('\n'),
    /analytics-service-config.*OPERATIONS_LEDGER_SERVICE_TLS_ENABLED/,
  );
});

test('chart validator rejects analytics without topology-service network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: analytics-service
spec:
  template:
    spec:
      containers:
        - name: analytics-service
          image: analytics-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-core
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /analytics-service.*topology-service.*7001/);
});

test('chart validator rejects alerts without topology-service network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-alerts
      ports:
        - protocol: TCP
          port: 7001
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: analytics-service
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /alerts-service.*topology-service.*7001/);
});

test('chart validator rejects analytics without alerts-service network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: analytics-service
spec:
  template:
    spec:
      containers:
        - name: analytics-service
          image: analytics-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: alerts-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: alerts
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-core
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /analytics-service.*alerts-service.*7001/);
});

test('chart validator rejects ClamAV upload scanning without scan client ingress', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: clamav
spec:
  template:
    spec:
      containers:
        - name: clamav
          image: clamav@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: watchlist-service-config
data:
  CLAMAV_HOST: clamav
  CLAMAV_PORT: "3310"
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: reports-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: reports
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-core
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /watchlist-service.*ClamAV.*3310/);
});

test('chart validator rejects operations ledger without analytics-service network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: analytics-ingress-boundary
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/component: analytics
      app.kubernetes.io/name: analytics-service
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-core
      ports:
        - protocol: TCP
          port: 7001
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: alerts-service
      ports:
        - protocol: TCP
          port: 7001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /operations-ledger-service.*analytics-service.*7001/);
});

test('chart validator rejects analytics topology discovery that is only envFrom', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: analytics-service-config
data:
  TOPOLOGY_SERVICE_HOST: topology-service
  TOPOLOGY_SERVICE_PORT: "7001"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: analytics-service
spec:
  template:
    spec:
      containers:
        - name: analytics-service
          image: analytics-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          envFrom:
            - configMapRef:
                name: analytics-service-config
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /analytics-service.*explicit env.*TOPOLOGY_SERVICE_HOST/);
  assert.match(result.issues.join('\n'), /analytics-service.*explicit env.*TOPOLOGY_SERVICE_PORT/);
});

test('chart validator rejects alerts topology discovery that is only envFrom', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: alerts-service-config
data:
  TOPOLOGY_SERVICE_HOST: topology-service
  TOPOLOGY_SERVICE_PORT: "7001"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: alerts-service
spec:
  template:
    spec:
      containers:
        - name: alerts-service
          image: alerts-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          envFrom:
            - configMapRef:
                name: alerts-service-config
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /alerts-service.*explicit env.*TOPOLOGY_SERVICE_HOST/);
  assert.match(result.issues.join('\n'), /alerts-service.*explicit env.*TOPOLOGY_SERVICE_PORT/);
});

test('chart validator rejects topology-service config without service-owned Mongo DB', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: topology-service-config
data:
  MONGO_DB: veyviz_prod_topology
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: topology-service
spec:
  template:
    spec:
      containers:
        - name: topology-service
          image: topology-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /topology-service-config.*TOPOLOGY_MONGO_DB/);
});

test('chart validator rejects API Gateway without MediaMTX control API network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: live-video-egress-boundary
spec:
  egress:
    - to:
        - ipBlock:
            cidr: 34.14.194.77/32
      ports:
        - port: 3478
          protocol: TCP
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: live-video-private-first-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: live-video
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-core
      ports:
        - protocol: TCP
          port: 5000
        - protocol: TCP
          port: 4000
        - protocol: TCP
          port: 8889
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /api-gateway-core.*MediaMTX.*9997/);
});

test('chart validator rejects incomplete Runtime Config stream-policy owner wiring', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  RUNTIME_CONFIG_OWNER_BASE_URL: http://topology-service:7001
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: runtime-config-controller
spec:
  template:
    spec:
      containers:
        - name: runtime-config-controller
          image: runtime-config-controller@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env: []
`);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /route camera stream-policy writes to Runtime Config owner/,
  );
  assert.match(result.issues.join('\n'), /RUNTIME_CONFIG_INTERNAL_TOKEN_FILE/);
  assert.match(result.issues.join('\n'), /AI_REDIS_URL_FILE/);
  assert.match(result.issues.join('\n'), /MQTT_BRIDGE_INTERNAL_BASE/);
  assert.match(result.issues.join('\n'), /MQTT_BRIDGE_INTERNAL_TOKEN_FILE/);
});

test('chart validator rejects mqtt-bridge without Keycloak service credentials', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: mqtt-bridge-config
data:
  MQTT_BRIDGE_HOST: "0.0.0.0"
  MQTT_BRIDGE_PORT: "4000"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mqtt-bridge
spec:
  template:
    spec:
      containers:
        - name: mqtt-bridge
          image: mqtt-bridge@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /KEYCLOAK_BASE_URL/);
  assert.match(result.issues.join('\n'), /KEYCLOAK_REALM/);
  assert.match(result.issues.join('\n'), /BRIDGE_CLIENT_ID=hub-bridge/);
  assert.match(result.issues.join('\n'), /BRIDGE_CLIENT_SECRET.*KEYCLOAK_CLIENT_SECRET_BRIDGE/);
});

test('chart validator rejects mqtt-bridge without Keycloak token network path', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: mqtt-bridge-config
data:
  KEYCLOAK_BASE_URL: http://keycloak:8080/keycloak
  KEYCLOAK_REALM: veyviz-prod
  BRIDGE_CLIENT_ID: hub-bridge
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mqtt-bridge
spec:
  template:
    spec:
      containers:
        - name: mqtt-bridge
          image: mqtt-bridge@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: BRIDGE_CLIENT_SECRET
              valueFrom:
                secretKeyRef:
                  name: keycloak-runtime-secrets
                  key: KEYCLOAK_CLIENT_SECRET_BRIDGE
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /mqtt-bridge to reach keycloak on TCP 8080/);
});

test('chart validator rejects mqtt-bridge stale Keycloak TLS service URL', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: mqtt-bridge-config
data:
  KEYCLOAK_BASE_URL: https://keycloak:8443/keycloak
  KEYCLOAK_REALM: veyviz-prod
  BRIDGE_CLIENT_ID: hub-bridge
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mqtt-bridge
spec:
  template:
    spec:
      containers:
        - name: mqtt-bridge
          image: mqtt-bridge@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: BRIDGE_CLIENT_SECRET
              valueFrom:
                secretKeyRef:
                  name: keycloak-runtime-secrets
                  key: KEYCLOAK_CLIENT_SECRET_BRIDGE
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-keycloak-token-ingress-from-mqtt-bridge
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/name: keycloak
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: mqtt-bridge
              app.kubernetes.io/component: live-video
      ports:
        - protocol: TCP
          port: 8080
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /KEYCLOAK_BASE_URL=http:\/\/keycloak:8080\/keycloak/);
});

test('chart validator rejects live browser WHEP without web network access', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: live-video-private-first-boundary
spec:
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: api-gateway-core
      ports:
        - protocol: TCP
          port: 4000
        - protocol: TCP
          port: 9997
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /web.*MediaMTX WHEP.*8889/);
});

test('chart validator rejects MediaMTX control API without auth exclusion', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: mediamtx-config
data:
  mediamtx.yml: |-
    api: yes
    apiAddress: :9997
    authMethod: http
    authHTTPAddress: http://api-gateway-core:3001/api/internal/rtsp-auth/mediamtx
    paths:
      all_others:
        source: publisher
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /mediamtx-config.*authHTTPExclude.*action: api/);
});

test('chart validator does not require internal live-video read CIDRs', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: mediamtx-config
data:
  mediamtx.yml: |-
    api: yes
    apiAddress: :9997
    authMethod: http
    authHTTPAddress: http://api-gateway-core:3001/api/internal/rtsp-auth/mediamtx
    authHTTPExclude:
      - action: api
    protocols: [tcp]
    paths:
      all_others:
        source: publisher
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    metadata:
      annotations:
        checksum.veyviz.com/configmap-mediamtx-config: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.doesNotMatch(result.issues.join('\n'), /MEDIA_MTX_INTERNAL_READ_CIDRS/);
});

test('chart validator rejects MediaMTX WebRTC without TURN-only relay wiring', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: mediamtx-config
data:
  mediamtx.yml: |-
    api: yes
    apiAddress: :9997
    authMethod: http
    authHTTPAddress: http://api-gateway-core:3001/api/internal/rtsp-auth/mediamtx
    authHTTPExclude:
      - action: api
    protocols: [tcp]
    webrtc: yes
    webrtcAddress: :8889
    paths:
      all_others:
        source: publisher
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    metadata:
      annotations:
        checksum.veyviz.com/configmap-mediamtx-config: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /webrtcLocalUDPAddress: ''/);
  assert.match(result.issues.join('\n'), /webrtcLocalTCPAddress: ''/);
  // Pack B split the public TURN URL from the internal MediaMTX-to-coturn URL, so
  // this issue no longer restates the env var name; it states the rule the value
  // has to satisfy. The check still keys on MTX_WEBRTCICESERVERS2_0_URL, and the
  // assertion below still pins that env var family by name.
  assert.match(
    result.issues.join('\n'),
    /MediaMTX TURN URL must use the internal Kubernetes Service on TCP 3478/,
  );
  assert.match(result.issues.join('\n'), /MTX_WEBRTCICESERVERS2_0_USERNAME/);
  assert.match(result.issues.join('\n'), /TURN_STATIC_AUTH_SECRET/);
});

test('chart validator accepts MediaMTX WebRTC with TURN-only relay wiring', () => {
  // A correct wiring carries the whole coturn relay range on the Service, not the
  // two endpoint numbers. Built here the same way the renderer builds it, so this
  // fixture cannot drift into asserting that endpoints-only is acceptable.
  const relayPortLines = [];
  for (let port = 49152; port <= 50175; port += 1) {
    relayPortLines.push(
      `    - { name: relay-${port}, protocol: UDP, port: ${port}, targetPort: ${port} }`,
    );
  }
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: mediamtx-config
data:
  mediamtx.yml: |-
    api: yes
    apiAddress: :9997
    authMethod: http
    authHTTPAddress: http://api-gateway-core:3001/api/internal/rtsp-auth/mediamtx
    authHTTPExclude:
      - action: api
    protocols: [tcp]
    webrtc: yes
    webrtcAddress: :8889
    webrtcLocalUDPAddress: ''
    webrtcLocalTCPAddress: ''
    webrtcICEServers2: []
    paths:
      all_others:
        source: publisher
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: turn-config
data:
  turnserver.conf: |-
    realm=veyviz.com
    listening-port=3478
    min-port=49152
    max-port=50175
    external-ip=34.14.194.77
---
apiVersion: v1
kind: Service
metadata:
  name: turn-udp
  annotations:
    connectivity.veyviz.com/turn-relay-port-range: 49152-50175/udp
spec:
  type: LoadBalancer
  ports:
    - name: turn-udp
      port: 3478
      protocol: UDP
    - name: turns-udp
      port: 5349
      protocol: UDP
${relayPortLines.join('\n')}
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: signaling-config
data:
  ICE_TURNS: turn:34.14.194.77:3478?transport=udp,turn:34.14.194.77:3478?transport=tcp
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    metadata:
      annotations:
        checksum.veyviz.com/configmap-mediamtx-config: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: MTX_WEBRTCICESERVERS2_0_URL
              value: turn:34.14.194.77:3478?transport=tcp
            - name: MTX_WEBRTCICESERVERS2_0_USERNAME
              value: AUTH_SECRET
            - name: MTX_WEBRTCICESERVERS2_0_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: live-video-runtime-secrets
                  key: TURN_STATIC_AUTH_SECRET
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: turn
spec:
  template:
    spec:
      containers:
        - name: turn
          args:
            - |
              TURN_SECRET="$(cat /run/secrets/veyviz/live-video/TURN_STATIC_AUTH_SECRET)"
              exec turnserver -c /etc/coturn/turnserver.conf \
                --use-auth-secret \
                --static-auth-secret="\${TURN_SECRET}" \
                --realm=veyviz.com
---
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: live-video-secret-manager-placeholder
spec:
  provider: gcp
  secretObjects:
    - secretName: live-video-runtime-secrets
      type: Opaque
      data:
        - objectName: TURN_STATIC_AUTH_SECRET
          key: TURN_STATIC_AUTH_SECRET
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: live-video-turn-ingress
spec:
  ingress:
    - from:
        - ipBlock:
            cidr: 0.0.0.0/0
      ports:
        - port: 3478
          protocol: TCP
        - port: 3478
          protocol: UDP
        - port: 5349
          protocol: TCP
        - port: 5349
          protocol: UDP
        - port: 49152
          endPort: 50175
          protocol: UDP
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: mediamtx
              app.kubernetes.io/component: live-video
              app.kubernetes.io/part-of: veyviz-hub
      ports:
        - port: 3478
          protocol: TCP
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: live-video-turn-edge-public-relay-egress
spec:
  egress:
    - to:
        - ipBlock:
            cidr: 0.0.0.0/0
      ports:
        - protocol: UDP
`);

  assert.doesNotMatch(
    result.issues.join('\n'),
    /WebRTC media|MTX_WEBRTCICESERVERS2|TURN_STATIC_AUTH_SECRET|UDP 8000|public TURN|turn-udp LoadBalancer|turn-udp-relay/,
  );
});

test('chart validator rejects production MediaMTX internal read bypass', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED: "true"
  MEDIA_MTX_INTERNAL_READ_CIDRS: 10.44.0.0/14
  MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED: "true"
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: mediamtx-config
data:
  mediamtx.yml: |-
    api: yes
    apiAddress: :9997
    authMethod: http
    authHTTPAddress: http://api-gateway-core:3001/api/internal/rtsp-auth/mediamtx
    authHTTPExclude:
      - action: api
    protocols: [tcp]
    paths:
      all_others:
        source: publisher
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    metadata:
      annotations:
        checksum.veyviz.com/configmap-mediamtx-config: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED/);
  assert.match(result.issues.join('\n'), /MEDIA_MTX_INTERNAL_READ_CIDRS/);
  assert.match(result.issues.join('\n'), /MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED/);
});

test('chart validator rejects public raw RTSP or MQTT services', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: Service
metadata:
  name: mediamtx-public
spec:
  type: LoadBalancer
  ports:
    - port: 8554
      protocol: TCP
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /raw RTSP\/MQTT must not be exposed by public Services/);
});

test('chart validator rejects connector device routes without API Gateway mTLS enforcement', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  CONNECTOR_API_BASE: https://hubingest.veyviz.com/connector-api
  DEVICE_MTLS_ENFORCE: "false"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /DEVICE_MTLS_ENFORCE=true/);
});

test('chart validator rejects incomplete machine ingress Tailscale resources', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: Service
metadata:
  name: machine-ingress-tailnet
  namespace: default
  annotations:
    tailscale.com/proxy-group: veyviz-machine-ingress-prod
spec:
  type: ClusterIP
  selector:
    app.kubernetes.io/name: mediamtx
  ports:
    - port: 8554
      protocol: TCP
    - port: 8883
      protocol: TCP
    - port: 5000
      protocol: TCP
---
apiVersion: tailscale.com/v1alpha1
kind: ProxyGroup
metadata:
  name: veyviz-machine-ingress-prod
  namespace: default
spec:
  type: egress
  replicas: 1
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /machine-ingress-tailnet Service must live/);
  assert.match(result.issues.join('\n'), /loadBalancerClass: tailscale/);
  assert.match(result.issues.join('\n'), /expose only TCP 8554 and TCP 8883/);
  assert.match(result.issues.join('\n'), /ProxyGroup.*cluster-scoped/);
  assert.match(result.issues.join('\n'), /machine-ingress-tcp-gateway Deployment/);
});

test('chart validator rejects web live credentials without TURN runtime wiring', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  NEXTAUTH_URL: https://hub.veyviz.com
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: web-secret-sync
spec:
  data:
    - secretKey: NEXTAUTH_SECRET
      remoteRef:
        key: veyviz-prod-premium-cell-web-nextauth-secret
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: NEXTAUTH_SECRET
              valueFrom:
                secretKeyRef:
                  name: web-runtime-secrets
                  key: NEXTAUTH_SECRET
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /web-config must define TURN_EXTERNAL_IP/);
  assert.match(result.issues.join('\n'), /web Deployment must inject TURN_STATIC_AUTH_SECRET/);
  assert.match(
    result.issues.join('\n'),
    /web runtime secret sync must sync TURN_STATIC_AUTH_SECRET/,
  );
});

test('chart validator accepts web live credentials backed by Secret Manager sync', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  TURN_EXTERNAL_IP: 34.14.194.77
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: web-secret-sync
spec:
  data:
    - secretKey: NEXTAUTH_SECRET
      remoteRef:
        key: veyviz-prod-premium-cell-web-nextauth-secret
    - secretKey: TURN_STATIC_AUTH_SECRET
      remoteRef:
        key: veyviz-prod-premium-cell-live-video-turn-static-auth-secret
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: TURN_STATIC_AUTH_SECRET
              valueFrom:
                secretKeyRef:
                  name: web-runtime-secrets
                  key: TURN_STATIC_AUTH_SECRET
`);

  assert.equal(result.valid, true, result.issues.join('\n'));
});

test('chart validator rejects live transcoder capacity below the four-camera live grid', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: live-transcoder-config
data:
  LIVE_TRANSCODER_MAX_WORKERS: '2'
  SD_H264_MAX_ACTIVE_TRANSCODES: '2'
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: live-transcoder
spec:
  template:
    spec:
      containers:
        - name: live-transcoder
          image: live-transcoder@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /LIVE_TRANSCODER_MAX_WORKERS >= 4/);
  assert.match(result.issues.join('\n'), /SD_H264_MAX_ACTIVE_TRANSCODES >= 4/);
});

test('chart validator rejects extra Keycloak realms missing from the web tenant allowlist', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  NEXT_PUBLIC_DEFAULT_TENANT: veyviz-prod
  KEYCLOAK_ALLOWED_TENANTS: veyviz-prod
  TURN_USER: veyviz-turn
  TURN_EXTERNAL_IP: 34.14.194.77
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: web-secret-sync
spec:
  data:
    - secretKey: TURN_PASS
      remoteRef:
        key: veyviz-prod-premium-cell-live-video-turn-pass
---
apiVersion: batch/v1
kind: Job
metadata:
  name: keycloak-prod-bootstrap
spec:
  template:
    spec:
      containers:
        - name: keycloak-prod-bootstrap
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: KEYCLOAK_REALM
              value: veyviz-prod
            - name: KEYCLOAK_REALM_DISPLAY_NAME
              value: Veyviz Production
---
apiVersion: batch/v1
kind: Job
metadata:
  name: keycloak-prod-bootstrap-veyviz-prod-b
spec:
  template:
    spec:
      containers:
        - name: keycloak-prod-bootstrap
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: KEYCLOAK_REALM
              value: veyviz-prod-b
            - name: KEYCLOAK_REALM_DISPLAY_NAME
              value: Veyviz Production B
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: TURN_PASS
              valueFrom:
                secretKeyRef:
                  name: web-runtime-secrets
                  key: TURN_PASS
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /KEYCLOAK_ALLOWED_TENANTS.*veyviz-prod-b/);
});

test('chart validator rejects extra Keycloak realms missing from API Gateway tenant allowlists', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  NEXT_PUBLIC_DEFAULT_TENANT: veyviz-prod
  KEYCLOAK_ALLOWED_TENANTS: veyviz-prod,veyviz-prod-b
  TURN_USER: veyviz-turn
  TURN_EXTERNAL_IP: 34.14.194.77
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  KEYCLOAK_REALM: veyviz-prod
  KEYCLOAK_ALLOWED_TENANTS: veyviz-prod
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  MQTT_BRIDGE_INTERNAL_BASE: http://mqtt-bridge:4000
  CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS: "1000"
  CAMERA_STREAM_POLICY_PUBLISH_RETRIES: "1"
  CAMERA_STREAM_POLICY_BACKGROUND_RETRIES: "30"
  CAMERA_STREAM_POLICY_BACKGROUND_RETRY_DELAY_MS: "1000"
  CAMERA_STREAM_POLICY_BACKGROUND_TIMEOUT_MS: "5000"
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: signaling-config
data:
  KEYCLOAK_REALM: veyviz-prod
  KEYCLOAK_ALLOWED_TENANTS: veyviz-prod
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-alerts-config
data:
  KEYCLOAK_REALM: veyviz-prod
  KEYCLOAK_ALLOWED_TENANTS: veyviz-prod
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: web-secret-sync
spec:
  data:
    - secretKey: TURN_PASS
      remoteRef:
        key: veyviz-prod-premium-cell-live-video-turn-pass
---
apiVersion: batch/v1
kind: Job
metadata:
  name: keycloak-prod-bootstrap
spec:
  template:
    spec:
      containers:
        - name: keycloak-prod-bootstrap
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: KEYCLOAK_REALM
              value: veyviz-prod
            - name: KEYCLOAK_REALM_DISPLAY_NAME
              value: Veyviz Production
---
apiVersion: batch/v1
kind: Job
metadata:
  name: keycloak-prod-bootstrap-veyviz-prod-b
spec:
  template:
    spec:
      containers:
        - name: keycloak-prod-bootstrap
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: KEYCLOAK_REALM
              value: veyviz-prod-b
            - name: KEYCLOAK_REALM_DISPLAY_NAME
              value: Veyviz Production B
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: TURN_PASS
              valueFrom:
                secretKeyRef:
                  name: web-runtime-secrets
                  key: TURN_PASS
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
spec:
  template:
    spec:
      containers:
        - name: api-gateway-core
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-alerts
spec:
  template:
    spec:
      containers:
        - name: api-gateway-alerts
          image: api-gateway@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
`);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /api-gateway-core-config KEYCLOAK_ALLOWED_TENANTS.*veyviz-prod-b/,
  );
  assert.match(
    result.issues.join('\n'),
    /api-gateway-alerts-config KEYCLOAK_ALLOWED_TENANTS.*veyviz-prod-b/,
  );
  assert.match(
    result.issues.join('\n'),
    /signaling-config KEYCLOAK_ALLOWED_TENANTS.*veyviz-prod-b/,
  );
});

test('chart validator rejects tenant catalog drift between menu, reports, and backend gates', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: veyviz-prod-veyviz-hub-service-packs
data:
  capabilities.yaml: |
    operationsLedger: true
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  NEXT_PUBLIC_DEFAULT_TENANT: tenant-a
  KEYCLOAK_ALLOWED_TENANTS: tenant-a
  VV_TENANT_MENU_CONFIG_JSON: '{"tenant-a":{"topLevel":{"operationsLedger":false}}}'
  TURN_USER: veyviz-turn
  TURN_EXTERNAL_IP: 34.14.194.77
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: analytics-service-config
data:
  OPERATIONS_LEDGER_TENANT_CONFIG_JSON: '{"tenant-a":{"enabled":true}}'
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: reports-service-config
data:
  REPORT_TENANT_CATALOG_JSON: '{}'
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: web-secret-sync
spec:
  data:
    - secretKey: TURN_PASS
      remoteRef:
        key: veyviz-prod-premium-cell-live-video-turn-pass
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: TURN_PASS
              valueFrom:
                secretKeyRef:
                  name: web-runtime-secrets
                  key: TURN_PASS
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /REPORT_TENANT_CATALOG_JSON is missing tenant tenant-a/);
  assert.match(
    result.issues.join('\n'),
    /operationsLedger menu visibility \(false\).*backend enabled gate \(true\)/,
  );
  assert.match(
    result.issues.join('\n'),
    /service-pack capabilities operationsLedger \(true\).*tenant menu effective visibility \(false\)/,
  );
});

test('chart validator rejects missing tenant workspace catalog display names', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  NEXT_PUBLIC_DEFAULT_TENANT: tenant-a
  KEYCLOAK_ALLOWED_TENANTS: tenant-a,tenant-b
  VV_TENANT_MENU_CONFIG_JSON: '{"tenant-a":{"topLevel":{"operationsLedger":false}},"tenant-b":{"topLevel":{"operationsLedger":false}}}'
  TENANT_DISCOVERY_CONFIG_JSON: '{"tenants":[{"realm":"tenant-a","displayName":"Tenant A","emails":[],"emailDomains":[]},{"realm":"tenant-b","displayName":"Tenant B","emails":[],"emailDomains":[]}]}'
  TURN_USER: veyviz-turn
  TURN_EXTERNAL_IP: 34.14.194.77
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: topology-service-config
data:
  MONGO_DATABASE: topology
  MONGO_DB: topology
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: analytics-service-config
data:
  OPERATIONS_LEDGER_TENANT_CONFIG_JSON: '{"tenant-a":{"enabled":false},"tenant-b":{"enabled":false}}'
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: reports-service-config
data:
  REPORT_TENANT_CATALOG_JSON: '{"tenant-a":{"siteName":"A","preparedFor":"Ops"},"tenant-b":{"siteName":"B","preparedFor":"Ops"}}'
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: web-secret-sync
spec:
  data:
    - secretKey: TURN_PASS
      remoteRef:
        key: veyviz-prod-premium-cell-live-video-turn-pass
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: TURN_PASS
              valueFrom:
                secretKeyRef:
                  name: web-runtime-secrets
                  key: TURN_PASS
`);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /TENANT_WORKSPACE_CATALOG_JSON is missing tenant tenant-a/,
  );
  assert.match(
    result.issues.join('\n'),
    /topology-service-config TENANT_WORKSPACE_CATALOG_JSON must match web-config/,
  );
});

test('chart validator rejects invalid tenant discovery config', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  NEXT_PUBLIC_DEFAULT_TENANT: tenant-a
  KEYCLOAK_ALLOWED_TENANTS: tenant-a,tenant-b
  VV_TENANT_MENU_CONFIG_JSON: '{"tenant-a":{"topLevel":{"operationsLedger":false}},"tenant-b":{"topLevel":{"operationsLedger":false}}}'
  TENANT_DISCOVERY_CONFIG_JSON: '{"tenants":[{"realm":"tenant-a","displayName":"Tenant A","emails":["admin@example.com"],"emailDomains":[]}]}'
  TURN_USER: veyviz-turn
  TURN_EXTERNAL_IP: 34.14.194.77
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: analytics-service-config
data:
  OPERATIONS_LEDGER_TENANT_CONFIG_JSON: '{"tenant-a":{"enabled":false},"tenant-b":{"enabled":false}}'
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: reports-service-config
data:
  REPORT_TENANT_CATALOG_JSON: '{"tenant-a":{"siteName":"A","preparedFor":"Ops"},"tenant-b":{"siteName":"B","preparedFor":"Ops"}}'
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: web-secret-sync
spec:
  data:
    - secretKey: TURN_PASS
      remoteRef:
        key: veyviz-prod-premium-cell-live-video-turn-pass
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: web@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: TURN_PASS
              valueFrom:
                secretKeyRef:
                  name: web-runtime-secrets
                  key: TURN_PASS
`);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /TENANT_DISCOVERY_CONFIG_JSON is missing allowed tenants: tenant-b/,
  );
});

test('chart validator rejects platform core without live-video API callback ingress', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: platform-core-ingress-boundary
spec:
  podSelector:
    matchLabels:
      veyviz.io/service-pack: platform-core
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: web
      ports:
        - protocol: TCP
          port: 3001
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /live-video.*api-gateway-core.*3001/);
});

test('chart validator rejects HPA for MediaMTX without a sharding design', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    metadata:
      annotations:
        checksum.veyviz.com/configmap-mediamtx-config: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: mediamtx-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: mediamtx
  minReplicas: 1
  maxReplicas: 3
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /must not target mediamtx/);
});

test('chart validator rejects active VPA on HPA-managed CPU memory workloads', () => {
  const result = analyzeRenderedManifests(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: live-transcoder
spec:
  template:
    spec:
      containers:
        - name: live-transcoder
          image: live-transcoder@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: live-transcoder-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: live-transcoder
  minReplicas: 1
  maxReplicas: 8
---
apiVersion: autoscaling.k8s.io/v1
kind: VerticalPodAutoscaler
metadata:
  name: live-transcoder-vpa
spec:
  targetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: live-transcoder
  updatePolicy:
    updateMode: InPlaceOrRecreate
`);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /live-transcoder.*updateMode=InPlaceOrRecreate.*also scales/,
  );
});

test('declared digest policy follows helm -f precedence', () => {
  assert.equal(resolveDeclaredDigestPolicy([]), false);
  assert.equal(
    resolveDeclaredDigestPolicy([{ imagePolicy: { requireDigestImages: false } }]),
    false,
  );
  assert.equal(
    resolveDeclaredDigestPolicy([
      { imagePolicy: { requireDigestImages: false } },
      { imagePolicy: { requireDigestImages: true } },
    ]),
    true,
  );
  assert.equal(
    resolveDeclaredDigestPolicy([
      { imagePolicy: { requireDigestImages: true } },
      { imagePolicy: { requireDigestImages: false } },
    ]),
    false,
  );
  assert.equal(
    resolveDeclaredDigestPolicy([{ imagePolicy: { requireDigestImages: true } }, {}, null]),
    true,
  );
  // Fail closed: a malformed declaration must not silently disable the digest rule.
  assert.equal(
    resolveDeclaredDigestPolicy([{ imagePolicy: { requireDigestImages: 'yes' } }]),
    true,
  );
});

test('--require-digests-if-declared skips base values and enforces the release stack', () => {
  const load = (file) => yaml.load(fs.readFileSync(file, 'utf8'));
  const base = load('deploy/helm/veyviz-hub/values.yaml');
  const cell = load('deploy/helm/veyviz-hub/values-premium-cell.yaml');
  const production = load('deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml');

  assert.equal(resolveDeclaredDigestPolicy([base, cell]), false);
  assert.equal(resolveDeclaredDigestPolicy([base, production]), true);
});

test('forensics.enabled=false removes every forensics object and leaves the rest untouched', () => {
  const names = (documents) => documents.map((doc) => `${doc?.kind} ${doc?.metadata?.name}`).sort();
  const before = names(renderHelmChart({ production: true }));
  const after = names(renderHelmChart({ production: true, set: ['forensics.enabled=false'] }));

  const removed = before.filter((entry) => !after.includes(entry));
  assert.deepEqual(
    after.filter((entry) => !before.includes(entry)),
    [],
    'disabling a service must not add or rename anything',
  );
  assert.ok(removed.length > 0, 'expected forensics objects to disappear');
  for (const entry of removed) {
    // `mat-for-rtsec` is the forensics secret-materializer under its abbreviated name.
    assert.match(entry, /forensics|mat-for-rtsec/, `unrelated object removed: ${entry}`);
  }
  // The workload identity ServiceAccount and the secret materializer used to
  // survive every forensics gate; leaving them behind is the regression this
  // assertion exists to catch.
  assert.ok(removed.includes('ServiceAccount forensics-service'));
  assert.ok(removed.includes('ServiceAccount secret-materializer-forensics'));
  assert.ok(removed.includes('Deployment forensics-service'));
});

test('operationsLedger.enabled=false removes every operations-ledger object', () => {
  const names = (documents) => documents.map((doc) => `${doc?.kind} ${doc?.metadata?.name}`).sort();
  const before = names(renderHelmChart({ production: true }));
  const after = names(
    renderHelmChart({ production: true, set: ['operationsLedger.enabled=false'] }),
  );

  const removed = before.filter((entry) => !after.includes(entry));
  assert.deepEqual(
    after.filter((entry) => !before.includes(entry)),
    [],
  );
  for (const entry of removed) {
    assert.match(entry, /operations-ledger/, `unrelated object removed: ${entry}`);
  }
  for (const expected of [
    'ConfigMap operations-ledger-config',
    'Deployment operations-ledger-service',
    'PodMonitoring operations-ledger-service',
    'Service operations-ledger-service',
    'ServiceAccount operations-ledger-service',
  ]) {
    assert.ok(removed.includes(expected), `expected ${expected} to be removed`);
  }
});

test('both services stay deployed when the flags are left alone', () => {
  const documents = renderHelmChart({ production: true });
  for (const name of ['forensics-service', 'operations-ledger-service']) {
    assert.ok(
      documents.some((doc) => doc?.kind === 'Deployment' && doc?.metadata?.name === name),
      `${name} must be deployed by default`,
    );
  }
});

test('clamav survives disabling the reports pack alone (watchlist still needs it)', () => {
  const hasClamav = (documents) =>
    ['Deployment', 'Service', 'NetworkPolicy'].some((kind) =>
      documents.some((doc) => doc?.kind === kind && doc?.metadata?.name?.startsWith('clamav')),
    );

  assert.ok(hasClamav(renderHelmChart({ production: true })), 'clamav renders by default');
  assert.ok(
    hasClamav(renderHelmChart({ production: true, set: ['tenant.capabilities.reports=false'] })),
    'clamav must stay while watchlist still needs it, even with reports disabled',
  );
});

test('clamav disappears only when both reports and watchlist are disabled', () => {
  const hasClamav = (documents) =>
    ['Deployment', 'Service', 'NetworkPolicy'].some((kind) =>
      documents.some((doc) => doc?.kind === kind && doc?.metadata?.name?.startsWith('clamav')),
    );

  // Production values declare `watchlist: true` per-tenant in tenantCatalog,
  // which unions over the `tenant.capabilities.watchlist` default (see
  // veyviz-hub.effectiveTenantCapabilities), so watchlist cannot be turned off
  // via `--set` alone under production values. Use the base (non-production)
  // values, whose single default tenant needs an explicit module override too.
  const documents = renderHelmChart({
    production: false,
    set: [
      'tenant.capabilities.reports=false',
      'tenant.capabilities.watchlist=false',
      'tenantCatalog.tenants[0].modules.watchlist=false',
    ],
  });
  assert.ok(!hasClamav(documents), 'clamav must be gated off once neither pack needs it');
});

test('machine-ingress runs 2 replicas with a PDB and pod anti-affinity in production', () => {
  const documents = renderHelmChart({ production: true });

  const deployment = documents.find(
    (doc) => doc?.kind === 'Deployment' && doc?.metadata?.name === 'machine-ingress-tcp-gateway',
  );
  assert.ok(deployment, 'machine-ingress-tcp-gateway Deployment must render');
  assert.equal(deployment.spec.replicas, 2);
  const antiAffinityTerms =
    deployment.spec.template.spec.affinity?.podAntiAffinity
      ?.preferredDuringSchedulingIgnoredDuringExecution;
  assert.ok(Array.isArray(antiAffinityTerms) && antiAffinityTerms.length > 0);
  assert.equal(
    antiAffinityTerms[0].podAffinityTerm.labelSelector.matchLabels['app.kubernetes.io/name'],
    'machine-ingress-tcp-gateway',
  );
  assert.equal(antiAffinityTerms[0].podAffinityTerm.topologyKey, 'kubernetes.io/hostname');

  const pdb = documents.find(
    (doc) =>
      doc?.kind === 'PodDisruptionBudget' && doc?.metadata?.name === 'machine-ingress-tcp-gateway',
  );
  assert.ok(pdb, 'machine-ingress-tcp-gateway PodDisruptionBudget must render');
  assert.equal(pdb.spec.minAvailable, 1);
  assert.equal(
    pdb.spec.selector.matchLabels['app.kubernetes.io/name'],
    'machine-ingress-tcp-gateway',
  );
});

// E1c. The dispatcher now gets its subscription config from device-identity and pulls the topology
// outbox from topology-service, both over internal RPC. Every other gate stays green if this wiring
// is dropped and delivery is silently dead again one layer up, so assert the whole path here.
test('integration-dispatcher can reach device-identity and topology rpc in production', () => {
  const documents = renderHelmChart({ production: true });

  const named = (kind, name) =>
    documents.find((doc) => doc?.kind === kind && doc?.metadata?.name === name);
  const rpcTargets = (rules, key) =>
    new Map(
      (rules ?? []).flatMap((rule) =>
        (rule[key] ?? [])
          .map((peer) => peer?.podSelector?.matchLabels?.['app.kubernetes.io/name'])
          .filter(Boolean)
          .map((name) => [name, (rule.ports ?? []).map((port) => port.port)]),
      ),
    );

  const egress = named('NetworkPolicy', 'integrations-dispatcher-egress-boundary');
  assert.ok(egress, 'integrations-dispatcher-egress-boundary must render');
  assert.deepEqual(egress.spec.policyTypes, ['Ingress', 'Egress']);
  assert.equal(egress.spec.ingress, undefined, 'explicit Ingress with omitted rules denies inbound traffic');
  const allowedEgress = rpcTargets(egress.spec.egress, 'to');
  assert.deepEqual(allowedEgress.get('device-identity-service'), [7012]);
  assert.deepEqual(allowedEgress.get('topology-service'), [7001]);

  const ingress = named('NetworkPolicy', 'platform-core-ingress-boundary');
  assert.ok(ingress, 'platform-core-ingress-boundary must render');
  assert.deepEqual(
    rpcTargets(ingress.spec.ingress, 'from').get('integration-dispatcher'),
    [7001, 7012],
    'platform-core must admit the dispatcher on both rpc ports',
  );

  const config = named('ConfigMap', 'integration-dispatcher-config');
  assert.ok(config, 'integration-dispatcher-config must render');
  assert.equal(config.data.DEVICE_IDENTITY_SERVICE_HOST, 'device-identity-service');
  assert.equal(config.data.DEVICE_IDENTITY_SERVICE_PORT, '7012');
  assert.equal(config.data.DEVICE_IDENTITY_SERVICE_TLS_ENABLED, 'true');
  assert.equal(config.data.TOPOLOGY_SERVICE_HOST, 'topology-service');
  assert.equal(config.data.TOPOLOGY_SERVICE_PORT, '7001');
  assert.equal(config.data.TOPOLOGY_SERVICE_TLS_ENABLED, 'true');
  assert.equal(
    config.data.INTERNAL_SERVICE_CA_CERT_FILE,
    '/run/internal-http-pki/internal-http-ca.crt',
    'the rpc client fails closed without a readable CA',
  );

  const deployment = named('Deployment', 'integration-dispatcher');
  assert.ok(deployment, 'integration-dispatcher Deployment must render');
  const container = deployment.spec.template.spec.containers.find(
    (item) => item.name === 'integration-dispatcher',
  );
  for (const key of ['INTERNAL_SERVICE_TOKEN', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN']) {
    const entry = (container.env ?? []).find((item) => item.name === key);
    assert.ok(entry, `${key} must be bound on the dispatcher container`);
    assert.equal(entry.valueFrom.secretKeyRef.name, 'integration-dispatcher-runtime-secrets');
    assert.equal(entry.valueFrom.secretKeyRef.key, key);
  }
  const caMount = (container.volumeMounts ?? []).find(
    (mount) => mount.mountPath === '/run/internal-http-pki',
  );
  assert.ok(caMount?.readOnly, 'the internal CA must be mounted read-only');
  const caVolume = (deployment.spec.template.spec.volumes ?? []).find(
    (volume) => volume.name === caMount.name,
  );
  assert.ok(caVolume?.secret?.secretName, 'the internal CA volume must come from a secret');
});

function redisEgressTargets(documents) {
  const targets = new Map();
  for (const document of documents) {
    if (document.kind !== 'NetworkPolicy') continue;
    for (const rule of document.spec?.egress ?? []) {
      if (!(rule.ports ?? []).some((port) => String(port.port) === '6379')) continue;
      for (const to of rule.to ?? []) {
        const key = document.metadata.name;
        const entry = targets.get(key) ?? [];
        if (to.ipBlock) entry.push(`ipBlock:${to.ipBlock.cidr}`);
        if (to.podSelector)
          entry.push(`pod:${to.podSelector.matchLabels['app.kubernetes.io/name']}`);
        targets.set(key, entry);
      }
    }
  }
  return targets;
}

test('in-cluster Redis stays absent until redisCore is enabled', () => {
  const documents = renderHelmChart();

  assert.equal(
    documents.filter((document) => String(document.metadata?.name ?? '').startsWith('redis-core'))
      .length,
    0,
    'the chart default must not stand up redis-core',
  );

  const targets = redisEgressTargets(documents);
  for (const name of [
    'integrations-dispatcher-egress-boundary',
    'live-video-egress-boundary',
    'forensics-dependency-facade-boundary',
  ]) {
    const rules = targets.get(name) ?? [];
    assert.equal(rules.length, 1, `${name} must keep exactly one Redis egress rule`);
    assert.match(
      rules[0],
      /^ipBlock:/,
      `with redisCore off, ${name} must still egress to the Memorystore address`,
    );
  }
});

test('production values stand up redis-core with a password-gated, namespace-scoped boundary', () => {
  const documents = renderHelmChart({ production: true });
  const named = (kind, name) =>
    documents.find((document) => document.kind === kind && document.metadata?.name === name);

  const statefulSet = named('StatefulSet', 'redis-core');
  assert.ok(statefulSet, 'redis-core StatefulSet must render for the day-one production values');
  const container = statefulSet.spec.template.spec.containers[0];
  assert.match(
    container.args.join('\n'),
    /--requirepass "\$password"/,
    'redis-core must refuse unauthenticated clients',
  );
  assert.match(
    container.args.join('\n'),
    /--maxmemory-policy volatile-lru/,
    'eviction must match the Memorystore default the swap replaces',
  );
  assert.ok(
    container.volumeMounts.some((mount) => mount.mountPath === '/run/secrets/veyviz'),
    'the admin password must arrive by CSI file mount, never as a literal',
  );
  assert.ok(
    (container.env ?? []).every((entry) => !/PASSWORD$/.test(entry.name)),
    'no password value may be bound as a plain environment variable',
  );

  const service = named('Service', 'redis-core');
  assert.equal(service.spec.type, 'ClusterIP', 'redis-core must never be externally exposed');

  // Must match google_service_account.workload's account_id formula in
  // deploy/terraform/modules/tenant-cell/main.tf; without the workloadIdentity
  // derive-list entry this annotation renders empty and the CSI mount cannot
  // authenticate, so redis-core never starts.
  const serviceAccount = named('ServiceAccount', 'redis-core');
  assert.equal(
    serviceAccount.metadata.annotations['iam.gke.io/gcp-service-account'],
    'veyviz-redis-core-d75233@veyviz-product.iam.gserviceaccount.com',
  );

  const provider = named('SecretProviderClass', 'redis-core-secret-manager-placeholder');
  assert.match(provider.spec.parameters.secrets, /-redis-core-admin-password\/versions\//);

  const boundary = named('NetworkPolicy', 'redis-core-boundary');
  assert.deepEqual(boundary.spec.policyTypes, ['Ingress', 'Egress']);
  assert.equal(boundary.spec.egress, undefined, 'explicit Egress with omitted rules means redis-core must originate no traffic');
  assert.deepEqual(
    boundary.spec.ingress[0].from,
    [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'veyviz-product' } } }],
    'ingress must be limited to the release namespace',
  );
});

test('enabling redis-core repoints every Redis egress rule off the Memorystore CIDR', () => {
  const targets = redisEgressTargets(renderHelmChart({ production: true }));

  // Every policy that pinned a Memorystore address must now name the pod. An
  // ipBlock rule surviving here would render an invalid cidr once
  // redis_mode=in-cluster removes the Terraform output that fills it.
  for (const [name, expected] of [
    ['iam-service-boundary', ['pod:redis-core']],
    ['forensics-dependency-facade-boundary', ['pod:redis-core']],
    ['integrations-dispatcher-egress-boundary', ['pod:redis-core']],
    ['live-video-egress-boundary', ['pod:redis-core']],
    ['redis-publisher-bridge-boundary', ['pod:redis-publisher-gateway', 'pod:redis-core']],
  ]) {
    assert.deepEqual(targets.get(name), expected, `${name} must reach redis-core, not an ipBlock`);
  }

  assert.equal(
    [...targets.values()].flat().filter((target) => target.startsWith('ipBlock:')).length,
    0,
    'no Redis egress rule may keep a Memorystore CIDR when redis-core is enabled',
  );
});

test('redis_mode=in-cluster still emits a redis main host and port for the Helm overlay', () => {
  // deploy/terraform/envs/prod/outputs.tf feeds these two module outputs into
  // helm_runtime_values.redis.main, and generate-terraform-helm-runtime-values.mjs
  // writes the eight *-redis-host/*-redis-ip and five *-redis-port placeholders
  // only when they are non-null. Null here leaves the base values at
  // TERRAFORM_OUTPUT_REQUIRED, and validate-veyviz-product-greenfield-config.mjs
  // rejects the day-one deploy.
  const outputs = fs.readFileSync('deploy/terraform/modules/tenant-cell/outputs.tf', 'utf8');
  for (const name of ['redis_main_host', 'redis_main_port']) {
    const body = outputs.match(new RegExp(`output "${name}" \\{\\s*\\n\\s*value = ([^\\n]+)`))?.[1];
    assert.ok(body, `${name} output must exist`);
    assert.match(
      body,
      /^local\.redis_in_cluster \? local\.redis_in_cluster_/,
      `${name} must resolve to the redis-core endpoint before falling back to Memorystore`,
    );
  }

  const main = fs.readFileSync('deploy/terraform/modules/tenant-cell/main.tf', 'utf8');
  assert.match(
    main,
    /redis_in_cluster_host = "redis-core\.\$\{var\.kubernetes_namespace\}\.svc\.cluster\.local"/,
  );
  assert.match(main, /redis_in_cluster_port = 6379/);
  // The URL secrets and the outputs must not drift into two different endpoints.
  assert.match(
    main,
    /-redis-url" => "redis:\/\/.*@\$\{local\.redis_in_cluster_host\}:\$\{local\.redis_in_cluster_port\}\/\$\{db\}"/,
  );
});

test('a placeholder written in a chart comment is documentation, not an unresolved value', () => {
  const rendered = [
    '# the disk is named google_compute_disk "<cluster>-mongodb-data"',
    '  # and the claim it binds is data-<mongodb.name>-0',
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    '  name: veyviz-example',
    'data:',
    '  region: asia-south1',
  ].join('\n');

  const result = analyzeRenderedManifests(rendered, { rejectPlaceholders: true });

  assert.equal(
    result.issues.filter((issue) => issue.includes('unresolved placeholders')).length,
    0,
    'whole-line comments explaining a naming convention must not block a deploy',
  );
});

test('a placeholder that would reach the cluster still fails', () => {
  const rendered = [
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    '  name: veyviz-example',
    'data:',
    // Not a comment: a value that never rendered. This is the case the check exists for.
    '  clusterName: <cluster>',
    '  note: "text # <uuid> still inside a quoted string"',
  ].join('\n');

  const result = analyzeRenderedManifests(rendered, { rejectPlaceholders: true });

  assert.match(result.issues.join('\n'), /unresolved placeholders: <cluster>, <uuid>/u);
});

// --- Tenancy deploy wiring (services/tenancy) ------------------------------

// Both runtime bundles are regenerated from one kustomize source, so a SEMANTIC
// defect in that source regenerates byte-identically into both files and bundle
// parity stays green: parity proves a faithful regeneration, never a correct one.
// Every tenancy assertion below therefore runs against both profiles -- covering
// only the cost-cell path leaves the identical mutation in runtime-bundle.yaml
// entirely unobserved.
const TENANCY_RUNTIME_PROFILES = [
  { profile: 'cost-cell', set: [] },
  { profile: 'default', set: ['runtimeBundle.profile=default'] },
];

for (const { profile, set } of TENANCY_RUNTIME_PROFILES) {
  test(`tenancy renders only behind its own enable flag (${profile} bundle)`, () => {
    // veyviz-staging is the only deployment target and is the profile that runs
    // tenancy; the product profile is the unbuilt config that leaves it off.
    const off = renderHelmChart({ production: true, set });
    assert.equal(
      off.filter((document) => String(document?.metadata?.name ?? '').startsWith('tenancy')).length,
      0,
      'the product profile must not render tenancy while the release verdict is NOT_READY',
    );
    // The materializer Job that creates `tenancy-operator-assertion-runtime-secrets`
    // is gated on the same value, so a consumer that rendered unconditionally would
    // demand a Secret nothing on this cell creates and the gateway would never start.
    // Both halves of the seam are checked by name -- the ring and the kid that selects
    // one of its entries -- because half a seam is how one of them silently loses its
    // gate while the other keeps it.
    for (const key of [
      'TENANCY_OPERATOR_ASSERTION_SECRETS',
      'TENANCY_OPERATOR_ASSERTION_ACTIVE_KID',
    ]) {
      assert.equal(
        off.filter((document) => JSON.stringify(document).includes(key)).length,
        0,
        `nothing may reference ${key} on a cell that does not run tenancy`,
      );
    }

    const on = renderHelmChart({ staging: true, set });
    assertTenancyWiring(on, 'veyviz-staging-asia-south1');
  });
}

function assertTenancyWiring(on, expectedCellId) {
  const byKind = new Map(
    on
      .filter((document) => String(document?.metadata?.name ?? '').startsWith('tenancy'))
      .map((document) => [`${document.kind}/${document.metadata.name}`, document]),
  );
  for (const key of [
    'ServiceAccount/tenancy-service',
    'ConfigMap/tenancy-config',
    'Service/tenancy-service',
    'Deployment/tenancy-service',
    'SecretProviderClass/tenancy-service-secret-manager-placeholder',
    'NetworkPolicy/tenancy-service-ingress-boundary',
  ]) {
    assert.ok(byKind.has(key), `tenancy.enabled=true must render ${key}`);
  }

  const deployment = byKind.get('Deployment/tenancy-service');
  const container = deployment.spec.template.spec.containers.find(
    (entry) => entry.name === 'tenancy-service',
  );
  // TCP only. The service serves no HTTP at all -- health is an RPC message
  // pattern -- so an httpGet probe would fail-close a healthy pod forever.
  assert.deepEqual(
    container.ports.map((port) => port.containerPort),
    [7015],
  );
  for (const probe of [container.readinessProbe, container.livenessProbe]) {
    assert.equal(probe.tcpSocket?.port, 'tcp');
    assert.equal(probe.httpGet, undefined);
  }
  assert.deepEqual(
    byKind.get('Service/tenancy-service').spec.ports.map((port) => port.port),
    [7015],
  );

  const env = new Map(container.env.map((entry) => [entry.name, entry.value]));
  assert.equal(env.get('TENANCY_MONGO_URI_FILE'), '/run/secrets/veyviz/MONGO_URI');
  assert.equal(
    env.get('INTERNAL_SERVICE_TOKEN_FILE'),
    '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN',
  );
  // Tenancy provisions a tenant's realm, clients and roles through IAM over internal RPC
  // (pack 03 steps 4 and 5). All three keys are load-bearing together:
  // iam-identity-provisioner.ts:84-85 reads host and port, and readIamToken() at :469-489
  // THROWS when neither IAM_INTERNAL_SERVICE_TOKEN_FILE nor IAM_INTERNAL_SERVICE_TOKEN is
  // set, so an address without a token fails closed at the first provision rather than
  // sending an empty credential. Contract request l1-2 records why.
  assert.equal(
    env.get('IAM_INTERNAL_SERVICE_TOKEN_FILE'),
    '/run/secrets/veyviz/IAM_INTERNAL_SERVICE_TOKEN',
  );
  assert.equal(
    env.get('TENANCY_OPERATOR_ASSERTION_SECRETS_FILE'),
    '/run/secrets/veyviz/TENANCY_OPERATOR_ASSERTION_SECRETS',
  );
  assert.equal(byKind.get('ConfigMap/tenancy-config').data.IAM_SERVICE_HOST, 'iam-service');
  assert.equal(byKind.get('ConfigMap/tenancy-config').data.IAM_SERVICE_PORT, '7013');
  // services/tenancy refuses to boot against any other database.
  assert.equal(byKind.get('ConfigMap/tenancy-config').data.TENANCY_MONGO_DB, 'veyviz_tenancy');
  assert.equal(byKind.get('ConfigMap/tenancy-config').data.TENANCY_SERVICE_PORT, '7015');
  // Placement records this on the tenant aggregate, so a cell that renders the wrong
  // identity makes every tenant it placed diverge. Pinned by name, not by shape.
  assert.equal(byKind.get('ConfigMap/tenancy-config').data.TENANCY_CELL_ID, expectedCellId);

  // THE LAST MILE OF PROVISIONING, AND ITS ABSENCE IS WHY NO CUSTOMER HAD EVER GONE LIVE.
  //
  // `createHttpTenantVerificationPort` returns `undefined` when this key is unset, so
  // `runTenantVerification` answers `could-not-check` and the `verify` step PARKS. The park is the
  // right disposition — recording it as SUCCEEDED would activate a tenant nobody checked, and
  // recording it as FAILED would spend eight attempts on a deploy and leave a terminal operation the
  // claim query never selects again — but it clears only when a deploy supplies this value, and no
  // chart ever did. Measured on the cell: every tenant reached `verify` and stopped there for ever.
  //
  // A RENDER ASSERTION RATHER THAN A BOOT REFUSAL, and that is deliberate. Making the tenancy pod
  // refuse to start without the key would turn a missing string into a 30-minute whole-cell rollback:
  // the deploy runs `helm upgrade --wait --wait-for-jobs --timeout 30m --rollback-on-failure`, so a
  // profile that had not grown the key would fail the entire release rather than one workload. This
  // fails at render time instead, in front of an operator, before anything is applied — and it fails
  // for BOTH rendered bundles because both call this function.
  //
  // THE VALUE IS PINNED, NOT MERELY ITS PRESENCE. A base pointing at any other identity surface that
  // happens to answer 200 would report a tenant verified on the strength of a stranger's realm list —
  // the positive probe cannot tell which Keycloak answered it. The `/keycloak` suffix is load-bearing:
  // without it the port resolves both probes against the host root, both 404, and `foldVerification`
  // reads the refused positive as a retryable FAILURE naming the tenant's REALM rather than the URL —
  // so every new customer would land in a verification failure pointing at the wrong thing.
  assert.equal(
    byKind.get('ConfigMap/tenancy-config').data.TENANCY_VERIFICATION_BASE_URL,
    'http://keycloak:8080/keycloak',
  );
  // The surface it names has to be the one the rest of the cell talks to. Read off a DIFFERENT
  // ConfigMap rather than restated, so the two cannot drift into agreeing with each other's mistake:
  // if iam-service is ever moved to another Keycloak address, this assertion is what notices that
  // verification was left behind pointing at the old one.
  assert.equal(
    byKind.get('ConfigMap/tenancy-config').data.TENANCY_VERIFICATION_BASE_URL,
    on.find(
      (document) =>
        document?.kind === 'ConfigMap' && document?.metadata?.name === 'iam-service-config',
    )?.data?.KEYCLOAK_BASE_URL,
  );

  // A KEY IN A CONFIGMAP NO CONTAINER LOADS IS NOT WIRING, and the assertion above could not tell the
  // difference. Concrete mutation it survived: delete this `envFrom` from the tenancy container in
  // both bundles, and the pin above stays green while `process.env.TENANCY_VERIFICATION_BASE_URL` is
  // unset, `createHttpTenantVerificationPort` returns `undefined`, and every verify parks -- the exact
  // defect this block was written for, with its own gate green. Same shape as the SMTP gate's recorded
  // finding, which read a login out of a rendered ConfigMap without proving a container loads it.
  assert.ok(
    (container.envFrom ?? []).some((source) => source.configMapRef?.name === 'tenancy-config'),
    'the tenancy container must load tenancy-config, or every key asserted above reaches no process',
  );

  // ADMISSION, NOT CONFIGURATION -- and the distinction is what round 1 of this lane got wrong. The
  // key above was added and nothing a packet can feel changed: `platform-core-ingress-boundary`
  // selects keycloak, tenancy's pod labels satisfied none of its peers, so every probe was dropped at
  // the policy layer. `foldVerification` then answered `unreachable` instead of `notConfigured` --
  // the SAME park, on a different word, re-driven every 30 s for ever. No customer reaches `ACTIVE`.
  //
  // EVERY TERM IS DERIVED FROM THE RENDER RATHER THAN NAMED HERE. The host and the port come out of
  // the URL pinned above; the workload that serves it is found through the Service that host names;
  // the client labels come off the tenancy Deployment's own pod template. So a changed URL, a renamed
  // Service, a relabelled pod or a narrowed policy each redden this, instead of shipping a verifier
  // pointed at something it cannot open a socket to.
  const probe = new URL(byKind.get('ConfigMap/tenancy-config').data.TENANCY_VERIFICATION_BASE_URL);
  const probePort = Number(probe.port);
  assert.ok(
    Number.isInteger(probePort),
    `the verification base URL must name a port: ${probe.href}`,
  );
  const probeService = on.find(
    (document) => document?.kind === 'Service' && document?.metadata?.name === probe.hostname,
  );
  assert.ok(
    probeService,
    `no Service named ${probe.hostname} renders; the probe resolves to nothing`,
  );
  const probeTarget = on.find(
    (document) =>
      (document?.kind === 'Deployment' || document?.kind === 'StatefulSet') &&
      labelsMatch(probeService.spec.selector, document.spec?.template?.metadata?.labels),
  );
  assert.ok(probeTarget, `no workload satisfies the ${probe.hostname} Service selector`);

  const guards = ingressPoliciesGuarding(on, probeTarget.spec.template.metadata.labels);
  // Asserted rather than skipped-if-absent: keycloak IS guarded on this cell and must stay guarded.
  // An unguarded identity surface would make the admission check below vacuously satisfiable.
  assert.ok(guards.length > 0, `no ingress policy guards ${probe.hostname}`);
  const tenancyPodLabels = deployment.spec.template.metadata.labels;
  assert.ok(
    podPeerAdmitsPort(guards, tenancyPodLabels, probePort),
    `no policy guarding ${probe.hostname} (${guards
      .map((policy) => policy.metadata.name)
      .join(', ')}) admits tenancy's labels ${JSON.stringify(
      tenancyPodLabels,
    )} on ${probePort} — the verify step's probes are dropped and every customer parks at VERIFYING`,
  );

  const secrets = yaml.load(
    byKind.get('SecretProviderClass/tenancy-service-secret-manager-placeholder').spec.parameters
      .secrets,
  );
  // The resource name matters as much as the path: a mount that resolves the wrong secret
  // still produces a file at the right place, so asserting paths alone cannot catch it.
  assert.match(
    secrets.find((entry) => entry.path === 'IAM_INTERNAL_SERVICE_TOKEN').resourceName,
    /-iam-internal-service-token\/versions\//u,
  );
  assert.match(
    secrets.find((entry) => entry.path === 'TENANCY_OPERATOR_ASSERTION_SECRETS').resourceName,
    /-tenancy-operator-assertion-secrets\/versions\//u,
  );
  assert.deepEqual(
    secrets.map((entry) => entry.path),
    [
      'MONGO_URI',
      'INTERNAL_SERVICE_TOKEN',
      'IAM_INTERNAL_SERVICE_TOKEN',
      'TENANCY_OPERATOR_ASSERTION_SECRETS',
    ],
  );
  assert.match(secrets[0].resourceName, /-tenancy-mongo-uri\/versions\//u);
  assert.match(secrets[1].resourceName, /-api-internal-service-token\/versions\//u);

  // The other half of the operator-assertion seam. The gateway SIGNS the assertion and
  // tenancy VERIFIES it, so the two must read the same ring -- but they read it through
  // different mechanisms, and NEITHER picks a new Secret Manager version up while it is
  // running:
  //   tenancy  -> CSI file, re-read per approval, so no CODE restart is needed; the
  //               MOUNT is projected at pod start and GKE's automatic refresh is opt-in
  //               (`rotation_config` inside `secret_manager_config`, which
  //               deploy/terraform/modules/gke-foundation/main.tf:563-565 omits).
  //   gateway  -> secretKeyRef env, FIXED AT CONTAINER START (its hydrateFileBackedEnv
  //               list in services/api-gateway/src/main.ts does not carry this key), off
  //               a Kubernetes Secret only the post-upgrade materializer Job refreshes.
  // A rotation therefore partitions signer from verifier until BOTH sides restart, which
  // is why the new key is published BESIDE the old one and why the two levers below are
  // load-bearing. Procedure: "Rotating the operator-assertion key ring" in
  // docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md.
  const gateway = on.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'api-gateway-core',
  );
  assert.ok(gateway, 'the gateway must render alongside tenancy');
  const gatewayRing = gateway.spec.template.spec.containers
    .find((entry) => entry.name === 'api-gateway-core')
    .env.find((entry) => entry.name === 'TENANCY_OPERATOR_ASSERTION_SECRETS');
  assert.equal(
    gatewayRing?.valueFrom?.secretKeyRef?.name,
    'tenancy-operator-assertion-runtime-secrets',
  );
  assert.equal(gatewayRing.valueFrom.secretKeyRef.key, 'TENANCY_OPERATOR_ASSERTION_SECRETS');
  // Deliberately REQUIRED where tenancy runs. `optional: true` would let the gateway
  // start with no signing key and refuse every operator approval one request at a
  // time -- a broken deployment wearing a healthy pod.
  assert.equal(gatewayRing.valueFrom.secretKeyRef.optional, undefined);

  // WHICH entry of that ring the gateway signs with is the thing that decides whether a
  // rotation takes approvals down, and the two assertions above do not touch it. Two
  // properties carry it, and neither is cosmetic:
  //
  //   1. The kid is NAMED. Left unset, the signer falls back to the FIRST entry of the
  //      ring (services/api-gateway/src/common/internal-service-jwt.ts:169). Ring order
  //      lives in Secret Manager, which no chart assertion can see -- so an unset kid
  //      moves the decision somewhere nothing here can keep correct, and the retirement
  //      step of a rotation then deletes the key the gateway is still signing with.
  //   2. It is INLINE on the pod template. That is what makes the switchover atomic: the
  //      value change rolls the Deployment by itself. A configMapKeyRef would not, for a
  //      narrower reason than "a ConfigMap never rolls a pod":
  //      annotateConfigMapDependencyChecksums (render-helm-runtime-bundle.mjs:454) hashes
  //      ConfigMap content at BUNDLE-RENDER time, before Helm substitutes any value -- so
  //      a literal source edit would roll the pod once regenerated, but the per-cell
  //      values override that actually drives a rotation would not. The kid would change
  //      under a running pod that carried on signing the retired one long after the
  //      operator believed the switch had landed, wearing a green deploy.
  const gatewayActiveKid = gateway.spec.template.spec.containers
    .find((entry) => entry.name === 'api-gateway-core')
    .env.find((entry) => entry.name === 'TENANCY_OPERATOR_ASSERTION_ACTIVE_KID');
  assert.ok(
    gatewayActiveKid,
    'the gateway must be told which kid to sign operator assertions with, not left to pick by ring position',
  );
  assert.equal(
    gatewayActiveKid.valueFrom,
    undefined,
    'the active kid must be an inline pod-template value: a ConfigMap or Secret ref changes without rolling the gateway, so it would keep signing with the retired kid',
  );
  // NOT pinned to the literal `primary`, and that is the correction rather than a
  // relaxation. A literal here asserted the CURRENT VALUE, not an invariant: it made
  // step 3 of the rotation procedure -- set a new kid on the cell -- redden this gate,
  // so the test forbade the operation the runbook prescribes. It also took its fact
  // from Terraform's initial seed rather than from the artifact under test.
  //
  // What a chart render CAN establish is asserted, in two places:
  //   here            -- whatever kid a cell sets, it is one tenancy's ring grammar
  //                      could name at all (assertUsableOperatorAssertionKid).
  //   the test below  -- the chart DEFAULT equals the kid Terraform seeds, read out of
  //                      the module rather than retyped, so an unrotated cell's signer
  //                      and its seeded ring agree on day one.
  //
  // What it CANNOT establish, stated rather than faked: that the Secret Manager ring in
  // front of a running cell contains this kid. Nothing rendered from this chart reads
  // Secret Manager, and `versions/latest` means even the version is not knowable here.
  // Only step 4 of the procedure -- approve a tenant and watch it succeed -- proves it,
  // and that is a rehearsal against a live cell, not a gate.
  assertUsableOperatorAssertionKid(gatewayActiveKid.value);

  // Both nonces stay, and they are the rotation's DELIVERY levers rather than leftovers.
  // Neither side picks a new Secret Manager version up while running, so every ring
  // change is a pod restart forced with no chart value to change: tenancy's nonce
  // re-projects its CSI mount, the gateway's drops a retired secret out of its container
  // environment once the materializer Job has replaced the Kubernetes Secret.
  assert.ok(
    'rollout.veyviz.com/nonce' in (gateway.spec.template.metadata.annotations ?? {}),
    'the gateway must keep a rollout nonce so an operator can restart it without changing a value',
  );
  assert.ok(
    'rollout.veyviz.com/nonce' in (deployment.spec.template.metadata.annotations ?? {}),
    'tenancy must keep a rollout nonce: its CSI mount only re-reads Secret Manager at pod start',
  );

  assertTenantPurgeFanOutWiring(on, deployment);
}

/**
 * The owners named by `TENANT_PURGE_COMMANDS`, PARSED FROM THE CONTRACT rather than listed here.
 *
 * A list retyped in this file would answer "does the chart wire the owners this file remembers",
 * which is the question that stays green while a fourteenth owner joins the fan-out unwired. Parsed,
 * it answers "does the chart wire the owners the contract names", and adding a data authority --
 * which `tools/contracts/tenancy-contract-set.test.mjs` already forces into `TENANT_PURGE_COMMANDS`
 * -- reddens this gate until its address and its two policy halves exist.
 */
const TENANT_PURGE_OWNERS = (() => {
  const source = fs.readFileSync('libs/contracts/src/tenancy-commands.ts', 'utf8');
  const start = source.indexOf('export const TENANT_PURGE_COMMANDS = [');
  assert.notEqual(start, -1, 'TENANT_PURGE_COMMANDS must be declared in libs/contracts');
  const block = source.slice(start, source.indexOf('] as const;', start));
  return [...block.matchAll(/'([a-z0-9-]+)\.tenant\.purge'/gu)].map((match) => match[1]);
})();

/**
 * The owners this chart does NOT wire an address for, and why each is correct rather than owed.
 *
 * ONE RULE COVERS ALL FOUR: an address is wired only where the packet both ARRIVES and is
 * ACCEPTED. Where the owner would refuse it, the address is left unset on purpose, because the
 * failure taxonomy makes absence and refusal opposite outcomes rather than equivalent ones -- an
 * unset pair raises `TenantPurgeTargetUnconfiguredError` BEFORE the send, which is a
 * `CONFIGURATION_BLOCKED_CODES` member and PARKS the step (no attempt spent, re-driven every 30 s,
 * cleared automatically by the deploy that later supplies what is missing), while anything that
 * comes back FROM a send classifies as `unreachable`, which is RETRYABLE and burns the operation's
 * attempt budget to nothing. A purge that exhausts its budget is terminal in `PURGING`, and
 * `LIFECYCLE_ACTION_FROM_STATES.purge` admits DELETION_REQUESTED and FROZEN only -- there is no
 * console action that re-drives it. The walk is ordered, so it is worse than a stalled step: every
 * owner BEFORE the refusing one has already destroyed its data.
 *
 * `iam` is wired already, through `IAM_SERVICE_HOST`/`_PORT` and its own token -- the block above
 * asserts both, and `iam-service-boundary` has admitted tenancy on 7013 since pack 03.
 *
 * `runtime-config` USED TO BE ON THIS LIST AND IS NOT AN OWNER AT ALL ANY MORE (2026-08-18).
 * `services/runtime-config-controller` is a plain Kubernetes controller: zero `@MessagePattern`, no
 * internal-RPC listener, and its only Service (`runtime-config-controller`, 4012) is HTTP. An
 * address would have aimed a Nest TCP frame at an HTTP server -- the socket OPENS, so the driver
 * reads `unreachable`, RETRYABLE, and the purge spends its whole attempt budget before parking.
 * Unset, the step parked at once instead. But that park was the one no deploy could ever clear, so
 * a customer's deletion could not reach `DELETED` at all: unlike the two below, nothing was missing
 * that a credential would supply. The authority now declares `tenantPurgeDelegatedTo: 'topology'`
 * and its collections are carried by `topology.tenant.purge`, which this list's own wiring
 * assertions cover under `topology`. The tenancy ConfigMap comment records why the key pair stays
 * absent; nothing reads it now.
 *
 * `device-identity` REFUSES THE ONLY CREDENTIAL TENANCY CAN SEND. `rpc-purge.port.ts`
 * `tokenEnvKeys()` has two answers -- `iam` gets `IAM_INTERNAL_SERVICE_TOKEN`, everything else gets
 * the shared `INTERNAL_SERVICE_TOKEN` -- and `services/device-identity/src/auth/internal-auth.ts`
 * reads ONLY `DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN[_FILE]`, a separately generated secret the
 * tenancy pod does not mount. Chart admission is not the problem: the packet reaches 7012 and comes
 * back a `ForbiddenException`, which is `unreachable`/retryable. This owner is
 * `TENANT_PURGE_COMMANDS[2]`, so wired-and-refused destroys alerts and analytics first and strands
 * the customer.
 *
 * `forensics` REFUSES IT TOO, and needs more than a secret.
 * `services/forensics/src/domains/internal-auth.ts` delegates to `requireInternalServiceJwt`: a
 * SIGNED JWT, issuer `veyviz-api-gateway`, audience `veyviz-forensics-service`, carrying a
 * `purpose` claim and a verified principal. Tenancy has no minter and no signing key, so there is
 * no value that could be put in a ConfigMap to fix it. It is `TENANT_PURGE_COMMANDS[3]`.
 *
 * WIRING EITHER ONE BACK IS THE REAL FIX, and it is a bigger change than this list: a third case in
 * `tokenEnvKeys()`, the dedicated token mounted on the tenancy pod, edits to the pinned caller
 * lists in `tools/deploy/owner-internal-token-boundaries.test.mjs`, and for forensics a JWT minter
 * in tenancy. Until that lands, the assertion below is what keeps a plausible-looking ConfigMap
 * edit from turning an immediate park into a half-completed deletion.
 */
const TENANT_PURGE_OWNERS_WITHOUT_A_WIRED_ADDRESS = ['iam', 'device-identity', 'forensics'];

/**
 * The owner services that NO ingress policy in the release selects, and are therefore reachable by
 * absence rather than by allowance.
 *
 * PINNED AS A SET, NOT SKIPPED. A per-owner "if it has no guard, move on" would be the vacuous
 * check this file already warns about two blocks up: it would stay green the day something starts
 * guarding one of these without admitting tenancy, which is precisely when the purge begins timing
 * out. Held as an exact set instead, so BOTH directions redden -- a new guard over `lpr-service`
 * that forgets tenancy, and an owner that silently loses the guard it has.
 *
 * `lpr-service` is the only member: `analytics-ingress-boundary` selects
 * `name: analytics-service` + `component: analytics`, and lpr-service carries the analytics
 * SERVICE-PACK under a different name, so it satisfies no policy's podSelector.
 */
const TENANT_PURGE_OWNERS_GUARDED_BY_NOTHING = ['lpr'];

/**
 * THE PURGE FAN-OUT, ASSERTED AS ADMISSION RATHER THAN AS CONFIGURATION.
 *
 * The distinction is the one the keycloak block above records paying for: a `<OWNER>_SERVICE_HOST`
 * key can be added, read by the container, and still reach nothing, because a NetworkPolicy drops
 * the packet before the owner sees it. Measured before this lane: tenancy had no egress policy at
 * all and NO owner's ingress admitted it, so twelve of the thirteen purge commands would have
 * failed at the socket -- `unreachable`, retryable, re-driven until the attempt budget was gone and
 * the customer's deletion parked with every owner's data still in place.
 *
 * EVERY TERM IS DERIVED FROM THE RENDER. The owner list comes out of the contract; the env key
 * names are computed by the same upper-snake rule `purgeTargetEnvKeys()` uses, so a key spelled any
 * other way is a key nothing reads and this cannot agree with it by restating it; the host and port
 * come out of the rendered ConfigMap; the workload is found through the Service that host names; the
 * client labels come off tenancy's own pod template. A renamed Service, a relabelled pod, a moved
 * port or a narrowed policy each redden here.
 *
 * THE POLICY PORT IS THE POD PORT, NOT THE SERVICE PORT, and legal-service is why that is resolved
 * rather than assumed. Its Service publishes 7001 and forwards to container port 7007, so
 * `LEGAL_SERVICE_PORT` is correctly 7001 -- that is what the client dials -- while the policy that
 * decides whether the packet survives must say 7007. The cell runs GKE Dataplane V2
 * (`datapath_provider = "ADVANCED_DATAPATH"` in deploy/terraform/modules/gke-foundation), where
 * egress policy is evaluated AFTER service translation, against the backend pod. Asserting the
 * ConfigMap's number on both halves would have passed while legal's purge was dropped.
 */
function assertTenantPurgeFanOutWiring(on, deployment) {
  // A parser that matched nothing would make every assertion below vacuous, so it is checked before
  // it is used -- against anchors rather than a count, which would go stale the next time an owner
  // is added legitimately. `runtime-config` was an anchor here until 2026-08-18; it is no longer an
  // owner, and an anchor naming a service that has left the list asserts the opposite of what it
  // was for. `topology` replaces it because it is the owner that now carries the delegated
  // collections, so it is the one whose absence would be worth catching.
  for (const anchor of ['iam', 'topology', 'alerts']) {
    assert.ok(
      TENANT_PURGE_OWNERS.includes(anchor),
      `TENANT_PURGE_COMMANDS parsed as [${TENANT_PURGE_OWNERS}] — the parser is broken, not the chart`,
    );
  }

  const config = on.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'tenancy-config',
  ).data;
  const tenancyPodLabels = deployment.spec.template.metadata.labels;
  const egressPolicies = on.filter(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      (document.spec?.policyTypes ?? []).includes('Egress') &&
      labelsMatch(document.spec?.podSelector?.matchLabels, tenancyPodLabels),
  );
  assert.ok(
    egressPolicies.length > 0,
    'no egress policy selects tenancy: its outbound is unrestricted, so every egress assertion below would be vacuously satisfiable',
  );

  const unguarded = [];
  for (const owner of TENANT_PURGE_OWNERS) {
    const keys = purgeTargetEnvKeys(owner);
    if (TENANT_PURGE_OWNERS_WITHOUT_A_WIRED_ADDRESS.includes(owner)) {
      if (owner === 'iam') continue; // wired, and asserted by name above.
      for (const key of [keys.host, keys.port]) {
        assert.equal(
          config[key],
          undefined,
          `${key} must stay unset: ${owner}.tenant.purge cannot be completed by any value this key could hold — see TENANT_PURGE_OWNERS_WITHOUT_A_WIRED_ADDRESS for which credential or listener is missing. An address here turns an immediate park into a retryable refusal that burns the operation's attempt budget and strands the customer in PURGING with every earlier owner's data already destroyed`,
        );
      }
      continue;
    }

    const host = config[keys.host];
    const servicePort = Number(config[keys.port]);
    assert.ok(
      host,
      `${keys.host} is unset, so ${owner}.tenant.purge parks at TenantPurgeTargetUnconfiguredError and the customer's deletion never completes`,
    );
    assert.ok(
      Number.isInteger(servicePort),
      `${keys.port} must name a port, got ${JSON.stringify(config[keys.port])}`,
    );

    const service = on.find(
      (document) => document?.kind === 'Service' && document?.metadata?.name === host,
    );
    assert.ok(
      service,
      `${keys.host}=${host} names no rendered Service; the purge resolves nothing`,
    );
    const workload = on.find(
      (document) =>
        (document?.kind === 'Deployment' || document?.kind === 'StatefulSet') &&
        labelsMatch(service.spec.selector, document.spec?.template?.metadata?.labels),
    );
    assert.ok(workload, `no workload satisfies the ${host} Service selector`);
    const podPort = resolveServicePodPort(service, servicePort, workload, keys.port);
    const ownerPodLabels = workload.spec.template.metadata.labels;

    // The caller half. Without it the packet never leaves tenancy.
    assert.ok(
      podPeerEgressAdmitsPort(egressPolicies, ownerPodLabels, podPort),
      `no egress policy on tenancy (${egressPolicies
        .map((policy) => policy.metadata.name)
        .join(
          ', ',
        )}) admits ${host} on pod port ${podPort} — ${owner}.tenant.purge is dropped on the way out and reported as unreachable`,
    );

    // The callee half. Without it the packet leaves and is dropped on arrival — the same
    // `unreachable`, one hop later, and indistinguishable from the owner being down.
    const guards = ingressPoliciesGuarding(on, ownerPodLabels);
    if (guards.length === 0) {
      unguarded.push(owner);
      continue;
    }
    assert.ok(
      podPeerAdmitsPort(guards, tenancyPodLabels, podPort),
      `no policy guarding ${host} (${guards
        .map((policy) => policy.metadata.name)
        .join(', ')}) admits tenancy's labels ${JSON.stringify(
        tenancyPodLabels,
      )} on pod port ${podPort} — ${owner}.tenant.purge is dropped at the owner and the customer's data survives the deletion`,
    );
  }

  assert.deepEqual(
    unguarded.sort(),
    [...TENANT_PURGE_OWNERS_GUARDED_BY_NOTHING].sort(),
    'the set of purge owners no ingress policy selects changed: an owner that gained a guard needs tenancy admitted on it, and an owner that lost one is a boundary that silently disappeared',
  );
}

/**
 * `<OWNER>_SERVICE_HOST` / `_PORT`, computed by the same rule `purgeTargetEnvKeys()` uses in
 * `services/tenancy/src/purge/rpc-purge.port.ts` — owner upper-snake-cased. Restated here because a
 * node:test file cannot import the service's TypeScript; kept honest by the fact that a key spelled
 * any other way is a key the running service never reads, so a drift here fails the deploy it was
 * meant to protect rather than passing it.
 */
function purgeTargetEnvKeys(owner) {
  const prefix = owner.toUpperCase().replace(/-/gu, '_');
  return { host: `${prefix}_SERVICE_HOST`, port: `${prefix}_SERVICE_PORT` };
}

/**
 * The port a NetworkPolicy has to name for traffic aimed at `servicePort` to survive: the BACKEND
 * pod's port, resolved through the Service's `targetPort` — by name when it is a name, which is how
 * every Service in this chart writes it.
 */
function resolveServicePodPort(service, servicePort, workload, portKeyName) {
  const entry = (service.spec?.ports ?? []).find((port) => port.port === servicePort);
  assert.ok(
    entry,
    `${portKeyName}=${servicePort} is not a port the ${service.metadata.name} Service publishes (${(
      service.spec?.ports ?? []
    )
      .map((port) => port.port)
      .join(', ')}) — the purge dials a closed door`,
  );
  const target = entry.targetPort ?? entry.port;
  if (typeof target === 'number') return target;
  const named = (workload.spec?.template?.spec?.containers ?? [])
    .flatMap((container) => container.ports ?? [])
    .find((port) => port.name === target);
  assert.ok(named, `no container port named ${target} on ${workload.metadata.name}`);
  return named.containerPort;
}

/**
 * The mirror of `podPeerAdmitsPort` on the caller's side of the pair, and it exists because half a
 * pair is the failure this whole block is about: an owner that admits tenancy while tenancy's own
 * egress boundary does not name it produces a dropped packet with a green ingress check behind it.
 *
 * A `to` peer carrying a `namespaceSelector` is NOT a match for a workload in this namespace — that
 * shape means "pods in some other namespace", and reading it as a match would let the DNS rules
 * satisfy an owner. As with ingress, a rule with no `ports` admits every port, which is the
 * Kubernetes rule rather than a convenience.
 */
function podPeerEgressAdmitsPort(policies, targetLabels, port) {
  return policies.some((policy) =>
    (policy.spec?.egress ?? []).some(
      (rule) =>
        (rule.to ?? []).some(
          (peer) =>
            peer?.podSelector &&
            !peer.namespaceSelector &&
            labelsMatch(peer.podSelector.matchLabels, targetLabels),
        ) &&
        (rule.ports === undefined ||
          rule.ports.some((entry) => entry.port === port && (entry.protocol ?? 'TCP') === 'TCP')),
    ),
  );
}

/**
 * The kid Terraform seeds into `<secret-prefix>-tenancy-operator-assertion-secrets`, read
 * out of the module rather than retyped here, so renaming the seed without moving the
 * chart default is what reddens the gate -- not the rotation the runbook prescribes.
 */
function terraformSeededOperatorAssertionKid() {
  const module = fs.readFileSync('deploy/terraform/modules/tenant-cell/main.tf', 'utf8');
  const seed = /-tenancy-operator-assertion-secrets"\s*=\s*"([^=",]+)=/u.exec(module);
  assert.ok(seed, 'tenant-cell must seed the operator-assertion ring with a named kid');
  return seed[1];
}

/**
 * An INDEPENDENT RESTATEMENT of tenancy's ring parser, not a call into it. The authority is
 * `parseKeyRing` (`services/tenancy/src/operator-assertion.ts`); this is JavaScript in a
 * node:test file and cannot import the service's TypeScript, so the two are kept together
 * by convention alone and can drift. Say so rather than let a "derived from" comment imply
 * a link that does not exist.
 *
 * Restated: entries split on `,`, each entry on its FIRST `=`, then trimmed, and an empty
 * kid refuses the WHOLE ring rather than dropping one entry. So a kid carrying either
 * separator, or nothing but whitespace, cannot name a ring entry whatever Secret Manager
 * holds -- and an empty one additionally reinstates the positional fallback at the signer
 * (internal-service-jwt.ts:169) that naming the kid exists to remove.
 *
 * It is deliberately STRICTER than the authority on one point: tenancy TRIMS a kid, so
 * `  primary  ` would in fact match, and the last assertion below rejects it anyway. That
 * can only false-reject a committed chart default, never admit an unusable one, which is
 * why the difference is tolerated -- but it is a difference, not a derivation. Do not
 * describe a padded kid as "a different kid": both the gateway and tenancy trim it, so it
 * is the SAME kid, refused here only because a value whose printed form differs from the
 * value that matches is not worth carrying through a rotation.
 */
function assertUsableOperatorAssertionKid(kid) {
  assert.equal(typeof kid, 'string', 'the active kid must be an inline string value');
  assert.notEqual(
    kid.trim(),
    '',
    'an empty active kid reinstates the first-entry fallback at the signer, which no chart assertion can see',
  );
  assert.doesNotMatch(
    kid,
    /[,=]/u,
    'a kid carrying a ring separator can never match an entry tenancy parsed out of the ring',
  );
  assert.equal(
    kid,
    kid.trim(),
    'tenancy trims kids, so this is stricter than the authority on purpose -- it can only false-reject, never admit a kid the ring cannot hold',
  );
}

test('the chart default operator-assertion kid is the kid Terraform seeds', () => {
  // The one ring-membership fact this repository actually holds: on a FRESH cell the ring
  // is exactly what tenant-cell seeded, so the unrotated chart default must name that
  // entry or the very first operator approval fails closed. Both sides are read from the
  // artifacts -- the module and values.yaml -- so this stays true through a rename and
  // does not forbid a per-cell rotation override, which is asserted separately.
  const values = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  const seededKid = terraformSeededOperatorAssertionKid();
  assertUsableOperatorAssertionKid(seededKid);
  assert.equal(
    values.tenancy.operatorAssertionActiveKid,
    seededKid,
    'the gateway would sign a fresh cell assertion with a kid the seeded ring does not contain',
  );
});

test('a rotation override actually moves the kid the gateway signs with', () => {
  // Every other assertion in this file renders the DEFAULT configuration, so all of them
  // stay green against a template that hardcoded `primary` back into the env value and
  // ignored tenancy.operatorAssertionActiveKid entirely. That is the whole rotation
  // silently failing while the gate that exists to guard it reports success: step 3 would
  // report a clean deploy, the gateway would carry on signing the retired kid, and step 4
  // would then delete that kid out of the ring and take every operator approval down.
  //
  // Only a render WITH the override can see it, so this is the one place that sets one.
  // Deliberately not `newkid` from the runbook: an assertion that passes for the value the
  // documentation prints is one copy-paste away from passing for the wrong reason.
  const rotatedKid = 'rotated-2026w33';
  assertUsableOperatorAssertionKid(rotatedKid);
  // Both profiles, per this file's own policy above -- and here it is load-bearing rather
  // than ceremonial. The gateway Deployment comes from two mutually exclusive generated
  // templates selected by `runtimeBundle.profile`: `runtime-bundle.yaml` (default) and
  // `runtime-bundle-cost-cell.yaml` (cost-cell), and a staging render only ever reaches the
  // second. A `primary` hardcoded back into the default template alone is invisible to a
  // cost-cell-only assertion AND to bundle parity, which proves a faithful regeneration and
  // never a correct one. The previous verifier's refutation of exactly this was wrong.
  for (const { profile, set } of TENANCY_RUNTIME_PROFILES) {
    const rendered = renderHelmChart({
      staging: true,
      set: [...set, `tenancy.operatorAssertionActiveKid=${rotatedKid}`],
    });
    const gateway = rendered.find(
      (document) =>
        document?.kind === 'Deployment' && document?.metadata?.name === 'api-gateway-core',
    );
    const activeKid = gateway.spec.template.spec.containers
      .find((entry) => entry.name === 'api-gateway-core')
      .env.find((entry) => entry.name === 'TENANCY_OPERATOR_ASSERTION_ACTIVE_KID');
    assert.equal(
      activeKid?.value,
      rotatedKid,
      `setting tenancy.operatorAssertionActiveKid must change the kid the gateway signs with in the ${profile} bundle; a template that ignores it makes step 3 of the rotation a no-op wearing a green deploy`,
    );
    // The switchover is only atomic because this value is inline on the pod template, so it
    // has to still be inline in the rotated render, not just in the default one.
    assert.equal(activeKid.valueFrom, undefined);
  }

  // The deploy orchestrator passes the same override to THIS validator so the render it
  // inspects is the render that deploys -- that is what puts the operator's typed kid in
  // front of --reject-placeholders. An unknown argument here is exit code 2 at Runtime, so
  // the two sides of that handshake are pinned together rather than assumed.
  const parsed = parseArgs(['--set-string', `tenancy.operatorAssertionActiveKid=${rotatedKid}`]);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.setStrings, [`tenancy.operatorAssertionActiveKid=${rotatedKid}`]);
  assert.deepEqual(parseArgs(['--set-string', 'novalue']).errors, [
    '--set-string requires key=value',
  ]);

  // `--set` as well, and NOT as an alias of `--set-string`. The orchestrator passes both, and
  // the operator-realm bootstrap switch is the case that needs the typed form:
  // `operatorRealmBootstrap.enabled=true` must reach the chart as a BOOLEAN, because the
  // template tests it as one. Measured on 2026-08-15: the flag's first real run died here with
  // `unknown argument --set` at Runtime -- exit code 2, after the mail gate had passed and
  // after the tailscale release had already upgraded. No committed profile sets it, so nothing
  // in this suite had ever produced one, and the two sides of that handshake were never pinned.
  const bootstrapSet = parseArgs([
    '--set',
    'operatorRealmBootstrap.enabled=true',
    '--set-string',
    'operatorRealmBootstrap.adminEmail=operator@example.com',
  ]);
  assert.deepEqual(bootstrapSet.errors, []);
  assert.deepEqual(bootstrapSet.sets, ['operatorRealmBootstrap.enabled=true']);
  assert.deepEqual(bootstrapSet.setStrings, [
    'operatorRealmBootstrap.adminEmail=operator@example.com',
  ]);
  assert.deepEqual(parseArgs(['--set', 'novalue']).errors, ['--set requires key=value']);

  // Parsed is not rendered. The override has to reach the helm invocation the validator
  // makes, or --reject-placeholders inspects the default render and is blind to the one
  // input a human types by hand: `<newkid>` copied literally out of the runbook. Asserted
  // through the CLI, against the placeholder list the run actually prints.
  const cli = (extra) =>
    childProcess.spawnSync(
      process.execPath,
      [
        'tools/deploy/validate-helm-runtime-chart.mjs',
        '-f',
        'deploy/helm/veyviz-hub/values.yaml',
        '-f',
        'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
        '--reject-placeholders',
        ...extra,
      ],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
  // Both runs fail: a bare checkout has no Terraform overlay. The FACT under test is
  // whether `<newkid>` joins the placeholder list, not whether the run passes.
  assert.match(
    `${cli(['--set-string', 'tenancy.operatorAssertionActiveKid=<newkid>']).stderr}`,
    /unresolved placeholders:[^\r\n]*<newkid>/u,
    'the validator must render WITH the override, or a placeholder kid reaches the cluster',
  );
  assert.doesNotMatch(`${cli([]).stderr}`, /<newkid>/u);

  // Parsing `--set` is not forwarding it. This asserts through the CLI that the flag is
  // ACCEPTED (no `unknown argument`) and that the run gets past argument parsing -- the exact
  // failure that stopped a Runtime phase at exit 2 with the images already built, the mail
  // gate already passed and the tailscale release already upgraded.
  const bootstrapCli = cli(['--set', 'operatorRealmBootstrap.enabled=true']);
  assert.doesNotMatch(
    `${bootstrapCli.stderr}`,
    /unknown argument --set\b/u,
    '--set must be accepted; the orchestrator passes it for the operator-realm bootstrap switch',
  );
  assert.doesNotMatch(`${bootstrapCli.stderr}`, /--set requires key=value/u);

  // THE DISCRIMINATING CONTROL, asserted against THIS FILE'S argument list rather than against
  // Helm. A first attempt at this test rendered through `helm` directly and stayed GREEN while
  // the forwarding was mutated to `--set-string` -- it proved what Helm does, not what the
  // validator does. That is the vacuous-assertion shape this repository keeps finding, caught
  // here by a mutation rather than by review.
  //
  // Why the distinction is worth a control at all: `--set-string` forces a string, so
  // `operatorRealmBootstrap.enabled=false` becomes the non-empty string "false", which Helm's
  // `if` treats as TRUE -- rendering an authorised-only Job on a routine upgrade, the exact
  // thing that chart's own header says must never happen.
  const forwarded = buildHelmTemplateArgs(
    parseArgs([
      '--set',
      'operatorRealmBootstrap.enabled=false',
      '--set-string',
      'operatorRealmBootstrap.adminEmail=operator@example.com',
    ]),
  );
  const setIndex = forwarded.indexOf('operatorRealmBootstrap.enabled=false');
  assert.notEqual(setIndex, -1, 'the --set override must reach the helm template arguments');
  assert.equal(
    forwarded[setIndex - 1],
    '--set',
    'the override must be forwarded as --set; as --set-string, "false" is a truthy string',
  );
  const emailIndex = forwarded.indexOf('operatorRealmBootstrap.adminEmail=operator@example.com');
  assert.equal(forwarded[emailIndex - 1], '--set-string', 'an address is never a typed value');
});

test('the tenancy port is opened by a tenancy-owned policy, never by the shared boundary', () => {
  // The shared platform-core boundary selects EVERY service-pack pod and renders in
  // every profile, so a 7015 allowance there would broaden gateway ingress to all
  // platform-core pods even where tenancy is disabled.
  const shared = renderHelmChart({ production: true }).find(
    (document) =>
      document.kind === 'NetworkPolicy' &&
      document.metadata?.name === 'platform-core-ingress-boundary',
  );
  for (const rule of shared.spec.ingress) {
    assert.ok(
      !(rule.ports ?? []).some((port) => port.port === 7015),
      'the shared platform-core boundary must not carry the tenancy port',
    );
  }

  // WIDENED FROM ONE CALLER TO TWO, DELIBERATELY, AND STILL AN EXACT LIST. IAM reads a
  // tenant's entitlement snapshot over internal RPC while it runs
  // `iam.tenant.bootstrap-roles` (services/iam/src/clients/tenancy-entitlements.client.ts
  // dials TENANCY_SERVICE_HOST:7015). Without this source, that read cannot leave the IAM
  // pod and no customer's product roles are ever created -- the failure is silent at the
  // policy layer and surfaces as a parked saga.
  //
  // WHAT THE WIDENING COSTS, STATED RATHER THAN SMOOTHED OVER. A NetworkPolicy is port-level
  // and cannot distinguish commands, so this admits IAM to EVERY command on
  // `services/tenancy/src/tenancy-command.controller.ts` -- tenant.create, tenant.approve,
  // tenant.list, tenant.get, operation.get, operation.list -- and those sit behind the shared
  // internal token every pod in the cell already holds. IAM goes from admitted to nothing, to
  // admitted to the whole tenancy control plane. An earlier version of this comment claimed the
  // dedicated policy means "nothing else in the mesh can reach the tenancy control plane"; that
  // was port-level reasoning wearing command-level clothes and it is withdrawn.
  //
  // What the list still buys is WHICH PODS may open the socket at all, so it stays EXACT rather
  // than becoming a membership check: a NEW caller must redden it. Order is the rendered
  // order, so a reordering reddens too and is re-pinned on purpose rather than sorted away.
  //
  // `api-gateway-alerts` WAS ADDED DELIBERATELY, and this gate reddened first, which is the whole
  // point of pinning the set. It is not a widening of who may talk to tenancy — it is the same
  // gateway process, split across two Deployments by route group, and the split is what removed it.
  // Since the catalog-realm change every gateway pod MUST read the tenant catalog to know which
  // realms are verifiable; a pod that cannot falls back to the primary realm's JWKS and answers 401
  // to every console-created customer on its route groups. That shipped at revision 25 and took the
  // Alerts page, alert evidence, the alert taxonomy, watchlist alert routing and the notification
  // half of Settings down for every catalog tenant. The companion test
  // `every api-gateway workload is admitted to the tenant catalog on 7015` DERIVES the gateway set
  // from the render, so a future route-group split reddens there without anyone remembering to
  // update this literal.
  //
  // Both bundle profiles use staging values. The mobile owner reads the same guarded catalog
  // when its global switch is on; this permits its socket, not a tenant grant or lifecycle bypass.
  // TCP admission reaches the whole Tenancy listener; command guards remain authoritative.
  for (const profile of [{ staging: true }, { staging: true, set: ['runtimeBundle.profile=default'] }]) {
    for (const mobileEnabled of [false, true]) {
      const documents = renderHelmChart({ ...profile, set: [...(profile.set ?? []), 'tenancy.enabled=true', `mobileApi.enabled=${mobileEnabled}`] });
      const dedicated = documents.find(
        (document) =>
          document.kind === 'NetworkPolicy' &&
          document.metadata?.name === 'tenancy-service-ingress-boundary',
      );
      const label = `${profile.set ? 'default' : 'cost-cell'} bundle, mobile=${mobileEnabled}`;
      assert.ok(dedicated, `${label}: tenancy.enabled=true must render the dedicated ingress policy`);
      assert.equal(
        dedicated.spec.podSelector.matchLabels['app.kubernetes.io/name'],
        'tenancy-service',
        `${label}: the dedicated policy must select only tenancy pods`,
      );
      const [rule, ...extraRules] = dedicated.spec.ingress;
      assert.equal(
        extraRules.length,
        0,
        `${label}: exactly one ingress rule: the internal callers on 7015`,
      );
      assert.deepEqual(
        rule.from,
        ['api-gateway-core', 'api-gateway-alerts', 'iam-service', ...(mobileEnabled ? ['mobile-experience-service'] : [])]
          .map((name) => ({ podSelector: { matchLabels: { 'app.kubernetes.io/name': name } } })),
        `${label}: exactly the existing callers and the enabled mobile owner may reach tenancy`,
      );
      assert.deepEqual(
        rule.ports,
        [{ port: 7015, protocol: 'TCP' }],
        `${label}: the dedicated policy opens exactly the tenancy port`,
      );
      const mobile = documents.find((document) => document.kind === 'Deployment' && document.metadata?.name === 'mobile-experience-service');
      const tenancy = documents.find((document) => document.kind === 'Deployment' && document.metadata?.name === 'tenancy-service');
      const service = documents.find((document) => document.kind === 'Service' && document.metadata?.name === 'tenancy-service');
      assert.ok(mobile && tenancy && service, `${label}: the graph requires both real workloads and the Tenancy Service`);
      const mobileLabels = mobile.spec.template.metadata.labels;
      const tenancyLabels = tenancy.spec.template.metadata.labels;
      assert.ok(labelsMatch(service.spec.selector, tenancyLabels), `${label}: Tenancy Service must resolve the actual target workload`);
      const podPort = resolveServicePodPort(service, 7015, tenancy, 'TENANCY_SERVICE_PORT');
      assert.equal(podPort, 7015, `${label}: listener and policy must agree on the backend port`);
      const guards = ingressPoliciesGuarding(documents, tenancyLabels);
      assert.equal(podPeerAdmitsPort(guards, mobileLabels, podPort), mobileEnabled, `${label}: effective ingress must follow the mobile switch`);
      const egressPolicies = documents.filter((document) => document.kind === 'NetworkPolicy' &&
        (document.spec?.policyTypes ?? []).includes('Egress') && labelsMatch(document.spec?.podSelector?.matchLabels, mobileLabels));
      assert.ok(egressPolicies.length === 0 || podPeerEgressAdmitsPort(egressPolicies, tenancyLabels, podPort), `${label}: mobile egress must reach the same Tenancy backend`);
      const admittedNames = new Set(['api-gateway-core', 'api-gateway-alerts', 'iam-service', ...(mobileEnabled ? ['mobile-experience-service'] : [])]);
      for (const workload of documents.filter((document) => document.kind === 'Deployment')) {
        assert.equal(podPeerAdmitsPort(guards, workload.spec.template.metadata.labels, podPort), admittedNames.has(workload.metadata.name), `${label}: unrelated workload ${workload.metadata.name} must not gain Tenancy admission`);
      }
    }
    const disabled = renderHelmChart({ ...profile, set: [...(profile.set ?? []), 'tenancy.enabled=false', 'mobileApi.enabled=true'] });
    assert.equal(disabled.some((document) => document.kind === 'NetworkPolicy' && document.metadata?.name === 'tenancy-service-ingress-boundary'), false, 'Tenancy disabled must not render a catalog admission edge');
  }
});

test('the gateway can actually reach tenancy: endpoint env and a signed server cert', () => {
  const documents = renderHelmChart({ production: true });

  // The gateway resolves tenancy from TENANCY_SERVICE_HOST/PORT and derives the TLS
  // flag key from them; a missing endpoint here is a route that 502s forever.
  const gatewayConfig = documents.find(
    (document) =>
      document.kind === 'ConfigMap' && document.metadata?.name === 'api-gateway-core-config',
  );
  assert.equal(gatewayConfig.data.TENANCY_SERVICE_HOST, 'tenancy-service');
  assert.equal(gatewayConfig.data.TENANCY_SERVICE_PORT, '7015');
  assert.equal(
    gatewayConfig.data.TENANCY_SERVICE_TLS_ENABLED,
    'true',
    'the tenancy TLS flag must resolve from the runtime placeholder, not render as a literal tag',
  );

  // The tenancy listener fails loud at boot without tenancy-service.crt/.key in the
  // internal PKI secret; the cert list lives in values.internalHttpPki.services.
  const pki = documents.find(
    (document) => document.kind === 'Secret' && document.metadata?.name === 'internal-http-pki',
  );
  assert.ok(pki, 'the internal-http-pki secret must render');
  for (const key of ['tenancy-service.crt', 'tenancy-service.key']) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(pki.data ?? {}, key),
      `internal-http-pki must carry ${key} or the tenancy pod crash-loops at boot`,
    );
  }
});

// --- Integration hub deploy wiring (services/integration-hub, T3-7) ---------
//
// EVERY FACT BELOW IS TIED TO A SECOND, INDEPENDENT SOURCE. The chart cannot know what
// port the process binds, what database it refuses to start against, or which cert file
// it opens -- so those are read out of services/integration-hub and compared with what
// the chart renders. A rename on EITHER side reddens here instead of producing a pod
// that starts and answers nothing, or one that cannot start at all. Assertions that
// compare two chart constants which move together are deliberately absent: they would
// pass through exactly the rename they exist to catch.
//
// The service is READ, never imported: this is a node:test .mjs file and the service is
// TypeScript. Reading source text is the weaker of the two, and it is chosen knowingly --
// a regex that stops matching is a loud failure ("could not read X from Y"), whereas a
// hand-retyped 7016 is a silent one.

/** The RPC port services/integration-hub/src/main.ts actually binds. */
function integrationHubDeclaredPort() {
  const main = fs.readFileSync('services/integration-hub/src/main.ts', 'utf8');
  const declared = /defaultPort:\s*(\d+)/u.exec(main);
  assert.ok(declared, 'services/integration-hub/src/main.ts must declare a defaultPort');
  // The Dockerfile is a THIRD source and it is what the image actually publishes, so a
  // main.ts-only change that left EXPOSE behind is caught before it reaches a cell.
  const dockerfile = fs.readFileSync('services/integration-hub/Dockerfile', 'utf8');
  const exposed = /^EXPOSE\s+(\d+)\s*$/mu.exec(dockerfile);
  assert.ok(exposed, 'services/integration-hub/Dockerfile must EXPOSE its RPC port');
  assert.equal(
    exposed[1],
    declared[1],
    'the Dockerfile and main.ts disagree about the integration hub port',
  );
  return Number(declared[1]);
}

/** The one database services/integration-hub/src/config/mongo.module.ts will boot against. */
function integrationHubDeclaredDatabase() {
  const module = fs.readFileSync('services/integration-hub/src/config/mongo.module.ts', 'utf8');
  const declared = /INTEGRATION_HUB_DATABASE\s*=\s*'([^']+)'/u.exec(module);
  assert.ok(declared, 'integration-hub must declare the database it is the authority for');
  return declared[1];
}

/** The cert basename services/integration-hub/src/main.ts opens out of the internal PKI mount. */
function integrationHubDeclaredTlsCertName() {
  const main = fs.readFileSync('services/integration-hub/src/main.ts', 'utf8');
  const declared = /tlsCertName:\s*'([^']+)'/u.exec(main);
  assert.ok(declared, 'services/integration-hub/src/main.ts must name its TLS cert');
  return declared[1];
}

/** Absolute Node path provided by the digest-pinned runner image and used by its CMD. */
function integrationHubImageProbeExecutable() {
  const dockerfile = fs.readFileSync('services/integration-hub/Dockerfile', 'utf8');
  assert.match(
    dockerfile,
    /^FROM node@sha256:[a-f0-9]{64} AS runner$/mu,
    'integration-hub must use the digest-pinned Node runner that ships /usr/local/bin/node',
  );
  const command = /^CMD\s+(\[[^\r\n]+\])$/mu.exec(dockerfile);
  assert.ok(command, 'integration-hub Dockerfile must declare its runtime CMD');
  const [executable] = JSON.parse(command[1]);
  assert.equal(executable, 'node', 'integration-hub runtime CMD must use the shipped Node binary');
  return '/usr/local/bin/node';
}

const INTEGRATION_HUB_RUNTIME_PROFILES = [
  { profile: 'cost-cell', set: [] },
  { profile: 'default', set: ['runtimeBundle.profile=default'] },
];

for (const { profile, set } of INTEGRATION_HUB_RUNTIME_PROFILES) {
  test(`the integration hub renders only behind its own enable flag (${profile} bundle)`, () => {
    // Both bundles are regenerated from ONE kustomize source, so a semantic defect
    // regenerates byte-identically into both files and bundle parity stays green:
    // parity proves a faithful regeneration, never a correct one.
    for (const values of [{ production: true }, { staging: true }]) {
      const off = renderHelmChart({ ...values, set });
      assert.equal(
        off.filter((document) =>
          String(document?.metadata?.name ?? '').startsWith('integration-hub-'),
        ).length,
        0,
        'no environment may render the integration hub: pack 13 has no code to run and no image is built',
      );
      // The Mongo authority it would mount is created by no Terraform module today
      // (tenant-cell mints one <name>-mongo-uri per mongodb_service_authorities entry
      // and integration-hub is not one). Nothing may name that secret while the switch
      // is off, or the CSI driver fails a mount for a workload nobody asked for.
      assert.equal(
        off.filter((document) => JSON.stringify(document).includes('integration-hub-mongo-uri'))
          .length,
        0,
        'nothing may reference the integration hub Mongo secret on a cell that does not run it',
      );
      // Switched on in the SAME values profile that was just proved to render nothing, so
      // a wiring defect that only exists in one product profile cannot hide behind the
      // other. The two profiles carry different project ids and secret prefixes, which is
      // exactly where a rendered secret reference drifts.
      assertIntegrationHubWiring(
        renderHelmChart({ ...values, set: [...set, 'integrationHub.enabled=true'] }),
        values.production
          ? 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml'
          : 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
      );
    }
  });
}

const INTEGRATION_HUB_STAGING_VALUES =
  'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml';

function integrationHubMutationFixture() {
  return {
    documents: structuredClone(
      renderHelmChart({ staging: true, set: ['integrationHub.enabled=true'] }),
    ),
    productValuesFile: INTEGRATION_HUB_STAGING_VALUES,
  };
}

function integrationHubDocument(documents, kind, name) {
  const document = documents.find(
    (candidate) => candidate.kind === kind && candidate.metadata?.name === name,
  );
  assert.ok(document, `mutation fixture must render ${kind}/${name}`);
  return document;
}

function sharedIntegrationHubIngressPort(documents) {
  const policy = integrationHubDocument(
    documents,
    'NetworkPolicy',
    'platform-core-ingress-boundary',
  );
  const portEntry = policy.spec.ingress
    .flatMap((rule) => rule.ports ?? [])
    .find((entry) => entry.protocol === 'TCP' && entry.port === 7001);
  assert.ok(portEntry, 'mutation fixture must carry the shared TCP/7001 ingress entry');
  return portEntry;
}

test('integration hub ingress gate rejects a range that ends on the RPC port', () => {
  const { documents, productValuesFile } = integrationHubMutationFixture();
  sharedIntegrationHubIngressPort(documents).endPort = integrationHubDeclaredPort();

  assert.throws(
    () => assertIntegrationHubWiring(documents, productValuesFile),
    /integration hub ingress port .*endPort/u,
    'the ingress union gate must reject endPort before classifying the starting port',
  );
});

test('integration hub ingress gate rejects a named port that resolves to the RPC port', () => {
  const { documents, productValuesFile } = integrationHubMutationFixture();
  const deployment = integrationHubDocument(documents, 'Deployment', 'integration-hub-service');
  sharedIntegrationHubIngressPort(documents).port =
    deployment.spec.template.spec.containers[0].ports[0].name;

  assert.throws(
    () => assertIntegrationHubWiring(documents, productValuesFile),
    /integration hub ingress port .*non-numeric/u,
    'the ingress union gate must reject named ports before comparing port numbers',
  );
});

test('integration hub Service selector gate rejects deleting the workload name', () => {
  const { documents, productValuesFile } = integrationHubMutationFixture();
  const service = integrationHubDocument(documents, 'Service', 'integration-hub-service');
  delete service.spec.selector['app.kubernetes.io/name'];

  assert.throws(
    () => assertIntegrationHubWiring(documents, productValuesFile),
    /Service must select exactly/u,
    'the Service selector gate must reject a broad component-only selector',
  );
});

for (const policyName of [
  'integration-hub-service-ingress-boundary',
  'integration-hub-service-egress-boundary',
]) {
  test(`integration hub selector gate rejects an extra label on ${policyName}`, () => {
    const { documents, productValuesFile } = integrationHubMutationFixture();
    const policy = integrationHubDocument(documents, 'NetworkPolicy', policyName);
    policy.spec.podSelector.matchLabels['app.kubernetes.io/component'] = 'platform-core';

    assert.throws(
      () => assertIntegrationHubWiring(documents, productValuesFile),
      new RegExp(`${policyName} must select exactly`, 'u'),
      `${policyName} must use the exact workload-name selector, not any matching superset`,
    );
  });
}

test('integration hub readiness gate rejects a blank exec command element', () => {
  const { documents, productValuesFile } = integrationHubMutationFixture();
  const deployment = integrationHubDocument(documents, 'Deployment', 'integration-hub-service');
  deployment.spec.template.spec.containers[0].readinessProbe = {
    exec: { command: [''] },
  };

  assert.throws(
    () => assertIntegrationHubWiring(documents, productValuesFile),
    /every exec readiness command element must be a non-empty string/u,
    'the readiness gate must reject command arrays whose only element cannot run',
  );
});

test('integration hub readiness gate rejects an executable the image does not ship', () => {
  const { documents, productValuesFile } = integrationHubMutationFixture();
  const deployment = integrationHubDocument(documents, 'Deployment', 'integration-hub-service');
  deployment.spec.template.spec.containers[0].readinessProbe = {
    exec: { command: ['/not-in-the-image/integration-hub-readiness'] },
  };

  assert.throws(
    () => assertIntegrationHubWiring(documents, productValuesFile),
    /exec readiness must use the executable the integration hub image ships/u,
    'the readiness gate must bind its executable to the image instead of accepting any path',
  );
});

test('a disabled integration hub mints no PKI key pair on a fresh install', () => {
  const documents = renderHelmChart({ staging: true });
  const pki = integrationHubDocument(documents, 'Secret', 'internal-http-pki');
  for (const suffix of ['crt', 'key']) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(pki.data ?? {}, `integration-hub-service.${suffix}`),
      false,
      `integrationHub.enabled=false must not generate integration-hub-service.${suffix}`,
    );
  }
});

function assertIntegrationHubWiring(on, productValuesFile) {
  const port = integrationHubDeclaredPort();
  const byKind = new Map(
    on
      .filter((document) => String(document?.metadata?.name ?? '').startsWith('integration-hub-'))
      .map((document) => [`${document.kind}/${document.metadata.name}`, document]),
  );
  for (const key of [
    'ServiceAccount/integration-hub-service',
    'ConfigMap/integration-hub-config',
    'Service/integration-hub-service',
    'Deployment/integration-hub-service',
    'SecretProviderClass/integration-hub-service-secret-manager-placeholder',
    'NetworkPolicy/integration-hub-service-ingress-boundary',
    'NetworkPolicy/integration-hub-service-egress-boundary',
  ]) {
    assert.ok(byKind.has(key), `integrationHub.enabled=true must render ${key}`);
  }

  const deployment = byKind.get('Deployment/integration-hub-service');
  const container = deployment.spec.template.spec.containers.find(
    (entry) => entry.name === 'integration-hub-service',
  );

  // THE IMAGE IS THIS WORKLOAD'S OWN. The chart falls through to
  // `<key>:phase-1-scaffold` while no digest is published, and every sibling entry in
  // IMAGE_KEYS (tools/deploy/render-helm-runtime-bundle.mjs) is one line away, so a
  // copy-paste puts a DIFFERENT service inside the hub's Deployment, its NetworkPolicy
  // and its Mongo authority -- a running pod that answers the wrong commands. Compared
  // with the container name rather than a retyped literal, so a digest-pinned values
  // file (registry host, repository path, `@sha256:`) still satisfies it.
  assert.equal(
    container.image.split('@')[0].split(':')[0].split('/').pop(),
    container.name,
    'the integration hub Deployment must run the integration hub image, not a sibling service',
  );

  // SELECTORS ARE EXACTLY THE WORKLOAD-NAME LABEL THE CONTAINER DEFINES, never a retyped
  // constant and never merely a matching subset of the pod labels. A selector that keeps
  // only `component: platform-core` still matches this pod, so membership-only checks pass,
  // but it also selects every sibling in the pack. A second label is refused for the same
  // reason: future label churn must not silently widen or empty the Service or either policy.
  //
  // Only the Service and the two hub NetworkPolicies are checked, and that is measured rather than
  // assumed: rewriteDeploymentApplyCompatibility in
  // tools/deploy/render-helm-runtime-bundle.mjs writes the Deployment's own selector AND
  // spreads the same object into the pod template labels, so those two cannot disagree
  // and asserting it would be a test that cannot fail. The Service is NOT in that
  // renderer's SERVICE_SELECTOR_ALIGNED_TO_DEPLOYMENT set, so its selector stays
  // hand-authored in deploy/k8s/base while the pod's label is generated -- which is
  // exactly the seam that drifts.
  const podLabels = deployment.spec.template.metadata.labels;
  const workloadSelector = { 'app.kubernetes.io/name': container.name };
  assert.deepEqual(
    byKind.get('Service/integration-hub-service').spec.selector,
    workloadSelector,
    `the Service must select exactly ${JSON.stringify(workloadSelector)}`,
  );

  // ONE PORT AND ONE PORT NAME, EVERY PLACE. The NUMBER comes from main.ts; the NAME is
  // read off the container, because the Service targetPort and both probes address the
  // port by name and kubelet resolves that name against this list alone. Rename it here
  // only and the Service forwards to a port nothing publishes while the probes cannot
  // resolve a port at all -- neither of which the port NUMBER can see.
  const [containerPort, ...extraPorts] = container.ports;
  assert.equal(extraPorts.length, 0, 'the integration hub opens exactly one port');
  assert.equal(containerPort.containerPort, port);
  const portName = containerPort.name;
  assert.deepEqual(
    byKind.get('Service/integration-hub-service').spec.ports,
    [{ name: portName, port, targetPort: portName }],
    'the Service must publish the declared port and forward to the container port by name',
  );

  const configMap = byKind.get('ConfigMap/integration-hub-config');
  const config = configMap.data;
  // AND THE POD MUST ACTUALLY CONSUME IT. Every key asserted below is inert if envFrom
  // names a ConfigMap nothing renders: the container starts, reads none of it and falls
  // back to its compiled defaults -- including the bind port and the one database it
  // refuses to boot against.
  assert.deepEqual(
    (container.envFrom ?? []).map((entry) => entry.configMapRef?.name),
    [configMap.metadata.name],
    'the pod must load the ConfigMap this chart renders, not one nothing creates',
  );
  assert.equal(config.INTEGRATION_HUB_SERVICE_PORT, String(port));
  // The key NAME is read from main.ts too: portEnvKeys is what the process looks up, and
  // a ConfigMap spelling a key the process never reads leaves it on its compiled default.
  const main = fs.readFileSync('services/integration-hub/src/main.ts', 'utf8');
  for (const key of ['INTEGRATION_HUB_SERVICE_PORT', 'INTEGRATION_HUB_HOST']) {
    assert.ok(main.includes(`'${key}'`), `${key} must be a key services/integration-hub reads`);
    assert.ok(key in config, `integration-hub-config must carry ${key}`);
  }

  // Liveness is a TCP accept and that is correct for as long as the service exists: it
  // asks whether the process is running, and nothing more.
  assert.equal(container.livenessProbe.tcpSocket?.port, portName);
  assert.equal(container.livenessProbe.httpGet, undefined);

  // READINESS IS DELIBERATELY NOT PINNED TO tcpSocket, AND THAT IS A RECORDED GAP RATHER
  // THAN A PREFERENCE. `health.ready`
  // (services/integration-hub/src/health/integration-hub-health.controller.ts) runs a
  // bounded `{ ping: 1 }` and FAILS on a stale connection; a TCP accept on this port sees
  // none of that, so after a successful boot the Mongo authority behind the money ledger
  // can go away while the pod stays Ready and keeps taking traffic. Closing it needs a
  // compiled probe entrypoint inside the image -- services/integration-hub/Dockerfile
  // copies only `dist`, so nothing an exec probe could call is shipped today -- which is
  // `services/**` and not this lane's to write. It is registered as an enablement blocker
  // in docs/platform/multi-tenant-provisioning/delivery/contract-requests/l10-1.md.
  //
  // What is asserted here is true of ANY probe this pod may use, so landing the real one
  // does not require relaxing a test first: it must exist, it must not be httpGet (the
  // service opens no HTTP listener at all), and while it stays a TCP probe it must name
  // the port the container declares.
  //
  // "NOT httpGet" IS NOT THE SAME AS "USABLE", which is what leaving the gap open at that
  // width cost. A probe is a discriminated union of exactly one handler, and `{}`, a
  // handler key Kubernetes does not define, or two handlers at once are all "not httpGet":
  // the first two leave the pod NotReady for ever with no probe to read, the third is
  // rejected by the API server, and all three would land as a failed rollout that this
  // gate called fine. `grpc` is named and refused on its own: it is a real handler and a
  // plausible next guess, and it would be answered by nothing -- this process opens one
  // Nest TCP listener (services/integration-hub/src/bootstrap-microservice.ts).
  assert.ok(container.readinessProbe, 'the integration hub must declare a readiness probe');
  assert.equal(
    container.readinessProbe.httpGet,
    undefined,
    'integration-hub serves no HTTP: an httpGet probe fail-closes a healthy pod forever',
  );
  const readinessHandlers = ['exec', 'grpc', 'httpGet', 'tcpSocket'].filter(
    (handler) => container.readinessProbe[handler] !== undefined,
  );
  assert.equal(
    readinessHandlers.length,
    1,
    `a readiness probe carries exactly one handler; this one carries [${readinessHandlers.join(', ')}]`,
  );
  const [readinessHandler] = readinessHandlers;
  assert.ok(
    ['tcpSocket', 'exec'].includes(readinessHandler),
    `${readinessHandler} readiness cannot be answered by a Nest TCP listener: use tcpSocket, or an exec probe once one is shipped in the image`,
  );
  // NAMING A HANDLER IS NOT CONFIGURING ONE, and the two ways of getting that wrong both
  // read as "exactly one handler, and not httpGet". `tcpSocket: null` is refused outright by
  // the API server, so the rollout fails; `exec: {}` is ACCEPTED and then never satisfied,
  // so the pod stays NotReady for ever with no probe output to read and the deploy reports a
  // rollout timeout naming nothing. The falsey-skip this replaced -- `if (probe.tcpSocket)`
  // -- validated neither, because both are falsey or empty. So the handler's CONTENTS are
  // checked here, not merely its name.
  const readinessHandlerValue = container.readinessProbe[readinessHandler];
  assert.ok(
    readinessHandlerValue !== null && typeof readinessHandlerValue === 'object',
    `the ${readinessHandler} readiness handler is ${JSON.stringify(readinessHandlerValue)}, which is not a probe kubelet can run`,
  );
  if (readinessHandler === 'tcpSocket') {
    assert.equal(
      readinessHandlerValue.port,
      portName,
      'a tcpSocket readiness probe must name the port the container declares, or kubelet has no port to dial',
    );
  } else {
    const command = readinessHandlerValue.command;
    assert.ok(
      Array.isArray(command) && command.length > 0,
      'an exec readiness probe with no command is never satisfied: the pod stays NotReady for ever',
    );
    assert.ok(
      command.every((entry) => typeof entry === 'string' && entry.trim().length > 0),
      'every exec readiness command element must be a non-empty string',
    );
    assert.equal(
      command[0],
      integrationHubImageProbeExecutable(),
      'exec readiness must use the executable the integration hub image ships at /usr/local/bin/node',
    );
  }

  // THE UID THE POD ASKS FOR AND THE UID THE IMAGE SHIPS. runAsNonRoot is on, so uid 0
  // does not start at all, and any other non-root uid cannot read the 10001-owned app
  // tree -- both are a pod that never runs, reported by the deploy as a rollout timeout.
  const dockerfileUser = /^USER\s+(\d+)/mu.exec(
    fs.readFileSync('services/integration-hub/Dockerfile', 'utf8'),
  );
  assert.ok(dockerfileUser, 'services/integration-hub/Dockerfile must run as a fixed uid');
  const podSecurity = deployment.spec.template.spec.securityContext;
  assert.equal(podSecurity.runAsNonRoot, true);
  assert.equal(
    String(podSecurity.runAsUser),
    dockerfileUser[1],
    'the uid the pod requests and the uid the image ships must agree',
  );

  // The database the process compares its resolved authority against and STOPS on a
  // mismatch. Read from mongo.module.ts, not retyped: renaming the constant there
  // without moving this value is a boot loop, not a config drift.
  assert.equal(config.INTEGRATION_HUB_MONGO_DB, integrationHubDeclaredDatabase());

  // THE MOUNT AND THE FILE THE PROCESS OPENS, TIED ACROSS TWO DOCUMENTS. The env values
  // are literal paths in the Deployment; the file that appears at each path is decided by
  // the SecretProviderClass `path`. Asserting either alone passes for a pod that reads a
  // file nothing writes.
  const env = new Map(container.env.map((entry) => [entry.name, entry.value]));
  const csiVolume = deployment.spec.template.spec.volumes.find(
    (volume) => volume.csi?.driver === 'secrets-store-gke.csi.k8s.io',
  );
  assert.equal(
    csiVolume.csi.volumeAttributes.secretProviderClass,
    'integration-hub-service-secret-manager-placeholder',
    'the pod must mount the class this chart renders, not one nothing creates',
  );
  const mountPath = container.volumeMounts.find((mount) => mount.name === csiVolume.name).mountPath;
  assert.equal(mountPath, config.SECRET_MOUNT_PATH);
  const secrets = yaml.load(
    byKind.get('SecretProviderClass/integration-hub-service-secret-manager-placeholder').spec
      .parameters.secrets,
  );
  const pathFor = (fileName) => `${mountPath}/${fileName}`;
  assert.equal(env.get('INTEGRATION_HUB_MONGO_URI_FILE'), pathFor('MONGO_URI'));
  // bootstrap-microservice.ts THROWS without a token, so this is the difference between
  // an RPC owner that fails closed at boot and one that never starts for a reason nobody
  // can read off a probe.
  assert.equal(env.get('INTERNAL_SERVICE_TOKEN_FILE'), pathFor('INTERNAL_SERVICE_TOKEN'));
  assert.deepEqual(
    secrets.map((entry) => entry.path),
    ['MONGO_URI', 'INTERNAL_SERVICE_TOKEN'],
    'exactly two mounted secrets: no payment-provider key may appear here without an owner decision',
  );
  // The resource NAME matters as much as the path: a mount resolving the wrong secret
  // still produces a file at the right place, so asserting paths alone cannot catch it.
  assert.match(secrets[0].resourceName, /-integration-hub-mongo-uri\/versions\//u);
  assert.match(secrets[1].resourceName, /-api-internal-service-token\/versions\//u);

  assert.equal(
    deployment.spec.template.spec.serviceAccountName,
    byKind.get('ServiceAccount/integration-hub-service').metadata.name,
    'the pod must name a service account this chart actually renders',
  );

  // THE TLS SEAM, ACROSS THREE SOURCES. main.ts names the cert basename and defaults TLS
  // ON, bootstrap-microservice.ts THROWS when the pair is missing rather than falling back
  // to plaintext, the pod mounts the PKI secret at INTERNAL_SERVICE_CERT_DIR, and the key
  // pair only exists when internal-http-pki.yaml appends this service under the same enable
  // flag as the workload. Break that condition and either a disabled install mints an unused
  // private key or an enabled pod crash-loops at boot with the deploy reporting success.
  const certName = integrationHubDeclaredTlsCertName();
  const certDir =
    /DEFAULT_INTERNAL_SERVICE_CERT_DIR[\s\S]*?'([^']+)'/u.exec(
      fs.readFileSync('services/integration-hub/src/bootstrap-microservice.ts', 'utf8'),
    )?.[1] ?? '';
  assert.ok(certDir.startsWith('/'), 'integration-hub must declare its internal PKI cert dir');
  const chartValues = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  // The SAME resolution the chart performs: `veyviz-hub.runtimeValue` reads
  // .Values.runtimePlaceholders (deploy/helm/veyviz-hub/templates/_helpers.tpl), and helm
  // merges that map key-by-key across the -f files, so the product profile's entry wins over
  // the base one. Reading only values.yaml would compare this cell's rendered resolver
  // address against a DIFFERENT cell's -- the two files disagree on cluster-dns-ip today.
  const placeholders = {
    ...(chartValues.runtimePlaceholders ?? {}),
    ...(yaml.load(fs.readFileSync(productValuesFile, 'utf8')).runtimePlaceholders ?? {}),
  };
  const pki = on.find(
    (document) => document.kind === 'Secret' && document.metadata?.name === 'internal-http-pki',
  );
  // THE MOUNT, THE VOLUME AND THE SECRET, TIED. The mount path alone cannot see which
  // Secret shows up there, and a volume naming a Secret nothing renders is a pod stuck in
  // ContainerCreating -- the same outcome as a missing cert, reached a different way and
  // invisible to every path-only assertion.
  const pkiMount = container.volumeMounts.find((mount) => mount.mountPath === certDir);
  assert.ok(
    pkiMount,
    `the pod must mount the internal PKI at ${certDir}, which is where the process opens ${certName}.crt`,
  );
  const pkiVolume = deployment.spec.template.spec.volumes.find(
    (volume) => volume.name === pkiMount.name,
  );
  assert.equal(
    pkiVolume?.secret?.secretName,
    pki?.metadata?.name,
    'the PKI mount must be backed by the internal-http-pki Secret this chart renders',
  );
  // NODE_EXTRA_CA_CERTS is what makes the mounted bundle trusted at all. A path outside
  // the mount, or one naming a file this Secret does not carry, leaves Node on the public
  // trust store, so every internal TLS peer becomes unverifiable while the pod boots
  // cleanly and reports Ready.
  const caCertsPath = env.get('NODE_EXTRA_CA_CERTS') ?? '';
  assert.ok(
    caCertsPath.startsWith(`${certDir}/`),
    `NODE_EXTRA_CA_CERTS must sit inside the mounted PKI at ${certDir}, not at ${caCertsPath}`,
  );
  assert.ok(
    Object.prototype.hasOwnProperty.call(pki?.data ?? {}, caCertsPath.slice(certDir.length + 1)),
    `internal-http-pki must carry ${caCertsPath.slice(certDir.length + 1)} or NODE_EXTRA_CA_CERTS names a file nothing writes`,
  );
  for (const key of [`${certName}.crt`, `${certName}.key`]) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(pki?.data ?? {}, key),
      `internal-http-pki must carry ${key} or the integration hub pod crash-loops at boot`,
    );
  }

  // EXACT LIST, not a membership check: a second caller must be added deliberately. The
  // hub owns the money ledger and the provider webhook intake, and the whole point of
  // pack 12 is that the webhook arrives at the gateway and is forwarded over internal
  // RPC -- the hub opens no public listener of its own.
  const policy = byKind.get('NetworkPolicy/integration-hub-service-ingress-boundary');
  const egressPolicy = byKind.get('NetworkPolicy/integration-hub-service-egress-boundary');
  for (const candidate of [policy, egressPolicy]) {
    assert.deepEqual(
      candidate.spec.podSelector.matchLabels,
      workloadSelector,
      `${candidate.metadata.name} must select exactly ${JSON.stringify(workloadSelector)}`,
    );
  }
  const [rule, ...extraRules] = policy.spec.ingress;
  assert.equal(extraRules.length, 0, 'exactly one ingress rule: the gateway on the RPC port');
  // THE WHOLE PEER, not the app label read out of it. A peer keeps every field it carries, and
  // `namespaceSelector: {}` beside this podSelector means "a pod with that label in ANY
  // namespace" -- which is how a peer that reads as one in-cell service silently becomes every
  // namespace in the cluster. Projecting the label out of it maps that peer to the same string
  // as a correct one, so the projection could never see it.
  const gatewayPeer = {
    podSelector: { matchLabels: { 'app.kubernetes.io/name': 'api-gateway-core' } },
  };
  assert.deepEqual(rule.from, [gatewayPeer], 'only the gateway may reach the integration hub');
  // Protocol AND port. A NetworkPolicy port entry with the wrong protocol admits nothing
  // on the RPC socket while still reading as an allowance, so the gateway is dropped by a
  // rule that looks like it opens the door.
  assert.deepEqual(
    rule.ports,
    [{ protocol: 'TCP', port }],
    'the one allowed port is the TCP RPC port',
  );

  // The shared platform-core boundary selects EVERY service-pack pod and renders in every
  // profile, so an allowance for this port there would open it on all of them -- including
  // cells that do not run the hub at all.
  const shared = on.find(
    (document) =>
      document.kind === 'NetworkPolicy' &&
      document.metadata?.name === 'platform-core-ingress-boundary',
  );
  for (const sharedRule of shared.spec.ingress) {
    // AN OMITTED `ports` IS NOT A NARROW RULE, IT IS EVERY PORT. Reading `ports ?? []` as
    // "carries no allowance" inverts the Kubernetes meaning: a rule with no ports admits its
    // peers on ALL ports of every pod this shared policy selects, the hub included. So the
    // absence has to be refused before the contents are examined, or the widest possible rule
    // is the one shape that passes a test written to forbid exactly it.
    assert.ok(
      Array.isArray(sharedRule.ports) && sharedRule.ports.length > 0,
      'a shared platform-core ingress rule with no ports admits every port on every platform-core pod, the integration hub included',
    );
    assert.ok(
      !sharedRule.ports.some((entry) => entry.port === port),
      'the shared platform-core boundary must not carry the integration hub port',
    );
  }

  // THE EFFECTIVE UNION, NOT ONE DOCUMENT AT A TIME. Kubernetes takes the union of every
  // NetworkPolicy whose podSelector matches a pod, so a rule proved narrow in the hub's own
  // policy is not narrow in the cell if a second policy widens it -- and a DIRECTION named by
  // no policy at all is unrestricted, which is the opposite of what reading one policy
  // suggests. Both halves are checked here against the pod labels that actually render.
  const selectsHubPod = (candidate) =>
    Object.entries(candidate.spec?.podSelector?.matchLabels ?? {}).every(
      ([key, value]) => podLabels?.[key] === value,
    );
  const selecting = on.filter(
    (document) => document.kind === 'NetworkPolicy' && selectsHubPod(document),
  );
  for (const selector of selecting) {
    for (const ingressRule of selector.spec.ingress ?? []) {
      for (const portEntry of ingressRule.ports ?? []) {
        const unreviewedPortFields = Object.keys(portEntry).filter(
          (key) => key !== 'protocol' && key !== 'port',
        );
        assert.deepEqual(
          unreviewedPortFields,
          [],
          `integration hub ingress port ${JSON.stringify(portEntry)} carries ${unreviewedPortFields.join(', ')}: endPort turns one reviewed port into a RANGE`,
        );
        assert.ok(
          Number.isInteger(portEntry.port),
          `integration hub ingress port ${JSON.stringify(portEntry.port)} is non-numeric; a named port can resolve to the hub RPC socket`,
        );
      }
      const admitsRpcPort =
        !Array.isArray(ingressRule.ports) ||
        ingressRule.ports.length === 0 ||
        ingressRule.ports.some(
          (entry) => entry.port === port && (entry.protocol ?? 'TCP') === 'TCP',
        );
      if (!admitsRpcPort) continue;
      assert.deepEqual(
        ingressRule.from,
        [gatewayPeer],
        `${selector.metadata.name} admits the integration hub RPC port from something other than the gateway`,
      );
    }
  }

  // EGRESS. Without a policy naming it, this pod -- which holds the Mongo URI for the money
  // ledger and the cell's shared internal service token -- may open a connection to anywhere
  // on the internet. That is the state a NetworkPolicy review of the ingress document alone
  // reports as "one caller, one port".
  //
  // AND `policyTypes` IS DERIVED HERE, NEVER READ RAW, because Kubernetes fills the field in
  // when it is omitted: Ingress always, plus Egress whenever the policy carries egress rules.
  // So a policy written with no `policyTypes` and `egress: [{}]` is an EFFECTIVE Egress policy
  // whose one rule names no destination and no port -- the widest outbound allowance there is
  // -- while a check reading the literal field sees no Egress policy at all and skips it. That
  // is the exact shape this block exists to catch, so it cannot be the shape it cannot see.
  const effectivePolicyTypes = (candidate) =>
    Array.isArray(candidate.spec?.policyTypes) && candidate.spec.policyTypes.length > 0
      ? candidate.spec.policyTypes
      : ['Ingress', ...((candidate.spec?.egress ?? []).length > 0 ? ['Egress'] : [])];
  const restrictsEgress = (candidate) => effectivePolicyTypes(candidate).includes('Egress');
  assert.ok(
    selecting.some(restrictsEgress),
    'no policy selecting the integration hub restricts Egress, so the pod holding the money ledger credentials can reach anything',
  );
  const egressRules = selecting.flatMap((candidate) =>
    restrictsEgress(candidate) ? (candidate.spec.egress ?? []) : [],
  );

  // THE RESOLVERS THIS CELL ACTUALLY RUNS, resolved the way the chart resolves them rather
  // than retyped: the ipBlock is a `veyviz-hub.runtimeValue` lookup, and the two product
  // profiles disagree on cluster-dns-ip, so a retyped literal would be wrong in one of the
  // two renders this test drives. Both kube-system forms are present because which one a
  // cell uses depends on its Dataplane and NodeLocal DNSCache settings -- see the comment on
  // deploy/k8s/base/platform-core/integration-hub/network-policy.yaml.
  //
  // EVERY ENTRY NAMES A RESOLVER. `<cluster-pod-cidr>` and a bare
  // `kubernetes.io/metadata.name: kube-system` namespaceSelector used to be admitted here
  // too, and neither is a resolver destination: the first is EVERY POD IN THE CLUSTER and the
  // second is every pod in kube-system. Port 53 does not make a destination safe -- any
  // listener that binds it inside either set receives whatever the hub sends, and the hub
  // holds the money ledger's Mongo URI, the cell's shared internal service token and, once
  // pack 12 lands, payment-provider credentials. A gate that refuses 0.0.0.0/0 and then
  // approves the whole pod network on one port has renamed the exfiltration path, not closed
  // it. Both shapes were removed from the policy in the same commit as from this list.
  const kubeSystem = { matchLabels: { 'kubernetes.io/metadata.name': 'kube-system' } };
  const dnsPeers = [
    { ipBlock: { cidr: `${placeholders['cluster-dns-ip']}/32` } },
    ...['kube-dns', 'node-local-dns'].map((app) => ({
      namespaceSelector: kubeSystem,
      podSelector: { matchLabels: { 'k8s-app': app } },
    })),
  ];
  const approvedEgressPeer = {
    namespaceSelector: {
      matchLabels: { 'platform.veyviz.com/namespace-role': 'approved-egress' },
    },
    podSelector: { matchLabels: { 'app.kubernetes.io/name': 'approved-webhook-egress' } },
  };

  // THE CLOSED ALLOWLIST, AND ITS UNIT IS ONE (peer, protocol, port) TRIPLE. Kubernetes takes
  // the CROSS PRODUCT of a rule's `to` and its `ports`, so the triple is the thing that is
  // actually granted and therefore the thing that has to be approved -- never a port number
  // on its own, which names no destination and no protocol. Classified on the number alone,
  // three different doors read as the three approved ones: `8.8.8.8/32` on 53 is not the
  // cluster resolver, it is DNS exfiltration to a public server; UDP 27017 is not a Mongo
  // connection at all, it is an open UDP door wearing Mongo's number; and port 80 to every
  // pod in an approved-egress namespace is neither the gateway nor TLS.
  //
  // Classifying the RULE by its whole port set -- the previous form, which compared the
  // sorted set against the literal string `TCP/53 UDP/53` -- was ALSO wrong in the harmless
  // direction: two rules each carrying one protocol to kube-dns grant exactly what one rule
  // carrying both grants, and it refused both because neither set equalled that string. The
  // triple has no opinion about how the rules are split.
  //
  // The TCP/443 number and the approved-egress workload name stay hand-maintained on purpose:
  // a NEW outbound class should cost a deliberate edit here, not slip in behind a pattern.
  const allowances = [
    ...dnsPeers.flatMap((peer) => [
      { peer, protocol: 'UDP', port: 53 },
      { peer, protocol: 'TCP', port: 53 },
    ]),
    {
      peer: {
        podSelector: { matchLabels: { 'app.kubernetes.io/name': chartValues.mongodb.name } },
      },
      protocol: 'TCP',
      port: chartValues.mongodb.port,
    },
    { peer: approvedEgressPeer, protocol: 'TCP', port: 443 },
  ];

  for (const egressRule of egressRules) {
    // Same inversion as above, in the other direction: an egress rule with no `to` reaches
    // every destination and one with no `ports` reaches every port on the ones it names.
    assert.ok(
      Array.isArray(egressRule.to) && egressRule.to.length > 0,
      'an integration hub egress rule with no `to` reaches every destination in the cluster and outside it',
    );
    assert.ok(
      Array.isArray(egressRule.ports) && egressRule.ports.length > 0,
      'an integration hub egress rule with no `ports` reaches every port on the destinations it names',
    );
    for (const peer of egressRule.to) {
      assert.notEqual(
        peer.ipBlock?.cidr,
        '0.0.0.0/0',
        'the integration hub must not carry an unrestricted egress ipBlock',
      );
    }
    for (const portEntry of egressRule.ports) {
      // A NetworkPolicyPort IS NOT (protocol, port): it also carries `endPort`, and reading
      // the starting port alone discards the only field that says how far the allowance
      // reaches. `{protocol: TCP, port: 53, endPort: 65535}` normalises to the same `TCP/53`
      // as the reviewed entry and opens every TCP port above 52 on every destination the
      // rule names. Nothing below can see that, so the whole entry is refused unless it is
      // exactly the two fields every allowance in this list is written with -- which also
      // refuses any future NetworkPolicyPort field rather than silently dropping it.
      const unreviewedPortFields = Object.keys(portEntry).filter(
        (key) => key !== 'protocol' && key !== 'port',
      );
      assert.deepEqual(
        unreviewedPortFields,
        [],
        `integration hub egress port ${JSON.stringify(portEntry)} carries ${unreviewedPortFields.join(', ')}: endPort turns one reviewed port into a RANGE, and every allowance here is a single port`,
      );
      const protocol = portEntry.protocol ?? 'TCP';
      for (const peer of egressRule.to) {
        assert.ok(
          allowances.some(
            (approved) =>
              approved.protocol === protocol &&
              approved.port === portEntry.port &&
              isDeepStrictEqual(approved.peer, peer),
          ),
          `integration hub egress ${protocol}/${portEntry.port} to ${JSON.stringify(peer)} is neither a resolver this cell renders, the Mongo authority, nor the approved-egress gateway`,
        );
      }
    }
  }
}

/**
 * Every top-level document in a rendered runtime bundle, paired with the stack of column-0
 * `{{- if ... }}` conditions that actually enclose it.
 *
 * WHY A PARSER AND NOT A `split()`. The gate is applied by NAME PREFIX in
 * render-helm-runtime-bundle.mjs, so a resource added to the hub's kustomize source under a
 * name that does not start with `integration-hub` renders UNCONDITIONALLY. The previous form
 * of this check cut the file on `{{- if .Values.` and skipped the whole chunk that began with
 * the hub's gate -- which swallowed everything between that gate's `{{- end }}` and the NEXT
 * `.Values` conditional, so an ungated document sitting exactly there was never examined. It
 * was also blind by construction: it looked for the same `integration-hub` string that the
 * misnamed resource does not carry.
 *
 * The renderer emits one document per `---`, each either bare or wrapped as
 * `{{- if COND }}` / body / `{{- end }}`, and every block directive it writes at column 0 is
 * that pair (measured at this commit: 87 openers and 87 closers in each bundle, all `{{- `;
 * the seventh integration-hub document moved it from the 86 an earlier revision counted, so
 * re-measure rather than trusting the number). Directives written INSIDE a
 * document by wrapEgressRule/wrapOptionalProviderBindings are indented, so the column-0 anchor
 * is what separates document structure from field structure. kind/name are read the same cheap
 * way tools/deploy/audit-helm-runtime-bundle-parity.mjs reads them, because the body is a Helm
 * template and `cidr: {{ ... }}/32` is not loadable YAML.
 */
function runtimeBundleDocuments(bundlePath, source = fs.readFileSync(bundlePath, 'utf8')) {
  const lines = source.replace(/\r\n/gu, '\n').split('\n');
  const documents = [];
  const gates = [];
  let body = [];
  let bodyGates = [];

  const flush = () => {
    const kind = /^kind:\s*(\S+)\s*$/mu.exec(body.join('\n'))?.[1];
    const metadataIndex = body.findIndex((line) => /^metadata:\s*$/u.test(line));
    let name;
    for (let index = metadataIndex + 1; metadataIndex >= 0 && index < body.length; index += 1) {
      if (body[index] && !body[index].startsWith(' ')) break;
      name ??= body[index].match(/^ {2}name:\s*(\S+)\s*$/u)?.[1];
    }
    if (kind && name) documents.push({ key: `${kind}/${name}`, gates: bodyGates });
    body = [];
  };

  for (const line of lines) {
    // Validation preambles can place several balanced actions on one line.
    if (line.startsWith('{{')) {
      const actionPattern = /\{\{-?\s*((?:"(?:\\.|[^"\\])*"|[^{}"])+?)\s*-?\}\}/gu;
      const actions = [...line.matchAll(actionPattern)];
      assert.equal(line.replace(actionPattern, '').trim(), '',
        `${bundlePath} has an unsupported top-level template line`);
      for (const [, raw] of actions) {
        const action = raw.trim().replace(/\s+-$/u, '');
        const opener = /^(?:if|range|with)\s+(.+)$/u.exec(action);
        if (opener) gates.push(opener[1]);
        else if (action === 'end') {
          assert.ok(gates.length > 0, `${bundlePath} has a {{- end }} that closes nothing`);
          gates.pop();
        } else if (/^else(?:\s|$)/u.test(action)) {
          assert.ok(gates.length > 0, `${bundlePath} has an else outside a block`);
          gates[gates.length - 1] = `else ${gates.at(-1)}`;
        }
      }
      continue;
    }
    if (/^---\s*$/u.test(line)) {
      flush();
      continue;
    }
    if (body.length === 0) {
      if (!line.trim()) continue;
      bodyGates = [...gates];
    }
    body.push(line);
  }
  flush();
  assert.equal(gates.length, 0, `${bundlePath} leaves a {{- if }} unclosed`);
  return documents;
}

test('runtime document gates balance compact validation actions without swallowing adjacent documents', () => {
  const source = `{{- if .Values.runtimeBundle.enabled }}
{{- range $item := list "a" -}}{{- if not $item -}}{{ fail "invalid item" }}{{- end -}}{{- end -}}
{{- if not (regexMatch "^[a-z]{0,179}$" "a") -}}{{ fail "invalid name" }}{{- end -}}
{{- if .Values.integrationHub.enabled }}
apiVersion: v1
kind: ConfigMap
metadata:
  name: protected
{{- end }}
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: adjacent
{{- end }}`;
  const documents = runtimeBundleDocuments('compact fixture', source);
  assert.deepEqual(documents, [
    { key: 'ConfigMap/protected', gates: ['.Values.runtimeBundle.enabled', '.Values.integrationHub.enabled'] },
    { key: 'ConfigMap/adjacent', gates: ['.Values.runtimeBundle.enabled'] },
  ]);
  assert.throws(() => runtimeBundleDocuments('unclosed fixture', source.replace(/\{\{- end \}\}$/u, '')),
    /leaves a .* unclosed/u);
  assert.throws(() => runtimeBundleDocuments('extra end fixture', `${source}\n{{- end }}`), /closes nothing/u);
});

/**
 * The documents the integration hub's kustomize source produces, DERIVED rather than listed.
 * Four come straight out of `resources:`; the ServiceAccount and the SecretProviderClass are
 * materialized by the renderer from the Deployment's own annotations, so their names are read
 * from those annotations rather than retyped. Add a file to that directory under any name at
 * all and this set grows -- which is what makes the gate assertion below able to fail.
 */
function integrationHubSourceDocuments() {
  const directory = 'deploy/k8s/base/platform-core/integration-hub';
  const kustomization = yaml.load(fs.readFileSync(`${directory}/kustomization.yaml`, 'utf8'));
  const sources = (kustomization.resources ?? []).flatMap((resource) =>
    yaml.loadAll(fs.readFileSync(`${directory}/${resource}`, 'utf8')).filter(Boolean),
  );
  assert.ok(sources.length > 0, 'the integration hub kustomization must list its resources');
  const keys = sources.map((document) => `${document.kind}/${document.metadata.name}`);

  const deployment = sources.find((document) => document.kind === 'Deployment');
  assert.ok(deployment, 'the integration hub source must carry a Deployment');
  const annotations = deployment.spec.template.metadata.annotations ?? {};
  for (const [kind, annotation] of [
    ['ServiceAccount', 'identity.veyviz.com/service-account-ref'],
    ['SecretProviderClass', 'secrets.veyviz.com/placeholder-ref'],
  ]) {
    const name = annotations[annotation];
    assert.ok(name, `the integration hub Deployment must carry ${annotation}`);
    keys.push(`${kind}/${name}`);
  }
  return keys.sort();
}

test('every integration hub runtime document is inside the integrationHub gate', () => {
  const expected = integrationHubSourceDocuments();
  for (const bundle of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const documents = runtimeBundleDocuments(bundle);
    const gated = documents.filter((document) =>
      document.gates.includes('.Values.integrationHub.enabled'),
    );
    // EXACT SET, DERIVED ON BOTH SIDES. Expected comes from the kustomize source directory and
    // actual from the committed template, so a resource added to that directory under a name
    // the renderer's prefix does not match appears on the left and not on the right and this
    // reddens naming it -- the failure the previous prefix-cut form could not produce. It fails
    // the other way too: a hub document that stops rendering at all is a missing entry here.
    assert.deepEqual(
      gated.map((document) => document.key).sort(),
      expected,
      `${bundle} must gate exactly the integration hub's own source documents; anything on one side only is either ungated, misnamed or no longer rendered`,
    );
    for (const document of documents) {
      if (gated.includes(document)) continue;
      assert.ok(
        !document.key.split('/')[1].startsWith('integration-hub'),
        `${bundle} renders ${document.key} outside the integrationHub gate`,
      );
    }
  }

  // Off in the chart default, which is what makes every cell off: no environment values
  // file overrides it, and the profile generator has no transform that flips it.
  const chartValues = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  assert.equal(chartValues.integrationHub.enabled, false);
  for (const file of [
    'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
    'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
  ]) {
    const values = yaml.load(fs.readFileSync(file, 'utf8'));
    assert.equal(
      values.integrationHub?.enabled ?? false,
      false,
      `${file} must not switch the integration hub on: no image is built for it`,
    );
  }
});

// --- IAM Keycloak provisioner configuration (contract request l2-1) ---------

test('iam-service carries the app host and SMTP block the Keycloak provisioner reads', () => {
  const config = renderHelmChart({ production: true }).find(
    (document) => document.kind === 'ConfigMap' && document.metadata?.name === 'iam-service-config',
  );
  const values = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml', 'utf8'),
  );

  // The redirect URIs of a realm's web client are an open-redirect surface, so the
  // host is the deployment's, never a caller's -- and it must agree with the value
  // the Keycloak bootstrap Job asserts.
  assert.equal(config.data.APP_HOST, values.tenant.domains.hub);

  // One relay identity per cell: the same runtimePlaceholders alerts and reports read.
  assert.equal(config.data.SMTP_HOST, values.runtimePlaceholders['smtp-host']);
  assert.equal(config.data.SMTP_PORT, values.runtimePlaceholders['smtp-port']);
  assert.equal(config.data.SMTP_SECURE, values.runtimePlaceholders['smtp-secure']);
  assert.equal(config.data.SMTP_FROM, values.runtimePlaceholders['smtp-from-address']);
  assert.equal(config.data.SMTP_USER, values.runtimePlaceholders['alerts-smtp-user']);
  assert.equal(config.data.SMTP_FROM_DISPLAY_NAME, 'Veyviz');
});

test('iam-service mounts the Keycloak client secrets and the SMTP hash key as files', () => {
  const rendered = renderHelmChart({ production: true });
  const provider = rendered.find(
    (document) =>
      document.kind === 'SecretProviderClass' &&
      document.metadata?.name === 'iam-service-secret-manager',
  );
  const mounted = new Map(
    yaml.load(provider.spec.parameters.secrets).map((entry) => [entry.path, entry.resourceName]),
  );

  // Names read off the workloads that already sync them, not invented here.
  const expected = {
    KEYCLOAK_CLIENT_SECRET_API: 'keycloak-api-client-secret',
    KEYCLOAK_CLIENT_SECRET_WEB: 'web-oidc-client-secret',
    MOBILE_OIDC_NATIVE_CLIENT_SECRET: 'keycloak-mobile-native-direct-client-secret',
    SMTP_PASS: 'keycloak-smtp-password',
    IAM_KEYCLOAK_SMTP_HASH_KEY: 'iam-keycloak-smtp-hash-key',
  };
  const container = rendered
    .find((document) => document.kind === 'Deployment' && document.metadata?.name === 'iam-service')
    .spec.template.spec.containers.find((entry) => entry.name === 'iam-service');
  const env = new Map(container.env.map((entry) => [entry.name, entry.value]));

  for (const [path, secretSuffix] of Object.entries(expected)) {
    assert.ok(mounted.has(path), `iam-service must mount ${path}`);
    assert.match(mounted.get(path), new RegExp(`-${secretSuffix}/versions/`, 'u'));
    // A CSI file nobody points an env var at is a file the service never reads.
    assert.equal(env.get(`${path}_FILE`), `/run/secrets/veyviz/${path}`);
  }

  // AUTH-001: no client secret ever becomes a plain environment variable.
  for (const path of Object.keys(expected)) {
    assert.equal(env.get(path), undefined, `${path} must arrive as a file mount, not an env var`);
  }
});

test('the Keycloak bootstrap Job cannot re-assert a rotated client secret', () => {
  const bootstrap = fs
    .readFileSync('deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml', 'utf8')
    .replace(/\r\n/gu, '\n');
  assert.match(
    bootstrap,
    /function existingClientUpdateRepresentation\(representation\) \{[\s\S]{0,600}?secret: _secret,[\s\S]{0,120}?\.\.\.update/u,
    'a blind PUT that carries `secret` overwrites an operator-rotated client secret',
  );
});

// One TURN edge, described three times: what coturn will allocate, what the public
// Service carries, and what the annotation claims. renderTurnEdgeManifests lets a
// test move exactly one of those and assert the gate notices.
function renderTurnEdgeManifests({
  coturnMin = 49152,
  coturnMax = 50175,
  serviceMin = 49152,
  serviceMax = 50175,
  skipPort = null,
  declaredRange = '49152-50175/udp',
} = {}) {
  const relayPorts = [];
  for (let port = serviceMin; port <= serviceMax; port += 1) {
    if (port === skipPort) continue;
    relayPorts.push(
      `    - { name: relay-${port}, protocol: UDP, port: ${port}, targetPort: ${port} }`,
    );
  }
  return `
apiVersion: v1
kind: ConfigMap
metadata:
  name: turn-config
data:
  turnserver.conf: |-
    min-port=${coturnMin}
    max-port=${coturnMax}
---
apiVersion: v1
kind: Service
metadata:
  name: turn-udp
  annotations:
    connectivity.veyviz.com/turn-relay-port-range: ${declaredRange}
    networking.gke.io/load-balancer-ip-addresses: shared-media-ip
spec:
  type: LoadBalancer
  loadBalancerClass: networking.gke.io/l4-regional-external
  ports:
    - { name: turn-udp, protocol: UDP, port: 3478, targetPort: 3478 }
    - { name: turns-udp, protocol: UDP, port: 5349, targetPort: 5349 }
${relayPorts.join('\n')}
`;
}

test('Pack B relay gate rejects one missing interior UDP port', () => {
  const result = analyzeRenderedManifests(renderTurnEdgeManifests({ skipPort: 49613 }));

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /missing UDP relay port 49613/);
});

test('relay gate reports one issue, not one per absent port', () => {
  // The whole range absent used to emit 1024 near-identical issues, 55 KB of them,
  // which buried every other finding in the same run. It must stay one line.
  const result = analyzeRenderedManifests(
    renderTurnEdgeManifests({ serviceMin: 49152, serviceMax: 49151 }),
  );

  const relayIssues = result.issues.filter((issue) => /missing UDP relay port/u.test(issue));
  assert.equal(relayIssues.length, 1);
  assert.match(relayIssues[0], /missing UDP relay port 49152 and 1023 more/);
});

test('relay gate goes red when coturn allocates above what the Service carries', () => {
  // coturn still hands out up to 50175; the public path stops at 49999. Every
  // allocation above 50000 is a silent black hole that no health check sees.
  const result = analyzeRenderedManifests(
    renderTurnEdgeManifests({ serviceMax: 49999, declaredRange: '49152-50175/udp' }),
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /missing UDP relay port 50000 and 175 more/);
});

test('relay gate goes red when the Service carries ports coturn will never allocate', () => {
  // The other direction: coturn narrowed, Service left wide. Nothing breaks in the
  // field, but the two descriptions disagree, and the next narrowing is the one
  // that does break it.
  const result = analyzeRenderedManifests(
    renderTurnEdgeManifests({ coturnMax: 49999, declaredRange: '49152-49999/udp' }),
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /relay ports outside 49152-49999: 50000/);
  assert.match(result.issues.join('\n'), /turn-config must keep coturn relay range at 49152-50175/);
});

test('relay gate goes red when the range annotation disagrees with coturn', () => {
  const result = analyzeRenderedManifests(
    renderTurnEdgeManifests({ declaredRange: '49152-49999/udp' }),
  );

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /relay-port-range annotation must read 49152-50175\/udp .* not 49152-49999\/udp/u,
  );
});

test('relay gate accepts a TURN edge whose three descriptions agree', () => {
  const result = analyzeRenderedManifests(renderTurnEdgeManifests());

  assert.deepEqual(
    result.issues.filter((issue) => /relay port|relay ports|relay-port-range/u.test(issue)),
    [],
  );
});

test('Pack B public media allow-list excludes plain RTSP and the mutation gate goes red', () => {
  const values = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  assert.deepEqual(values.machineIngress.publicLb.ports, ['rtsps', 'mqtts']);

  const mutated = analyzeRenderedManifests(`
apiVersion: v1
kind: Service
metadata:
  name: machine-ingress-public
spec:
  type: LoadBalancer
  ports:
    - { name: rtsp, port: 8554, protocol: TCP }
`);
  assert.equal(mutated.valid, false);
  assert.match(mutated.issues.join('\n'), /publishes plain RTSP 8554/);
});

test('Pack B keeps one coturn replica in cost cells and supports two in HA profiles', () => {
  const base = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  const cost = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml', 'utf8'),
  );
  assert.equal(base.autoscaling.hpa.workloads.turn.minReplicas, 2);
  assert.ok(base.autoscaling.hpa.workloads.turn.maxReplicas >= 2);
  assert.equal(cost.autoscaling.hpa.enabled, true);
  assert.equal(cost.autoscaling.hpa.workloads.turn.minReplicas, 1);
});

test('Pack B media edge has bounded connections, timeouts, and health probes', () => {
  const ingress = fs.readFileSync('deploy/helm/veyviz-hub/templates/machine-ingress.yaml', 'utf8');
  assert.match(ingress, /maxconn 4096/);
  assert.match(ingress, /timeout connect 5s/);
  assert.match(ingress, /timeout client 1h/);
  assert.match(ingress, /readinessProbe:/);
  assert.match(ingress, /livenessProbe:/);

  const turn = fs.readFileSync('deploy/k8s/base/live-video/turn/workload.yaml', 'utf8');
  assert.match(turn, /total-quota=1024/);
  assert.match(turn, /user-quota=32/);
  assert.match(turn, /stale-nonce=600/);
  assert.match(turn, /readinessProbe:/);
  assert.match(turn, /livenessProbe:/);
});

test('Pack B GCP forwarding-rule snapshot covers every TURN allocation port', () => {
  const issues = validateGcpTurnForwardingRuleCoverage(
    {
      IPAddress: '203.0.113.9',
      IPProtocol: 'UDP',
      ports: ['3478', '5349', '49152-50175'],
    },
    '203.0.113.9',
  );
  assert.deepEqual(issues, []);
});

test('Pack B GCP forwarding-rule gate goes red when only relay endpoints are present', () => {
  const issues = validateGcpTurnForwardingRuleCoverage(
    {
      IPAddress: '203.0.113.9',
      IPProtocol: 'UDP',
      ports: ['3478', '5349', '49152', '50175'],
    },
    '203.0.113.9',
  );
  assert.match(issues.join('\n'), /missing UDP relay port 49153/);
});

test('Pack B TURN relay egress must exclude cluster, link-local, and tailnet ranges', () => {
  const result = analyzeRenderedManifests(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: live-video-turn-edge-public-relay-egress
spec:
  egress:
    - to:
        - ipBlock:
            cidr: 0.0.0.0/0
      ports:
        - protocol: UDP
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /must exclude.*10\.0\.0\.0\/8.*100\.64\.0\.0\/10/s);
});

test('Pack B public and internal TURN URLs cannot share one trust boundary', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: mediamtx-config
data:
  mediamtx.yml: |-
    authMethod: http
    authHTTPAddress: http://api-gateway-core:3001/api/internal/rtsp-auth/mediamtx
    authHTTPExclude:
      - action: api
    protocols: [tcp]
    webrtc: yes
    webrtcLocalUDPAddress: ''
    webrtcLocalTCPAddress: ''
    webrtcICEServers2: []
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
spec:
  template:
    metadata:
      annotations:
        checksum.veyviz.com/configmap-mediamtx-config: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
    spec:
      containers:
        - name: mediamtx
          image: mediamtx@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
          env:
            - name: MTX_WEBRTCICESERVERS2_0_URL
              value: turn:turn.veyviz-product.svc.cluster.local:3478?transport=tcp
            - name: MTX_WEBRTCICESERVERS2_0_USERNAME
              value: AUTH_SECRET
            - name: MTX_WEBRTCICESERVERS2_0_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: live-video-runtime-secrets
                  key: TURN_STATIC_AUTH_SECRET
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: signaling-config
data:
  ICE_TURNS: turn:turn.veyviz.com:3478?transport=udp,turns:turn.veyviz.com:5349?transport=tcp
`);

  assert.doesNotMatch(
    result.issues.join('\n'),
    /MediaMTX TURN URL must use the internal Kubernetes Service/,
  );
  assert.doesNotMatch(
    result.issues.join('\n'),
    /served ICE TURN URLs must use the public turn service name/,
  );
});

test('Pack B rendered media manifests reject literal secret material', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: turn-config
data:
  TURN_TLS_KEY: |-
    -----BEGIN PRIVATE KEY-----
    not-a-real-key
    -----END PRIVATE KEY-----
`);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /rendered media manifests must not contain secret values/);
});

// The operator console (/platform) is gated on PLATFORM_OPERATOR_REALM, and the gate is
// a plain string equality against the caller's realm. There was no chart-level assertion
// on it at all: the only fail-closed tests live in the code (platform-realm.guard.spec.ts,
// tenancy-contract-set.test.mjs), so the chart could have shipped the variable set — or,
// worse, set to the customer realm kgf-studio — with every gate still green.
function webDeployment(options) {
  const deployment = renderHelmChart(options).find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'web',
  );
  assert.ok(deployment, 'the chart must render a web Deployment');
  return deployment;
}

function platformOperatorRealmConfigMaps(options) {
  return renderHelmChart(options).filter(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'platform-operator-realm',
  );
}

function platformOperatorRealmEnv(options) {
  const container = webDeployment(options).spec?.template?.spec?.containers?.find(
    (candidate) => candidate?.name === 'web',
  );
  assert.ok(container, 'the web Deployment must have a container named web');
  return (container.env ?? []).find((entry) => entry?.name === 'PLATFORM_OPERATOR_REALM');
}

test('web reads PLATFORM_OPERATOR_REALM, and it is absent rather than empty by default', () => {
  for (const profile of [{}, { staging: true }, { production: true }]) {
    const env = platformOperatorRealmEnv(profile);
    assert.ok(env, 'the web Deployment must plumb PLATFORM_OPERATOR_REALM at all');
    // optional: true is what makes absence legal. Without it the pod CrashLoops on a
    // missing ConfigMap instead of quietly leaving the console switched off.
    assert.deepEqual(env.valueFrom?.configMapKeyRef, {
      name: 'platform-operator-realm',
      key: 'realm',
      optional: true,
    });
    assert.equal(
      env.value,
      undefined,
      'a literal value would make the variable present-but-empty, not absent',
    );
    // The fail-closed default is a property of the CHART, and it stayed one when the committed
    // cell profiles switched the console on: an empty realm renders no ConfigMap, so the optional
    // configMapKeyRef above resolves to an absent variable rather than an empty string.
    assert.deepEqual(
      platformOperatorRealmConfigMaps({ ...profile, set: ['platformOperator.realm='] }),
      [],
      'no ConfigMap may render while platformOperator.realm is empty — that is the fail-closed default',
    );
  }
});

// TWO unrelated names, deliberately. A single input paired with the same string as the
// expectation is satisfied by a template that hardcodes it and never reads the value at all,
// which is exactly the class of bug this file exists to catch.
const OPERATOR_REALM_PROBES = ['veyviz-operators', 'veyviz-platform-ops-alt'];

test('setting platformOperator.realm renders the ConfigMap the web env points at', () => {
  for (const realm of OPERATOR_REALM_PROBES) {
    const configMaps = platformOperatorRealmConfigMaps({
      set: [`platformOperator.realm=${realm}`],
    });
    assert.equal(configMaps.length, 1);
    assert.equal(configMaps[0].data?.realm, realm);
  }
});

// Every realm a committed profile declares as belonging to a CUSTOMER, read out of the profile
// rather than listed here. A hardcoded list of "the customer realms we know about" is exactly the
// gate that goes stale the day a fifth customer is onboarded, and the failure would be silent:
// the new customer's realm would simply not be checked.
function customerRealmsIn(values) {
  const realms = new Set();
  for (const tenant of values?.tenantCatalog?.tenants ?? []) {
    const realm = tenant?.realm ?? tenant?.id;
    if (realm) realms.add(String(realm).trim());
  }
  const bootstrap = values?.keycloakBootstrap ?? {};
  for (const extra of bootstrap.extraRealms ?? []) {
    if (extra?.realm) realms.add(String(extra.realm).trim());
  }
  // The cell's own primary realm, which is a customer realm on every cell that exists.
  const overlay = values?.runtimePlaceholders?.['tenant-realm-overlay'];
  if (overlay) realms.add(String(overlay).trim());
  return realms;
}

test('no committed values profile points the operator console at a customer realm', () => {
  for (const profile of [
    'deploy/helm/veyviz-hub/values.yaml',
    'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
    'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
  ]) {
    const values = yaml.load(fs.readFileSync(profile, 'utf8'));
    const realm = values?.platformOperator?.realm;
    if (realm === undefined || realm === '') continue; // fail-closed: the console does not exist

    // THE property, and it is why an empty value is no longer demanded. isPlatformOperatorTenant()
    // and PlatformRealmGuard admit any session whose realm string-equals this, so naming a customer
    // realm would make every admin of that realm a Veyviz operator over every other tenant.
    assert.ok(
      !customerRealmsIn(values).has(String(realm).trim()),
      `${profile}: platformOperator.realm is ${JSON.stringify(realm)}, which the same file declares as a customer realm — every admin of it would become a Veyviz operator`,
    );
    // OperatorRealmBootstrapService refuses realmNotCanonical for a name that is not already
    // lower-case, because the provisioner folds case and the guards do not: a configured
    // `Veyviz-Operators` would create the realm `veyviz-operators` and then refuse everyone who
    // signed in to it. Caught in the values file rather than at deploy time.
    assert.equal(
      String(realm),
      String(realm).trim().toLowerCase(),
      `${profile}: platformOperator.realm must be a canonical lower-case realm name, or iam.operator-realm.bootstrap refuses it`,
    );
  }
});

// THE OPERATOR REALM MUST STAY OUT OF EVERY CUSTOMER LIST THE CHART RENDERS, AND THIS IS THE
// INVERSE OF WHAT THIS FILE ASSERTED FOR ONE ROUND. Round 1 of this lane appended it to
// `veyviz-hub.allowedTenants`, reasoning that web and api-gateway both refuse a realm outside
// KEYCLOAK_ALLOWED_TENANTS. That reasoning about the two READERS was right and is unchanged. What
// it got wrong is what the LIST means: four independent places in this repository treat every
// entry in it as a paying customer, and the append broke all four at once —
//
//   * `veyviz-hub.allowedTenants` also feeds OPERATIONS_LEDGER_TENANT_IDS, and
//     validate-helm-runtime-chart.mjs requires every id there to exist in
//     OPERATIONS_LEDGER_TENANT_CONFIG_JSON, which is customer-catalogue-only. The canonical
//     rollout runs that validator BEFORE any chart operation, so the deploy would have failed.
//   * the same validator requires every allowed tenant to have a TENANT_DISCOVERY_CONFIG_JSON
//     entry, a TENANT_WORKSPACE_CATALOG_JSON entry and a REPORT_TENANT_CATALOG_JSON entry.
//   * signaling-config carries the list too, and `/signaling` is routed by the public edge
//     STRAIGHT to that service, bypassing the gateway — so the append made operator tokens
//     selectable on a customer live-video surface (`/signaling/ice`, `/offer`, `/ws-ticket`).
//   * discovery is public, and offering the operator realm as a workspace to a stranger is a
//     disclosure this lane had already pinned against — the append contradicted its own gate.
//
// So the list is "the customers this cell serves", never "the realms this cell will accept a
// token from". The sign-in gap the append tried to close is real and still open; it is recorded
// in delivery/contract-requests/l3-2.md, because closing it belongs in apps/web and
// services/api-gateway, which read PLATFORM_OPERATOR_REALM already and are not this lane's.
test('the operator realm is in no customer list the chart renders', () => {
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    const documents = renderHelmChart(render);
    const configured = documents.find(
      (document) =>
        document?.kind === 'ConfigMap' && document?.metadata?.name === 'platform-operator-realm',
    )?.data?.realm;
    assert.ok(configured, `${label}: expected the operator realm to be configured`);

    // Every CSV key whose entries this repository treats as customer realms. Named rather than
    // pattern-matched: a rule that guessed from the key name would miss the next one, and
    // OPERATIONS_LEDGER_TENANT_IDS is the one that would have failed the deploy.
    const CUSTOMER_LISTS = [
      'KEYCLOAK_ALLOWED_TENANTS',
      'OPERATIONS_LEDGER_TENANT_IDS',
      'MOBILE_API_V1_ALLOWED_TENANTS',
      'MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS',
    ];
    let carriers = 0;
    for (const key of CUSTOMER_LISTS) {
      for (const document of documents) {
        const value = document?.data?.[key];
        if (value === undefined) continue;
        carriers += 1;
        assert.ok(
          !String(value)
            .split(',')
            .map((entry) => entry.trim())
            .includes(configured),
          `${label}/${document.metadata.name}: ${key} carries the operator realm ${configured}. Every consumer of that list treats its entries as customers — the rollout validator demands a catalogue entry for each, and signaling is reachable from the public edge without the gateway.`,
        );
      }
    }
    // Guards the guard: if the keys are ever renamed, the loop above passes over an empty set
    // and this whole test becomes decoration.
    assert.ok(carriers > 0, `${label}: no customer list rendered, so nothing above was checked`);

    // Public workspace discovery, which is a different shape (JSON, not CSV) and a different
    // audience (unauthenticated). An operator realm offered here is a disclosure, not a widening.
    let discoveries = 0;
    for (const document of documents) {
      const discovery = document?.data?.TENANT_DISCOVERY_CONFIG_JSON;
      if (discovery === undefined) continue;
      discoveries += 1;
      assert.ok(
        !JSON.parse(discovery).tenants?.some((tenant) => tenant?.realm === configured),
        `${label}/${document.metadata.name}: the operator realm is offered by public workspace discovery`,
      );
    }
    assert.ok(discoveries > 0, `${label}: no discovery config rendered, so nothing was checked`);
  }
});

// The ban above is worth nothing if it is satisfied by the realm simply being absent from the
// values file. Setting a DIFFERENT operator realm must leave every customer list untouched, which
// is what says the lists are derived from the tenant catalogue and not from the operator value.
test('changing the operator realm changes no customer list', () => {
  // Only the documents that CARRY a customer list. Comparing every ConfigMap instead would fail
  // on the platform-operator-realm ConfigMap itself, which is supposed to appear and change —
  // and a test that fails for the reason the feature works is a test that gets deleted.
  const listsFor = (options) =>
    renderHelmChart(options)
      .filter(
        (document) =>
          document?.kind === 'ConfigMap' &&
          (document.data?.KEYCLOAK_ALLOWED_TENANTS !== undefined ||
            document.data?.OPERATIONS_LEDGER_TENANT_IDS !== undefined),
      )
      .map(
        (document) =>
          `${document.metadata.name}|${document.data?.KEYCLOAK_ALLOWED_TENANTS ?? ''}|${document.data?.OPERATIONS_LEDGER_TENANT_IDS ?? ''}`,
      )
      .sort();

  const off = listsFor({ staging: true, set: ['platformOperator.realm='] });
  assert.ok(off.length > 0, 'expected ConfigMaps to render');
  for (const realm of OPERATOR_REALM_PROBES) {
    assert.deepEqual(
      listsFor({ staging: true, set: [`platformOperator.realm=${realm}`] }),
      off,
      `setting platformOperator.realm=${realm} changed a customer list`,
    );
  }
});

// THE JOB THAT STANDS THE OPERATOR REALM UP. Until it existed, `iam.operator-realm.bootstrap` had
// no sender anywhere in the repository and the runbook asked an operator to invent a Nest TCP
// client — a manual procedure our own code can perform.
function operatorBootstrapJob(options) {
  return renderHelmChart(options).find(
    (document) =>
      document?.kind === 'Job' && document?.metadata?.name === 'operator-realm-bootstrap',
  );
}

test('the operator bootstrap Job renders only when it is deliberately switched on', () => {
  // Creating a Veyviz operator is an authorised act, not something a routine upgrade does on its
  // way past. Every committed profile must leave it off, including the chart default.
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    assert.equal(
      operatorBootstrapJob(render),
      undefined,
      `${label}: the operator bootstrap Job renders without being switched on`,
    );
  }
  assert.equal(operatorBootstrapJob({}), undefined);
  assert.ok(
    operatorBootstrapJob({
      staging: true,
      set: [
        'operatorRealmBootstrap.enabled=true',
        'operatorRealmBootstrap.adminEmail=ops@veyviz.com',
      ],
    }),
    'switching it on must render the Job',
  );
});

test('the operator bootstrap Job runs an entrypoint that actually exists in the image', () => {
  // THE ASSERTION THAT MATTERS, and it caught a real bug in this Job before it shipped. The iam
  // Dockerfile copies `services/iam/dist` to `/app/dist`, so the entrypoint is `dist/<name>.js`.
  // day-one-topology-bootstrap's image has a DIFFERENT layout (`dist/services/topology/src/...`),
  // and copying its path verbatim renders a Job that starts, cannot find its module, and
  // CrashLoops — a green deploy over a component that never ran.
  //
  // The path is mapped BACK to a source file rather than compared to a literal, so it fails if the
  // entrypoint is renamed, moved, or never written.
  const job = operatorBootstrapJob({
    staging: true,
    set: [
      'operatorRealmBootstrap.enabled=true',
      'operatorRealmBootstrap.adminEmail=ops@veyviz.com',
    ],
  });
  const container = job.spec.template.spec.containers[0];
  assert.deepEqual(container.command.slice(0, 1), ['node']);

  const entrypoint = container.command[1];
  assert.match(entrypoint, /^dist\/[^/]+\.js$/u, `unexpected entrypoint shape: ${entrypoint}`);
  const source = `services/iam/src/${entrypoint.replace(/^dist\//u, '').replace(/\.js$/u, '.ts')}`;
  assert.ok(
    fs.existsSync(source),
    `the Job runs ${entrypoint}, which would be built from ${source} — that file does not exist`,
  );

  // Derived from the Dockerfile, so a later change to the image layout reddens here instead of at
  // 3am. `COPY --from=builder .../services/iam/dist ./dist` is what makes `dist/<name>.js` right.
  const dockerfile = fs.readFileSync('services/iam/Dockerfile', 'utf8');
  assert.match(
    dockerfile,
    /COPY.*\/app\/services\/iam\/dist \.\/dist/u,
    'the iam image no longer copies services/iam/dist to ./dist, so the Job entrypoint path is wrong',
  );
});

// SELECTOR REACHABILITY. Nothing in this repository asserted that a rendered workload's LABELS
// satisfy the NetworkPolicies guarding what it talks to — so a pod could ship with a service
// account that grants it everything and labels that grant it nothing, and every gate stayed green.
// That is exactly what happened to this Job: it carried `veyviz-hub.labels`, which renders
// `app.kubernetes.io/name: veyviz-hub`, while `mongodb-ingress` admits only
// `{component: iam, name: iam-service}`. It could not have opened a single connection.
//
// NetworkPolicy selects on labels; a ServiceAccount does not enter into it. Conflating the two is
// what made the earlier claim that the Job "is" the iam-service principal wrong for the network.
function labelsMatch(matchLabels, labels) {
  return Object.entries(matchLabels ?? {}).every(([key, value]) => labels?.[key] === value);
}

/** Every Ingress policy in the release that selects the target pod. */
function ingressPoliciesGuarding(documents, targetLabels) {
  return documents.filter(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      (document.spec?.policyTypes ?? []).includes('Ingress') &&
      labelsMatch(document.spec?.podSelector?.matchLabels, targetLabels),
  );
}

/**
 * The same question as `podPeerAdmits`, ON A PORT — and the port is why it is a second function
 * rather than an optional argument. `podPeerAdmits` answers "may this pod open a socket at all",
 * which is the question the bootstrap Job asks because it talks to two targets on unknown ports. A
 * client wired to ONE address needs the stronger answer: an ingress rule admits a peer only for the
 * ports IT lists, so a peer admitted on 7001 and probed on 8080 is a dropped packet with a green
 * membership check behind it.
 *
 * A rule with NO `ports` admits every port, which is the Kubernetes rule rather than a convenience:
 * reading an absent list as "no ports" would report a wide-open policy as closed.
 */
function podPeerAdmitsPort(policies, clientLabels, port) {
  return policies.some((policy) =>
    (policy.spec?.ingress ?? []).some(
      (rule) =>
        (rule.from ?? []).some(
          (peer) => peer?.podSelector && labelsMatch(peer.podSelector.matchLabels, clientLabels),
        ) &&
        (rule.ports === undefined ||
          rule.ports.some((entry) => entry.port === port && (entry.protocol ?? 'TCP') === 'TCP')),
    ),
  );
}

/** True when `clientLabels` satisfies at least one pod peer of at least one guarding policy. */
function podPeerAdmits(policies, clientLabels) {
  return policies.some((policy) =>
    (policy.spec?.ingress ?? []).some((rule) =>
      (rule.from ?? []).some(
        (peer) => peer?.podSelector && labelsMatch(peer.podSelector.matchLabels, clientLabels),
      ),
    ),
  );
}

/**
 * EVERY api-gateway WORKLOAD MUST BE ADMITTED TO THE TENANT CATALOG, and the set is DERIVED from the
 * render rather than listed here, because a hardcoded list is exactly what shipped the outage.
 *
 * Since the catalog-realm change, `OidcGuard` unions the static `KEYCLOAK_ALLOWED_TENANTS` with the
 * realms the tenancy catalog names, and a FAILED catalog read contributes nothing -- correctly
 * fail-closed. A gateway pod that cannot open tenancy:7015 therefore cannot learn that a
 * console-created customer's realm exists, falls back to the primary realm's JWKS, and answers 401
 * to that customer on every route group it serves. Measured on the cell at revision 25:
 * `api-gateway-alerts` was split out of `api-gateway-core`, was never added to
 * `tenancy-service-ingress-boundary`, and every catalog tenant got 401 on `/api/alerts/**`,
 * `/api/media/alerts/**` and `/api/alert-types/**` -- the Alerts page, alert evidence, the alert
 * taxonomy, watchlist alert routing and the notification half of Settings -- while the four static
 * tenants were unaffected, which is what made it read as a sign-in fault rather than a network rule.
 *
 * The failure mode is silent by construction: splitting a route group INVENTS A NEW POD NAME, and
 * the policy matches on the name, so the split narrows the admitted set without editing the policy.
 * Deriving the subjects here is what makes the next split redden a gate instead of taking alerting
 * down for new customers. Asserting the gateway set is non-empty keeps this from passing vacuously
 * if the render or the naming convention ever moves.
 */
test('every api-gateway workload is admitted to the tenant catalog on 7015', () => {
  // `veyviz-product` renders no tenancy-service — it has no tenant catalog to read, so its gateways
  // have nothing to be admitted to and every realm comes from the static list. Recorded as an
  // asserted set rather than a silent `continue`: a profile that STOPS rendering tenancy would
  // otherwise make this gate pass by having no subject, which is the same vacuous-pass shape the
  // gate exists to prevent.
  const withoutCatalog = [];
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    const documents = renderHelmChart(render);
    const tenancy = documents.find(
      (document) =>
        document?.kind === 'Deployment' && document?.metadata?.name === 'tenancy-service',
    );
    if (!tenancy) {
      withoutCatalog.push(label);
      continue;
    }
    const tenancyPodLabels = tenancy.spec.template.metadata.labels;
    const guards = ingressPoliciesGuarding(documents, tenancyPodLabels);
    assert.ok(guards.length > 0, `${label}: no ingress policy guards tenancy-service`);

    const gateways = documents.filter(
      (document) =>
        document?.kind === 'Deployment' &&
        typeof document?.metadata?.name === 'string' &&
        document.metadata.name.startsWith('api-gateway-'),
    );
    assert.ok(
      gateways.length > 0,
      `${label}: no api-gateway workload rendered — this gate would pass vacuously`,
    );

    for (const gateway of gateways) {
      assert.ok(
        podPeerAdmitsPort(guards, gateway.spec.template.metadata.labels, 7015),
        `${label}: no policy guarding tenancy-service (${guards
          .map((policy) => policy.metadata.name)
          .join(', ')}) admits ${gateway.metadata.name} on 7015 — its catalog read times out, ` +
          `every console-created customer's token falls back to the wrong realm's JWKS, and that ` +
          `gateway answers 401 to them on every route group it serves`,
      );
    }
  }

  assert.deepEqual(
    withoutCatalog.sort(),
    ['veyviz-product'],
    'the set of profiles rendering no tenancy-service changed: a profile that gained one needs its gateways admitted on 7015, and a profile that lost one silently removed this gate’s subject',
  );
});

test('the operator bootstrap Job is admitted by the policies guarding what it talks to', () => {
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    const documents = renderHelmChart({
      ...render,
      set: ['operatorRealmBootstrap.enabled=true', 'operatorRealmBootstrap.adminEmail=o@v.com'],
    });
    const job = documents.find(
      (document) =>
        document?.kind === 'Job' && document?.metadata?.name === 'operator-realm-bootstrap',
    );
    const jobLabels = job.spec.template.metadata.labels;

    // The targets are found by rendering, not named by hand: the Job boots a Nest context that
    // connects to Mongo and calls Keycloak, and both are guarded.
    for (const targetName of ['mongodb', 'keycloak']) {
      const target = documents.find(
        (document) =>
          (document?.kind === 'StatefulSet' || document?.kind === 'Deployment') &&
          document?.metadata?.name === targetName,
      );
      if (!target) continue;
      const policies = ingressPoliciesGuarding(documents, target.spec.template.metadata.labels);
      if (policies.length === 0) continue; // unguarded target: nothing to satisfy
      assert.ok(
        podPeerAdmits(policies, jobLabels),
        `${label}: no ingress policy guarding ${targetName} (${policies
          .map((policy) => policy.metadata.name)
          .join(
            ', ',
          )}) admits the bootstrap Job's labels ${JSON.stringify(jobLabels)} — the Job cannot connect and its Nest context cannot start`,
      );
    }
  }
});

test('the operator bootstrap Job does not become an endpoint of the iam-service Service', () => {
  // THE PRIMARY PROPERTY IS NOW LABEL EXCLUSION, not port naming, and that is a deliberate change.
  // The Job wears iam-service's labels so the NetworkPolicies admit it, but omits
  // `app.kubernetes.io/part-of` — which no policy peer requires and BOTH the iam-service Service
  // selector and the iam-service Deployment selector do. So the pod is excluded from the Service's
  // endpoints outright, and from the HPA's scaling metrics with it.
  //
  // The earlier version relied on the Service targeting a NAMED port the Job does not declare.
  // That was true but fragile in two ways: a numeric `targetPort` needs no declared port at all,
  // and an init container's ports were never examined. Both are still checked below, as defence
  // for the day someone re-adds the label — but they are no longer what makes this safe.
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    const documents = renderHelmChart({
      ...render,
      set: ['operatorRealmBootstrap.enabled=true', 'operatorRealmBootstrap.adminEmail=o@v.com'],
    });
    const job = documents.find(
      (document) =>
        document?.kind === 'Job' && document?.metadata?.name === 'operator-realm-bootstrap',
    );
    const service = documents.find(
      (document) => document?.kind === 'Service' && document?.metadata?.name === 'iam-service',
    );
    assert.ok(service, `${label}: expected an iam-service Service`);
    const jobLabels = job.spec.template.metadata.labels;

    assert.ok(
      !labelsMatch(service.spec.selector, jobLabels),
      `${label}: the Job's labels satisfy the iam-service Service selector, so this pod joins its endpoints and receives live RPC it does not serve`,
    );

    // Same reasoning for the Deployment whose replicas the HPA scales: a matching Job pod's CPU
    // would be averaged into the scaling decision for a workload it is not part of.
    const deployment = documents.find(
      (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'iam-service',
    );
    if (deployment) {
      assert.ok(
        !labelsMatch(deployment.spec.selector.matchLabels, jobLabels),
        `${label}: the Job's labels satisfy the iam-service Deployment selector, so its CPU feeds the IAM HorizontalPodAutoscaler`,
      );
    }

    // AND IT SERVES NOTHING, asserted unconditionally rather than as a fallback. An earlier
    // version made the port check conditional on the label match, which made it unreachable: the
    // assertion above already fails in exactly the case the fallback was written for, so it could
    // never run in a passing suite. Dead defence reads like coverage and is not.
    //
    // "declares no ports at all" is stronger than "declares no port the Service targets", covers
    // the named form, the numeric form and the absent-targetPort default at once, and needs no
    // knowledge of the Service. A one-shot Job that listens on nothing cannot be routed to by
    // anything, whatever a selector later decides.
    for (const container of [
      ...(job.spec.template.spec.containers ?? []),
      ...(job.spec.template.spec.initContainers ?? []),
    ]) {
      assert.deepEqual(
        container.ports ?? [],
        [],
        `${label}: container "${container.name}" declares a port; this Job serves nothing and must not be routable`,
      );
    }
  }
});

test('the operator bootstrap Job takes its secret from the CSI mount and never from an argument', () => {
  const job = operatorBootstrapJob({
    staging: true,
    set: [
      'operatorRealmBootstrap.enabled=true',
      'operatorRealmBootstrap.adminEmail=ops@veyviz.com',
    ],
  });
  const container = job.spec.template.spec.containers[0];

  // A credential on a command line reaches the pod spec, `ps`, and any log that echoes argv. The
  // command must carry nothing but the interpreter and the module.
  assert.equal(
    container.command.length,
    2,
    `the command takes no arguments: ${JSON.stringify(container.command)}`,
  );
  assert.equal(container.args, undefined, 'the Job must pass no args');

  const env = container.env ?? [];
  const fileEnv = env.find((entry) => entry?.name === 'IAM_OPERATOR_BOOTSTRAP_SECRET_FILE');
  assert.ok(fileEnv?.value, 'the bootstrap secret must arrive as a file path');
  // The direct form would make the secret readable from the pod spec by anything that can read
  // it, which is the whole reason readKeycloakSecret prefers the mount.
  for (const entry of env) {
    assert.notEqual(entry?.name, 'IAM_OPERATOR_BOOTSTRAP_SECRET');
    assert.notEqual(entry?.valueFrom?.secretKeyRef?.key, 'IAM_OPERATOR_BOOTSTRAP_SECRET');
  }

  // Same identity as the Deployment, because that is the only principal the secret is bound to.
  assert.equal(job.spec.template.spec.serviceAccountName, 'iam-service');
  const mount = (container.volumeMounts ?? []).find((entry) =>
    fileEnv.value.startsWith(`${entry.mountPath}/`),
  );
  assert.ok(mount, `nothing is mounted at the directory holding ${fileEnv.value}`);
  const volume = (job.spec.template.spec.volumes ?? []).find((entry) => entry?.name === mount.name);
  assert.equal(volume?.csi?.driver, 'secrets-store-gke.csi.k8s.io');

  // THE SUCCESS EVIDENCE MUST SURVIVE. `hook-succeeded` deletes the Job the instant it succeeds,
  // taking its pod and its logs with it — and the runbook tells an operator to read exactly those
  // logs to confirm the realm was created, so `kubectl logs job/...` would answer NotFound on the
  // one step where a human confirms the thing worked.
  //
  // Added because the mutation sweep put `hook-succeeded` back and every test stayed GREEN: the
  // fix was real and nothing was pinning it. `before-hook-creation` must remain, or a re-run
  // collides with the Job left behind by the previous one.
  const deletePolicy = String(job.metadata.annotations['helm.sh/hook-delete-policy'])
    .split(',')
    .map((entry) => entry.trim());
  assert.ok(
    !deletePolicy.includes('hook-succeeded'),
    'hook-succeeded deletes the Job on success, so the operator cannot read the line that proves it worked',
  );
  assert.ok(deletePolicy.includes('before-hook-creation'), 'a re-run must clear the previous Job');

  // The realm arrives optional, so an unconfigured cell refuses with a reason code instead of the
  // pod failing to start — the fail-closed state has to stay legible.
  const realmEnv = env.find((entry) => entry?.name === 'PLATFORM_OPERATOR_REALM');
  assert.deepEqual(realmEnv?.valueFrom?.configMapKeyRef, {
    name: 'platform-operator-realm',
    key: 'realm',
    optional: true,
  });
});

// iam.operator-realm.bootstrap is the command that stands the operator realm up, and it needs
// two things from a deploy that nothing delivered: the realm name, and a secret that is NOT the
// mesh token. IAM_INTERNAL_SERVICE_TOKEN is one key mounted into every pod in the cell, so while
// that was the only credential in front of this command, anything that compromised any workload
// could mint a Veyviz operator over every customer. Both halves are chart-level facts with no
// code-level test that can see them, which is how the gap survived.
const COMMITTED_CELL_PROFILES = [
  {
    label: 'veyviz-product',
    render: { production: true },
    tfvars: 'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
  },
  {
    label: 'veyviz-staging',
    render: { staging: true },
    tfvars: 'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json',
  },
];

// Deployment and container share a name for every workload named here.
function renderedDeployment(options, name) {
  const deployment = renderHelmChart(options).find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === name,
  );
  assert.ok(deployment, `the chart must render a ${name} Deployment`);
  return deployment;
}

function renderedContainer(options, name) {
  const container = renderedDeployment(options, name).spec?.template?.spec?.containers?.find(
    (candidate) => candidate?.name === name,
  );
  assert.ok(container, `the ${name} Deployment must have a container named ${name}`);
  return container;
}

test('Topology MQTT publisher binds the existing API caller token in both chart profiles', () => {
  for (const options of [{}, { staging: true }]) {
    const documents = renderHelmChart(options);
    const deployment = renderedDeployment(options, 'topology-service');
    const container = renderedContainer(options, 'topology-service');
    const bindings = container.env.filter(
      (entry) => entry.name === 'MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE',
    );
    assert.deepEqual(bindings, [{
      name: 'MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE',
      value: '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN',
    }]);
    const mount = container.volumeMounts.find(
      (entry) => entry.mountPath === '/run/secrets/veyviz',
    );
    assert.ok(mount?.readOnly, 'the existing caller secret mount must remain read-only');
    const volume = deployment.spec.template.spec.volumes.find((entry) => entry.name === mount.name);
    const provider = documents.find(
      (entry) => entry?.kind === 'SecretProviderClass' &&
        entry.metadata?.name === volume?.csi?.volumeAttributes?.secretProviderClass,
    );
    const secrets = yaml.load(provider.spec.parameters.secrets);
    const caller = secrets.find((entry) => entry.path === 'INTERNAL_SERVICE_TOKEN');
    assert.match(caller.resourceName, /-api-internal-service-token\/versions\//);
  }
});

function iamServiceContainer(options) {
  return renderedContainer(options, 'iam-service');
}

// Walks the delivery chain the kubelet actually walks, rather than looking the SecretProviderClass
// up by a name this test already knows: file env -> mountPath -> pod volume -> CSI provider class
// -> the entry whose `path` is the file the env names. Every link is read out of the manifest
// under test, so breaking any one of them is red here instead of being a pod that cannot start.
function operatorBootstrapSecretDelivery(options, label) {
  const documents = renderHelmChart(options);
  const deployment = renderedDeployment(options, 'iam-service');
  const container = iamServiceContainer(options);

  const fileEnv = (container.env ?? []).find(
    (candidate) => candidate?.name === 'IAM_OPERATOR_BOOTSTRAP_SECRET_FILE',
  );
  assert.ok(fileEnv?.value, `${label}: iam-service must read the bootstrap secret from a file`);
  const separator = fileEnv.value.lastIndexOf('/');
  const mountPath = fileEnv.value.slice(0, separator);
  const fileName = fileEnv.value.slice(separator + 1);

  const volumeMount = (container.volumeMounts ?? []).find(
    (candidate) => candidate?.mountPath === mountPath,
  );
  assert.ok(volumeMount, `${label}: nothing is mounted at ${mountPath}, so the file cannot exist`);

  const volume = (deployment.spec?.template?.spec?.volumes ?? []).find(
    (candidate) => candidate?.name === volumeMount.name,
  );
  assert.ok(volume, `${label}: volumeMount ${volumeMount.name} has no matching pod volume`);
  assert.equal(
    volume.csi?.driver,
    'secrets-store-gke.csi.k8s.io',
    `${label}: ${mountPath} must come from the Secret Manager CSI driver`,
  );
  const className = volume.csi?.volumeAttributes?.secretProviderClass;
  assert.ok(className, `${label}: the CSI volume names no SecretProviderClass`);

  const provider = documents.find(
    (document) =>
      document?.kind === 'SecretProviderClass' && document?.metadata?.name === className,
  );
  assert.ok(provider, `${label}: the chart must render SecretProviderClass ${className}`);
  const entry = yaml
    .load(provider.spec?.parameters?.secrets ?? '[]')
    .find((candidate) => candidate?.path === fileName);
  assert.ok(entry, `${label}: ${className} projects no entry at path ${fileName}`);
  return entry;
}

test('iam-service reads PLATFORM_OPERATOR_REALM, absent rather than empty by default', () => {
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    const env = (iamServiceContainer(render).env ?? []).find(
      (entry) => entry?.name === 'PLATFORM_OPERATOR_REALM',
    );
    // Without this variable iam.service.ts platformOperatorRealm() returns null and refuses
    // every platform.* permission — so the operator realm can be bootstrapped and still grant
    // nobody anything. It is the same ConfigMap the web pod reads, so one value switches the
    // console and the permission authority on together and they cannot disagree.
    assert.ok(env, `${label}: the iam-service Deployment must plumb PLATFORM_OPERATOR_REALM`);
    assert.deepEqual(env.valueFrom?.configMapKeyRef, {
      name: 'platform-operator-realm',
      key: 'realm',
      optional: true,
    });
    assert.equal(
      env.value,
      undefined,
      'a literal value would make the variable present-but-empty, not absent',
    );
  }
});

// The one independent literal in this area. Chart, tfvars and Terraform are each checked
// against THIS, never against each other: a coordinated chart+tfvars rename would otherwise
// stay green while Terraform kept minting the old name, and the mounted secret would have no
// version — which is a pod that never starts, not a feature that quietly misbehaves.
const OPERATOR_BOOTSTRAP_SECRET_SUFFIX = 'iam-operator-bootstrap-secret';
const TENANT_CELL_MAIN_TF = 'deploy/terraform/modules/tenant-cell/main.tf';

function randomRuntimeSecretNamesBlock() {
  const text = fs.readFileSync(TENANT_CELL_MAIN_TF, 'utf8');
  const start = text.indexOf('random_runtime_secret_names = setunion(toset([');
  assert.notEqual(
    start,
    -1,
    `${TENANT_CELL_MAIN_TF} no longer declares random_runtime_secret_names`,
  );
  const end = text.indexOf(']), local.keycloak_realm_bootstrap_secret_names', start);
  assert.notEqual(end, -1, `${TENANT_CELL_MAIN_TF}: random_runtime_secret_names does not close`);
  // Scoped to the list on purpose. main.tf carries operator_owned_runtime_secret_names too, and
  // a validation forbids the two intersecting, so a whole-file search would accept a secret that
  // had been moved into the list Terraform does NOT generate material for.
  return text.slice(start, end);
}

test('the operator bootstrap secret is delivered to iam-service by file, and to nobody else', () => {
  const generated = randomRuntimeSecretNamesBlock();
  assert.match(
    generated,
    new RegExp(`"\\$\\{local\\.secret_prefix\\}-${OPERATOR_BOOTSTRAP_SECRET_SUFFIX}"`),
    `${TENANT_CELL_MAIN_TF} must generate material for -${OPERATOR_BOOTSTRAP_SECRET_SUFFIX}, or the CSI mount has no version to project and iam-service cannot start`,
  );

  for (const { label, render, tfvars } of COMMITTED_CELL_PROFILES) {
    const entry = operatorBootstrapSecretDelivery(render, label);

    const secretName = /\/secrets\/([^/]+)\/versions\//.exec(entry.resourceName)?.[1];
    assert.ok(secretName, `${label}: unparseable resourceName ${entry.resourceName}`);
    assert.ok(
      secretName.endsWith(`-${OPERATOR_BOOTSTRAP_SECRET_SUFFIX}`),
      `${label}: the chart mounts ${secretName}, which is not a -${OPERATOR_BOOTSTRAP_SECRET_SUFFIX}`,
    );

    const declared = JSON.parse(fs.readFileSync(tfvars, 'utf8'));
    assert.ok(
      declared.secret_names.includes(secretName),
      `${label}: ${secretName} is mounted by the chart but not declared in ${tfvars}`,
    );
    // Sole accessor. Widening this list is the whole defect the dedicated secret exists to
    // close — a second holder is a second population that can mint a Veyviz operator.
    assert.deepEqual(declared.secret_access_bindings[secretName], ['iam-service']);

    // File delivery only. An env var is readable by anything that can exec into the pod or read
    // its spec, and readKeycloakSecret would happily accept the direct key if one existed, so
    // the absence of a plaintext env is the property, not an implementation detail.
    for (const candidate of iamServiceContainer(render).env ?? []) {
      assert.notEqual(
        candidate?.name,
        'IAM_OPERATOR_BOOTSTRAP_SECRET',
        `${label}: the bootstrap secret must never be an env var, only ${'IAM_OPERATOR_BOOTSTRAP_SECRET_FILE'}`,
      );
      assert.notEqual(
        candidate?.valueFrom?.secretKeyRef?.key,
        'IAM_OPERATOR_BOOTSTRAP_SECRET',
        `${label}: ${candidate?.name} delivers the bootstrap secret through a Secret, not the CSI file`,
      );
    }
  }
});

// FINDING 1 (l10 review). api-gateway-core was left out of the realm plumbing, so an operator
// could reach the console the web pod serves and then be refused by PlatformRealmGuard on every
// /api/platform/* call it made — a dead feature behind a healthy rollout.
test('api-gateway-core reads PLATFORM_OPERATOR_REALM, absent rather than empty by default', () => {
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    const env = (renderedContainer(render, 'api-gateway-core').env ?? []).find(
      (entry) => entry?.name === 'PLATFORM_OPERATOR_REALM',
    );
    assert.ok(env, `${label}: api-gateway-core must plumb PLATFORM_OPERATOR_REALM`);
    assert.deepEqual(env.valueFrom?.configMapKeyRef, {
      name: 'platform-operator-realm',
      key: 'realm',
      optional: true,
    });
    assert.equal(
      env.value,
      undefined,
      'a literal value would make the variable present-but-empty, not absent',
    );
  }
});

// FINDING 2 (l10 review). The realm arrives by env, and env is fixed at container start. Turning
// the operator realm on is a values-only change, so unless it moves the POD TEMPLATE the upgrade
// reports success, nothing restarts, and web, the gateway and IAM all keep running with the
// variable absent: the console stays dead while every signal says converged.
//
// Pinned as the property that matters — the template DIFFERS — not as the presence of an
// annotation, which a constant would satisfy. The second, different realm is what proves the
// annotation is derived from the value rather than from "configured at all".
const PLATFORM_OPERATOR_REALM_READERS = ['web', 'api-gateway-core', 'iam-service'];

test('setting platformOperator.realm rolls every pod that reads it', () => {
  for (const { label, render } of COMMITTED_CELL_PROFILES) {
    for (const workload of PLATFORM_OPERATOR_REALM_READERS) {
      // Element 0 is the console explicitly OFF, not the profile's own value. It used to be the
      // profile default, which was the same thing while every profile left the realm empty — and
      // stopped being it the day the cell profiles switched the console on, at which point the
      // first comparison was a realm against itself and could never fail.
      const templates = [
        { ...render, set: ['platformOperator.realm='] },
        ...OPERATOR_REALM_PROBES.map((realm) => ({
          ...render,
          set: [`platformOperator.realm=${realm}`],
        })),
      ].map((options) => JSON.stringify(renderedDeployment(options, workload).spec?.template));

      assert.notEqual(
        templates[0],
        templates[1],
        `${label}/${workload}: setting the operator realm changes no pod template, so helm upgrade would report success without restarting the pod and the variable would stay absent`,
      );
      assert.notEqual(
        templates[1],
        templates[2],
        `${label}/${workload}: two different operator realms produce the same pod template, so the marker is a constant and re-pointing the realm would not roll the pod`,
      );
    }
  }
});

function withDeterministicPushChart(assertRender) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-push-chart-'));
  try {
    const chart = path.join(directory, 'chart');
    fs.cpSync('deploy/helm/veyviz-hub', chart, { recursive: true });
    const pki = path.join(chart, 'templates/internal-http-pki.yaml');
    let fixture = fs.readFileSync(pki, 'utf8');
    for (const [original, deterministic] of [
      ['genCA (printf "%s-internal-http-ca" .Release.Name) $days', '(dict "Cert" "SOURCE-DIFF-CA-CERT" "Key" "SOURCE-DIFF-CA-KEY")'],
      ['genSignedCert $service nil $dns $days $ca', '(dict "Cert" "SOURCE-DIFF-SERVICE-CERT" "Key" "SOURCE-DIFF-SERVICE-KEY")'],
    ]) {
      assert.equal(fixture.split(original).length - 1, 1);
      fixture = fixture.replace(original, deterministic);
    }
    fs.writeFileSync(pki, fixture);
    return assertRender((options) => renderHelmChart({ ...options, chart }));
  } finally {
    assert(path.dirname(directory) === fs.realpathSync(os.tmpdir()) && path.basename(directory).startsWith('veyviz-push-chart-') && !fs.lstatSync(directory).isSymbolicLink());
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function documentMultiset(documents) {
  const canonical = (value) => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
      : value;
  return documents.map((document) => JSON.stringify(canonical(document))).sort();
}

test('push scope comparisons retain distinct documents sharing an identity and their multiplicity', () => {
  const first = { kind: 'Service', metadata: { name: 'runtime-config-controller', annotations: { source: 'bundle' } } };
  const second = { kind: 'Service', metadata: { name: 'runtime-config-controller', annotations: { source: 'controller' } } };
  assert.deepEqual(documentMultiset([first, second]), documentMultiset([second, first]));
  assert.notDeepEqual(documentMultiset([first, second]), documentMultiset([first, first]));
  assert.notDeepEqual(documentMultiset([first, second]), documentMultiset([first]));
});

test('mobile push encryption key stays private and limited to its owner', () => withDeterministicPushChart((render) => {
  const defaults = render({ staging: true });
  const resource = 'projects/veyviz-staging/secrets/render-only-mobile-push-key/versions/7';
  const documents = render({ staging: true, set: [
    'mobileApi.pushKeySecretEnabled=true',
    `mobileApi.pushKeySecretResource=${resource}`,
    'mobileApi.pushKeyVersion=v1',
    'mobileApi.pushTrialPolicySecretEnabled=true',
    'mobileApi.pushTrialPolicySecretResource=projects/veyviz-staging/secrets/render-only-mobile-push-trial/versions/8',
  ] });
  const owner = documents.find((d) => d.kind === 'Deployment' && d.metadata.name === 'mobile-experience-service');
  const container = owner.spec.template.spec.containers[0];
  assert.equal(container.env.find((e) => e.name === 'MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_FILE').value,
    '/run/secrets/veyviz/MOBILE_PUSH_TOKEN_ENCRYPTION_KEY');
  assert.equal(container.env.find((e) => e.name === 'MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_VERSION').value, 'v1');
  assert.equal(container.env.some((e) => e.name === 'MOBILE_PUSH_TOKEN_ENCRYPTION_KEY'), false);
  assert.equal(container.env.find((e) => e.name === 'MOBILE_PUSH_TRIAL_POLICY_FILE').value,
    '/run/secrets/veyviz/MOBILE_PUSH_TRIAL_POLICY');
  assert.equal(container.env.some((e) => e.name === 'MOBILE_PUSH_TRIAL_POLICY'), false);
  assert.equal(owner.spec.template.spec.serviceAccountName, 'mobile-experience-service');
  const mount = container.volumeMounts.find((m) => m.mountPath === '/run/secrets/veyviz');
  assert.equal(mount.readOnly, true);
  const volume = owner.spec.template.spec.volumes.find((v) => v.name === mount.name);
  assert.equal(volume.csi.readOnly, true);
  assert.equal(volume.csi.volumeAttributes.secretProviderClass, 'mobile-experience-secret-manager-placeholder');
  const provider = documents.find((d) => d.kind === 'SecretProviderClass' && d.metadata.name === volume.csi.volumeAttributes.secretProviderClass);
  assert.equal(provider.spec.secretObjects, undefined);
  assert.deepEqual(yaml.load(provider.spec.parameters.secrets).find((e) => e.path === 'MOBILE_PUSH_TOKEN_ENCRYPTION_KEY'),
    { resourceName: resource, path: 'MOBILE_PUSH_TOKEN_ENCRYPTION_KEY' });
  assert.deepEqual(yaml.load(provider.spec.parameters.secrets).find((e) => e.path === 'MOBILE_PUSH_TRIAL_POLICY'),
    { resourceName: 'projects/veyviz-staging/secrets/render-only-mobile-push-trial/versions/8', path: 'MOBILE_PUSH_TRIAL_POLICY' });
  const config = documents.find((d) => d.kind === 'ConfigMap' && d.metadata.name === 'mobile-experience-service-config');
  assert.equal(config.data.MOBILE_PUSH_ENABLED, 'false');
  assert.equal(config.data.MOBILE_PUSH_PROVIDER_MODE, 'no-send');
  assert.equal(config.data.MOBILE_PUSH_REGISTRATION_AUTHORITY, 'alerts');
  assert.equal(config.data.MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED, 'false');
  for (const doc of defaults) assert.equal(JSON.stringify(doc).includes('MOBILE_PUSH_TOKEN_ENCRYPTION_KEY'), false);
  for (const doc of defaults) assert.equal(JSON.stringify(doc).includes('MOBILE_PUSH_TRIAL_POLICY'), false);
  const ownerKeys = new Set(['Deployment/mobile-experience-service', 'SecretProviderClass/mobile-experience-secret-manager-placeholder']);
  const unrelated = (docs) => docs.filter((doc) => !ownerKeys.has(`${doc.kind}/${doc.metadata?.name}`));
  for (const doc of unrelated(documents)) {
    assert.equal(JSON.stringify(doc).includes('MOBILE_PUSH_TOKEN_ENCRYPTION_KEY'), false);
    assert.equal(JSON.stringify(doc).includes('MOBILE_PUSH_TRIAL_POLICY'), false);
  }
  assert.deepEqual(documentMultiset(unrelated(documents)), documentMultiset(unrelated(defaults)));
}));

test('mobile push key rendering refuses missing or unpinned key configuration', () => {
  for (const extra of [[], ['mobileApi.pushKeySecretResource=projects/veyviz-staging/secrets/render-only-mobile-push-key/versions/7'],
    ['mobileApi.pushKeyVersion=v1'], ['mobileApi.pushKeyVersion=v1', 'mobileApi.pushKeySecretResource=projects/veyviz-staging/secrets/render-only-mobile-push-key/versions/latest']]) {
    assert.throws(() => renderHelmChart({ staging: true, set: ['mobileApi.pushKeySecretEnabled=true', ...extra] }),
      /mobileApi.pushKey(SecretResource|Version)/);
  }
});

test('mobile push trial policy rendering refuses missing or unpinned private configuration', () => {
  for (const extra of [[], ['mobileApi.pushTrialPolicySecretResource=projects/veyviz-staging/secrets/render-only-mobile-push-trial/versions/latest']]) {
    assert.throws(() => renderHelmChart({ staging: true, set: ['mobileApi.pushTrialPolicySecretEnabled=true', ...extra] }),
      /mobileApi.pushTrialPolicySecretResource/);
  }
});

test('mobile push dispatch scope preserves absent defaults and reuses the private policy mount', () => withDeterministicPushChart((render) => {
  const defaults = render({ staging: true });
  assert.deepEqual(documentMultiset(render({ staging: true, set: ['mobileApi.pushDispatchScope='] })), documentMultiset(defaults));
  const policy = ['mobileApi.pushTrialPolicySecretEnabled=true',
    'mobileApi.pushTrialPolicySecretResource=projects/veyviz-staging/secrets/render-only-mobile-push-trial/versions/8'];
  const legacy = render({ staging: true, set: policy });
  const restricted = render({ staging: true, set: [...policy, 'mobileApi.pushDispatchScope=restricted-trial'] });
  const ordinary = render({ staging: true, set: ['mobileApi.pushDispatchScope=ordinary'] });
  const owner = (docs) => docs.find((d) => d.kind === 'Deployment' && d.metadata.name === 'mobile-experience-service');
  const env = (docs) => owner(docs).spec.template.spec.containers[0].env;
  assert.equal(env(defaults).some((e) => e.name === 'MOBILE_PUSH_DISPATCH_SCOPE'), false);
  assert.equal(env(legacy).find((e) => e.name === 'MOBILE_PUSH_TRIAL_POLICY_FILE').value, '/run/secrets/veyviz/MOBILE_PUSH_TRIAL_POLICY');
  assert.equal(env(restricted).find((e) => e.name === 'MOBILE_PUSH_DISPATCH_SCOPE').value, 'restricted-trial');
  assert.equal(env(restricted).find((e) => e.name === 'MOBILE_PUSH_FRESH_EVENT_POLICY_FILE').value, '/run/secrets/veyviz/MOBILE_PUSH_TRIAL_POLICY');
  assert.equal(env(restricted).some((e) => e.name === 'MOBILE_PUSH_TRIAL_POLICY_FILE'), false);
  assert.equal(env(ordinary).find((e) => e.name === 'MOBILE_PUSH_DISPATCH_SCOPE').value, 'ordinary');
  assert.equal(env(ordinary).some((e) => /MOBILE_PUSH_(?:TRIAL|FRESH_EVENT)_POLICY_FILE/.test(e.name)), false);
  assert.notEqual(owner(legacy).spec.template.metadata.annotations['checksum.veyviz.com/mobile-push-key'], owner(restricted).spec.template.metadata.annotations['checksum.veyviz.com/mobile-push-key']);
  const unrelated = (docs) => docs.filter((d) => !(d.kind === 'Deployment' && d.metadata.name === 'mobile-experience-service'));
  assert.deepEqual(documentMultiset(unrelated(restricted)), documentMultiset(unrelated(legacy)));
  assert.deepEqual(documentMultiset(unrelated(ordinary)), documentMultiset(unrelated(defaults)));
}));

test('mobile push dispatch scope refuses unknown modes and policy conflicts', () => {
  for (const set of [
    ['mobileApi.pushDispatchScope=unknown'], ['mobileApi.pushDispatchScope=false'],
    ['mobileApi.pushDispatchScope=restricted-trial'],
    ['mobileApi.pushDispatchScope=ordinary', 'mobileApi.pushTrialPolicySecretEnabled=true',
      'mobileApi.pushTrialPolicySecretResource=projects/veyviz-staging/secrets/render-only-policy/versions/1'],
    ['mobileApi.pushDispatchScope=ordinary', 'mobileApi.pushTrialPolicySecretResource=projects/veyviz-staging/secrets/render-only-policy/versions/1'],
  ]) assert.throws(() => renderHelmChart({ staging: true, set }), /pushDispatchScope|mobile push dispatch/);
});

test('empty-only first use mounts temporary source URI only into ME and removes it after cutover', () => withDeterministicPushChart((render) => {
  const source = 'projects/veyviz-staging/secrets/render-only-alerts-uri/versions/3';
  const set = ['mobileApi.pushRegistrationMigrationEmptyOnly=true',
    'autoscaling.hpa.workloads.mobile-experience-service.minReplicas=1',
    'autoscaling.hpa.workloads.mobile-experience-service.maxReplicas=1',
    'mobileApi.pushRegistrationMigrationEnabled=true',
    'mobileApi.pushRegistrationAuthority=mobile-experience',
    `mobileApi.pushRegistrationMigrationSourceSecretResource=${source}`];
  const firstUse = render({ staging: true, set });
  const postCutover = render({ staging: true, set: ['mobileApi.pushRegistrationAuthority=mobile-experience'] });
  const deployment = (docs) => docs.find((d) => d.kind === 'Deployment' && d.metadata.name === 'mobile-experience-service');
  const provider = (docs) => docs.find((d) => d.kind === 'SecretProviderClass' && d.metadata.name === 'mobile-experience-secret-manager-placeholder');
  const env = deployment(firstUse).spec.template.spec.containers[0].env;
  assert.equal(deployment(firstUse).spec.replicas, 1);
  assert.deepEqual(deployment(firstUse).spec.strategy, { type: 'Recreate', rollingUpdate: null });
  const hpa = (docs) => docs.find((d) => d.kind === 'HorizontalPodAutoscaler' && d.metadata.name === 'mobile-experience-service-hpa');
  assert.equal(hpa(firstUse).spec.minReplicas, 1);
  assert.equal(hpa(firstUse).spec.maxReplicas, 1);
  const defaults = render({ staging: true });
  assert.deepEqual(deployment(postCutover).spec.strategy, deployment(defaults).spec.strategy);
  assert.deepEqual(deployment(postCutover).spec.replicas, deployment(defaults).spec.replicas);
  assert.deepEqual(hpa(postCutover), hpa(defaults));
  assert.equal(env.find((e) => e.name === 'MOBILE_PUSH_REGISTRATION_MIGRATION_EMPTY_ONLY').value, 'true');
  assert.equal(env.find((e) => e.name === 'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI_FILE').value,
    '/run/secrets/veyviz/MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI');
  assert.equal(env.some((e) => e.name === 'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI'), false);
  assert.deepEqual(yaml.load(provider(firstUse).spec.parameters.secrets).find((e) => e.path === 'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI'),
    { resourceName: source, path: 'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI' });
  assert.equal(deployment(postCutover).spec.template.spec.containers[0].env.some((e) => e.name === 'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI_FILE'), false);
  assert.equal(yaml.load(provider(postCutover).spec.parameters.secrets).some((e) => e.path === 'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI'), false);
  const config = firstUse.find((d) => d.kind === 'ConfigMap' && d.metadata.name === 'mobile-experience-service-config');
  assert.equal(config.data.MOBILE_PUSH_ENABLED, 'false');
  assert.equal(config.data.MOBILE_PUSH_PROVIDER_MODE, 'no-send');
  assert.equal(config.data.MOBILE_PUSH_REGISTRATION_AUTHORITY, 'mobile-experience');
  assert.equal(config.data.MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED, 'true');
  const ownerKeys = new Set(['Deployment/mobile-experience-service', 'SecretProviderClass/mobile-experience-secret-manager-placeholder',
    'ConfigMap/mobile-experience-service-config', 'HorizontalPodAutoscaler/mobile-experience-service-hpa']);
  const unrelated = (docs) => docs.filter((doc) => !ownerKeys.has(`${doc.kind}/${doc.metadata?.name}`));
  for (const doc of unrelated(firstUse)) {
    assert.equal(JSON.stringify(doc).includes('MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI'), false);
  }
  assert.deepEqual(documentMultiset(unrelated(firstUse)), documentMultiset(unrelated(postCutover)));
}));

test('empty-only first use rejects missing source, wrong authority, migration off, sending and retained temporary source', () => {
  const valid = ['mobileApi.pushRegistrationMigrationEmptyOnly=true',
    'autoscaling.hpa.workloads.mobile-experience-service.minReplicas=1',
    'autoscaling.hpa.workloads.mobile-experience-service.maxReplicas=1',
    'mobileApi.pushRegistrationMigrationEnabled=true', 'mobileApi.pushRegistrationAuthority=mobile-experience',
    'mobileApi.pushRegistrationMigrationSourceSecretResource=projects/veyviz-staging/secrets/render-only-alerts-uri/versions/3'];
  for (const extra of ['mobileApi.pushRegistrationMigrationSourceSecretResource=',
    'mobileApi.pushRegistrationAuthority=alerts', 'mobileApi.pushRegistrationMigrationEnabled=false',
    'mobileApi.pushEnabled=true', 'mobileApi.pushProviderMode=expo']) {
    assert.throws(() => renderHelmChart({ staging: true, set: [...valid, extra] }),
      /Empty-only push initialization|mobileApi.pushRegistrationMigrationSourceSecretResource/);
  }
  assert.throws(() => renderHelmChart({ staging: true, set: [...valid, 'mobileApi.pushRegistrationMigrationEmptyOnly=false'] }),
    /Remove temporary push migration source resource/);
  for (const extra of ['autoscaling.hpa.workloads.mobile-experience-service.minReplicas=2',
    'autoscaling.hpa.workloads.mobile-experience-service.maxReplicas=4', 'autoscaling.hpa.enabled=false']) {
    assert.throws(() => renderHelmChart({ staging: true, set: [...valid, extra] }),
      /existing ME Deployment HPA enabled with minReplicas=maxReplicas=1/);
  }
});

test('migration-disabled CSA bridge changes only ME rollout fields and HPA bounds', () => withDeterministicPushChart((render) => {
  const defaults = render({ staging: true });
  assert.deepEqual(documentMultiset(render({ staging: true, set: ['mobileApi.pushBootstrapStrategyBridgeEnabled=false'] })), documentMultiset(defaults));
  const bridged = render({ staging: true, set: ['mobileApi.pushBootstrapStrategyBridgeEnabled=true',
    'autoscaling.hpa.workloads.mobile-experience-service.minReplicas=1',
    'autoscaling.hpa.workloads.mobile-experience-service.maxReplicas=1'] });
  const me = (docs) => docs.find((d) => d.kind === 'Deployment' && d.metadata.name === 'mobile-experience-service');
  const hpa = (docs) => docs.find((d) => d.kind === 'HorizontalPodAutoscaler' && d.metadata.name === 'mobile-experience-service-hpa');
  const expected = structuredClone(me(defaults));
  expected.spec.replicas = 1;
  expected.spec.strategy = { type: 'Recreate', rollingUpdate: null }; // CSA deletion tombstone; live key must be absent.
  assert.deepEqual(me(bridged), expected);
  assert.deepEqual(me(bridged).spec.template, me(defaults).spec.template);
  const expectedHpa = structuredClone(hpa(defaults));
  expectedHpa.spec.minReplicas = expectedHpa.spec.maxReplicas = 1;
  assert.deepEqual(hpa(bridged), expectedHpa);
  const unaffected = (docs) => docs.filter((d) => ![me(docs), hpa(docs)].includes(d));
  assert.deepEqual(documentMultiset(unaffected(bridged)), documentMultiset(unaffected(defaults)));
}));

test('CSA bridge refuses migration, sending, new wiring and ambiguous scaler authority', () => {
  const valid = ['mobileApi.pushBootstrapStrategyBridgeEnabled=true',
    'autoscaling.hpa.workloads.mobile-experience-service.minReplicas=1',
    'autoscaling.hpa.workloads.mobile-experience-service.maxReplicas=1'];
  for (const extra of ['mobileApi.pushBootstrapStrategyBridgeEnabled=0',
    'mobileApi.pushRegistrationMigrationEnabled=true', 'mobileApi.pushRegistrationMigrationEmptyOnly=true',
    'mobileApi.pushRegistrationAuthority=mobile-experience', 'mobileApi.pushEnabled=true', 'mobileApi.pushProviderMode=expo',
    'mobileApi.pushRegistrationMigrationSourceSecretResource=projects/veyviz-staging/secrets/render-only-uri/versions/3',
    'autoscaling.hpa.enabled=false', 'autoscaling.hpa.workloads.mobile-experience-service.enabled=false',
    'autoscaling.hpa.workloads.mobile-experience-service.minReplicas=2',
    'autoscaling.hpa.workloads.mobile-experience-service.maxReplicas=2',
    'autoscaling.hpa.workloads.mobile-experience-service.minReplicas=0',
    'autoscaling.hpa.workloads.mobile-experience-service.targetName=other',
    'autoscaling.hpa.workloads.mobile-experience-service.targetKind=StatefulSet',
    'autoscaling.hpa.workloads.mobile-experience-service.targetApiVersion=apps/v2']) {
    assert.throws(() => renderHelmChart({ staging: true, set: [...valid, extra] }),
      /strategy bridge|pushBootstrapStrategyBridgeEnabled|Empty-only push initialization|Remove temporary push migration source/);
  }
  for (const wiring of [
    ['mobileApi.pushKeySecretEnabled=true', 'mobileApi.pushKeySecretResource=projects/veyviz-staging/secrets/render-only-key/versions/7', 'mobileApi.pushKeyVersion=v1'],
    ['mobileApi.pushTrialPolicySecretEnabled=true', 'mobileApi.pushTrialPolicySecretResource=projects/veyviz-staging/secrets/render-only-policy/versions/8'],
  ]) assert.throws(() => renderHelmChart({ staging: true, set: [...valid, ...wiring] }), /Push strategy bridge/);
});


test('regeneration preserves disabled Reports gates and current-scope Dashboard sharing controls', () => {
  for (const [name, keys] of Object.entries({
    'reports-service-config': ['REPORTS_INCIDENT_READ_MODE', 'REPORTS_FIXED_WATERMARK_REPORTS_ENABLED'],
    'api-gateway-core-config': ['DASHBOARD_STATS_TRIAL_SCOPE', 'DASHBOARD_STATS_SHARING_DISABLED_TENANTS'],
    'api-gateway-alerts-config': ['DASHBOARD_STATS_TRIAL_SCOPE', 'DASHBOARD_STATS_SHARING_DISABLED_TENANTS'],
  })) {
    const data = { KEEP: 'unchanged', ...(name.startsWith('api-gateway-') ? { DASHBOARD_STATS_STREAM_ENABLED: 'false' } : {}) };
    const before = structuredClone(data);
    const document = { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name }, data };
    const output = renderBundle([document]);
    for (const key of keys) assert.match(output, new RegExp(`^  ${key}:`, 'm'));
    assert.match(output, /^  KEEP: unchanged$/m);
    assert.deepEqual(document.data, before);
  }
});

test('one generator preserves reviewed non-D2 owner bindings and deterministic data order', () => {
  const config = (name, data) => ({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name }, data });
  const forensics = {
    FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS: '<forensics-allow-internal-http-processor-urls>',
    FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: '<forensics-approved-processor-base-urls>',
    FORENSICS_ALLOWED_SOURCE_HOSTS: '<forensics-approved-source-hosts>',
    FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON: '<forensics-callback-client-ids-by-tenant-json>',
    FORENSICS_PROCESSOR_BASE_URL: '<forensics-processor-base-url>',
    FORENSICS_PROCESSOR_ENABLED: '<forensics-processor-enabled>',
    DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE: '/fixture/validation',
    FORENSICS_AI_INBOX_ENABLED: '<forensics-ai-inbox-enabled>',
    RECORDINGS_SERVICE_PORT: '7001', WATCHLIST_SERVICE_PORT: '7001',
  };
  const documents = [
    ...['api-gateway-core-config', 'api-gateway-alerts-config'].map(name => config(name, {
      ENABLE_GATEWAY_ALERTS_WS: 'false', WORKLOAD_IDENTITY_REQUIRED: 'true',
    })),
    config('reports-service-config', { REPORTS_GATEWAY_BASE_URL: 'fixture', REPORTS_HOST: '0.0.0.0', WORKLOAD_IDENTITY_REQUIRED: 'true' }),
    config('cloud-processor-config', { PROCESSOR_CAMERAS_FILE: '/run/runtime-config/processor-cameras.json', PROCESSOR_RTSP_RETRY_BACKOFF: '3' }),
    config('forensics-service-config', forensics),
    config('operations-ledger-config', { OPERATIONS_LEDGER_AUTHORITY_ENABLED: '<operations-ledger-authority-enabled>', OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: '<operations-ledger-bootstrap-enabled>' }),
    config('watchlist-service-config', { ALERTS_SERVICE_HOST: 'alerts-service', ALERTS_SERVICE_PORT: '7001' }),
    config('topology-service-config', { ALERTS_SERVICE_HOST: 'alerts-service', ALERTS_SERVICE_PORT: '7001', MEASUREMENT_V2_INGEST_ENABLED: 'false', MEASUREMENT_V2_TENANT_ALLOWLIST: '', TOPOLOGY_SYNC_MQTT_ENABLED: '<topology-sync-mqtt-enabled>' }),
    config('mqtt-bridge-config', { TOPOLOGY_SYNC_MQTT_ENABLED: '<topology-sync-mqtt-enabled>' }),
  ];
  const before = structuredClone(documents);
  for (const profile of ['default', 'cost-cell']) {
    const output = renderBundle(filterRuntimeDocuments(documents), { profile });
    const named = name => {
      const found = output.split(/\n---\n/).filter(doc => new RegExp('^  name: ' + name + '$', 'm').test(doc));
      assert.equal(found.length, 1, name);
      return found[0];
    };
    const ordered = (name, keys) => {
      const body = named(name), positions = keys.map(key => {
        assert.equal((body.match(new RegExp('^  ' + key + ':', 'gm')) ?? []).length, 1, key + ' unique');
        return body.indexOf('\n  ' + key + ':');
      });
      assert.deepEqual([...positions].sort((a, b) => a - b), positions, name + ' data order');
    };
    for (const name of ['api-gateway-core-config', 'api-gateway-alerts-config']) ordered(name, [
      'DASHBOARD_STATS_STREAM_ENABLED', 'DASHBOARD_STATS_TRIAL_SCOPE', 'DASHBOARD_STATS_SHARING_DISABLED_TENANTS', 'ENABLE_GATEWAY_ALERTS_WS',
    ]);
    ordered('reports-service-config', ['REPORTS_GATEWAY_BASE_URL', 'REPORTS_INCIDENT_READ_MODE', 'REPORTS_FIXED_WATERMARK_REPORTS_ENABLED', 'REPORTS_HOST']);
    ordered('cloud-processor-config', ['PROCESSOR_CAMERAS_FILE', 'PROCESSOR_READ_TICKET_API_BASE', 'PROCESSOR_READ_TICKET_TOKEN_FILE', 'PROCESSOR_BACKGROUND_REFRESH_ENABLED', 'PROCESSOR_RTSP_RETRY_BACKOFF']);
    ordered('operations-ledger-config', ['OPERATIONS_LEDGER_AUTHORITY_ENABLED', 'OPERATIONS_LEDGER_SERVICE_TLS_ENABLED', 'OPERATIONS_LEDGER_BOOTSTRAP_ENABLED']);
    assert.match(named('cloud-processor-config'), /PROCESSOR_READ_TICKET_API_BASE:.*publicAppIngress\.domain.*tenant\.domains\.hub/);
    assert.match(named('cloud-processor-config'), /PROCESSOR_READ_TICKET_TOKEN_FILE: \/run\/secrets\/veyviz\/live-video\/INTERNAL_SERVICE_TOKEN/);
    assert.match(named('cloud-processor-config'), /PROCESSOR_BACKGROUND_REFRESH_ENABLED: 'false'/);
    for (const key of [...Object.keys(forensics).filter(key => key.startsWith('FORENSICS_') && key !== 'FORENSICS_AI_INBOX_ENABLED'), 'FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON']) {
      const line = named('forensics-service-config').split('\n').find(line => line.startsWith('  ' + key + ':'));
      assert.match(line, /veyviz-hub\.forensicsIntegrationValue/, key);
    }
    for (const name of ['forensics-service-config', 'api-gateway-core-config'])
      assert.match(named(name), /AI_SERVICE_DEPLOYMENT_MODE:.*n100ForensicsControlledMock.*"cloud".*aiServiceDeploymentMode/);
    for (const name of ['topology-service-config', 'mqtt-bridge-config'])
      assert.match(named(name), /TOPOLOGY_SYNC_MQTT_ENABLED:.*topologySyncMqttEnabled.*topology-sync-mqtt-enabled/);
    assert.match(named('topology-service-config'), /ALERTS_SERVICE_PORT: '7001'\n  ALERTS_SERVICE_TLS_ENABLED: [^\n]+\n\{\{- end \}\}/);
    for (const [name, key] of [['topology-service-config', 'ALERTS_SERVICE_TLS_ENABLED'], ['watchlist-service-config', 'ALERTS_SERVICE_TLS_ENABLED'], ['forensics-service-config', 'RECORDINGS_SERVICE_TLS_ENABLED'], ['forensics-service-config', 'WATCHLIST_SERVICE_TLS_ENABLED']])
      assert.equal((named(name).match(new RegExp('^  ' + key + ':', 'gm')) ?? []).length, 1);
  }
  assert.deepEqual(documents, before, 'generator must not mutate its canonical source documents');
});

test('separately tracked owner transport settings preserve base binding checksums without constant hashes', () => {
  const build = changed => filterRuntimeDocuments([
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'alerts-service-config' }, data: { KEEP: 'same', OPERATIONS_LEDGER_SERVICE_TLS_ENABLED: changed ? 'true' : 'false' } },
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'topology-service-config' }, data: { KEEP: 'same', RECORDINGS_SERVICE_HOST: 'recordings-service', RECORDINGS_SERVICE_PORT: '7001', RECORDINGS_SERVICE_TLS_ENABLED: changed ? 'true' : 'false' } },
    { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'binding-fixture' }, spec: { template: { spec: {
      containers: [{ name: 'fixture', envFrom: [{ configMapRef: { name: 'alerts-service-config' } }, { configMapRef: { name: 'topology-service-config' } }] }],
    } } } },
  ]);
  const a = build(false), b = build(true);
  assert.deepEqual(a.find(x => x.kind === 'Deployment').spec.template.metadata.annotations,
    b.find(x => x.kind === 'Deployment').spec.template.metadata.annotations);
  assert.notDeepEqual(a.filter(x => x.kind === 'ConfigMap').map(x => x.data), b.filter(x => x.kind === 'ConfigMap').map(x => x.data));
  for (const field of ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_SERVICE_PORT']) assert.throws(() => filterRuntimeDocuments([
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'topology-service-config' }, data: { [field]: 'unexpected-owner-endpoint' } },
  ]), /Topology reviewed recording owner endpoint changed/);
});

test('regenerated owner conditionals retain mock, provider secret, MQTT and mobile scope behavior', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-owner-conditions-'));
  try {
  const valuesFile = path.join(directory, 'values.json');
  fs.writeFileSync(valuesFile, JSON.stringify({ forensicsIntegration: {
    callbackClientIdsByTenantJson: JSON.stringify({ fixture: 'fixture-client' }),
    evidencePolicyBindingsJson: JSON.stringify({ fixture: 'fixture-policy' }),
  } }));
  for (const profile of ['default', 'cost-cell']) for (const mode of ['disabled', 'internal', 'external', 'mock']) {
    const enabled = mode !== 'disabled', mock = mode === 'mock';
    const external = mode === 'external' ? 'fixture-forensics-bearer' : mock ? 'n100-hub-mock-forensics-auth' : '';
    const set = [
      'runtimeBundle.profile=' + profile, 'aiService.deploymentMode=on_premise',
      'operationsLedger.enabled=true', 'tenancy.enabled=true', 'cloudProcessor.enabled=true',
      'forensicsIntegration.processorEnabled=' + enabled,
      'forensicsIntegration.processorBaseUrl=https://processor.fixture.example',
      'forensicsIntegration.allowedProcessorBaseUrls[0]=https://processor.fixture.example',
      'forensicsIntegration.allowedSourceHosts[0]=source.fixture.example',
      'forensicsIntegration.allowInternalHttpProcessorUrls=false',
      'forensicsIntegration.processorBearerSecretName=' + external,
      'topologySyncMqttEnabled=' + enabled,
      'runtimePlaceholders.topology-sync-mqtt-enabled=false',
      'runtimePlaceholders.operations-ledger-service-tls-enabled=' + enabled,
      'runtimePlaceholders.alerts-service-tls-enabled=' + enabled,
      'runtimePlaceholders.recordings-service-tls-enabled=' + enabled,
      'runtimePlaceholders.watchlist-service-tls-enabled=' + enabled,
      'mobileApi.enabled=' + enabled, 'mobileApi.allowedTenants[0]=fixture',
      'mobileApi.rolloutNonce=fixture-mobile-generation',
    ];
    if (mock) set.push('n100ForensicsControlledMock.enabled=true',
      'n100ForensicsControlledMock.imageRepository=fixture.invalid/review-only',
      'n100ForensicsControlledMock.imageDigest=sha256:' + '1'.repeat(64),
      'n100ForensicsControlledMock.storageClassName=fixture-review-only',
      'n100ForensicsControlledMock.tenantId=fixture',
      'forensicsIntegration.processorBearerValue=' + 'synthetic-fixture-only-'.repeat(3));
    const docs = renderHelmChart({ staging: true, set, valuesFile });
    const named = (kind, name) => {
      const found = docs.filter(d => d.kind === kind && d.metadata?.name === name);
      assert.equal(found.length, 1, profile + '/' + mode + '/' + kind + '/' + name);
      return found[0];
    };
    for (const name of ['api-gateway-core', 'forensics-service']) {
      assert.equal(named('ConfigMap', name + '-config').data.AI_SERVICE_DEPLOYMENT_MODE, mock ? 'cloud' : 'on_premise');
      assert.equal(named('Deployment', name).spec.template.metadata.annotations['testing.veyviz.com/n100-controlled-mock'], mock ? 'enabled' : undefined);
    }
    const cloud = named('ConfigMap', 'cloud-processor-config').data;
    assert.match(cloud.PROCESSOR_READ_TICKET_API_BASE, /^https:\/\//);
    assert.equal(cloud.PROCESSOR_READ_TICKET_TOKEN_FILE, '/run/secrets/veyviz/live-video/INTERNAL_SERVICE_TOKEN');
    assert.equal(cloud.PROCESSOR_BACKGROUND_REFRESH_ENABLED, 'false');
    const cloudVolume = named('Deployment', 'cloud-processor').spec.template.spec.volumes.filter(v => v.name === 'secret-manager-csi');
    assert.equal(cloudVolume.length, 1);
    assert.equal(cloudVolume[0].csi.volumeAttributes.secretProviderClass, 'cloud-processor-secrets');
    const forensics = named('ConfigMap', 'forensics-service-config').data;
    assert.equal(forensics.FORENSICS_PROCESSOR_ENABLED, String(enabled));
    assert.equal(forensics.FORENSICS_PROCESSOR_BASE_URL, 'https://processor.fixture.example');
    assert.deepEqual(JSON.parse(forensics.FORENSICS_ALLOWED_SOURCE_HOSTS), ['source.fixture.example']);
    assert.deepEqual(JSON.parse(forensics.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON), { fixture: 'fixture-client' });
    assert.deepEqual(JSON.parse(forensics.FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON), { fixture: 'fixture-policy' });
    const processor = named('Deployment', 'forensics-service').spec.template.spec.containers.find(c => c.name === 'forensics-service');
    const bearer = processor.env.filter(e => e.name === 'FORENSICS_PROCESSOR_BEARER_TOKEN');
    assert.equal(bearer.length, enabled ? 1 : 0);
    if (enabled) assert.equal(bearer[0].valueFrom.secretKeyRef.name, external || 'forensics-service-secrets-placeholder');
    const csi = named('SecretProviderClass', 'forensics-service-secret-manager-placeholder');
    assert.equal(csi.spec.parameters.secrets.includes('-forensics-processor-bearer-token/versions/'), enabled && !external);
    assert.equal((csi.spec.secretObjects ?? []).flatMap(s => s.data ?? []).some(d => d.key === 'FORENSICS_PROCESSOR_BEARER_TOKEN'), enabled && !external);
    for (const name of ['topology-service', 'mqtt-bridge']) {
      assert.equal(named('ConfigMap', name + '-config').data.TOPOLOGY_SYNC_MQTT_ENABLED, String(enabled));
      const annotations = named('Deployment', name).spec.template.metadata.annotations;
      assert.equal(Object.hasOwn(annotations, 'checksum.veyviz.com/topology-sync-mqtt-enabled'), enabled);
    }
    assert.equal(named('ConfigMap', 'operations-ledger-config').data.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED, String(enabled));
    assert.equal(named('ConfigMap', 'watchlist-service-config').data.ALERTS_SERVICE_TLS_ENABLED, String(enabled));
    assert.equal(named('ConfigMap', 'topology-service-config').data.ALERTS_SERVICE_TLS_ENABLED, String(enabled));
    const peers = named('NetworkPolicy', 'tenancy-service-ingress-boundary').spec.ingress.flatMap(rule => rule.from ?? []);
    assert.equal(peers.filter(p => p.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'mobile-experience-service').length, enabled ? 1 : 0);
    for (const name of ['analytics-ingress-boundary', 'recordings-ingress-boundary']) {
      const rules = named('NetworkPolicy', name).spec.ingress.filter(rule => (rule.from ?? []).some(p => p.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'topology-service'));
      assert.equal(rules.length, 1);
      assert.deepEqual(rules[0].ports, [{ port: 7001, protocol: 'TCP' }]);
    }
    const topology = named('Deployment', 'topology-service').spec.template.spec.containers.find(c => c.name === 'topology-service');
    assert.equal(topology.env.filter(e => e.name === 'MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE' && e.value === '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN').length, 1);
    if (enabled && profile === 'cost-cell') assert.equal(named('Deployment', 'mobile-experience-service').spec.template.metadata.annotations['rollout.veyviz.com/nonce'], 'fixture-mobile-generation');
  }
  } finally {
    assert(path.dirname(directory) === fs.realpathSync(os.tmpdir()) && path.basename(directory).startsWith('veyviz-owner-conditions-') && !fs.lstatSync(directory).isSymbolicLink());
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
