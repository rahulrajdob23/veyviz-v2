import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

import {
  analyzeRenderedManifests,
  resolveDeclaredDigestPolicy,
} from './validate-helm-runtime-chart.mjs';
import {
  filterRuntimeDocuments,
  materializeRuntimePlaceholders,
  renderBundle,
} from './render-helm-runtime-bundle.mjs';

const MQTT_BRIDGE_BASELINE_RULES = [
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

function renderHelmChart({ production = false, upgrade = false, cloudProcessorEnabled, set } = {}) {
  const cacheKey =
    `${production ? 'production' : 'default'}-${upgrade ? 'upgrade' : 'install'}-` +
    `${cloudProcessorEnabled === undefined ? 'profile' : cloudProcessorEnabled}-` +
    `${(set ?? []).join(',')}`;
  if (helmRenderCache.has(cacheKey)) return helmRenderCache.get(cacheKey);

  const args = [
    'template',
    'runtime-config-lifecycle',
    'deploy/helm/veyviz-hub',
    '--namespace',
    'veyviz-product',
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
  ];
  if (production) {
    args.push('-f', 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml');
  }
  if (upgrade) args.push('--is-upgrade');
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

  // Default, and production, keep the historical re-seed-every-upgrade behaviour.
  const byDefault = envOf(renderHelmChart({ production: true }));
  assert.ok(byDefault.length >= 1, 'no keycloak bootstrap Job rendered');
  assert.deepEqual(new Set(byDefault), new Set(['false']));

  // Every bootstrap Job honours the switch, not just the default realm's.
  const preserved = envOf(
    renderHelmChart({
      production: true,
      set: ['keycloakBootstrap.preserveExistingPasswords=true'],
    }),
  );
  assert.deepEqual(new Set(preserved), new Set(['true']));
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
    alertFactConsumerEnabled: false,
    pushKeySecretEnabled: false,
    pushRegistrationMigrationEnabled: false,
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
  assert.match(bootstrap, /async function ensureOptionalClientScopes/);
  assert.match(bootstrap, /optional-client-scopes\/\$\{encodeURIComponent\(scope\.id\)\}/);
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
      /checksum\.veyviz\.com\/configmap-topology-service-config: sha256:/,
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
  const enabledProcessorDeployment = renderHelmChart({ cloudProcessorEnabled: true }).find(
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
  assert.match(result.issues.join('\n'), /MTX_WEBRTCICESERVERS2_0_URL/);
  assert.match(result.issues.join('\n'), /TURN_STATIC_AUTH_SECRET/);
});

test('chart validator accepts MediaMTX WebRTC with TURN-only relay wiring', () => {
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
spec:
  type: LoadBalancer
  ports:
    - name: turn-udp
      port: 3478
      protocol: UDP
    - name: turns-udp
      port: 5349
      protocol: UDP
    - name: relay-49152
      port: 49152
      protocol: UDP
    - name: relay-50175
      port: 50175
      protocol: UDP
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
  name: live-video-private-first-boundary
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
              veyviz.io/service-pack: live-video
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
  assert.deepEqual(boundary.spec.egress, [], 'redis-core must originate no traffic');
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
