import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

import { analyzeRenderedManifests } from './validate-helm-runtime-chart.mjs';
import {
  filterRuntimeDocuments,
  materializeRuntimePlaceholders,
  renderBundle,
} from './render-helm-runtime-bundle.mjs';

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

test('vevyiz tenant enables Twilio WhatsApp sandbox sender through Helm values', () => {
  const values =
    yaml.load(
      fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
    ) ?? {};
  const placeholders = values.runtimePlaceholders ?? {};

  assert.equal(placeholders['alerts-twilio-enabled'], 'true');
  assert.equal(placeholders['alerts-twilio-whatsapp-from'], 'whatsapp:+14155238886');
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

test('Mongo logical backup is disabled by default and enabled for vevyiz through Helm values', () => {
  const defaultValues = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  assert.equal(defaultValues.mongodb?.backup?.enabled, false);
  assert.equal(defaultValues.mongodb?.backup?.proofJob?.enabled, false);

  const vevyizValues = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
  );
  assert.equal(vevyizValues.mongodb?.backup?.enabled, true);
  assert.equal(vevyizValues.mongodb?.backup?.bucket, 'vevyiz-tenants-reports');
  assert.equal(vevyizValues.mongodb?.backup?.serviceAccountName, 'reports-service');
  assert.match(vevyizValues.mongodb?.backup?.prefix ?? '', /^ops-backups\/mongodb/);
  assert.equal(vevyizValues.mongodb?.backup?.proofJob?.enabled, true);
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
  assert.doesNotMatch(template, /kubectl apply|kubectl patch|kubectl edit|kubectl delete/);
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
                    secretProviderClass: 'api-gateway-core-secret-manager-placeholder',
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
      metadata: { name: 'api-gateway-core-secret-manager-placeholder' },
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
    annotations[
      'checksum.veyviz.com/secretproviderclass-api-gateway-core-secret-manager-placeholder'
    ],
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
                    secretProviderClass: 'api-gateway-core-secret-manager-placeholder',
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
      metadata: { name: 'api-gateway-core-secret-manager-placeholder' },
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
    'api-gateway-core must include checksum.veyviz.com/secretproviderclass-api-gateway-core-secret-manager-placeholder so CSI SecretProviderClass changes roll pods',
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

test('runtime config skeleton boots bridge platform reads before runtime topology ACL generation', () => {
  const skeleton = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml',
    'utf8',
  );

  assert.match(skeleton, /user veyviz-bridge/);
  assert.match(skeleton, /topic read tenants\/\+\/agents\/\+\/heartbeats/);
  assert.match(skeleton, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/state/);
  assert.match(skeleton, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/proc\/state/);
  assert.match(skeleton, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/sd\/frame/);
  assert.doesNotMatch(skeleton, /topic write tenants\/\+/);
  assert.doesNotMatch(skeleton, /topic (?:read|write) agents\//);
  assert.match(skeleton, /user veyviz-signaling/);
  assert.match(skeleton, /topic read signaling\/offer\/results/);
  assert.match(skeleton, /user veyviz-processor/);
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

test('runtime bundle makes reports probes honor internal service TLS', () => {
  const rendered = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');
  const reportsDeployment = rendered
    .split(/\r?\n---\r?\n/)
    .find(
      (document) => /kind: Deployment/.test(document) && /name: reports-service/.test(document),
    );

  assert.ok(reportsDeployment, 'reports-service Deployment should render');
  assert.match(reportsDeployment, /REPORTS_SERVICE_TLS_ENABLED/);
  assert.match(reportsDeployment, /process\.env\.REPORTS_SERVICE_TLS_ENABLED/);
  assert.match(reportsDeployment, /process\.env\.INTERNAL_SERVICE_TLS_ENABLED/);
  assert.match(
    reportsDeployment,
    /options\.tlsOptions = \{ rejectUnauthorized: false, servername: 'reports-service' \}/,
  );
  assert.match(reportsDeployment, /health\.live/);
  assert.match(reportsDeployment, /health\.ready/);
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
  assert.match(result.issues.join('\n'), /shared api-internal-service-token/);
});

test('chart validator rejects split live-video internal RPC token', () => {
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

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /shared api-internal-service-token/);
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
  name: topology-service-secret-manager-placeholder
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
  name: topology-service-secret-manager-placeholder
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

test('chart validator rejects topology-service config without MONGO_DB alias', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: topology-service-config
data:
  MONGO_DATABASE: veyviz_prod_topology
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
  assert.match(result.issues.join('\n'), /topology-service-config.*MONGO_DB/);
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

test('chart validator rejects API Gateway without resilient mqtt-bridge stream-policy config', () => {
  const result = analyzeRenderedManifests(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: api-gateway-core-config
data:
  API_GATEWAY_ROUTE_GROUPS: core,recordings,watchlist,forensics,reports,topology,analytics
  CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS: "3000"
  CAMERA_STREAM_POLICY_PUBLISH_RETRIES: "5"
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
  assert.match(result.issues.join('\n'), /MQTT_BRIDGE_INTERNAL_BASE=http:\/\/mqtt-bridge:4000/);
  assert.match(result.issues.join('\n'), /CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS/);
  assert.match(result.issues.join('\n'), /CAMERA_STREAM_POLICY_PUBLISH_RETRIES/);
  assert.match(result.issues.join('\n'), /CAMERA_STREAM_POLICY_BACKGROUND_RETRIES/);
  assert.match(result.issues.join('\n'), /CAMERA_STREAM_POLICY_BACKGROUND_RETRY_DELAY_MS/);
  assert.match(result.issues.join('\n'), /CAMERA_STREAM_POLICY_BACKGROUND_TIMEOUT_MS/);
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
      all:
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
      all:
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
      all:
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
      all:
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
      all:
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
  CONNECTOR_API_BASE: https://ingest.veyviz.com/connector-api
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
